import { type AndroidSymbol, type SFSymbol, SymbolView } from "expo-symbols";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";

import { Text } from "@/components/ui/Text";
import { impact, tick } from "@/lib/haptics";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

const HOLD_DELAY = 400;
const REPEAT_EVERY = 130;

export type RemoteKeyProps = {
  /** What VoiceOver reads and the display shows. */
  label: string;
  /** Sends the command; false when it could not leave the phone. */
  onFire: () => boolean;
  /** Sends again and again while held. */
  repeat?: boolean;
  className?: string;
  style?: StyleProp<ViewStyle>;
  children: (pressed: boolean) => ReactNode;
};

/** A key of the remote. It acts on touch-down, as a real one does. */
export function RemoteKey({ label, onFire, repeat, className, style, children }: RemoteKeyProps) {
  const [pressed, setPressed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const touched = useRef(false);
  const fire = useRef(onFire);
  useEffect(() => {
    fire.current = onFire;
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  const again = () => {
    if (!fire.current()) return;
    tick();
    timer.current = setTimeout(again, REPEAT_EVERY);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPressIn={() => {
        touched.current = true;
        setPressed(true);
        if (!onFire()) return;
        impact();
        if (repeat) timer.current = setTimeout(again, HOLD_DELAY);
      }}
      onPressOut={() => {
        clearTimeout(timer.current);
        setPressed(false);
      }}
      onPress={() => {
        // VoiceOver and TalkBack press without a touch-down.
        if (!touched.current) onFire();
        touched.current = false;
      }}
      className={cn("items-center justify-center active:bg-secondary", className)}
      style={style}
    >
      {children(pressed)}
    </Pressable>
  );
}

type IconProps = { symbol: SFSymbol; android?: AndroidSymbol; lit?: boolean; size?: number };

export function KeyIcon({ symbol, android, lit, size = 24 }: IconProps) {
  const colors = useThemeColors();
  return (
    <SymbolView
      {...symbolProps(symbol, { android, weight: "semibold" })}
      size={size}
      tintColor={lit ? colors.primary : colors.foreground}
    />
  );
}

/** A plastic key with a symbol, and a word under it where the symbol alone may not say enough. */
export function IconKey({
  symbol,
  android,
  caption,
  className,
  ...key
}: Omit<RemoteKeyProps, "children"> & Pick<IconProps, "symbol" | "android"> & { caption?: string }) {
  return (
    <RemoteKey {...key} className={cn("min-h-[60px] flex-1 gap-inline rounded-card bg-card", className)}>
      {(pressed) => (
        <>
          <KeyIcon symbol={symbol} android={android} lit={pressed} />
          {caption ? <Text className="text-[13px] leading-5 text-muted-foreground">{caption}</Text> : null}
        </>
      )}
    </RemoteKey>
  );
}
