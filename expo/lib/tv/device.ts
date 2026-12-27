import { requireOptionalNativeModule } from "expo";
import type * as CryptoModule from "expo-crypto";
import type * as FileSystemModule from "expo-file-system";
import type * as NetworkModule from "expo-network";
import type * as SecureStoreModule from "expo-secure-store";
import { Platform, TurboModuleRegistry } from "react-native";
import type TcpModule from "react-native-tcp-socket";
import type ZeroconfModule from "react-native-zeroconf";
import type UdpModule from "react-native-udp";

import {
  certificatePem,
  COMMON_NAME,
  createIdentity,
  type Identity,
  keyPemForAndroid,
  keyPemForApple,
} from "./identity";
import {
  COMPANION_PORT,
  type CompanionMessage,
  codeFromBytes,
  createLineReader,
  encodeMessage,
  tokenFromBytes,
} from "./companion";
import type { Tv } from "./controller";
import {
  COMPANION_TYPES,
  describeDevice,
  deviceFromMdns,
  deviceFromPort,
  deviceFromSsdp,
  type FoundDevice,
  MDNS_TYPES,
  mergeDevices,
  SSDP_SEARCH,
  SWEEP_PORTS,
} from "./devices";
import { companionCandidates, type FoundTv, mergeFound, neighbours, sweep } from "./nearby";
import { CHUNK_BYTES, fromBase64, mimeFor, partName, safeFileName, toBase64 } from "./share";
import { type Connect, type Failure, type KeyName, REMOTE_PORT, type Remote, TvError } from "./session";

// A build made before these packages were added has no native side for them, and a plain import would close the app.
const Tcp: typeof TcpModule | null = TurboModuleRegistry?.get("TcpSockets") ? require("react-native-tcp-socket") : null;
const Zeroconf: typeof ZeroconfModule | null = TurboModuleRegistry?.get("RNZeroconf")
  ? require("react-native-zeroconf").default
  : null;
const Udp: typeof UdpModule | null = TurboModuleRegistry?.get("UdpSockets") ? require("react-native-udp").default : null;
const SecureStore: typeof SecureStoreModule | null = requireOptionalNativeModule("ExpoSecureStore")
  ? require("expo-secure-store")
  : null;
const Crypto: typeof CryptoModule | null = requireOptionalNativeModule("ExpoCrypto") ? require("expo-crypto") : null;
const Network: typeof NetworkModule | null = requireOptionalNativeModule("ExpoNetwork") ? require("expo-network") : null;
const FileSystem: typeof FileSystemModule | null = requireOptionalNativeModule("FileSystem")
  ? require("expo-file-system")
  : null;

export const canConnect = Boolean(Tcp && SecureStore && Crypto);

/**
 * Android's NSD cannot hold many scans at once — with a dozen types most silently never
 * answer, which is how a screen ends up invisible. DNSSD (the embedded mDNSResponder)
 * holds them all, so Android always uses it; iOS ignores the option.
 */
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

const IMPL = Platform.OS === "android" ? ({ implType: "DNSSD" } as const) : ({} as const);

/** What the TV calls this phone in its list of remotes. */
export const phoneName = Platform.OS === "android" ? Platform.constants.Model : "iPhone";

const CONNECT_LIMIT = 8000;
/** iPhone counts this limit in whole seconds. */
const PROBE_LIMIT = 1000;
/** TVs usually announce themselves within a second or two; after this the addresses are asked one by one. */
const ANNOUNCE_LIMIT = 4000;
const SWEEP_PAUSE = 6000;
const KEY = "tv-identity-key";
const CERTIFICATE = "tv-identity-certificate";

let pending: Promise<Identity> | null = null;

async function loadIdentity(): Promise<Identity> {
  if (!SecureStore || !Crypto) throw new TvError("unavailable");
  const [key, cert] = await Promise.all([SecureStore.getItemAsync(KEY), SecureStore.getItemAsync(CERTIFICATE)]);
  if (key && cert) return { key, cert };
  const created = await createIdentity(Crypto.getRandomBytes);
  await SecureStore.setItemAsync(KEY, created.key);
  await SecureStore.setItemAsync(CERTIFICATE, created.cert);
  return created;
}

/** This phone's certificate, made on first use and kept in the phone's secure storage. */
export function identity(): Promise<Identity> {
  pending ??= loadIdentity().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

function reasonFor(message: string): Failure {
  if (/refused/i.test(message)) return "unsupported";
  if (/time|unreach|no route|is down|failed to connect|network/i.test(message)) return "unreachable";
  return "rejected";
}

export const connect: Connect = (target, events) =>
  new Promise((resolve, reject) => {
    if (!Tcp) return reject(new TvError("unavailable"));
    let waiting = true;
    // The TV signs its own certificate, so the system cannot vouch for it: `session.ts` checks it instead, by the
    // pairing code the first time and by its remembered key afterwards.
    const options = {
      host: target.host,
      port: target.port,
      cert: certificatePem(target.identity),
      key: Platform.OS === "ios" ? keyPemForApple(target.identity) : keyPemForAndroid(target.identity),
      certAlias: COMMON_NAME,
      keyAlias: `${COMMON_NAME}-key`,
      rejectUnauthorized: false,
      // Android opens at most two connections at a time: without a limit, a TV that is off would hold up the next ones.
      connectTimeout: CONNECT_LIMIT,
    };
    const socket = Tcp.connectTLS(options);
    const fail = (reason: Failure) => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      socket.destroy();
      reject(new TvError(reason));
    };
    const timer = setTimeout(() => fail("unreachable"), CONNECT_LIMIT);

    socket.on("secureConnect", () => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      socket.setNoDelay(true);
      resolve({
        write(bytes) {
          try {
            socket.write(bytes);
          } catch {
            // Closed between the tap and the write; `onClose` reports it.
          }
        },
        close: () => void socket.destroy(),
        peerModulus: async () => ((await socket.getPeerCertificate()) as { modulus?: string } | null)?.modulus ?? "",
      });
    });
    socket.on("data", (bytes) => {
      if (typeof bytes !== "string") events.onData(bytes);
    });
    socket.on("error", (error) => (waiting ? fail(reasonFor(String(error?.message ?? error))) : events.onClose()));
    socket.on("close", () => (waiting ? fail("rejected") : events.onClose()));
  });

/** Whether a port is open at this address. */
const answersSocket = (host: string, port: number = REMOTE_PORT, limit: number = PROBE_LIMIT) =>
  new Promise<boolean>((resolve) => {
    if (!Tcp) return resolve(false);
    let done = false;
    const finish = (open: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(open);
    };
    const timer = setTimeout(() => finish(false), limit + 500);
    const socket = Tcp.createConnection({ host, port, connectTimeout: limit }, () => finish(true));
    socket.on("error", () => finish(false));
  });

/**
 * A web request goes out beside dozens of others where Android's sockets wait in line. It never succeeds, since the TV
 * is no website, but it fails for another reason than at an address where nothing listens.
 */
const answersRequest = (host: string) =>
  new Promise<boolean>((resolve) => {
    const request = new XMLHttpRequest();
    request.open("GET", `https://${host}:${REMOTE_PORT}/`);
    request.timeout = PROBE_LIMIT;
    request.onload = () => resolve(true);
    request.ontimeout = () => resolve(false);
    request.onerror = () => resolve(!/failed to connect|timeout|timed out|unreach|refused/i.test(request.responseText));
    request.send();
  });

const answers = async (host: string) =>
  Platform.OS === "android" ? (await answersRequest(host)) && answersSocket(host) : answersSocket(host);

/**
 * Reports the TVs on the home network until the returned function is called: those that announce themselves, and when
 * none does (or not the wanted one), those that answer at an address of this network.
 */
export function discover(onChange: (tvs: FoundTv[]) => void, wanted?: string): () => void {
  let stopped = false;
  const announced = new Map<string, FoundTv>();
  let swept: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = () => {
    if (!stopped) onChange(mergeFound([...announced.values()], swept));
  };

  const listeners = Zeroconf
    ? ["androidtvremote2", "androidtvremote", ...COMPANION_TYPES].map((type) => {
        const zeroconf = new Zeroconf();
        const read = () => {
          for (const key of [...announced.keys()]) if (key.startsWith(`${type}:`)) announced.delete(key);
          for (const service of Object.values(zeroconf.getServices())) {
            if (service.ipv4?.length) {
              announced.set(`${type}:${service.name}`, {
                service: service.name,
                host: service.ipv4[0],
                ...(COMPANION_TYPES.includes(type as (typeof COMPANION_TYPES)[number])
                  ? { port: service.port || COMPANION_PORT }
                  : {}),
              });
            }
          }
          report();
        };
        zeroconf.on("resolved", read);
        zeroconf.on("remove", read);
        // Without a listener an error would be thrown; the sweep and the typed address go on without announcements.
        zeroconf.on("error", () => {});
        zeroconf.scan({ type, protocol: "tcp", ...IMPL });
        return zeroconf;
      })
    : [];

  const search = async () => {
    const seen = wanted ? [...announced.values()].some((tv) => tv.service === wanted) : announced.size > 0;
    if (!seen && Network && canConnect) {
      const own = await Network.getIpAddressAsync().catch(() => "");
      const open = await sweep(neighbours(own), answers, () => stopped);
      if (stopped) return;
      swept = open;
      if (open.length) return report();
    }
    // Asked again: the TV may still be starting, or iPhone may be waiting for the local network permission.
    if (!stopped) timer = setTimeout(search, SWEEP_PAUSE);
  };
  timer = setTimeout(search, ANNOUNCE_LIMIT);

  return () => {
    stopped = true;
    clearTimeout(timer);
    listeners.forEach((zeroconf) => {
      zeroconf.stop();
      zeroconf.removeDeviceListeners();
    });
  };
}

/** How long an SSDP description may take before the device keeps its placeholder name. */
const DESCRIBE_LIMIT = 3000;
const SSDP_ROUNDS = 3;
/** Cap on enumerated mDNS types scanned at once; a home network advertises far fewer. */
const MAX_TYPES = 48;
/** Neighbour port probes in flight at once, and how long a silent address may hold one. */
const PORT_AT_ONCE = 96;
const PORT_LIMIT = 700;

/**
 * A plain HTTP GET over a raw socket. Android blocks cleartext XHR, so the SSDP description
 * (always http:// on the LAN) never arrived that way and devices kept placeholder names.
 */
function fetchDescription(location: string): Promise<string> {
  return new Promise((resolve) => {
    const match = /^http:\/\/([^/:]+)(?::(\d+))?(\/\S*)?$/i.exec(location);
    if (!Tcp || !match) return resolve("");
    let body = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      const split = body.indexOf("\r\n\r\n");
      resolve(split >= 0 ? body.slice(split + 4) : "");
    };
    const timer = setTimeout(finish, DESCRIBE_LIMIT);
    const socket = Tcp.createConnection(
      { host: match[1], port: Number(match[2] ?? 80), connectTimeout: DESCRIBE_LIMIT },
      () => {
        socket.write(
          `GET ${match[3] || "/"} HTTP/1.0\r\nHost: ${match[1]}\r\nAccept: text/xml\r\nConnection: close\r\n\r\n`,
        );
      },
    );
    socket.on("data", (bytes) => {
      body += typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes as Uint8Array);
      // A description is a small XML file; anything huge is not read into memory whole.
      if (body.length > 256 * 1024) finish();
    });
    socket.on("error", finish);
    socket.on("close", finish);
  });
}

/**
 * Is this app running as a screen at this address? Asked unicast, address by address, so it
 * crosses the 2.4/5 GHz band split and AP settings that swallow mDNS multicast — the screen
 * on 2.4 GHz and the phone on 5 GHz still find each other. A ping before pairing is answered
 * "unpaired" by our screen side and by nothing else, so an open port alone never fakes one.
 */
const probeCompanion = (host: string) =>
  new Promise<boolean>((resolve) => {
    if (!Tcp) return resolve(false);
    let done = false;
    const finish = (found: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(found);
    };
    const timer = setTimeout(() => finish(false), PORT_LIMIT + 500);
    const read = createLineReader((message) => finish(message.t === "error" && message.reason === "unpaired"));
    const socket = Tcp.createConnection({ host, port: COMPANION_PORT, connectTimeout: PORT_LIMIT }, () => {
      socket.write(encodeMessage({ t: "ping" }));
    });
    socket.on("data", (bytes) => read(typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes as Uint8Array)));
    socket.on("error", () => finish(false));
    socket.on("close", () => finish(false));
  });

/**
 * Reports everything recognisable on the home network until the returned function is called:
 * every mDNS service type the network advertises (enumerated, not a fixed list), SSDP/UPnP
 * answers with their descriptions, and a neighbour sweep over the ports screens listen on.
 * Screens first, each with the capability this app honestly has for it. Local only.
 */
export function discoverDevices(onChange: (devices: FoundDevice[]) => void): () => void {
  let stopped = false;
  const seen = new Map<string, FoundDevice>();
  const timers: ReturnType<typeof setTimeout>[] = [];
  const report = () => {
    if (!stopped) onChange(mergeDevices([...seen.values()]));
  };
  const add = (key: string, device: FoundDevice | null) => {
    if (!device || stopped) return;
    seen.set(key, device);
    report();
  };

  // Announcements: the known types at once, then every other type enumeration finds.
  const listeners: InstanceType<NonNullable<typeof Zeroconf>>[] = [];
  const scanning = new Set<string>();
  const scanType = (type: string, protocol: string) => {
    if (!Zeroconf || stopped || scanning.has(`${type}/${protocol}`) || scanning.size >= MAX_TYPES) return;
    scanning.add(`${type}/${protocol}`);
    const zeroconf = new Zeroconf();
    const read = () => {
      for (const key of [...seen.keys()]) if (key.startsWith(`mdns:${type}:`)) seen.delete(key);
      for (const service of Object.values(zeroconf.getServices())) {
        if (service.ipv4?.length) {
          add(
            `mdns:${type}:${service.name}`,
            deviceFromMdns(type, { name: service.name, host: service.ipv4[0], port: service.port, txt: service.txt }),
          );
        }
      }
      report();
    };
    zeroconf.on("resolved", read);
    zeroconf.on("remove", read);
    zeroconf.on("error", () => {});
    zeroconf.scan({ type, protocol, ...IMPL });
    listeners.push(zeroconf);
  };
  if (Zeroconf) {
    for (const type of MDNS_TYPES) scanType(type, "tcp");
    // Enumeration: whatever else lives here (a panel's private service included) gets scanned too.
    const enumerator = new Zeroconf();
    enumerator.on("typeFound", ({ type, protocol }) => scanType(type, protocol));
    enumerator.on("error", () => {});
    try {
      enumerator.scanServiceTypes({ ...IMPL });
      listeners.push(enumerator);
    } catch {
      // iOS needs a multicast entitlement for enumeration; the known types still scan.
    }
  }

  // SSDP: ask every UPnP device to describe itself; answers come back to our port.
  type UdpSocket = {
    on(event: "error", listener: () => void): void;
    on(event: "message", listener: (message: unknown, rinfo: { address: string }) => void): void;
    bind(port: number, callback: () => void): void;
    addMembership(address: string): void;
    send(message: string, offset: undefined, length: undefined, port: number, host: string, callback: () => void): void;
    close(): void;
  };
  let socket: UdpSocket | null = null;
  if (Udp) {
    try {
      socket = Udp.createSocket({ type: "udp4", reusePort: true }) as unknown as UdpSocket;
      socket.on("error", () => {});
      socket.on("message", (message, rinfo) => {
        const device = deviceFromSsdp(String(message), rinfo.address);
        if (!device) return;
        const { location, ...card } = device;
        const key = `ssdp:${device.host}:${device.kind}`;
        if (!seen.has(key)) add(key, card);
        if (location && !seen.get(key)?.detail?.includes("·")) {
          void fetchDescription(location).then((xml) => {
            if (xml) add(key, describeDevice(card, xml));
          });
        }
      });
      socket.bind(0, () => {
        try {
          socket?.addMembership("239.255.255.250");
        } catch {
          // Membership only helps multicast answers; unicast answers still arrive.
        }
        for (let round = 0; round < SSDP_ROUNDS; round++) {
          timers.push(
            setTimeout(() => {
              try {
                socket?.send(SSDP_SEARCH, undefined, undefined, 1900, "239.255.255.250", () => {});
              } catch {
                // No multicast on this network; announcements and the sweep still run.
              }
            }, round * 1200),
          );
        }
      });
    } catch {
      socket = null;
    }
  }

  // A screen that announces nothing still answers on a port: the remote port proves full
  // control, Cast/AirPlay/MAXHUB-sharing ports prove a screen that receives media.
  const search = async () => {
    if (!stopped && Network && canConnect) {
      const own = await Network.getIpAddressAsync().catch(() => "");
      const hosts = neighbours(own);
      const controllable = [...seen.values()].some(
        (device) => device.capability === "full" || device.capability === "companion",
      );
      if (!controllable && hosts.length) {
        // 6466 first, the parallel way; then every other screen port over every neighbour.
        const [open] = await Promise.all([
          sweep(hosts, answers, () => stopped),
          (async () => {
            const tasks = hosts.flatMap((host) =>
              SWEEP_PORTS.filter((port) => port !== REMOTE_PORT && port !== 8009 && port !== COMPANION_PORT).map((port) => ({ host, port })),
            );
            const work = async () => {
              for (let task = tasks.shift(); task && !stopped; task = tasks.shift()) {
                if (await answersSocket(task.host, task.port, PORT_LIMIT)) {
                  add(`port:${task.host}:${task.port}`, deviceFromPort(task.host, task.port));
                  // 8009 is Cast's secure port; only worth asking where 8008 answered.
                  if (task.port === 8008 && (await answersSocket(task.host, 8009, PORT_LIMIT))) {
                    add(`port:${task.host}:8009`, deviceFromPort(task.host, 8009));
                  }
                }
              }
            };
            await Promise.all(Array.from({ length: PORT_AT_ONCE }, work));
          })(),
        ]);
        for (const host of open) add(`port:${host}:${REMOTE_PORT}`, deviceFromPort(host, REMOTE_PORT));
      }
    }
    if (!stopped) timers.push(setTimeout(search, SWEEP_PAUSE));
  };
  timers.push(setTimeout(search, ANNOUNCE_LIMIT));

  // Our own screen first, unicast, at once: mDNS multicast often does not cross between
  // the 2.4 GHz and 5 GHz bands of one router, so a screen showing its code can stay
  // invisible to announcements while answering every direct address. Each neighbour is
  // asked on the companion port and shown the moment it proves itself.
  const searchCompanion = async () => {
    if (!stopped && Network && canConnect) {
      const own = await Network.getIpAddressAsync().catch(() => "");
      const hosts = neighbours(own);
      const waiting = [...hosts];
      const work = async () => {
        for (let host = waiting.shift(); host && !stopped; host = waiting.shift()) {
          if (await probeCompanion(host)) add(`companion:${host}`, deviceFromPort(host, COMPANION_PORT));
        }
      };
      await Promise.all(Array.from({ length: PORT_AT_ONCE }, work));
    }
    if (!stopped) timers.push(setTimeout(searchCompanion, SWEEP_PAUSE));
  };
  void searchCompanion();

  return () => {
    stopped = true;
    timers.forEach(clearTimeout);
    listeners.forEach((zeroconf) => {
      zeroconf.stop();
      zeroconf.removeDeviceListeners();
    });
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
  };
}

// ---- Companion: this same app on the screen

const COMPANION_LIMIT = 8000;
const PING_EVERY = 5000;
/** Three missed pongs and the line is dead, same patience as the Android TV line. */
const PONG_LIMIT = 16_000;

export const randomCode = () => codeFromBytes(Crypto ? Crypto.getRandomBytes(3) : new Uint8Array([Date.now() & 255, (Date.now() >> 8) & 255, (Date.now() >> 16) & 255]));
export const randomToken = () =>
  tokenFromBytes(Crypto ? Crypto.getRandomBytes(16) : new Uint8Array(16).map(() => Math.floor(Math.random() * 256)));

/** This device's address on the home network, for the screen side to show. */
export const ownAddress = async () => (Network ? Network.getIpAddressAsync().catch(() => "") : "");

type Line = {
  send(message: CompanionMessage): void;
  close(): void;
  closed: Promise<void>;
};

/** One TCP line speaking newline JSON to a companion screen (or from a phone, server-side). */
function companionLine(
  host: string,
  port: number,
  onMessage: (message: CompanionMessage) => void,
): Promise<Line> {
  return new Promise((resolve, reject) => {
    if (!Tcp) return reject(new TvError("unavailable"));
    let waiting = true;
    let markClosed = () => {};
    const closed = new Promise<void>((done) => {
      markClosed = done;
    });
    const read = createLineReader(onMessage);
    const socket = Tcp.createConnection({ host, port, connectTimeout: COMPANION_LIMIT }, () => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      socket.setNoDelay(true);
      resolve({
        send: (message) => {
          try {
            socket.write(encodeMessage(message));
          } catch {
            // Closed between the tap and the write; `closed` reports it.
          }
        },
        close: () => void socket.destroy(),
        closed,
      });
    });
    const fail = (reason: Failure) => {
      socket.destroy();
      markClosed();
      if (waiting) {
        waiting = false;
        clearTimeout(timer);
        reject(new TvError(reason));
      }
    };
    const timer = setTimeout(() => fail("unreachable"), COMPANION_LIMIT);
    socket.on("data", (bytes) => read(typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes as Uint8Array)));
    socket.on("error", (error) => fail(reasonFor(String(error?.message ?? error))));
    socket.on("close", () => fail("rejected"));
  });
}

/** Pairs with the code on the companion screen; resolves with the secret to remember. */
export async function pairCompanion(
  host: string,
  port: number,
  code: string,
): Promise<{ token: string; name: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (result: { token: string; name: string } | TvError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      line.then((open) => open.close()).catch(() => {});
      if (result instanceof TvError) reject(result);
      else resolve(result);
    };
    const timer = setTimeout(() => finish(new TvError("unreachable")), COMPANION_LIMIT);
    const line = companionLine(host, port, (message) => {
      if (message.t === "paired") finish({ token: message.token, name: message.name });
      else if (message.t === "error") finish(new TvError(message.reason === "wrong-code" ? "wrong-code" : "rejected"));
    });
    line
      .then((open) => open.send({ t: "pair", code, name: phoneName }))
      .catch((error: unknown) => finish(error instanceof TvError ? error : new TvError("unreachable")));
  });
}

/**
 * Pairs by the typed code alone, with no host known: every candidate address is asked
 * unicast whether this app runs there as a screen, and each screen that proves itself is
 * offered the code — the right code picks its screen even among several, and a wrong one
 * simply moves on. This is what the code box always promised ("we search for it
 * directly"); before, it silently depended on discovery having found exactly one screen,
 * so a screen discovery missed (bands, multicast, a VPN address on the phone) could
 * never be paired by code. A VPN that captures LAN traffic still blocks every address;
 * the caller says so honestly.
 */
export async function pairCompanionByCode(
  code: string,
): Promise<{ host: string; token: string; name: string }> {
  const own = Network ? await Network.getIpAddressAsync().catch(() => "") : "";
  const waiting = companionCandidates(own);
  let found: { host: string; token: string; name: string } | null = null;
  let wrongCode = false;
  const work = async () => {
    for (let host = waiting.shift(); host && !found; host = waiting.shift()) {
      if (!(await probeCompanion(host))) continue;
      try {
        const paired = await pairCompanion(host, COMPANION_PORT, code);
        found = { host, token: paired.token, name: paired.name };
        return;
      } catch (error) {
        if (error instanceof TvError && error.reason === "wrong-code") wrongCode = true;
      }
    }
  };
  await Promise.all(Array.from({ length: PORT_AT_ONCE }, work));
  if (found) return found;
  throw new TvError(wrongCode ? "wrong-code" : "unreachable");
}

/** Opens the key line to a paired companion screen. Resolves once it accepts the secret. */
export async function openCompanion(tv: Tv): Promise<Remote> {
  if (!tv.token) throw new TvError("changed");
  return new Promise((resolve, reject) => {
    let settled = false;
    let lastPong = Date.now();
    let ping: ReturnType<typeof setInterval> | undefined;
    const stop = () => clearInterval(ping);
    const line = companionLine(tv.host, tv.port ?? COMPANION_PORT, (message) => {
      if (message.t === "pong") lastPong = Date.now();
      else if (message.t === "ok" && !settled) {
        settled = true;
        line.then((open) => {
          ping = setInterval(() => {
            if (Date.now() - lastPong > PONG_LIMIT) return open.close();
            open.send({ t: "ping" });
          }, PING_EVERY);
          resolve({
            press: (key: KeyName) => open.send({ t: "key", key }),
            open: (url: string) => open.send({ t: "open", url }),
            type: (value: string) => open.send({ t: "text", text: value }),
            close: () => {
              stop();
              open.close();
            },
            modulus: "",
            closed: open.closed.then(stop),
          });
        });
      } else if (message.t === "error" && !settled) {
        settled = true;
        reject(new TvError("rejected"));
      }
    });
    line
      .then((open) => {
        open.send({ t: "hello", token: tv.token ?? "", name: phoneName });
        void open.closed.then(() => {
          if (!settled) {
            settled = true;
            reject(new TvError("rejected"));
          }
        });
      })
      .catch((error: unknown) => {
        if (!settled) {
          settled = true;
          reject(error instanceof TvError ? error : new TvError("unreachable"));
        }
      });
  });
}

export type ScreenEvents = {
  /** A phone paired with the code; remember its token so it never needs the code again. */
  onPaired(token: string, phone: string): void;
  onKey(key: KeyName): void;
  onOpen(url: string): void;
  onText(text: string): void;
  /** How many paired phones are connected right now. */
  onClients(count: number): void;
  /** A file arriving from a paired phone: progress, then saved with where it landed. */
  onFile?(file: { name: string; size: number; received: number; savedUri?: string; mime: string }): void;
};

/**
 * Runs this device as the screen: a TCP server for keys plus the mDNS announcement phones
 * discover instantly. `code` is what the screen shows; `tokens` are phones paired before.
 * Returns the stop function; `published` resolves with the announced name.
 */
export function startScreen(options: {
  name: string;
  code: string;
  tokens: string[];
  events: ScreenEvents;
}): { stop(): void; published: Promise<string>; listening: Promise<boolean> } {
  const { name, code, events } = options;
  const tokens = new Set(options.tokens);
  const clients = new Set<object>();
  let stopped = false;

  const server = Tcp
    ? Tcp.createServer((socket) => {
        let authed = false;
        let incoming: {
          id: string;
          name: string;
          size: number;
          mime: string;
          received: number;
          part: InstanceType<typeof FileSystemModule.File>;
          handle: ReturnType<InstanceType<typeof FileSystemModule.File>["open"]>;
        } | null = null;
        const read = createLineReader((message) => {
          const send = (reply: CompanionMessage) => {
            try {
              socket.write(encodeMessage(reply));
            } catch {
              // Phone went away mid-reply.
            }
          };
          if (!authed) {
            if (message.t === "pair" && message.code === code) {
              const token = randomToken();
              tokens.add(token);
              authed = true;
              clients.add(socket);
              events.onPaired(token, message.name);
              events.onClients(clients.size);
              send({ t: "paired", token, name });
            } else if (message.t === "hello" && tokens.has(message.token)) {
              authed = true;
              clients.add(socket);
              events.onClients(clients.size);
              send({ t: "ok", name });
            } else {
              send({ t: "error", reason: message.t === "pair" ? "wrong-code" : "unpaired" });
              socket.destroy();
            }
            return;
          }
          if (message.t === "file-offer" && FileSystem) {
            try {
              const dir = new FileSystem.Directory(FileSystem.Paths.document, "shared");
              if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
              const part = new FileSystem.File(dir, partName(message.name, message.size));
              let received = part.exists ? (part.size ?? 0) : 0;
              if (received > message.size) {
                part.delete();
                received = 0;
              }
              if (!part.exists) part.create();
              incoming?.handle.close();
              incoming = {
                id: message.id,
                name: message.name,
                size: message.size,
                mime: message.mime,
                received,
                part,
                handle: part.open(FileSystem.FileMode.Append),
              };
              events.onFile?.({ name: message.name, size: message.size, received, mime: message.mime });
              send({ t: "file-ack", id: message.id, received });
            } catch {
              send({ t: "file-error", id: message.id, reason: "storage" });
            }
          } else if (message.t === "file-chunk" && incoming && message.id === incoming.id) {
            if (message.offset !== incoming.received) {
              send({ t: "file-ack", id: incoming.id, received: incoming.received });
            } else {
              const bytes = fromBase64(message.data);
              if (bytes) {
                incoming.handle.writeBytesSync(bytes);
                incoming.received += bytes.length;
                events.onFile?.({
                  name: incoming.name,
                  size: incoming.size,
                  received: incoming.received,
                  mime: incoming.mime,
                });
              }
              send({ t: "file-ack", id: incoming.id, received: incoming.received });
            }
          } else if (message.t === "file-done" && incoming && message.id === incoming.id && FileSystem) {
            const done = incoming;
            incoming = null;
            done.handle.close();
            if (done.received !== done.size) {
              send({ t: "file-error", id: done.id, reason: "incomplete" });
            } else {
              const dir = new FileSystem.Directory(FileSystem.Paths.document, "shared");
              const final = new FileSystem.File(dir, safeFileName(done.name));
              void done.part
                .move(final, { overwrite: true })
                .then(() => {
                  events.onFile?.({
                    name: done.name,
                    size: done.size,
                    received: done.received,
                    savedUri: final.uri,
                    mime: done.mime,
                  });
                  send({ t: "file-saved", id: done.id, name: done.name });
                })
                .catch(() => send({ t: "file-error", id: done.id, reason: "storage" }));
            }
          } else if (message.t === "key") events.onKey(message.key);
          else if (message.t === "open") events.onOpen(message.url);
          else if (message.t === "text") events.onText(message.text);
          else if (message.t === "ping") send({ t: "pong" });
        });
        socket.on("data", (bytes) =>
          read(typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes as Uint8Array)),
        );
        socket.on("error", () => {});
        socket.on("close", () => {
          if (clients.delete(socket)) events.onClients(clients.size);
        });
      })
    : null;
  // A screen that shows its code while its server never listened is a dead end the
  // phone can only report as "unreachable" — so listening is reported, never swallowed.
  const listening = new Promise<boolean>((resolve) => {
    if (!server) return resolve(false);
    const timer = setTimeout(() => resolve(false), 3000);
    server.on("listening", () => {
      clearTimeout(timer);
      resolve(true);
    });
    server.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  server?.listen({ port: COMPANION_PORT, host: "0.0.0.0", reuseAddress: true });

  // Announce under the long type first; where DNS-SD refuses >15 characters, the short form.
  const zeroconf = Zeroconf ? new Zeroconf() : null;
  zeroconf?.on("error", () => {});
  const publish = async (type: string) => {
    if (!zeroconf) throw new TvError("unavailable");
    const service = await zeroconf.publishService({
      type,
      protocol: "tcp",
      name,
      port: COMPANION_PORT,
      txt: { app: "mediastar-remote", model: phoneName },
      ...IMPL,
    });
    return service.name;
  };
  const published = (async () => {
    try {
      return await publish(COMPANION_TYPES[0]);
    } catch {
      return publish(COMPANION_TYPES[1]);
    }
  })();
  published.catch(() => {});

  return {
    published,
    listening,
    stop() {
      if (stopped) return;
      stopped = true;
      clients.forEach((socket) => (socket as { destroy(): void }).destroy());
      clients.clear();
      try {
        server?.close();
      } catch {
        // Already closed.
      }
      void published
        .then((announced) => zeroconf?.unpublishService(announced, IMPL.implType))
        .catch(() => {})
        .finally(() => zeroconf?.removeDeviceListeners());
    },
  };
}

// ---- Sharing files to the paired screen

export type PickedFile = { name: string; size: number; mime: string; uri: string };

export const canShareFiles = Boolean(FileSystem);

/** The system picker: APKs, photos, videos, anything. Empty when cancelled. */
export async function pickFiles(): Promise<PickedFile[]> {
  if (!FileSystem) return [];
  const result = await FileSystem.File.pickFileAsync({ multipleFiles: true, mimeTypes: "*/*" });
  if (result.canceled) return [];
  return result.result.map((file) => ({
    name: safeFileName(file.name),
    size: file.size ?? 0,
    mime: mimeFor(file.name),
    uri: file.uri,
  }));
}

/** Opens a received file on the screen; an APK opens Android's installer for confirmation. */
export async function openReceivedFile(uri: string, mime: string): Promise<boolean> {
  if (!FileSystem) return false;
  try {
    await new FileSystem.File(uri).preview({ mimeType: mime });
    return true;
  } catch {
    return false;
  }
}

const ACK_LIMIT = 60_000;

/**
 * Sends one file to the paired screen over its companion line. Every chunk waits for the
 * screen's confirmed offset, so progress is what truly landed; sending the same file again
 * after a cut resumes from the part the screen kept. Resolves with the saved name.
 */
export async function sendFile(
  tv: Tv,
  picked: PickedFile,
  onProgress: (received: number) => void,
  cancelled: () => boolean,
): Promise<string> {
  if (!FileSystem || !tv.token) throw new TvError("unavailable");
  const id = `f${Date.now().toString(36)}`;
  let waiter: ((message: CompanionMessage) => void) | null = null;
  const line = await companionLine(tv.host, tv.port ?? COMPANION_PORT, (message) => waiter?.(message));
  const next = (want: (message: CompanionMessage) => boolean) =>
    new Promise<CompanionMessage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new TvError("unreachable")), ACK_LIMIT);
      waiter = (message) => {
        if (message.t === "file-error") {
          clearTimeout(timer);
          reject(new TvError("rejected"));
        } else if (want(message)) {
          clearTimeout(timer);
          resolve(message);
        }
      };
    });
  try {
    const hello = next((message) => message.t === "ok");
    line.send({ t: "hello", token: tv.token, name: phoneName });
    await hello;
    const offered = next((message) => message.t === "file-ack");
    line.send({ t: "file-offer", id, name: picked.name, size: picked.size, mime: picked.mime });
    const first = await offered;
    let offset = first.t === "file-ack" ? first.received : 0;
    onProgress(offset);
    const handle = new FileSystem.File(picked.uri).open(FileSystem.FileMode.ReadOnly);
    try {
      handle.offset = offset;
      while (offset < picked.size) {
        if (cancelled()) throw new TvError("rejected");
        const bytes = await handle.readBytes(Math.min(CHUNK_BYTES, picked.size - offset));
        if (!bytes.length) throw new TvError("rejected");
        const acked = next((message) => message.t === "file-ack");
        line.send({ t: "file-chunk", id, offset, data: toBase64(bytes) });
        const ack = await acked;
        const received = ack.t === "file-ack" ? ack.received : offset;
        if (received <= offset) {
          // The screen is behind us (a lost chunk): rewind to what it truly holds.
          offset = received;
          handle.offset = offset;
        } else {
          offset = received;
        }
        onProgress(offset);
      }
    } finally {
      handle.close();
    }
    const saved = next((message) => message.t === "file-saved");
    line.send({ t: "file-done", id });
    const done = await saved;
    return done.t === "file-saved" ? done.name : picked.name;
  } finally {
    line.close();
  }
}
