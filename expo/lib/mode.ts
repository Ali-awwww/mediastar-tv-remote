import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/** What this device is: the remote in a hand, or the screen being driven. Chosen once, changeable. */
export type Mode = "phone" | "screen";

const KEY = "device-mode";
let mode: Mode | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

void AsyncStorage.getItem(KEY)
  .then((saved) => {
    mode = saved === "screen" || saved === "phone" ? saved : null;
  })
  .catch(() => {})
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
const snapshot = () => (loaded ? (mode ?? "choose") : "loading");

/** `loading` until the saved choice is read, `choose` on first run. */
export const useMode = () => useSyncExternalStore(subscribe, snapshot, snapshot);
