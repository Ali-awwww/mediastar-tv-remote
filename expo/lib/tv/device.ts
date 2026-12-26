import { requireOptionalNativeModule } from "expo";
import type * as CryptoModule from "expo-crypto";
import type * as SecureStoreModule from "expo-secure-store";
import { Platform, TurboModuleRegistry } from "react-native";
import type TcpModule from "react-native-tcp-socket";
import type ZeroconfModule from "react-native-zeroconf";

import {
  certificatePem,
  COMMON_NAME,
  createIdentity,
  type Identity,
  keyPemForAndroid,
  keyPemForApple,
} from "./identity";
import { type Connect, type Failure, TvError } from "./session";

// A build made before these packages were added has no native side for them, and a plain import would close the app.
const Tcp: typeof TcpModule | null = TurboModuleRegistry?.get("TcpSockets") ? require("react-native-tcp-socket") : null;
const Zeroconf: typeof ZeroconfModule | null = TurboModuleRegistry?.get("RNZeroconf")
  ? require("react-native-zeroconf").default
  : null;
const SecureStore: typeof SecureStoreModule | null = requireOptionalNativeModule("ExpoSecureStore")
  ? require("expo-secure-store")
  : null;
const Crypto: typeof CryptoModule | null = requireOptionalNativeModule("ExpoCrypto") ? require("expo-crypto") : null;

export const canConnect = Boolean(Tcp && SecureStore && Crypto);

/** What the TV calls this phone in its list of remotes. */
export const phoneName = Platform.OS === "android" ? Platform.constants.Model : "iPhone";

const CONNECT_LIMIT = 8000;
const KEY = "tv-identity-key";
const CERTIFICATE = "tv-identity-certificate";

let pending: Promise<Identity> | null = null;

async function loadIdentity(): Promise<Identity> {
  if (!SecureStore || !Crypto) throw new TvError("unavailable");
  const [key, cert] = await Promise.all([SecureStore.getItemAsync(KEY), SecureStore.getItemAsync(CERTIFICATE)]);
  if (key && cert) return { key, cert };
  const created = await createIdentity(Crypto.getRandomBytes);
  await SecureStore.setItemAsync(KEY, created.key);
  await SecureStore.setItemAsync(CERTIFICATE, created.cert);
  return created;
}

/** This phone's certificate, made on first use and kept in the phone's secure storage. */
export function identity(): Promise<Identity> {
  pending ??= loadIdentity().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

function reasonFor(message: string): Failure {
  if (/refused/i.test(message)) return "unsupported";
  if (/time|unreach|no route|is down|failed to connect|network/i.test(message)) return "unreachable";
  return "rejected";
}

export const connect: Connect = (target, events) =>
  new Promise((resolve, reject) => {
    if (!Tcp) return reject(new TvError("unavailable"));
    let waiting = true;
    // The TV signs its own certificate, so the system cannot vouch for it: `session.ts` checks it instead, by the
    // pairing code the first time and by its remembered key afterwards.
    const options = {
      host: target.host,
      port: target.port,
      cert: certificatePem(target.identity),
      key: Platform.OS === "ios" ? keyPemForApple(target.identity) : keyPemForAndroid(target.identity),
      certAlias: COMMON_NAME,
      keyAlias: `${COMMON_NAME}-key`,
      rejectUnauthorized: false,
    };
    const socket = Tcp.connectTLS(options);
    const fail = (reason: Failure) => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      socket.destroy();
      reject(new TvError(reason));
    };
    const timer = setTimeout(() => fail("unreachable"), CONNECT_LIMIT);

    socket.on("secureConnect", () => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      socket.setNoDelay(true);
      resolve({
        write(bytes) {
          try {
            socket.write(bytes);
          } catch {
            // Closed between the tap and the write; `onClose` reports it.
          }
        },
        close: () => void socket.destroy(),
        peerModulus: async () => ((await socket.getPeerCertificate()) as { modulus?: string } | null)?.modulus ?? "",
      });
    });
    socket.on("data", (bytes) => {
      if (typeof bytes !== "string") events.onData(bytes);
    });
    socket.on("error", (error) => (waiting ? fail(reasonFor(String(error?.message ?? error))) : events.onClose()));
    socket.on("close", () => (waiting ? fail("rejected") : events.onClose()));
  });

export type FoundTv = { name: string; host: string };

/** Reports the TVs announcing themselves on the home network until the returned function is called. */
export function discover(onChange: (tvs: FoundTv[]) => void): () => void {
  if (!Zeroconf) return () => {};
  const zeroconf = new Zeroconf();
  const report = () =>
    onChange(
      Object.values(zeroconf.getServices())
        .filter((service) => service.ipv4?.length)
        .map((service) => ({ name: service.name, host: service.ipv4[0] })),
    );
  zeroconf.on("resolved", report);
  zeroconf.on("remove", report);
  // Without a listener an error would be thrown; the screen already says how to go on when nothing is found.
  zeroconf.on("error", () => {});
  zeroconf.scan({ type: "androidtvremote2", protocol: "tcp" });
  return () => {
    zeroconf.stop();
    zeroconf.removeDeviceListeners();
  };
}
