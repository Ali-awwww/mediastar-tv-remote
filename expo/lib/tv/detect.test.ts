import { expect, test } from "bun:test";

import { detectMode } from "./detect";

test("a TV by uiMode is the screen, whatever its name or size", () => {
  expect(detectMode({ isTV: true, os: "android", model: "X6882", width: 360, height: 800 })).toBe("screen");
});

test("a large landscape panel with a TV model is the screen even on plain Android", () => {
  expect(detectMode({ os: "android", brand: "MAXHUB", model: "TV-XI0", width: 1920, height: 1080 })).toBe("screen");
  expect(detectMode({ os: "android", manufacturer: "MediaStar", model: "MS-55", width: 1280, height: 720 })).toBe("screen");
});

test("phones stay phones: portrait, small, or no TV name", () => {
  expect(detectMode({ os: "android", brand: "Infinix", model: "HOT 50 X6882", width: 360, height: 800 })).toBe("phone");
  expect(detectMode({ os: "android", brand: "Infinix", model: "HOT 50", width: 800, height: 360 })).toBe("phone");
  expect(detectMode({ os: "ios", model: "iPhone", width: 393, height: 852 })).toBe("phone");
  expect(detectMode({})).toBe("phone");
});
