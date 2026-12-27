import { useLocalSearchParams, useRouter } from "expo-router";

import { PairScreen } from "@/components/remote/PairScreen";
import { remote } from "@/lib/tv/remote";

export default function PairAgainScreen() {
  const router = useRouter();
  // A QR scanned off the screen itself: mediastarremote://pair?host=…&port=…&code=…
  const params = useLocalSearchParams<{ host?: string; port?: string; code?: string }>();
  const companionLink =
    params.host && params.code
      ? { host: params.host, port: Number(params.port) || 17466, code: params.code }
      : undefined;
  return (
    <PairScreen
      header
      again={companionLink ? null : remote.get().tv}
      companionLink={companionLink}
      onPaired={() => router.dismissTo("/")}
    />
  );
}
