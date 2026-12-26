import type { Identity } from "./identity";
import type { FoundTv } from "./nearby";
import { type Connect, type KeyName, openRemote, pair, type Pairing, type Remote, TvError } from "./session";

export type Tv = {
  name: string;
  host: string;
  /** The name the TV announces itself with, to find it again when its address changes. */
  service?: string;
  /** The certificate the TV was paired with. */
  modulus?: string;
};

export type Link =
  | "connecting"
  | "connected"
  | "offline"
  /** The TV no longer knows this phone, or is not the one we paired with. */
  | "unpaired"
  /** This version of the app cannot open network connections. */
  | "unavailable"
  /** Trying the buttons without a TV. */
  | "demo";

export type TvState = {
  loaded: boolean;
  tv: Tv | null;
  link: Link;
  on: boolean;
  volume: { level: number; max: number; muted: boolean } | null;
  app: string;
  /** A text field is open on the TV. */
  typing: boolean;
  /** The app may ask a TV for its code by itself: none was saved, asked or removed since it opened. */
  auto: boolean;
};

export type Deps = {
  connect: Connect;
  identity(): Promise<Identity>;
  load(): Promise<Tv | null>;
  save(tv: Tv | null): Promise<void>;
  /** Looks for TVs on the home network, ending early at the one that announces this name. */
  locate(service?: string): Promise<FoundTv[]>;
  phoneName: string;
  /** Milliseconds between attempts; the last one repeats. */
  retryDelays?: number[];
};

/** While the TV is not reached, one look around the network every this many attempts. */
const LOOK_EVERY = 4;

const FRESH = { on: true, volume: null, app: "", typing: false };

export function createController(deps: Deps) {
  const delays = deps.retryDelays ?? [1000, 2000, 4000, 8000];
  const listeners = new Set<() => void>();
  let state: TvState = { loaded: false, tv: null, link: "offline", auto: true, ...FRESH };
  let remote: Remote | null = null;
  let active = false;
  /** Every start or stop begins a new run; an older one sees it and leaves. */
  let run = 0;
  let wake = () => {};

  const set = (next: Partial<TvState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  /** Where the paired TV may be now. Its key tells it apart; until that is known, only its own name will do. */
  async function lookAround(tv: Tv) {
    const found = await deps.locate(tv.service);
    return found.filter(
      ({ host, service }) => host !== tv.host && (tv.modulus || (service !== undefined && service === tv.service)),
    );
  }

  async function keepConnected(id: number) {
    let failures = 0;
    let refusals = 0;
    let taken = false;
    let places: FoundTv[] = [];
    while (id === run && state.tv) {
      const tv = state.tv;
      const place = places.shift();
      set({ link: failures ? "offline" : "connecting" });
      try {
        const identity = await deps.identity();
        if (id !== run) return;
        const target = { host: place?.host ?? tv.host, identity, modulus: tv.modulus };
        const session = await openRemote(deps.connect, target, (report) => {
          if (id === run) set(report);
        });
        if (id !== run) return session.close();
        remote = session;
        failures = 0;
        refusals = 0;
        taken = false;
        places = [];
        if (place) await update({ host: place.host, service: place.service ?? tv.service });
        if (!tv.modulus) await update({ modulus: session.modulus });
        set({ link: "connected" });
        await session.closed;
        remote = null;
        if (id !== run) return;
        set({ link: "connecting", ...FRESH });
        await pause(500);
      } catch (error) {
        if (id !== run) return;
        const reason = error instanceof TvError ? error.reason : "unreachable";
        if (reason === "unavailable") return set({ link: "unavailable" });
        // Another device at a guessed address says nothing about our TV.
        if (place) continue;
        // One hang-up can be a TV that is just starting; two in a row is a refusal.
        if (reason === "rejected" && ++refusals >= 2) return set({ link: "unpaired" });
        // Another device has our TV's address: the TV moved, unless a look around already failed to find it.
        if (reason === "changed" && taken) return set({ link: "unpaired" });
        taken = reason === "changed";
        set({ link: "offline" });
        if (taken || ++failures % LOOK_EVERY === 2) {
          places = await lookAround(tv);
          if (id !== run) return;
          if (places.length || taken) continue;
        }
        await pause(delays[Math.min(failures, delays.length) - 1]);
      }
    }
  }

  async function update(change: Partial<Tv>) {
    if (!state.tv) return;
    set({ tv: { ...state.tv, ...change } });
    await deps.save(state.tv);
  }

  function halt() {
    run++;
    remote?.close();
    remote = null;
    wake();
  }

  function restart() {
    halt();
    if (active && state.tv && state.link !== "demo") void keepConnected(run);
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async load() {
      const tv = await deps.load().catch(() => null);
      set({ loaded: true, tv, link: "connecting", auto: !tv });
      restart();
    },
    /** The app came to the front, or left it. */
    setActive(next: boolean) {
      if (active === next) return;
      active = next;
      restart();
    },
    retry: restart,
    async pair(target: { host: string }): Promise<Pairing> {
      halt();
      set({ auto: false });
      return pair(deps.connect, target.host, await deps.identity(), deps.phoneName);
    },
    async use(tv: Tv) {
      set({ tv, link: "connecting", ...FRESH });
      await deps.save(tv);
      restart();
    },
    rename: (name: string) => update({ name }),
    async forget() {
      halt();
      set({ tv: null, link: "offline", auto: false, ...FRESH });
      await deps.save(null);
    },
    demo(on: boolean) {
      halt();
      set({ link: on ? "demo" : "offline", ...FRESH });
    },
    /** Each command says whether it left the phone. */
    press(key: KeyName): boolean {
      remote?.press(key);
      return remote !== null;
    },
    open(link: string): boolean {
      remote?.open(link);
      return remote !== null;
    },
    type(value: string): boolean {
      remote?.type(value);
      return remote !== null;
    },
  };
}
