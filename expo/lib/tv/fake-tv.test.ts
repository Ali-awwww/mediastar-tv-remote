import { expect, test } from "bun:test";
import { randomBytes, X509Certificate } from "node:crypto";
import tls from "node:tls";

import { createController, type Deps, type Tv } from "./controller";
import { certificatePem, createIdentity, keyPemForAndroid, modulusOf } from "./identity";
import { cleanCode, parseAddress } from "./input";
import { autoChoice, companionCandidates, mergeFound, neighbours, sweep } from "./nearby";
import { type Connect, PAIRING_PORT, secretFor, TvError } from "./session";
import { block, concat, createReader, decode, type Fields, frame, getInt, getMessage, getText, int, text } from "./wire";

const random = (count: number) => new Uint8Array(randomBytes(count));
const [phone, tvIdentity, stranger] = await Promise.all([random, random, random].map(createIdentity));
const pemOf = (identity: typeof phone) => ({ cert: certificatePem(identity), key: keyPemForAndroid(identity) });

const peerModulus = (socket: tls.TLSSocket) => {
  const jwk = new X509Certificate(socket.getPeerCertificate(true).raw).publicKey.export({ format: "jwk" });
  return Buffer.from(jwk.n as string, "base64url").toString("hex");
};

/** A stand-in for the TV: real TLS on this computer, answering as Android TV Remote Service v2 does. */
async function startTv(identity = tvIdentity) {
  const received: Fields[] = [];
  const trusted = new Set<string>();
  const sockets = new Set<tls.TLSSocket>();
  let code = "";
  let waiters: (() => void)[] = [];

  const listen = (onMessage: (message: Fields, socket: tls.TLSSocket) => void, onOpen?: (socket: tls.TLSSocket) => void) =>
    new Promise<tls.Server>((resolve) => {
      const server = tls.createServer({ ...pemOf(identity), requestCert: true, rejectUnauthorized: false }, (socket) => {
        const read = createReader();
        sockets.add(socket);
        socket.on("error", () => {});
        socket.on("data", (bytes) => read(new Uint8Array(bytes)).forEach((message) => onMessage(message, socket)));
        onOpen?.(socket);
      });
      server.listen(0, "127.0.0.1", () => resolve(server));
    });

  const answer = (...parts: Uint8Array[]) => frame(int(1, 2), int(2, 200), ...parts);
  const pairing = await listen((message, socket) => {
    if (message.has(10)) socket.write(answer(block(11, text(1, "tv"))));
    else if (message.has(20)) socket.write(answer(block(20, block(2, int(1, 3), int(2, 6)))));
    else if (message.has(30)) {
      const tail = "A1B2";
      for (let first = 0; first < 256; first++) {
        const guess = first.toString(16).padStart(2, "0").toUpperCase() + tail;
        if (secretFor(guess, peerModulus(socket), modulusOf(identity))) code = guess;
      }
      socket.write(answer(block(31)));
    } else if (message.has(40)) {
      const expected = secretFor(code, peerModulus(socket), modulusOf(identity));
      const sent = getMessage(message, 40)?.get(1)?.[0] as Uint8Array;
      if (!expected || Buffer.compare(sent, expected)) return socket.write(frame(int(1, 2), int(2, 402)));
      trusted.add(peerModulus(socket));
      socket.write(answer(block(41)));
    }
  });
  const commands = await listen(
    (message, socket) => {
      if (message.has(1)) socket.write(frame(block(2)));
      else if (message.has(2)) {
        // Two messages in one packet, the second one split.
        const start = frame(block(40, int(1, 1)));
        const volume = frame(block(50, text(3, "x".repeat(120)), int(6, 100), int(7, 18)));
        socket.write(concat(start, volume.slice(0, 9)));
        setTimeout(() => socket.write(volume.slice(9)), 5);
      } else {
        received.push(message);
        waiters.forEach((wake) => wake());
        waiters = [];
      }
    },
    (socket) => {
      if (trusted.has(peerModulus(socket))) socket.write(frame(block(1, int(1, 623), block(2, text(1, "MS")))));
      else socket.destroy();
    },
  );
  const port = (server: tls.Server) => (server.address() as { port: number }).port;

  const connect: Connect = (target, events) =>
    new Promise((resolve, reject) => {
      const to = target.port === PAIRING_PORT ? pairing : commands;
      if (target.host !== "tv") return reject(new TvError("unreachable"));
      const socket = tls.connect(
        { ...pemOf(target.identity), host: "127.0.0.1", port: port(to), rejectUnauthorized: false },
        () =>
          resolve({
            write: (bytes) => void socket.write(bytes),
            close: () => void socket.destroy(),
            peerModulus: async () => peerModulus(socket),
          }),
      );
      socket.on("data", (bytes) => events.onData(new Uint8Array(bytes)));
      socket.on("error", () => {});
      socket.on("close", events.onClose);
    });

  return {
    connect,
    received,
    code: () => code,
    trust: (modulus: string) => trusted.add(modulus.toLowerCase()),
    drop: () => sockets.forEach((socket) => socket.destroy()),
    async next(count: number) {
      while (received.length < count) await new Promise<void>((resolve) => waiters.push(resolve));
      return received;
    },
    say: (...parts: Uint8Array[]) => sockets.forEach((socket) => !socket.destroyed && socket.write(frame(...parts))),
    stop() {
      sockets.forEach((socket) => socket.destroy());
      pairing.close();
      commands.close();
    },
  };
}

function controllerFor(tv: { connect: Connect }, saved: Tv | null, extra: Partial<Deps> = {}) {
  const store = { tv: saved };
  const controller = createController({
    connect: tv.connect,
    identity: async () => phone,
    load: async () => store.tv,
    save: async (next) => void (store.tv = next),
    locate: async () => [],
    phoneName: "هاتف",
    retryDelays: [5],
    ...extra,
  });
  const until = (link: string) =>
    new Promise<void>((resolve) => {
      const check = () => controller.get().link === link && resolve();
      controller.subscribe(check);
      check();
    });
  return { controller, store, until };
}

test("pairs with the code on the TV, connects, and reports what the TV says", async () => {
  const tv = await startTv();
  const { controller, store, until } = controllerFor(tv, null);
  controller.setActive(true);
  const pairing = await controller.pair({ host: "tv" });

  const right = tv.code();
  const typo = (Number.parseInt(right.slice(0, 2), 16) ^ 1).toString(16).padStart(2, "0") + right.slice(2);
  await expect(pairing.finish(typo)).rejects.toMatchObject({ reason: "wrong-code" });
  const modulus = await pairing.finish(right);
  expect(modulus).toBe(modulusOf(tvIdentity));

  await controller.use({ name: "الصالة", host: "tv", modulus });
  await until("connected");
  expect(store.tv?.modulus).toBe(modulusOf(tvIdentity));
  while (!controller.get().volume) await Bun.sleep(2);
  expect(controller.get()).toMatchObject({ on: true, volume: { level: 18, max: 100, muted: false } });
  controller.setActive(false);
  tv.stop();
});

test("sends keys, app links and Arabic text the way the TV reads them", async () => {
  const tv = await startTv();
  tv.trust(modulusOf(phone));
  const { controller, until } = controllerFor(tv, { name: "tv", host: "tv", modulus: modulusOf(tvIdentity) });
  expect(controller.press("ok")).toBe(false);
  controller.setActive(true);
  await controller.load();
  await until("connected");
  while (!controller.get().volume) await Bun.sleep(2);

  tv.say(block(20, block(1, int(1, 7), text(12, "com.google.android.youtube.tv")), block(2, int(1, 3))));
  tv.say(block(22, block(2, int(1, 4))));
  tv.say(block(8, int(1, 99)));
  while (!controller.get().typing) await Bun.sleep(2);
  expect(controller.get().app).toBe("com.google.android.youtube.tv");

  expect(controller.press("volumeUp")).toBe(true);
  controller.open("https://www.youtube.com");
  controller.type("أفلام");
  const [ping, key, link, typed] = await tv.next(4);
  expect(getInt(getMessage(ping, 9), 1)).toBe(99);
  expect([getInt(getMessage(key, 10), 1), getInt(getMessage(key, 10), 2)]).toEqual([24, 3]);
  expect(getText(getMessage(link, 90), 1)).toBe("https://www.youtube.com");
  const edit = getMessage(typed, 21);
  expect([getInt(edit, 1), getInt(edit, 2)]).toEqual([7, 4]);
  expect(getText(getMessage(getMessage(edit, 3), 2), 3)).toBe("أفلام");
  controller.setActive(false);
  tv.stop();
});

test("comes back by itself after a drop, also at a new address", async () => {
  const tv = await startTv();
  tv.trust(modulusOf(phone));
  const { controller, store, until } = controllerFor(
    tv,
    { name: "tv", host: "old", service: "MS", modulus: modulusOf(tvIdentity) },
    { locate: async (service) => (service === "MS" ? [{ host: "tv", service }] : []) },
  );
  controller.setActive(true);
  await controller.load();
  await until("connected");
  expect(store.tv?.host).toBe("tv");
  tv.drop();
  await until("connecting");
  await until("connected");
  expect(controller.press("home")).toBe(true);
  controller.setActive(false);
  tv.stop();
});

test("asks to pair again when the TV forgot this phone", async () => {
  const tv = await startTv();
  const { controller, until } = controllerFor(tv, { name: "tv", host: "tv" });
  controller.setActive(true);
  await controller.load();
  await until("unpaired");
  tv.stop();
});

test("sends nothing to a device posing as the paired TV", async () => {
  const impostor = await startTv(stranger);
  impostor.trust(modulusOf(phone));
  const { controller, until } = controllerFor(impostor, { name: "tv", host: "tv", modulus: modulusOf(tvIdentity) });
  controller.setActive(true);
  await controller.load();
  await until("unpaired");
  expect(controller.press("ok")).toBe(false);
  expect(impostor.received).toEqual([]);
  impostor.stop();
});

test("reads messages longer than 127 bytes and unknown fields", () => {
  const long = "x".repeat(300);
  const [message] = createReader()(frame(text(99, long), int(1, 300)));
  expect(getText(message, 99)).toBe(long);
  expect(getInt(message, 1)).toBe(300);
  expect(decode(new Uint8Array([8, 128])).size).toBe(0);
});

test("accepts addresses and codes typed on an Arabic keyboard", () => {
  expect(parseAddress("١٩٢٫١٦٨٫١٫٥")).toBe("192.168.1.5");
  expect(parseAddress(" 192.168.1.5 ")).toBe("192.168.1.5");
  expect(parseAddress("192.168.1.500")).toBeNull();
  expect(cleanCode("٤f 2a-9b")).toBe("4F2A9B");
});

test("asks for the code by itself only for a single TV, and never again after a cancel or a removal", async () => {
  const tv = await startTv();
  const { controller } = controllerFor(tv, null);
  await controller.load();
  const one = [{ host: "tv", service: "MS" }];
  expect(autoChoice(controller.get().auto, [])).toBeNull();
  expect(autoChoice(controller.get().auto, [...one, { host: "other" }])).toBeNull();
  expect(autoChoice(controller.get().auto, one)).toEqual(one[0]);

  (await controller.pair({ host: "tv" })).cancel();
  expect(autoChoice(controller.get().auto, one)).toBeNull();
  tv.stop();

  const removed = controllerFor(tv, { name: "tv", host: "tv" }).controller;
  await removed.load();
  await removed.forget();
  expect(autoChoice(removed.get().auto, one)).toBeNull();
});

test("finds a TV whose address was typed by hand after it moved, passing by another TV", async () => {
  const tv = await startTv();
  const other = await startTv(stranger);
  tv.trust(modulusOf(phone));
  other.trust(modulusOf(phone));
  let looks = 0;
  const { controller, store, until } = controllerFor(
    {
      connect: (target, events) =>
        target.host === "other" ? other.connect({ ...target, host: "tv" }, events) : tv.connect(target, events),
    },
    { name: "tv", host: "old", modulus: modulusOf(tvIdentity) },
    // The TV is still off at the first look.
    { locate: async () => (++looks < 2 ? [{ host: "other" }] : [{ host: "other" }, { host: "tv", service: "MS" }]) },
  );
  controller.setActive(true);
  await controller.load();
  await until("connected");
  expect(looks).toBe(2);
  expect(store.tv).toMatchObject({ host: "tv", service: "MS", modulus: modulusOf(tvIdentity) });
  expect(other.received).toEqual([]);
  controller.setActive(false);
  tv.stop();
  other.stop();
});

test("follows the TV when another device took its address", async () => {
  const tv = await startTv();
  const other = await startTv(stranger);
  tv.trust(modulusOf(phone));
  other.trust(modulusOf(phone));
  const { controller, store, until } = controllerFor(
    { connect: (target, events) => (target.host === "old" ? other : tv).connect({ ...target, host: "tv" }, events) },
    { name: "tv", host: "old", modulus: modulusOf(tvIdentity) },
    { locate: async () => [{ host: "new" }] },
  );
  controller.setActive(true);
  await controller.load();
  await until("connected");
  expect(store.tv?.host).toBe("new");
  expect(other.received).toEqual([]);
  controller.setActive(false);
  tv.stop();
  other.stop();
});

test("a saved TV without its key pairs again instead of trusting the first answer", async () => {
  const other = await startTv(stranger);
  other.trust(modulusOf(phone));
  const { controller, store, until } = controllerFor(
    other,
    { name: "tv", host: "old", service: "MS" },
    { locate: async () => [{ host: "tv", service: "MS" }] },
  );
  controller.setActive(true);
  await controller.load();
  await until("unpaired");
  expect(store.tv?.host).toBe("old");
  expect(store.tv?.modulus).toBeUndefined();
  expect(other.received).toEqual([]);
  controller.setActive(false);
  other.stop();
});

test("the reader refuses frames and remainders past its cap", () => {
  const read = createReader(16);
  expect(() => read(frame(text(1, "x".repeat(64))))).toThrow();
  const partial = createReader(16);
  expect(partial(new Uint8Array([16, 1, 2, 3]))).toEqual([]);
  expect(() => partial(new Uint8Array(64).fill(0x80))).toThrow();
});

test("asks only the addresses of a private home network", async () => {
  const home = neighbours("192.168.1.7");
  expect(home).toHaveLength(253);
  expect(home).not.toContain("192.168.1.7");
  for (const own of ["", "0.0.0.0", "8.8.8.8", "172.32.0.4", "169.254.1.2"]) expect(neighbours(own)).toEqual([]);

  const open = await sweep(home, async (host) => host.endsWith(".20") || host.endsWith(".200"), () => false);
  expect(open).toEqual(["192.168.1.20", "192.168.1.200"]);
  expect(mergeFound([{ host: "192.168.1.20", service: "MS" }], open)).toEqual([
    { host: "192.168.1.20", service: "MS" },
    { host: "192.168.1.200" },
  ]);
  let asked = 0;
  await sweep(home, async () => (asked++, false), () => true);
  expect(asked).toBe(0);
});

test("the typed code searches beyond a VPN address on the phone", () => {
  // A VPN hands the phone 10.2.0.x: its own /24 holds no screen, so the common home
  // subnets must still be asked, own network first, without duplicates.
  const fromVpn = companionCandidates("10.2.0.2");
  expect(fromVpn).toContain("192.168.1.100");
  expect(fromVpn).not.toContain("10.2.0.2");
  expect(new Set(fromVpn).size).toBe(fromVpn.length);
  const home = companionCandidates("192.168.1.105");
  expect(home[0]).toBe("192.168.1.1");
  expect(home.filter((host) => host.startsWith("192.168.1."))).toHaveLength(253);
  expect(companionCandidates("")).toContain("192.168.1.100");
});
