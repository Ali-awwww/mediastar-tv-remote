// The companion protocol: this same app running on the screen, driven by the phone.
// Pure message handling only; `device.ts` owns the sockets and the announcement.
//
// Honest limits: the screen side is an ordinary app. It shows every key it receives and
// acts inside itself (moving its own focus, opening links). It cannot change the device
// volume, press Home/Back for other apps, or power the panel — no library here can, and
// no accessibility service is shipped. The labels below say exactly that.

import { Key, type KeyName } from "./session";
import { CHUNK_BYTES, fromBase64, safeFileName, validOffer } from "./share";

/** Port the screen side listens on; announced in its mDNS record. */
export const COMPANION_PORT = 17466;

export type CompanionMessage =
  | { t: "pair"; code: string; name: string }
  | { t: "hello"; token: string; name: string }
  | { t: "key"; key: KeyName }
  | { t: "open"; url: string }
  | { t: "text"; text: string }
  | { t: "ping" }
  | { t: "paired"; token: string; name: string }
  | { t: "ok"; name: string }
  | { t: "error"; reason: "wrong-code" | "unpaired" }
  | { t: "pong" }
  // File sharing from a paired phone: offer, chunks the screen confirms one by one,
  // then saved. The ack offset is where a resumed transfer continues.
  | { t: "file-offer"; id: string; name: string; size: number; mime: string }
  | { t: "file-chunk"; id: string; offset: number; data: string }
  | { t: "file-done"; id: string }
  | { t: "file-ack"; id: string; received: number }
  | { t: "file-saved"; id: string; name: string }
  | { t: "file-error"; id: string; reason: string };

export const encodeMessage = (message: CompanionMessage) => `${JSON.stringify(message)}\n`;

const isKey = (value: unknown): value is KeyName => typeof value === "string" && value in Key;
const text = (value: unknown, limit: number) => (typeof value === "string" ? value.slice(0, limit) : "");

/** One line from the wire as a message, or null for anything malformed or oversized. */
export function parseMessage(line: string): CompanionMessage | null {
  if (!line || line.length > 200_000) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (raw.t) {
    case "pair":
      return /^\d{6}$/.test(text(raw.code, 6)) ? { t: "pair", code: text(raw.code, 6), name: text(raw.name, 60) } : null;
    case "hello":
      return text(raw.token, 128) ? { t: "hello", token: text(raw.token, 128), name: text(raw.name, 60) } : null;
    case "key":
      return isKey(raw.key) ? { t: "key", key: raw.key } : null;
    case "open":
      return allowedOpenUrl(text(raw.url, 500)) ? { t: "open", url: text(raw.url, 500) } : null;
    case "text":
      return { t: "text", text: text(raw.text, 500) };
    case "ping":
      return { t: "ping" };
    case "paired":
      return text(raw.token, 128) ? { t: "paired", token: text(raw.token, 128), name: text(raw.name, 60) } : null;
    case "ok":
      return { t: "ok", name: text(raw.name, 60) };
    case "error":
      return raw.reason === "wrong-code" || raw.reason === "unpaired" ? { t: "error", reason: raw.reason } : null;
    case "pong":
      return { t: "pong" };
    case "file-offer": {
      const offer = {
        t: "file-offer" as const,
        id: text(raw.id, 40),
        name: safeFileName(text(raw.name, 200)),
        size: typeof raw.size === "number" ? raw.size : -1,
        mime: text(raw.mime, 100) || "application/octet-stream",
      };
      return validOffer(offer) ? offer : null;
    }
    case "file-chunk": {
      const data = typeof raw.data === "string" ? raw.data : "";
      const bytes = data ? fromBase64(data) : null;
      return text(raw.id, 40) &&
        typeof raw.offset === "number" &&
        Number.isSafeInteger(raw.offset) &&
        raw.offset >= 0 &&
        bytes &&
        bytes.length > 0 &&
        bytes.length <= CHUNK_BYTES
        ? { t: "file-chunk", id: text(raw.id, 40), offset: raw.offset, data }
        : null;
    }
    case "file-done":
      return text(raw.id, 40) ? { t: "file-done", id: text(raw.id, 40) } : null;
    case "file-ack":
      return text(raw.id, 40) && typeof raw.received === "number" && raw.received >= 0
        ? { t: "file-ack", id: text(raw.id, 40), received: raw.received }
        : null;
    case "file-saved":
      return text(raw.id, 40)
        ? { t: "file-saved", id: text(raw.id, 40), name: safeFileName(text(raw.name, 200)) }
        : null;
    case "file-error":
      return { t: "file-error", id: text(raw.id, 40), reason: text(raw.reason, 200) };
    default:
      return null;
  }
}

/** Splits a byte stream into newline messages; a peer flooding past the cap is cut off. */
export function createLineReader(onMessage: (message: CompanionMessage) => void) {
  let buffer = "";
  return (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 400_000) buffer = "";
    let at = buffer.indexOf("\n");
    while (at >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      const message = parseMessage(line.trim());
      if (message) onMessage(message);
      at = buffer.indexOf("\n");
    }
  };
}

/** Six digits for the screen to show, from random bytes. */
export function codeFromBytes(bytes: Uint8Array): string {
  const value = ((bytes[0] ?? 0) << 16) | ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0);
  return String(value % 1_000_000).padStart(6, "0");
}

/** The remembered secret a paired phone presents instead of the code. */
export const tokenFromBytes = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Only ordinary web links may be opened on the screen; nothing local, nothing executable. */
export function allowedOpenUrl(url: string): boolean {
  return /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(url);
}

/** What the screen shows for each key, and whether it can truly act on it. */
export const KEY_LABEL: Record<KeyName, string> = {
  home: "الرئيسية",
  back: "رجوع",
  up: "أعلى",
  down: "أسفل",
  left: "يسار",
  right: "يمين",
  ok: "موافق",
  volumeUp: "رفع الصوت",
  volumeDown: "خفض الصوت",
  power: "تشغيل وإطفاء",
  enter: "إدخال",
  erase: "حذف",
  menu: "القائمة",
  playPause: "تشغيل وإيقاف مؤقت",
  rewind: "ترجيع",
  forward: "تقديم",
  mute: "كتم الصوت",
  channelUp: "القناة التالية",
  channelDown: "القناة السابقة",
};

/** Keys the screen side acts on inside itself; the rest are shown, not faked. */
export const ACTED_KEYS: ReadonlySet<KeyName> = new Set(["up", "down", "left", "right", "ok", "enter", "back"]);
