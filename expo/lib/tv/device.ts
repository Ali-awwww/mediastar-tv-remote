import { requireOptionalNativeModule } from "expo";
import type * as CryptoModule from "expo-crypto";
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
  describeDevice,
  deviceFromMdns,
  deviceFromSsdp,
  type FoundDevice,
  MDNS_TYPES,
  mergeDevices,
  SSDP_SEARCH,
} from "./devices";
import { type FoundTv, mergeFound, neighbours, sweep } from "./nearby";
import { type Connect, type Failure, REMOTE_PORT, TvError } from "./session";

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

export const canConnect = Boolean(Tcp && SecureStore && Crypto);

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

/** Whether the remote control port is open at this address. */
const answersSocket = (host: string) =>
  new Promise<boolean>((resolve) => {
    if (!Tcp) return resolve(false);
    const finish = (open: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(open);
    };
    const timer = setTimeout(() => finish(false), PROBE_LIMIT * 3);
    const socket = Tcp.createConnection({ host, port: REMOTE_PORT, connectTimeout: PROBE_LIMIT }, () => finish(true));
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
  let announced: FoundTv[] = [];
  let swept: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = () => {
    if (!stopped) onChange(mergeFound(announced, swept));
  };

  const zeroconf = Zeroconf ? new Zeroconf() : null;
  if (zeroconf) {
    const read = () => {
      announced = Object.values(zeroconf.getServices())
        .filter((service) => service.ipv4?.length)
        .map((service) => ({ service: service.name, host: service.ipv4[0] }));
      report();
    };
    zeroconf.on("resolved", read);
    zeroconf.on("remove", read);
    // Without a listener an error would be thrown; the sweep and the typed address go on without announcements.
    zeroconf.on("error", () => {});
    zeroconf.scan({ type: "androidtvremote2", protocol: "tcp" });
  }

  const search = async () => {
    const seen = wanted ? announced.some((tv) => tv.service === wanted) : announced.length > 0;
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
    zeroconf?.stop();
    zeroconf?.removeDeviceListeners();
  };
}

/** How long an SSDP description may take before the device keeps its placeholder name. */
const DESCRIBE_LIMIT = 3000;
const SSDP_ROUNDS = 3;

/**
 * Reports everything recognisable on the home network until the returned function is called:
 * screens first (Android TV by announcement or by its remote port, DLNA/Chromecast/AirPlay
 * receivers by announcement or SSDP), then the rest (router, printers, shares, smart home),
 * each with the capability this app honestly has for it. Local only; nothing is saved.
 */
export function discoverDevices(onChange: (devices: FoundDevice[]) => void): () => void {
  let stopped = false;
  const seen = new Map<string, FoundDevice>();
  const report = () => {
    if (!stopped) onChange(mergeDevices([...seen.values()]));
  };
  const add = (key: string, device: FoundDevice | null) => {
    if (!device || stopped) return;
    seen.set(key, device);
    report();
  };

  // Announcements, one listener per service type.
  const listeners = Zeroconf
    ? MDNS_TYPES.map((type) => {
        const zeroconf = new Zeroconf();
        const read = () => {
          for (const [key, device] of seen) if (key.startsWith(`mdns:${type}:`)) seen.delete(key);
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
        zeroconf.scan({ type, protocol: "tcp" });
        return zeroconf;
      })
    : [];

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
  const timers: ReturnType<typeof setTimeout>[] = [];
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
          const request = new XMLHttpRequest();
          request.open("GET", location);
          request.timeout = DESCRIBE_LIMIT;
          request.onload = () => {
            // A description is a small XML file; anything huge is not read into memory whole.
            if (request.responseText.length <= 256 * 1024) add(key, describeDevice(card, request.responseText));
          };
          request.onerror = () => {};
          request.ontimeout = () => {};
          request.send();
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

  // A TV that announces nothing still answers on its remote port.
  const search = async () => {
    if (!stopped && Network && canConnect && ![...seen.values()].some((device) => device.capability === "full")) {
      const own = await Network.getIpAddressAsync().catch(() => "");
      const open = await sweep(neighbours(own), answers, () => stopped);
      for (const host of open) {
        add(`sweep:${host}`, {
          host,
          name: "شاشة",
          kind: "tv",
          capability: "full",
          detail: "شاشة · تجيب على منفذ الريموت",
        });
      }
    }
    if (!stopped) timers.push(setTimeout(search, SWEEP_PAUSE));
  };
  timers.push(setTimeout(search, ANNOUNCE_LIMIT));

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
