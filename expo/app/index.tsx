import { View } from "react-native";

import { PairScreen } from "@/components/remote/PairScreen";
import { RemoteScreen } from "@/components/remote/RemoteScreen";
import { ScreenMode } from "@/components/remote/ScreenMode";
import { useMode } from "@/lib/mode";
import { useTv } from "@/lib/tv/remote";

/** The device kind is detected, never asked: a screen shows its code, a phone searches by itself. */
export default function HomeScreen() {
  const { loaded, tv, link } = useTv();
  const mode = useMode();
  if (!loaded || mode === "loading") return <View className="flex-1 bg-background" />;
  if (mode === "screen") return <ScreenMode />;
  return tv || link === "demo" ? <RemoteScreen /> : <PairScreen />;
}
