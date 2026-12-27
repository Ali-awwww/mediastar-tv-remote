import { useEffect } from "react";
import { View } from "react-native";

import { ModeChoice } from "@/components/remote/ModeChoice";
import { PairScreen } from "@/components/remote/PairScreen";
import { RemoteScreen } from "@/components/remote/RemoteScreen";
import { ScreenMode } from "@/components/remote/ScreenMode";
import { setMode, useMode } from "@/lib/mode";
import { useTv } from "@/lib/tv/remote";

export default function HomeScreen() {
  const { loaded, tv, link } = useTv();
  const mode = useMode();
  // A phone already paired with a TV is a remote; do not ask it the first-run question.
  useEffect(() => {
    if (mode === "choose" && loaded && tv) setMode("phone");
  }, [mode, loaded, tv]);
  if (!loaded || mode === "loading") return <View className="flex-1 bg-background" />;
  if (mode === "screen") return <ScreenMode />;
  if (mode === "choose") return tv ? <RemoteScreen /> : <ModeChoice />;
  return tv || link === "demo" ? <RemoteScreen /> : <PairScreen />;
}
