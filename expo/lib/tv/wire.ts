// The TV speaks length-prefixed Protocol Buffers. These are the few pieces of that format its messages use.

type Value = number | Uint8Array;
export type Fields = Map<number, Value[]>;

export function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  while (rest > 127) {
    out.push((rest % 128) | 128);
    rest = Math.floor(rest / 128);
  }
  out.push(rest);
  return out;
}

export function concat(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function utf8(text: string): Uint8Array {
  const escaped = encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  return Uint8Array.from(escaped, (char) => char.charCodeAt(0));
}

function fromUtf8(bytes: Uint8Array): string {
  let escaped = "";
  for (const byte of bytes) escaped += `%${byte.toString(16).padStart(2, "0")}`;
  try {
    return decodeURIComponent(escaped);
  } catch {
    return "";
  }
}

export const int = (field: number, value: number) => concat(varint(field * 8), varint(value));

/** A field holding bytes, or a nested message when given its encoded fields. */
export function block(field: number, ...parts: Uint8Array[]): Uint8Array {
  const body = concat(...parts);
  return concat(varint(field * 8 + 2), varint(body.length), body);
}

export const text = (field: number, value: string) => block(field, utf8(value));

/** A whole message as it travels: its length, then its fields. */
export function frame(...parts: Uint8Array[]): Uint8Array {
  const body = concat(...parts);
  return concat(varint(body.length), body);
}

/** Reads one varint; `next` is -1 when the bytes stop in its middle. */
function readVarint(bytes: Uint8Array, start: number): { value: number; next: number } {
  let value = 0;
  let scale = 1;
  for (let at = start; at < bytes.length; at++) {
    value += (bytes[at] & 127) * scale;
    if (bytes[at] < 128) return { value, next: at + 1 };
    scale *= 128;
  }
  return { value: 0, next: -1 };
}

export function decode(bytes: Uint8Array): Fields {
  const fields: Fields = new Map();
  let at = 0;
  while (at < bytes.length) {
    const tag = readVarint(bytes, at);
    if (tag.next < 0) break;
    const field = Math.floor(tag.value / 8);
    const kind = tag.value % 8;
    let value: Value;
    if (kind === 0) {
      const number = readVarint(bytes, tag.next);
      if (number.next < 0) break;
      value = number.value;
      at = number.next;
    } else if (kind === 2) {
      const size = readVarint(bytes, tag.next);
      if (size.next < 0) break;
      value = bytes.slice(size.next, size.next + size.value);
      at = size.next + size.value;
    } else if (kind === 1 || kind === 5) {
      // Fixed-size numbers: none of the fields read here uses them.
      at = tag.next + (kind === 1 ? 8 : 4);
      continue;
    } else break;
    fields.set(field, [...(fields.get(field) ?? []), value]);
  }
  return fields;
}

export function getInt(fields: Fields | undefined, field: number): number {
  const value = fields?.get(field)?.at(-1);
  return typeof value === "number" ? value : 0;
}

export function getText(fields: Fields | undefined, field: number): string {
  const value = fields?.get(field)?.at(-1);
  return value instanceof Uint8Array ? fromUtf8(value) : "";
}

export function getMessage(fields: Fields | undefined, field: number): Fields | undefined {
  const value = fields?.get(field)?.at(-1);
  return value instanceof Uint8Array ? decode(value) : undefined;
}

/** The largest message the TV legitimately sends; anything bigger is a hostile or broken peer. */
export const MAX_FRAME = 64 * 1024;

/**
 * Collects bytes as they arrive and hands back every complete message.
 * Throws when a frame claims more than `limit` bytes or the unfinished remainder grows past it,
 * so a device streaming garbage cannot grow memory without bound.
 */
export function createReader(limit = MAX_FRAME) {
  let pending: Uint8Array = new Uint8Array(0);
  return (chunk: Uint8Array): Fields[] => {
    pending = concat(pending, chunk);
    const messages: Fields[] = [];
    for (;;) {
      const size = readVarint(pending, 0);
      if (size.next >= 0 && size.value > limit) throw new RangeError("frame too large");
      if (size.next < 0 || pending.length < size.next + size.value) {
        if (pending.length > limit + 5) throw new RangeError("frame too large");
        return messages;
      }
      messages.push(decode(pending.slice(size.next, size.next + size.value)));
      pending = pending.slice(size.next + size.value);
    }
  };
}
