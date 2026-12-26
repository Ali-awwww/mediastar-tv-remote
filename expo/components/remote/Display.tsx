import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, Pattern, Rect } from "react-native-svg";

import { Text } from "@/components/ui/Text";
import { useThemeColors } from "@/lib/theme";

type Props = {
  /** The large line: the last command, or the TV's name. */
  line: string;
  status: string;
  /** A second reading, at the other end of the status line. */
  reading?: string;
  /** Lit when the TV is listening. */
  lit: boolean;
  action: string;
  onPress: () => void;
};

/** The black glass of a receiver's front, with its unlit dots showing. The TV speaks here. */
export function Display({ line, status, reading, lit, action, onPress }: Props) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${line}، ${status}${reading ? `، ${reading}` : ""}`}
      accessibilityHint={action}
      onPress={onPress}
      className="min-h-[88px] flex-1 justify-center overflow-hidden rounded-card border border-border bg-glass px-inset py-stack active:opacity-80"
      style={{ direction: "rtl" }}
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%">
          <Defs>
            <Pattern id="dots" width={5} height={5} patternUnits="userSpaceOnUse">
              <Circle cx={2.5} cy={2.5} r={1} fill={colors.primary} fillOpacity={0.09} />
            </Pattern>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#dots)" />
        </Svg>
      </View>
      <Text
        accessibilityLiveRegion="polite"
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-display text-[32px] leading-[42px] text-primary"
      >
        {line}
      </Text>
      <View className="flex-row items-center gap-stack">
        <View className={lit ? "h-[8px] w-[8px] rounded-full bg-primary" : "h-[8px] w-[8px] rounded-full bg-muted-foreground"} />
        <Text className="flex-1 text-[13px] leading-5 text-muted-foreground">{status}</Text>
        {reading ? <Text className="text-[13px] leading-5 text-foreground">{reading}</Text> : null}
      </View>
    </Pressable>
  );
}
