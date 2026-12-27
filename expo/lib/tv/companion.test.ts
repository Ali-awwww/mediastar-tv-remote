import { expect, test } from "bun:test";

import {
  ACTED_KEYS,
  allowedOpenUrl,
  codeFromBytes,
  createLineReader,
  encodeMessage,
  parseMessage,
  tokenFromBytes,
} from "./companion";

test("companion messages round-trip and malformed ones are refused", () => {
  expect(parseMessage(encodeMessage({ t: "pair", code: "123456", name: "Phone" }).trim())).toEqual({
    t: "pair",
    code: "123456",
    name: "Phone",
  });
  expect(parseMessage('{"t":"key","key":"volumeUp"}')).toEqual({ t: "key", key: "volumeUp" });
  expect(parseMessage('{"t":"key","key":"launchMissiles"}')).toBeNull();
  expect(parseMessage('{"t":"pair","code":"12"}')).toBeNull();
  expect(parseMessage('{"t":"open","url":"file:///etc/passwd"}')).toBeNull();
  expect(parseMessage("not json")).toBeNull();
  expect(parseMessage("x".repeat(5000))).toBeNull();
});

test("the line reader splits chunks and drops garbage", () => {
  const seen: string[] = [];
  const read = createLineReader((message) => seen.push(message.t));
  read('{"t":"pin');
  read('g"}\n{"t":"key","key":"ok"}\ngarbage\n{"t":"pong"}\n');
  expect(seen).toEqual(["ping", "key", "pong"]);
});

test("codes are six digits and tokens are hex", () => {
  expect(codeFromBytes(new Uint8Array([0, 0, 42]))).toBe("000042");
  expect(codeFromBytes(new Uint8Array([255, 255, 255]))).toMatch(/^\d{6}$/);
  expect(tokenFromBytes(new Uint8Array([0, 15, 255]))).toBe("000fff");
});

test("only web links open on the screen, and acted keys stay honest", () => {
  expect(allowedOpenUrl("https://www.youtube.com")).toBe(true);
  expect(allowedOpenUrl("http://192.168.1.1/admin")).toBe(false);
  expect(allowedOpenUrl("intent://scan")).toBe(false);
  // Volume/power/home are shown on the screen, never claimed as performed.
  expect(ACTED_KEYS.has("volumeUp")).toBe(false);
  expect(ACTED_KEYS.has("power")).toBe(false);
  expect(ACTED_KEYS.has("ok")).toBe(true);
});
