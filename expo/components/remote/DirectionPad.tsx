import { LinearGradient } from "expo-linear-gradient";
import { View } from "react-native";

import { Text } from "@/components/ui/Text";
import type { KeyName } from "@/lib/tv/session";
import { useThemeColors } from "@/lib/theme";

import { KeyIcon, RemoteKey } from "./RemoteKey";

const RING = 3;

type Props = {
  size: number;
  /** The ring lights up while the TV is listening. */
  lit: boolean;
  onKey: (key: KeyName, label: string) => boolean;
};

export function DirectionPad({ size, lit, onKey }: Props) {
  const colors = useThemeColors();
  const disc = size - RING * 2;
  const ok = Math.round(disc * 0.36);
  const side = (disc - ok) / 2;
  const arrow = (key: KeyName, label: string, symbol: "chevron.up" | "chevron.down" | "chevron.left" | "chevron.right") => {
    const upright = key === "up" || key === "down";
    return (
      <RemoteKey
        label={label}
        repeat
        onFire={() => onKey(key, label)}
        className="rounded-full"
        style={upright ? { width: disc * 0.6, height: side } : { width: side, height: ok }}
      >
        {(pressed) => <KeyIcon symbol={symbol} lit={pressed} size={30} />}
      </RemoteKey>
    );
  };

  return (
    <View
      className={lit ? "rounded-full bg-primary" : "rounded-full bg-border"}
      style={{
        width: size,
        height: size,
        padding: RING,
        boxShadow: lit ? `0 0 28px ${colors.primary}40` : undefined,
      }}
    >
      <LinearGradient
        colors={[colors.secondary, colors.card, colors.background]}
        style={{ width: disc, height: disc, borderRadius: disc / 2, alignItems: "center", overflow: "hidden" }}
      >
        {arrow("up", "أعلى", "chevron.up")}
        <View className="flex-row">
          {arrow("left", "يسار", "chevron.left")}
          <RemoteKey
            label="موافق"
            onFire={() => onKey("ok", "موافق")}
            className="rounded-full bg-primary active:bg-primary/80"
            style={{ width: ok, height: ok, boxShadow: `0 0 0 6px ${colors.background}` }}
          >
            {() => <Text className="font-heading text-xl text-primary-foreground">موافق</Text>}
          </RemoteKey>
          {arrow("right", "يمين", "chevron.right")}
        </View>
        {arrow("down", "أسفل", "chevron.down")}
      </LinearGradient>
    </View>
  );
}
