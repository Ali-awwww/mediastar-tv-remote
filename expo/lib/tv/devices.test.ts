import { expect, test } from "bun:test";

import { describeDevice, deviceFromMdns, deviceFromSsdp, mergeDevices } from "./devices";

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
  expect(deviceFromMdns("unknown-type", { name: "?", host: "192.168.1.9" })).toBeNull();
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
