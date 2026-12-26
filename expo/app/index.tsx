import { View } from "react-native";

import { PairScreen } from "@/components/remote/PairScreen";
import { RemoteScreen } from "@/components/remote/RemoteScreen";
import { useTv } from "@/lib/tv/remote";

export default function HomeScreen() {
  const { loaded, tv, link } = useTv();
  // Reading the saved TV takes a moment; neither screen is right before it.
  if (!loaded) return <View className="flex-1 bg-background" />;
  return tv || link === "demo" ? <RemoteScreen /> : <PairScreen />;
}
