import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { Dimensions, Platform } from "react-native";

import { detectMode } from "./tv/detect";

/** What this device is: the remote in a hand, or the screen being driven. Detected automatically; settings can still correct it. */
export type Mode = "phone" | "screen";

const KEY = "device-mode";
let mode: Mode | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** No first-run question: a TV is the screen, a phone is the remote. */
function detected(): Mode {
  const { width, height } = Dimensions.get("window");
  const constants = Platform.OS === "android" ? Platform.constants : null;
  return detectMode({
    isTV: Platform.isTV,
    os: Platform.OS,
    model: constants?.Model,
    brand: constants?.Brand,
    manufacturer: constants?.Manufacturer,
    width,
    height,
  });
}

void AsyncStorage.getItem(KEY)
  .then((saved) => {
    // A choice made by hand before automatic detection stays; otherwise detect and remember.
    mode = saved === "screen" || saved === "phone" ? saved : detected();
    if (mode !== saved) void AsyncStorage.setItem(KEY, mode).catch(() => {});
  })
  .catch(() => {
    mode = detected();
  })
  .finally(() => {
    loaded = true;
    emit();
  });

export function setMode(next: Mode) {
  mode = next;
  loaded = true;
  emit();
  void AsyncStorage.setItem(KEY, next).catch(() => {});
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => (loaded ? (mode ?? detected()) : "loading");

/** `loading` until the saved or detected kind is known; never a question. */
export const useMode = () => useSyncExternalStore(subscribe, snapshot, snapshot);
