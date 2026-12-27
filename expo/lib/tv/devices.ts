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
 * - `media`: it can receive media (DLNA/Chromecast/AirPlay); shown, not remote-controlled.
 * - `web`: it has a settings page the browser can open.
 * - `view`: shown by name and kind only; no control is claimed.
 */
export type Capability = "full" | "media" | "web" | "view";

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
};

export const CAPABILITY_LABEL: Record<Capability, string> = {
  full: "تحكم كامل بعد الربط بالرمز",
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

/** mDNS service types worth listening to, beside the TV's own. */
export const MDNS_TYPES = [
  "androidtvremote2",
  "googlecast",
  "airplay",
  "raop",
  "ipp",
  "printer",
  "smb",
  "hap",
  "matter",
  "spotify-connect",
  "http",
] as const;

const MDNS_KIND: Record<string, { kind: DeviceKind; capability: Capability }> = {
  androidtvremote2: { kind: "tv", capability: "full" },
  googlecast: { kind: "cast", capability: "media" },
  airplay: { kind: "cast", capability: "media" },
  raop: { kind: "speaker", capability: "media" },
  ipp: { kind: "printer", capability: "view" },
  printer: { kind: "printer", capability: "view" },
  smb: { kind: "storage", capability: "view" },
  hap: { kind: "smart-home", capability: "view" },
  matter: { kind: "smart-home", capability: "view" },
  "spotify-connect": { kind: "speaker", capability: "view" },
  http: { kind: "unknown", capability: "web" },
};

/** One announced mDNS service as a device, or null for a type we do not show. */
export function deviceFromMdns(
  type: string,
  service: { name: string; host: string; port?: number; txt?: Record<string, string> },
): FoundDevice | null {
  const known = MDNS_KIND[type];
  if (!known || !service.host) return null;
  const model = service.txt?.md || service.txt?.model;
  return {
    host: service.host,
    name: service.name,
    ...known,
    detail: model ? `${KIND_LABEL[known.kind]} · ${model}` : KIND_LABEL[known.kind],
    ...(type === "androidtvremote2" ? { service: service.name } : {}),
    ...(known.capability === "web"
      ? { url: `http://${service.host}${service.port && service.port !== 80 ? `:${service.port}` : ""}/` }
      : {}),
  };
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
  { match: /samsung|SmartTV|tv|television|display/i, kind: "tv", capability: "media" },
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
  const kind = known && device.kind === "unknown" ? known.kind : device.kind;
  const capability = known && device.capability === "view" ? known.capability : device.capability;
  const detail = [KIND_LABEL[kind], maker, model].filter(Boolean).join(" · ");
  return { ...device, name: name || device.name, kind, capability, detail };
}

// ---- Merging

const RANK: Record<Capability, number> = { full: 3, media: 2, web: 1, view: 0 };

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
    const [best, other] = RANK[device.capability] > RANK[kept.capability] ? [device, kept] : [kept, device];
    byHost.set(device.host, {
      ...best,
      name: best.name === KIND_LABEL[best.kind] && other.name !== KIND_LABEL[other.kind] ? other.name : best.name,
      detail: best.detail?.includes("·") ? best.detail : (other.detail ?? best.detail),
      service: best.service ?? other.service,
      url: best.url ?? other.url,
    });
  }
  const first = (device: FoundDevice) => (device.kind === "tv" || device.kind === "cast" ? 0 : 1);
  return [...byHost.values()].sort(
    (a, b) => first(a) - first(b) || RANK[b.capability] - RANK[a.capability] || a.name.localeCompare(b.name, "ar"),
  );
}

/** Screens first: the ones this app can drive or send media to. */
export const isScreen = (device: FoundDevice) => device.kind === "tv" || device.kind === "cast";
