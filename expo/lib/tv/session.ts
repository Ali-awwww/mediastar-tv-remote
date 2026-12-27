import { sha256 } from "@noble/hashes/sha2.js";

import { EXPONENT, hexToBytes, type Identity, modulusOf, normalizeHex } from "./identity";
import { block, concat, createReader, type Fields, frame, getInt, getMessage, getText, int, MAX_FRAME, text } from "./wire";

// Android TV Remote Service v2, as Google TV sets run it: pairing on one port, commands on another.
export const PAIRING_PORT = 6467;
export const REMOTE_PORT = 6466;

/** The TV pings every five seconds; after three missed pings the line is dead. */
const SILENCE_LIMIT = 16_000;
const ANSWER_LIMIT = 10_000;
/** Reading the peer certificate must not hang the connection open forever. */
const MODULUS_LIMIT = 5_000;

/** The peer modulus, or "" when it cannot be read in time. */
async function modulusWithin(socket: Socket): Promise<string> {
  return Promise.race([
    socket.peerModulus().catch(() => ""),
    new Promise<string>((resolve) => setTimeout(() => resolve(""), MODULUS_LIMIT)),
  ]);
}

export type Failure =
  /** Nothing answers at this address. */
  | "unreachable"
  /** A device answers, without the remote control service. */
  | "unsupported"
  /** The service hung up on us: this phone is not paired. */
  | "rejected"
  /** The TV's certificate is not the one we paired with. */
  | "changed"
  | "wrong-code"
  /** This version of the app cannot open network connections. */
  | "unavailable";

export class TvError extends Error {
  constructor(readonly reason: Failure) {
    super(reason);
  }
}

export type Socket = {
  write(bytes: Uint8Array): void;
  close(): void;
  /** The public modulus of the TV's certificate, in hex. */
  peerModulus(): Promise<string>;
};

export type Connect = (
  target: { host: string; port: number; identity: Identity },
  events: { onData(bytes: Uint8Array): void; onClose(): void },
) => Promise<Socket>;

export const Key = {
  home: 3,
  back: 4,
  up: 19,
  down: 20,
  left: 21,
  right: 22,
  ok: 23,
  volumeUp: 24,
  volumeDown: 25,
  power: 26,
  enter: 66,
  erase: 67,
  menu: 82,
  playPause: 85,
  rewind: 89,
  forward: 90,
  mute: 164,
  channelUp: 166,
  channelDown: 167,
} as const;
export type KeyName = keyof typeof Key;

// ---- Pairing

const OK = 200;
const BAD_SECRET = 402;
const pairingMessage = (...parts: Uint8Array[]) => frame(int(1, 2), int(2, OK), ...parts);
// Six hexadecimal characters, typed on this side.
const HEX_CODE = [int(1, 3), int(2, 6)];

export type Pairing = {
  /**
   * Resolves with the TV certificate modulus once the TV accepts the code, so the caller can
   * save it with the TV at pairing time; throws `wrong-code` when the code does not match.
   */
  finish(code: string): Promise<string>;
  cancel(): void;
};

/** What the TV expects back for a code, or null when the code cannot be the one it shows. */
export function secretFor(code: string, clientModulus: string, serverModulus: string): Uint8Array | null {
  const exponent = hexToBytes(EXPONENT.toString(16));
  const digest = sha256(
    concat(hexToBytes(clientModulus), exponent, hexToBytes(serverModulus), exponent, hexToBytes(code.slice(2))),
  );
  return digest[0] === Number.parseInt(code.slice(0, 2), 16) ? digest : null;
}

/** Asks the TV to show its code. Resolves when the code is on screen. */
export async function pair(connect: Connect, host: string, identity: Identity, phoneName: string): Promise<Pairing> {
  const read = createReader();
  let waiting: { resolve(): void; reject(error: Error): void } | null = null;
  let failed: TvError | null = null;
  let socket: Socket | undefined;

  const fail = (reason: Failure) => {
    failed ??= new TvError(reason);
    socket?.close();
    waiting?.reject(failed);
    waiting = null;
  };
  const answer = () =>
    new Promise<void>((resolve, reject) => {
      if (failed) return reject(failed);
      const timer = setTimeout(() => fail("unreachable"), ANSWER_LIMIT);
      waiting = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
  const settle = () => {
    waiting?.resolve();
    waiting = null;
  };

  const handle = (message: Fields) => {
    const status = getInt(message, 2);
    if (status !== OK) return fail(status === BAD_SECRET ? "wrong-code" : "rejected");
    if (message.has(11)) {
      socket?.write(pairingMessage(block(20, block(1, ...HEX_CODE), int(3, 1))));
    } else if (message.has(20)) {
      socket?.write(pairingMessage(block(30, block(1, ...HEX_CODE), int(2, 1))));
    } else if (message.has(31) || message.has(41)) settle();
  };

  socket = await connect(
    { host, port: PAIRING_PORT, identity },
    {
      onData: (bytes) => {
        try {
          read(bytes).forEach(handle);
        } catch {
          fail("rejected");
        }
      },
      onClose: () => fail("rejected"),
    },
  );
  const serverModulus = normalizeHex(await modulusWithin(socket));
  if (!serverModulus) {
    fail("rejected");
    throw new TvError("rejected");
  }
  const codeShown = answer();
  if (!failed) socket.write(pairingMessage(block(10, text(1, "atvremote"), text(2, phoneName))));
  await codeShown;

  return {
    async finish(code) {
      const secret = secretFor(code, modulusOf(identity), serverModulus);
      // Caught here, the TV keeps its code on screen and the person can fix a typo.
      if (!secret) throw new TvError("wrong-code");
      const accepted = answer();
      if (!failed) socket.write(pairingMessage(block(40, block(1, secret))));
      await accepted;
      failed = new TvError("rejected");
      socket.close();
      return serverModulus;
    },
    cancel() {
      failed ??= new TvError("rejected");
      socket.close();
    },
  };
}

// ---- Commands

// Ping, keys, text, power, volume and app links; the TV answers with those it has.
const FEATURES = 1 | 2 | 4 | 32 | 64 | 512;
const SHORT_PRESS = 3;

export type TvReport =
  | { on: boolean }
  | { volume: { level: number; max: number; muted: boolean } }
  | { app: string }
  | { typing: boolean };

export type Remote = {
  press(key: KeyName): void;
  open(link: string): void;
  type(value: string): void;
  close(): void;
  /** The TV certificate this session was opened with. */
  modulus: string;
  /** Resolves when the connection ends, whoever ended it. */
  closed: Promise<void>;
};

/** Opens the command line to a paired TV. Resolves once the TV takes commands. */
export async function openRemote(
  connect: Connect,
  target: { host: string; identity: Identity; modulus?: string },
  onReport: (report: TvReport) => void,
): Promise<Remote> {
  const read = createReader();
  let features = FEATURES;
  let imeCounter = 0;
  let fieldCounter = 0;
  let socket: Socket | undefined;
  let ended = false;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let markReady = () => {};
  let markFailed = (_: Error) => {};
  let markClosed = () => {};
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    markFailed = reject;
  });
  // Awaited only after the certificate check, which may fail first.
  ready.catch(() => {});
  const closed = new Promise<void>((resolve) => {
    markClosed = resolve;
  });

  const end = (reason: Failure) => {
    if (ended) return;
    ended = true;
    clearTimeout(silence);
    socket?.close();
    markFailed(new TvError(reason));
    markClosed();
  };
  const listen = () => {
    clearTimeout(silence);
    if (!ended) silence = setTimeout(() => end("unreachable"), SILENCE_LIMIT);
  };
  const send = (...parts: Uint8Array[]) => {
    if (!ended) socket?.write(frame(...parts));
  };

  const handle = (message: Fields) => {
    if (message.has(1)) {
      features = FEATURES & getInt(getMessage(message, 1), 1);
      send(block(1, int(1, features), block(2, int(3, 1), text(4, "1"), text(5, "atvremote"), text(6, "1.0.0"))));
    } else if (message.has(2)) {
      send(block(2, int(1, features)));
    } else if (message.has(8)) {
      send(block(9, int(1, getInt(getMessage(message, 8), 1))));
    } else if (message.has(20)) {
      const inject = getMessage(message, 20);
      const app = getMessage(inject, 1);
      imeCounter = getInt(app, 1);
      fieldCounter = getInt(getMessage(inject, 2), 1);
      onReport({ app: getText(app, 12) });
      onReport({ typing: false });
    } else if (message.has(21)) {
      const edit = getMessage(message, 21);
      imeCounter ||= getInt(edit, 1);
      fieldCounter ||= getInt(edit, 2);
    } else if (message.has(22)) {
      fieldCounter = getInt(getMessage(getMessage(message, 22), 2), 1) || fieldCounter;
      onReport({ typing: true });
    } else if (message.has(40)) {
      onReport({ on: getInt(getMessage(message, 40), 1) === 1 });
      markReady();
    } else if (message.has(50)) {
      const volume = getMessage(message, 50);
      onReport({ volume: { level: getInt(volume, 7), max: getInt(volume, 6), muted: getInt(volume, 8) === 1 } });
    }
  };

  // No saved key, no session: a record from before the key was saved at pairing must pair
  // again instead of trusting whichever device answers first.
  if (!target.modulus) throw new TvError("changed");

  // Nothing is answered before the TV has proved to be the paired one. Bytes arriving before
  // that proof are queued up to a cap and do not reset the silence timer: only the paired TV
  // keeps the line alive.
  let trusted = false;
  let queued = 0;
  const waiting: Uint8Array[] = [];
  const deliver = (bytes: Uint8Array) => {
    try {
      read(bytes).forEach(handle);
    } catch {
      end("rejected");
    }
  };
  socket = await connect(
    { host: target.host, port: REMOTE_PORT, identity: target.identity },
    {
      onData: (bytes) => {
        if (ended) return;
        if (!trusted) {
          queued += bytes.length;
          if (queued > MAX_FRAME) return end("rejected");
          waiting.push(bytes);
          return;
        }
        listen();
        deliver(bytes);
      },
      onClose: () => end("rejected"),
    },
  );
  // Bounds the wait for the certificate proof and the first report together.
  listen();
  const modulus = normalizeHex(await modulusWithin(socket));
  if (!modulus || target.modulus !== modulus) {
    end("changed");
    throw new TvError("changed");
  }
  trusted = true;
  listen();
  for (const bytes of waiting.splice(0)) deliver(bytes);
  await ready;

  return {
    press: (key) => send(block(10, int(1, Key[key]), int(2, SHORT_PRESS))),
    open: (link) => send(block(90, text(1, link))),
    type: (value) => {
      const edit = block(3, int(1, 1), block(2, int(1, value.length), int(2, value.length), text(3, value)));
      send(block(21, int(1, imeCounter), int(2, fieldCounter), edit));
    },
    close: () => end("unreachable"),
    modulus,
    closed,
  };
}
