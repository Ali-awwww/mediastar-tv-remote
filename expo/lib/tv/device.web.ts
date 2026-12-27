import type { Identity } from "./identity";
import type { FoundTv } from "./nearby";
import { type Connect, TvError } from "./session";

// A browser cannot open the connections a TV listens on, so here the app shows its screens and says so.
export const canConnect = false;
export const phoneName = "";

export const identity = (): Promise<Identity> => Promise.reject(new TvError("unavailable"));
export const connect: Connect = () => Promise.reject(new TvError("unavailable"));

export const discover = (_onChange: (tvs: FoundTv[]) => void, _wanted?: string) => () => {};
export const discoverDevices = (_onChange: (devices: never[]) => void) => () => {};
export const pairCompanion = (): Promise<{ token: string; name: string }> => Promise.reject(new TvError("unavailable"));
export const openCompanion = (): Promise<never> => Promise.reject(new TvError("unavailable"));
export const randomCode = () => "000000";
export const randomToken = () => "";
export const ownAddress = async () => "";
export const startScreen = () => ({ stop: () => {}, published: Promise.reject(new TvError("unavailable")) });
