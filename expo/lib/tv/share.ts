// File sharing over the paired companion line: pure helpers, no sockets, no filesystem.
// The phone sends a paired screen files (APK, photos, videos, anything) directly on the
// home network — no cloud, no account. Inspiration: the send/receive shape of TV file
// apps; the transport here is our own pairing line, so no new code or device choice.

/** Raw bytes per chunk; base64 on the wire is a third larger, still one JSON line. */
export const CHUNK_BYTES = 96 * 1024;
/** A single file ceiling the screen accepts; bigger is refused honestly, not truncated. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_VALUE = new Map([...B64].map((char, index) => [char, index]));

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const a = bytes[at];
    const b = bytes[at + 1];
    const c = bytes[at + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : B64[c & 63];
  }
  return out;
}

export function fromBase64(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - padding);
  let at = 0;
  for (let i = 0; i < text.length; i += 4) {
    const values = [0, 1, 2, 3].map((j) => B64_VALUE.get(text[i + j]) ?? 0);
    const triple = (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
    if (at < out.length) out[at++] = (triple >> 16) & 255;
    if (at < out.length) out[at++] = (triple >> 8) & 255;
    if (at < out.length) out[at++] = triple & 255;
  }
  return out;
}

/** A name safe to save on the screen: no path, no leading dots, bounded length. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f<>:"|?*]/g, "_").trim() ?? "";
  const cleaned = base.replace(/^\.+/, "").slice(0, 120);
  return cleaned || "ملف";
}

const MIME: Record<string, string> = {
  apk: "application/vnd.android.package-archive",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  mkv: "video/x-matroska",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  pdf: "application/pdf",
  zip: "application/zip",
  txt: "text/plain",
};

export function mimeFor(name: string): string {
  return MIME[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

export const isApk = (name: string) => /\.apk$/i.test(name);

/** Arabic size a person reads at a glance. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} ك.ب`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} غ.ب`;
}

export const percent = (done: number, total: number) =>
  total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 100;

/** The partial file a resumed transfer continues; its name carries the full size. */
export const partName = (name: string, size: number) => `${safeFileName(name)}.${size}.part`;

export type FileOffer = { id: string; name: string; size: number; mime: string };

export function validOffer(offer: FileOffer): boolean {
  return (
    /^[a-z0-9-]{4,40}$/i.test(offer.id) &&
    offer.name.length > 0 &&
    Number.isSafeInteger(offer.size) &&
    offer.size >= 0 &&
    offer.size <= MAX_FILE_BYTES
  );
}
