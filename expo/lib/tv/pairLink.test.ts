import { expect, test } from "bun:test";

import { pairLink, parsePairLink } from "./pairLink";

test("the QR/shared link is a tappable https page, never a dead custom scheme", () => {
  const link = pairLink({ host: "192.168.1.100", port: 17466, code: "921243" });
  expect(link).toBe("https://apps-showcase.pages.dev/pair?host=192.168.1.100&port=17466&code=921243");
  expect(parsePairLink(link)).toEqual({ host: "192.168.1.100", port: 17466, code: "921243" });
});

test("old custom-scheme links still parse; anything else is refused", () => {
  expect(parsePairLink("mediastarremote://pair?host=192.168.1.100&port=17466&code=921243")).toEqual({
    host: "192.168.1.100",
    port: 17466,
    code: "921243",
  });
  expect(parsePairLink("https://example.com/pair?host=192.168.1.100&code=921243")).toBeNull();
  expect(parsePairLink("https://apps-showcase.pages.dev/pair?host=evil&code=921243")).toBeNull();
  expect(parsePairLink("https://apps-showcase.pages.dev/pair?host=192.168.1.100&code=123")).toBeNull();
});
