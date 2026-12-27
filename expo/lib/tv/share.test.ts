import { expect, test } from "bun:test";

import { parseMessage } from "./companion";
import {
  CHUNK_BYTES,
  formatBytes,
  fromBase64,
  isApk,
  mimeFor,
  partName,
  percent,
  safeFileName,
  toBase64,
  validOffer,
} from "./share";

test("base64 round-trips every length and refuses garbage", () => {
  for (const bytes of [
    new Uint8Array([]),
    new Uint8Array([1]),
    new Uint8Array([1, 2]),
    new Uint8Array([0, 255, 128, 64, 32]),
    new Uint8Array(CHUNK_BYTES).map((_, index) => index % 251),
  ]) {
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  }
  expect(fromBase64("!!!")).toBeNull();
  expect(fromBase64("abc")).toBeNull();
});

test("names are saved safely and types are honest", () => {
  expect(safeFileName("../../etc/passwd")).toBe("passwd");
  expect(safeFileName("..hidden.apk")).toBe("hidden.apk");
  expect(safeFileName("")).toBe("ملف");
  expect(mimeFor("base.apk")).toBe("application/vnd.android.package-archive");
  expect(mimeFor("photo.JPG")).toBe("image/jpeg");
  expect(mimeFor("movie.mkv")).toBe("video/x-matroska");
  expect(isApk("base.APK")).toBe(true);
  expect(partName("base.apk", 35)).toBe("base.apk.35.part");
});

test("sizes and progress read plainly", () => {
  expect(formatBytes(721 * 1024)).toBe("721 ك.ب");
  expect(formatBytes(35 * 1024 * 1024)).toBe("35.0 م.ب");
  expect(percent(721 * 1024, 35 * 1024 * 1024)).toBe(2);
  expect(percent(10, 0)).toBe(100);
});

test("offers are bounded and file messages parse strictly", () => {
  expect(validOffer({ id: "fabc1", name: "a.apk", size: 10, mime: "x" })).toBe(true);
  expect(validOffer({ id: "fabc1", name: "a.apk", size: -1, mime: "x" })).toBe(false);
  expect(
    parseMessage(JSON.stringify({ t: "file-offer", id: "fabc1", name: "../a.apk", size: 10, mime: "x" })),
  ).toEqual({ t: "file-offer", id: "fabc1", name: "a.apk", size: 10, mime: "x" });
  expect(
    parseMessage(JSON.stringify({ t: "file-chunk", id: "fabc1", offset: 0, data: toBase64(new Uint8Array([9])) })),
  ).toEqual({ t: "file-chunk", id: "fabc1", offset: 0, data: "CQ==" });
  expect(parseMessage(JSON.stringify({ t: "file-chunk", id: "fabc1", offset: -1, data: "CQ==" }))).toBeNull();
  expect(parseMessage(JSON.stringify({ t: "file-chunk", id: "fabc1", offset: 0, data: "!!" }))).toBeNull();
});
