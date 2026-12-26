import { useRouter } from "expo-router";

import { PairScreen } from "@/components/remote/PairScreen";

export default function PairAgainScreen() {
  const router = useRouter();
  return <PairScreen header onPaired={() => router.dismissTo("/")} />;
}
