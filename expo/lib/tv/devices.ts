// What else lives on the home network, and what this app can honestly do with each thing.
// Pure classification only: `device.ts` does the announcing-listening and the asking.

export type DeviceKind =
  | "tv"
  | "cast"
  | "media"
  | "printer"
  | "router"
  | "computer"
  | "phone"
  | "storage"
  | "smart-home"
  | "speaker"
  | "unknown";

/**
 * - `full`: remote control after pairing by the code on screen (Android/Google TV).
 * - `companion`: this same app running on the screen itself; keys go to it after pairing by its code.
 *   It can only do what an app on that screen can do, never system-wide control.
 * - `media`: it can receive media (DLNA/Chromecast/AirPlay); shown, not remote-controlled.
 * - `web`: it has a settings page the browser can open.
 * - `view`: shown by name and kind only; no control is claimed.
 */
export type Capability = "full" | "companion" | "media" | "web" | "view";

export type FoundDevice = {
  host: string;
  name: string;
  kind: DeviceKind;
  capability: Capability;
  /** Manufacturer / model / service detail, when the device itself said so. */
  detail?: string;
  /** The mDNS name an Android TV announces itself with, to pair and to find it again. */
  service?: string;
  /** Settings page for `web` devices, as the device announced it. */
  url?: string;
  /** Port of the service that identified it (the companion app's port, for `companion`). */
  port?: number;
  /** Open ports found by the neighbour sweep, as evidence for the label. */
  ports?: number[];
};

export const CAPABILITY_LABEL: Record<Capability, string> = {
  full: "تحكم كامل بعد الربط بالرمز",
  companion: "تحكم عبر تطبيق الشاشة بعد الربط بالرمز",
  media: "استقبال وسائط",
  web: "فتح صفحة الإعدادات",
  view: "عرض فقط",
};

export const KIND_LABEL: Record<DeviceKind, string> = {
  tv: "شاشة",
  cast: "جهاز بث",
  media: "خادم وسائط",
  printer: "طابعة",
  router: "راوتر",
  computer: "حاسوب",
  phone: "هاتف",
  storage: "مشاركة ملفات",
  "smart-home": "منزل ذكي",
  speaker: "مكبر صوت",
  unknown: "جهاز",
};

/** mDNS service types worth listening to, beside the TV's own. Enumeration adds every other type on the network. */
export const MDNS_TYPES = [
  "androidtvremote2",
  "androidtvremote",
  "mediastar-remote",
  "mediastarremote",
  "googlecast",
  "airplay",
  "raop",
  "dial",
  "amzn-wplay",
  "samsungmsf",
  "samsungtv",
  "smarttv",
  "webos",
  "lgwebos",
  "webos-second-screen",
  "lg-smart-device",
  "bravia",
  "philips",
  "hisense",
  "roku",
  "vizio",
  "maxhub",
  "ipp",
  "printer",
  "smb",
  "hap",
  "matter",
  "spotify-connect",
  "http",
  "https",
  "workstation",
  "ssh",
  "device-info",
  "companion-link",
  "homekit",
] as const;

/** The companion service this app publishes when it runs on the screen. DNS-SD service types
 * are capped at 15 characters: "mediastar-remote" is 16, so publishing it can silently never
 * announce — the screen stays invisible. The 15-character form is published; both are scanned
 * so screens still on older builds are found too. */
export const COMPANION_TYPES = ["mediastarremote", "mediastar-remote"] as const;

const MDNS_KIND: Record<string, { kind: DeviceKind; capability: Capability }> = {
  androidtvremote2: { kind: "tv", capability: "full" },
  androidtvremote: { kind: "tv", capability: "full" },
  "mediastar-remote": { kind: "tv", capability: "companion" },
  mediastarremote: { kind: "tv", capability: "companion" },
  googlecast: { kind: "cast", capability: "media" },
  airplay: { kind: "cast", capability: "media" },
  raop: { kind: "speaker", capability: "media" },
  dial: { kind: "tv", capability: "media" },
  "amzn-wplay": { kind: "tv", capability: "media" },
  samsungmsf: { kind: "tv", capability: "media" },
  samsungtv: { kind: "tv", capability: "media" },
  smarttv: { kind: "tv", capability: "media" },
  webos: { kind: "tv", capability: "media" },
  lgwebos: { kind: "tv", capability: "media" },
  "webos-second-screen": { kind: "tv", capability: "media" },
  "lg-smart-device": { kind: "tv", capability: "media" },
  bravia: { kind: "tv", capability: "media" },
  philips: { kind: "tv", capability: "media" },
  hisense: { kind: "tv", capability: "media" },
  roku: { kind: "tv", capability: "media" },
  vizio: { kind: "tv", capability: "media" },
  maxhub: { kind: "tv", capability: "media" },
  ipp: { kind: "printer", capability: "view" },
  printer: { kind: "printer", capability: "view" },
  smb: { kind: "storage", capability: "view" },
  hap: { kind: "smart-home", capability: "view" },
  matter: { kind: "smart-home", capability: "view" },
  "spotify-connect": { kind: "speaker", capability: "view" },
  http: { kind: "unknown", capability: "web" },
  https: { kind: "unknown", capability: "web" },
  workstation: { kind: "computer", capability: "view" },
  ssh: { kind: "computer", capability: "view" },
  "device-info": { kind: "unknown", capability: "view" },
  "companion-link": { kind: "phone", capability: "view" },
  homekit: { kind: "smart-home", capability: "view" },
};

/**
 * A screen is a screen whatever service it announced itself with: a panel that only offers
 * AirPlay under a name like `TV-XI0` must never land in "other devices". Matched against the
 * announced name and the model/manufacturer it declares, never against the address.
 */
const SCREEN_NAME =
  /(^|[\s._-])tv([\s._-]|$)|^tv[-_]|maxhub|panel|display|television|smart[\s-]?tv|android[\s-]?tv|google[\s-]?tv|fire[\s-]?tv|apple[\s-]?tv|chromecast|bravia|webos|samsung|hisense|mediastar|شاشة/i;

/** Screen-sharing panels (MAXHUB and kin): they receive the picture, they take no remote keys. */
const SHARING_PANEL = /maxhub/i;

export const looksLikeScreen = (text: string) => SCREEN_NAME.test(text);

/** One announced mDNS service as a device. Every type is shown; a screen-looking name wins over the type. */
export function deviceFromMdns(
  type: string,
  service: { name: string; host: string; port?: number; txt?: Record<string, string> },
): FoundDevice | null {
  if (!service.host || !service.name) return null;
  const txt = service.txt ?? {};
  const model = txt.md || txt.model || txt.manufacturer || txt.mf;
  const declared = [service.name, model ?? "", txt.fn ?? ""].join(" ");
  const known = MDNS_KIND[type] ?? { kind: "unknown" as DeviceKind, capability: "view" as Capability };
  let { kind, capability } = known;
  if (looksLikeScreen(declared) && kind !== "tv" && kind !== "cast") {
    // The name says screen; the service only says how it can be reached. A settings page
    // stays reachable, everything else is honestly "shown, not controlled".
    kind = "tv";
    if (capability === "view" && SHARING_PANEL.test(declared)) capability = "media";
  }
  if (SHARING_PANEL.test(declared)) {
    kind = "tv";
    if (capability === "view") capability = "media";
  }
  const detail = [KIND_LABEL[kind], model, SHARING_PANEL.test(declared) ? "مشاركة شاشة" : ""]
    .filter(Boolean)
    .join(" · ");
  return {
    host: service.host,
    name: service.name,
    kind,
    capability,
    detail,
    ...(type === "androidtvremote2" || type === "androidtvremote" || capability === "companion"
      ? { service: service.name }
      : {}),
    ...(service.port ? { port: service.port } : {}),
    ...(capability === "web"
      ? { url: `http://${service.host}${service.port && service.port !== 80 ? `:${service.port}` : ""}/` }
      : {}),
  };
}

/** What an open neighbour port honestly proves. 6466 is the remote itself; the rest receive media. */
export const SWEEP_PORTS = [17466, 6466, 8008, 8009, 7000, 7382, 7383, 7384, 7385] as const;

export function deviceFromPort(host: string, port: number): FoundDevice | null {
  if (!host) return null;
  if (port === 17466)
    return {
      host,
      name: "شاشة ميديا ستار",
      kind: "tv",
      capability: "companion",
      detail: "شاشة · تطبيق الريموت يعمل عليها",
      port,
      ports: [port],
    };
  if (port === 6466)
    return { host, name: "شاشة", kind: "tv", capability: "full", detail: "شاشة · تجيب على منفذ الريموت", ports: [port] };
  if (port === 8008 || port === 8009)
    return { host, name: "شاشة", kind: "cast", capability: "media", detail: "شاشة · Google Cast", ports: [port] };
  if (port === 7000)
    return { host, name: "شاشة", kind: "cast", capability: "media", detail: "شاشة · AirPlay", ports: [port] };
  if (port >= 7382 && port <= 7385)
    return {
      host,
      name: "شاشة",
      kind: "tv",
      capability: "media",
      detail: "شاشة · يُرجَّح MAXHUB (منفذ مشاركة الشاشة)",
      ports: [port],
    };
  return null;
}

// ---- SSDP / UPnP

/** The M-SEARCH asking every UPnP device on the network to describe itself. */
export const SSDP_SEARCH = [
  "M-SEARCH * HTTP/1.1",
  "HOST: 239.255.255.250:1900",
  'MAN: "ssdp:discover"',
  "MX: 2",
  "ST: ssdp:all",
  "",
  "",
].join("\r\n");

function headersOf(text: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of text.split(/\r?\n/).slice(1)) {
    const at = line.indexOf(":");
    if (at > 0) headers.set(line.slice(0, at).trim().toUpperCase(), line.slice(at + 1).trim());
  }
  return headers;
}

const SSDP_KIND: Array<{ match: RegExp; kind: DeviceKind; capability: Capability }> = [
  { match: /MediaRenderer/i, kind: "tv", capability: "media" },
  { match: /MediaServer/i, kind: "media", capability: "view" },
  { match: /InternetGatewayDevice|WANDevice|WLANAccessPoint/i, kind: "router", capability: "web" },
  { match: /Printer/i, kind: "printer", capability: "view" },
  { match: /maxhub|panel|samsung|SmartTV|tv|television|display/i, kind: "tv", capability: "media" },
];

/**
 * One SSDP answer as a device. The name is only a placeholder until the description at
 * `location` is read (`describeDevice`); nothing is invented about an unnamed device.
 */
export function deviceFromSsdp(text: string, host: string): (FoundDevice & { location?: string }) | null {
  if (!/^HTTP\/1\.[01] 200/.test(text) || !host) return null;
  const headers = headersOf(text);
  const st = headers.get("ST") ?? "";
  const server = headers.get("SERVER") ?? "";
  const known = SSDP_KIND.find(({ match }) => match.test(st) || match.test(server)) ?? {
    kind: "unknown" as DeviceKind,
    capability: "view" as Capability,
  };
  const location = headers.get("LOCATION");
  return {
    host,
    name: KIND_LABEL[known.kind],
    kind: known.kind,
    capability: known.capability,
    detail: KIND_LABEL[known.kind],
    ...(location && /^http:\/\//i.test(location) ? { location } : {}),
    ...(known.capability === "web" ? { url: `http://${host}/` } : {}),
  };
}

const xmlText = (xml: string, tag: string): string => {
  const found = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, "i").exec(xml);
  return found
    ? found[1]
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .trim()
        .slice(0, 80)
    : "";
};

/** Fills a device in from its UPnP description XML: the name, maker and model it declares. */
export function describeDevice(device: FoundDevice, xml: string): FoundDevice {
  const name = xmlText(xml, "friendlyName");
  const maker = xmlText(xml, "manufacturer");
  const model = xmlText(xml, "modelName");
  const type = xmlText(xml, "deviceType");
  const known = SSDP_KIND.find(({ match }) => match.test(type));
  let kind = known && device.kind === "unknown" ? known.kind : device.kind;
  let capability = known && device.capability === "view" ? known.capability : device.capability;
  if (looksLikeScreen(`${name} ${maker} ${model}`) && kind !== "tv" && kind !== "cast") {
    kind = "tv";
    if (capability === "view" && SHARING_PANEL.test(`${name} ${maker} ${model}`)) capability = "media";
  }
  const detail = [KIND_LABEL[kind], maker, model].filter(Boolean).join(" · ");
  return { ...device, name: name || device.name, kind, capability, detail };
}

// ---- Merging

const RANK: Record<Capability, number> = { full: 4, companion: 3, media: 2, web: 1, view: 0 };

/**
 * One card per address: the strongest honest capability wins (a TV that is also a DLNA
 * renderer is one controllable TV), and the other sightings only fill in its name/detail.
 * TVs and media receivers come first, everything else after, each group by name.
 */
export function mergeDevices(devices: FoundDevice[]): FoundDevice[] {
  const byHost = new Map<string, FoundDevice>();
  for (const device of devices) {
    const kept = byHost.get(device.host);
    if (!kept) {
      byHost.set(device.host, device);
      continue;
    }
    const stronger =
      RANK[device.capability] > RANK[kept.capability] ||
      (RANK[device.capability] === RANK[kept.capability] && isScreen(device) && !isScreen(kept));
    const [best, other] = stronger ? [device, kept] : [kept, device];
    const ports = [...new Set([...(best.ports ?? []), ...(other.ports ?? [])])].sort((a, b) => a - b);
    byHost.set(device.host, {
      ...best,
      // A screen sighting makes the card a screen even when a weaker service named it first.
      kind: isScreen(best) || isScreen(other) ? (isScreen(best) ? best.kind : other.kind) : best.kind,
      name: best.name === KIND_LABEL[best.kind] && other.name !== KIND_LABEL[other.kind] ? other.name : best.name,
      detail: best.detail?.includes("·") ? best.detail : (other.detail ?? best.detail),
      service: best.service ?? other.service,
      url: best.url ?? other.url,
      port: best.port ?? other.port,
      ...(ports.length ? { ports } : {}),
    });
  }
  const first = (device: FoundDevice) => (device.kind === "tv" || device.kind === "cast" ? 0 : 1);
  return [...byHost.values()].sort(
    (a, b) => first(a) - first(b) || RANK[b.capability] - RANK[a.capability] || a.name.localeCompare(b.name, "ar"),
  );
}

/** Screens first: the ones this app can drive or send media to. */
export const isScreen = (device: FoundDevice) => device.kind === "tv" || device.kind === "cast";
