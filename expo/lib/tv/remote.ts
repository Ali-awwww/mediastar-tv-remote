import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { createController, type Tv } from "./controller";
import { connect, discover, identity, openCompanion, phoneName } from "./device";
import type { FoundTv } from "./nearby";

const STORAGE_KEY = "tv";
/** Long enough for the announcements and one pass over the addresses. */
const LOCATE_LIMIT = 14_000;

/** The one connection of the app. */
export const remote = createController({
  connect,
  companion: openCompanion,
  identity,
  phoneName,
  async load() {
    const saved = await AsyncStorage.getItem(STORAGE_KEY);
    return saved ? (JSON.parse(saved) as Tv) : null;
  },
  async save(tv) {
    if (tv) await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(tv));
    else await AsyncStorage.removeItem(STORAGE_KEY);
  },
  locate: (service) =>
    new Promise((resolve) => {
      let stop = () => {};
      let seen: FoundTv[] = [];
      const finish = () => {
        clearTimeout(timer);
        stop();
        resolve(seen);
      };
      const timer = setTimeout(finish, LOCATE_LIMIT);
      stop = discover((tvs) => {
        seen = tvs;
        if (service && tvs.some((tv) => tv.service === service)) finish();
      }, service);
    }),
});

export const useTv = () => useSyncExternalStore(remote.subscribe, remote.get, remote.get);

/** Connects while the app is in front and lets the TV go when it is not. Mounted once, in the root layout. */
export function useTvConnection() {
  useEffect(() => {
    remote.setActive(AppState.currentState !== "background");
    void remote.load();
    const subscription = AppState.addEventListener("change", (next) => {
      // "inactive" is a passing state on iPhone (a call banner, Control Centre): the connection stays.
      if (next !== "inactive") remote.setActive(next === "active");
    });
    return () => subscription.remove();
  }, []);
}
