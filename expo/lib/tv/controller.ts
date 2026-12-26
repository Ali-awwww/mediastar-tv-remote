import type { Identity } from "./identity";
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
};

export type Deps = {
  connect: Connect;
  identity(): Promise<Identity>;
  load(): Promise<Tv | null>;
  save(tv: Tv | null): Promise<void>;
  /** Looks for an announced TV by name and gives its present address. */
  locate(service: string): Promise<string | null>;
  phoneName: string;
  /** Milliseconds between attempts; the last one repeats. */
  retryDelays?: number[];
};

const FRESH = { on: true, volume: null, app: "", typing: false };

export function createController(deps: Deps) {
  const delays = deps.retryDelays ?? [1000, 2000, 4000, 8000];
  const listeners = new Set<() => void>();
  let state: TvState = { loaded: false, tv: null, link: "offline", ...FRESH };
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

  async function keepConnected(id: number) {
    let failures = 0;
    let refusals = 0;
    while (id === run && state.tv) {
      const tv = state.tv;
      set({ link: failures ? "offline" : "connecting" });
      try {
        const identity = await deps.identity();
        if (id !== run) return;
        const session = await openRemote(deps.connect, { host: tv.host, identity, modulus: tv.modulus }, (report) => {
          if (id === run) set(report);
        });
        if (id !== run) return session.close();
        remote = session;
        failures = 0;
        refusals = 0;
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
        // One hang-up can be a TV that is just starting; two in a row is a refusal.
        if (reason === "changed" || (reason === "rejected" && ++refusals >= 2)) return set({ link: "unpaired" });
        set({ link: "offline" });
        if (++failures === 2 && tv.service) {
          const host = await deps.locate(tv.service);
          if (id !== run) return;
          if (host && host !== tv.host) {
            await update({ host });
            continue;
          }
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
      set({ loaded: true, tv, link: "connecting" });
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
      set({ tv: null, link: "offline", ...FRESH });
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
