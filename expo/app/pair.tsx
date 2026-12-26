import { useRouter } from "expo-router";

import { PairScreen } from "@/components/remote/PairScreen";
import { remote } from "@/lib/tv/remote";

export default function PairAgainScreen() {
  const router = useRouter();
  return <PairScreen header again={remote.get().tv} onPaired={() => router.dismissTo("/")} />;
}
