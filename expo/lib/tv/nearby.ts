/** A TV seen on the home network. */
export type FoundTv = {
  host: string;
  /** The name it announces itself with; missing when it was found by its address alone. */
  service?: string;
  /** Companion port when the announcement was this app on the screen. */
  port?: number;
};

const AT_ONCE = 48;

/** The TV to ask for its code without a tap: only when there is no doubt which one, and the person has not decided. */
export function autoChoice(auto: boolean, found: FoundTv[]): FoundTv | null {
  return auto && found.length === 1 ? found[0] : null;
}

/** One entry per address, keeping the announced one: it carries the name. */
export function mergeFound(announced: FoundTv[], swept: string[]): FoundTv[] {
  const known = new Set(announced.map((tv) => tv.host));
  return [...announced, ...swept.filter((host) => !known.has(host)).map((host) => ({ host }))];
}

/** The other addresses of the phone's home network, or none when it is not on a private one. */
export function neighbours(own: string): string[] {
  if (!/^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(own)) return [];
  const network = own.slice(0, own.lastIndexOf(".") + 1);
  return Array.from({ length: 254 }, (_, index) => `${network}${index + 1}`).filter((host) => host !== own);
}

/** The addresses that answer. All of them are asked before any is reported, so a second TV is never missed. */
export async function sweep(
  hosts: string[],
  answers: (host: string) => Promise<boolean>,
  stopped: () => boolean,
): Promise<string[]> {
  const waiting = [...hosts];
  const open: string[] = [];
  const work = async () => {
    for (let host = waiting.shift(); host && !stopped(); host = waiting.shift()) {
      if (await answers(host)) open.push(host);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return open;
}

/** Subnets home routers commonly hand out, for when the phone's own address is a VPN
 * tunnel (10.2.0.x and the like) and its /24 contains no screen at all. */
const COMMON_SUBNETS = ["192.168.1", "192.168.0", "192.168.2", "192.168.100", "10.0.0", "172.16.0"];

/**
 * Every address worth asking for a companion screen, own network first: the typed code
 * must find its screen by itself, not depend on discovery having seen it already.
 */
export function companionCandidates(own: string): string[] {
  const mine = neighbours(own);
  const ownSubnet = own.slice(0, own.lastIndexOf("."));
  const rest = COMMON_SUBNETS.filter((subnet) => subnet !== ownSubnet).flatMap((subnet) =>
    Array.from({ length: 254 }, (_, index) => `${subnet}.${index + 1}`),
  );
  return [...mine, ...rest.filter((host) => host !== own)];
}
