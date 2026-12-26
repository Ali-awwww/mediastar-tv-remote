import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { createController, type Tv } from "./controller";
import { connect, discover, identity, phoneName } from "./device";

const STORAGE_KEY = "tv";
const LOCATE_LIMIT = 5000;

/** The one connection of the app. */
export const remote = createController({
  connect,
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
      const finish = (host: string | null) => {
        clearTimeout(timer);
        stop();
        resolve(host);
      };
      const timer = setTimeout(() => finish(null), LOCATE_LIMIT);
      stop = discover((tvs) => {
        const match = tvs.find((tv) => tv.name === service);
        if (match) finish(match.host);
      });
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
