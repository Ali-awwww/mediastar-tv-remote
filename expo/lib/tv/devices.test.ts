import { expect, test } from "bun:test";

import { COMPANION_TYPES, describeDevice, deviceFromMdns, deviceFromPort, deviceFromSsdp, isScreen, mergeDevices } from "./devices";

test("announced services become honestly-labelled devices", () => {
  expect(deviceFromMdns("androidtvremote2", { name: "MS-TV", host: "192.168.1.5" })).toMatchObject({
    kind: "tv",
    capability: "full",
    service: "MS-TV",
  });
  expect(deviceFromMdns("googlecast", { name: "Living Room", host: "192.168.1.6", txt: { md: "Chromecast" } })).toMatchObject({
    kind: "cast",
    capability: "media",
    detail: "جهاز بث · Chromecast",
  });
  expect(deviceFromMdns("ipp", { name: "HP LaserJet", host: "192.168.1.7" })).toMatchObject({
    kind: "printer",
    capability: "view",
  });
  expect(deviceFromMdns("http", { name: "Router", host: "192.168.1.1", port: 8080 })).toMatchObject({
    capability: "web",
    url: "http://192.168.1.1:8080/",
  });
  // Every enumerated type is shown; an unknown one is honestly just a device.
  expect(deviceFromMdns("unknown-type", { name: "?", host: "192.168.1.9" })).toMatchObject({
    kind: "unknown",
    capability: "view",
  });
});

test("SSDP answers are classified, and the description names them", () => {
  const renderer = deviceFromSsdp(
    [
      "HTTP/1.1 200 OK",
      "ST: urn:schemas-upnp-org:device:MediaRenderer:1",
      "LOCATION: http://192.168.1.8:49152/description.xml",
      "SERVER: Linux/4.9 UPnP/1.0",
      "",
    ].join("\r\n"),
    "192.168.1.8",
  );
  expect(renderer).toMatchObject({ kind: "tv", capability: "media", location: "http://192.168.1.8:49152/description.xml" });

  const described = describeDevice(
    renderer!,
    "<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>" +
      "<friendlyName>MediaStar &amp; TV</friendlyName><manufacturer>MediaStar</manufacturer>" +
      "<modelName>MS-9000</modelName></device></root>",
  );
  expect(described).toMatchObject({ name: "MediaStar & TV", detail: "شاشة · MediaStar · MS-9000" });

  const router = deviceFromSsdp(
    "HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n",
    "192.168.1.1",
  );
  expect(router).toMatchObject({ kind: "router", capability: "web", url: "http://192.168.1.1/" });
  expect(deviceFromSsdp("NOTIFY * HTTP/1.1\r\nST: upnp:rootdevice\r\n\r\n", "192.168.1.2")).toBeNull();
});

test("one card per address, screens first, strongest capability wins", () => {
  const merged = mergeDevices([
    { host: "192.168.1.7", name: "HP", kind: "printer", capability: "view" },
    { host: "192.168.1.5", name: "شاشة", kind: "tv", capability: "media", detail: "شاشة · MediaStar · MS-9000" },
    { host: "192.168.1.5", name: "MS-TV", kind: "tv", capability: "full", service: "MS-TV" },
    { host: "192.168.1.1", name: "راوتر", kind: "router", capability: "web", url: "http://192.168.1.1/" },
  ]);
  expect(merged.map((device) => device.host)).toEqual(["192.168.1.5", "192.168.1.1", "192.168.1.7"]);
  expect(merged[0]).toMatchObject({ capability: "full", service: "MS-TV", detail: "شاشة · MediaStar · MS-9000" });
});

test("a screen is a screen whatever service it announced (the TV-XI0 case)", () => {
  // MAXHUB panel seen only through a generic service: never "other devices".
  const panel = deviceFromMdns("http", { name: "TV-XI0", host: "192.168.1.20", port: 80 });
  expect(panel).toMatchObject({ kind: "tv", capability: "web" });
  expect(isScreen(panel!)).toBe(true);
  const maxhub = deviceFromMdns("airplay", { name: "MAXHUB", host: "192.168.1.20", txt: { md: "MAXHUB V6" } });
  expect(maxhub).toMatchObject({ kind: "tv", capability: "media" });
  const privateService = deviceFromMdns("maxhub-share", { name: "TV-XI0", host: "192.168.1.20" });
  expect(privateService).toMatchObject({ kind: "tv" });
  expect(isScreen(privateService!)).toBe(true);
  const dial = deviceFromMdns("dial", { name: "Living Room TV", host: "192.168.1.21" });
  expect(dial).toMatchObject({ kind: "tv", capability: "media" });
  const companion = deviceFromMdns("mediastarremote", { name: "شاشة ميديا ستار", host: "192.168.1.22", port: 17466 });
  expect(companion).toMatchObject({ kind: "tv", capability: "companion", port: 17466, service: "شاشة ميديا ستار" });
});

test("open neighbour ports classify honestly", () => {
  expect(deviceFromPort("192.168.1.20", 6466)).toMatchObject({ kind: "tv", capability: "full" });
  expect(deviceFromPort("192.168.1.20", 8008)).toMatchObject({ kind: "cast", capability: "media" });
  expect(deviceFromPort("192.168.1.20", 7000)).toMatchObject({ kind: "cast", capability: "media" });
  expect(deviceFromPort("192.168.1.20", 7383)).toMatchObject({ kind: "tv", capability: "media" });
  expect(deviceFromPort("192.168.1.20", 22)).toBeNull();
  const merged = mergeDevices([
    deviceFromPort("192.168.1.20", 7382)!,
    deviceFromPort("192.168.1.20", 7000)!,
    { host: "192.168.1.20", name: "TV-XI0", kind: "tv", capability: "web", url: "http://192.168.1.20/" },
  ]);
  expect(merged).toHaveLength(1);
  expect(merged[0]).toMatchObject({ name: "TV-XI0", kind: "tv", capability: "media", ports: [7000, 7382] });
});

test("our own screen answers unicast on the companion port, band difference aside", () => {
  expect(deviceFromPort("192.168.1.100", 17466)).toMatchObject({
    name: "شاشة ميديا ستار",
    kind: "tv",
    capability: "companion",
    port: 17466,
  });
  // DNS-SD types cap at 15 characters; the published type must fit or it never announces.
  expect(COMPANION_TYPES[0].length).toBeLessThanOrEqual(15);
});
