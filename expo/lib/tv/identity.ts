import { sha256 } from "@noble/hashes/sha2.js";

/**
 * This phone's certificate, which the TV remembers after pairing.
 *
 * Built here with BigInt because React Native has no certificate API. `random` must be a cryptographic source.
 */
export type Identity = {
  /** RSAPrivateKey (PKCS#1) in base64. */
  key: string;
  /** Self-signed X.509 certificate in base64. */
  cert: string;
};

export type RandomBytes = (count: number) => Uint8Array;

export const EXPONENT = 65537n;
/** The iPhone keychain finds the certificate by this label, so it matches the certificate's own name. */
export const COMMON_NAME = "mediastar-remote";

const SMALL_PRIMES = (() => {
  const primes: number[] = [];
  for (let n = 3; n < 2000; n += 2) if (primes.every((p) => n % p !== 0)) primes.push(n);
  return primes;
})();

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const even = hex.length % 2 ? `0${hex}` : hex;
  return Uint8Array.from({ length: even.length / 2 }, (_, i) => Number.parseInt(even.slice(i * 2, i * 2 + 2), 16));
}

const toBigInt = (bytes: Uint8Array) => BigInt(`0x${bytesToHex(bytes)}`);

/**
 * `base ** exponent % modulus` for an odd modulus, by Montgomery's method.
 *
 * On a phone (Hermes) a BigInt remainder costs some 70 times a multiplication, and this needs none in its loop.
 */
function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  const bits = BigInt(modulus.toString(16).length * 4);
  const mask = (1n << bits) - 1n;
  // -1 / modulus mod 2**bits: each step doubles the correct low bits.
  let inverse = 1n;
  for (let known = 1n; known < bits; known *= 2n) inverse = (inverse * (2n - modulus * inverse)) & mask;
  inverse = (mask + 1n - inverse) & mask;
  const reduce = (value: bigint) => {
    const out = (value + (((value & mask) * inverse) & mask) * modulus) >> bits;
    return out >= modulus ? out - modulus : out;
  };

  const one = (1n << bits) % modulus;
  // Four bits at a time: a quarter of the multiplications of the plain method.
  const table = [one, ((base % modulus) << bits) % modulus];
  for (let i = 2; i < 16; i++) table.push(reduce(table[i - 1] * table[1]));
  let result = one;
  for (const digit of exponent.toString(16)) {
    for (let i = 0; i < 4; i++) result = reduce(result * result);
    const nibble = Number.parseInt(digit, 16);
    if (nibble) result = reduce(result * table[nibble]);
  }
  return reduce(result);
}

function modInverse(value: bigint, modulus: bigint): bigint {
  let [r0, r1, t0, t1] = [modulus, value % modulus, 0n, 1n];
  while (r1) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return t0 < 0n ? t0 + modulus : t0;
}

function isProbablePrime(n: bigint, random: RandomBytes): boolean {
  let odd = n - 1n;
  let twos = 0;
  while (!(odd & 1n)) {
    odd >>= 1n;
    twos++;
  }
  for (let round = 0; round < 5; round++) {
    const base = 2n + toBigInt(random(16));
    let x = modPow(base, odd, n);
    if (x === 1n || x === n - 1n) continue;
    let composite = true;
    for (let i = 1; i < twos && composite; i++) {
      x = (x * x) % n;
      if (x === n - 1n) composite = false;
    }
    if (composite) return false;
  }
  return true;
}

const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A 1024-bit prime. Yields between tests so the screen keeps responding. */
async function prime(random: RandomBytes): Promise<bigint> {
  for (;;) {
    const bytes = random(128);
    // The two top bits keep the product of two primes at a full 2048 bits.
    bytes[0] |= 0xc0;
    bytes[127] |= 1;
    const start = toBigInt(bytes);
    const remainders = SMALL_PRIMES.map((p) => Number(start % BigInt(p)));
    for (let offset = 0; offset < 4096; offset += 2) {
      if (SMALL_PRIMES.some((p, i) => (remainders[i] + offset) % p === 0)) continue;
      const candidate = start + BigInt(offset);
      if ((candidate - 1n) % EXPONENT === 0n) continue;
      await breathe();
      if (isProbablePrime(candidate, random)) return candidate;
    }
  }
}

// DER, only the shapes a key and a certificate need.
function der(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const length = size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 255];
  const out = new Uint8Array(1 + length.length + size);
  out.set([tag, ...length]);
  let at = 1 + length.length;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const sequence = (...parts: Uint8Array[]) => der(0x30, ...parts);
const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

function integer(value: bigint): Uint8Array {
  const bytes = hexToBytes(value.toString(16));
  return bytes[0] & 0x80 ? der(0x02, Uint8Array.of(0), bytes) : der(0x02, bytes);
}

const RSA_ENCRYPTION = sequence(hexToBytes("06092a864886f70d010101"), hexToBytes("0500"));
const SHA256_WITH_RSA = sequence(hexToBytes("06092a864886f70d01010b"), hexToBytes("0500"));
const SHA256_DIGEST_INFO = hexToBytes("3031300d060960864801650304020105000420");
const bitString = (bytes: Uint8Array) => der(0x03, Uint8Array.of(0), bytes);

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[chunk >> 18] + ALPHABET[(chunk >> 12) & 63];
    out += i + 1 < bytes.length ? ALPHABET[(chunk >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? ALPHABET[chunk & 63] : "=";
  }
  return out;
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (const char of clean) {
    buffer = ((buffer << 6) | ALPHABET.indexOf(char)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (buffer >> bits) & 255;
    }
  }
  return out;
}

export async function createIdentity(random: RandomBytes): Promise<Identity> {
  const p = await prime(random);
  let q = await prime(random);
  while (q === p) q = await prime(random);
  const n = p * q;
  const d = modInverse(EXPONENT, (p - 1n) * (q - 1n));
  const dp = d % (p - 1n);
  const dq = d % (q - 1n);
  const qInv = modInverse(q, p);

  const name = sequence(der(0x31, sequence(hexToBytes("0603550403"), der(0x0c, ascii(COMMON_NAME)))));
  const serial = random(16);
  // Fixed dates: a TV whose clock is wrong still accepts the certificate.
  const validity = sequence(der(0x17, ascii("240101000000Z")), der(0x17, ascii("491231235959Z")));
  const body = sequence(
    der(0xa0, integer(2n)),
    integer(toBigInt(serial) | 1n),
    SHA256_WITH_RSA,
    name,
    validity,
    name,
    sequence(RSA_ENCRYPTION, bitString(sequence(integer(n), integer(EXPONENT)))),
  );

  const digest = `${bytesToHex(SHA256_DIGEST_INFO)}${bytesToHex(sha256(body))}`;
  const padded = BigInt(`0x0001${"ff".repeat(256 - 3 - digest.length / 2)}00${digest}`);
  // Two half-size powers instead of one full-size one.
  const mp = modPow(padded % p, dp, p);
  const mq = modPow(padded % q, dq, q);
  const signature = mq + ((((mp - mq) % p) + p) * qInv % p) * q;

  const certificate = sequence(body, SHA256_WITH_RSA, bitString(hexToBytes(signature.toString(16).padStart(512, "0"))));
  const key = sequence(...[0n, n, EXPONENT, d, p, q, dp, dq, qInv].map(integer));
  return { key: toBase64(key), cert: toBase64(certificate) };
}

function pem(label: string, base64: string): string {
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export const certificatePem = (identity: Identity) => pem("CERTIFICATE", identity.cert);

/** The socket library reads PKCS#1 on iPhone; its PKCS#8 path there refuses most key lengths. */
export const keyPemForApple = (identity: Identity) => pem("RSA PRIVATE KEY", identity.key);

/** Android reads only PKCS#8. */
export const keyPemForAndroid = (identity: Identity) =>
  pem("PRIVATE KEY", toBase64(sequence(integer(0n), RSA_ENCRYPTION, der(0x04, fromBase64(identity.key)))));

/** The public modulus in hex, read from the key. */
export function modulusOf(identity: Identity): string {
  const key = fromBase64(identity.key);
  // SEQUENCE(4 bytes) INTEGER 0 (3 bytes) INTEGER n: tag, 0x82, two length bytes.
  const length = (key[9] << 8) | key[10];
  return normalizeHex(bytesToHex(key.slice(11, 11 + length)));
}

/** One spelling for a hex number, whatever case or leading zeros the platform gave it. */
export const normalizeHex = (hex: string) => hex.replace(/^0x/i, "").replace(/^0+/, "").toUpperCase();
