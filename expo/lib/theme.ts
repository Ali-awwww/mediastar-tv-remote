import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { colorScheme, useColorScheme } from "nativewind";
import { type ColorValue, DynamicColorIOS, Platform, StyleSheet } from "react-native";

export { innerRadius, radius } from "./radius";

// Spacing steps in pt; the same names as the Tailwind spacing tokens.
export const space = { inline: 4, stack: 8, item: 12, inset: 16, margin: 20, group: 32, pause: 48, hero: 96 } as const;

// One device pixel: the width of every separator line (`border-hairline`, `h-hairline` in classes).
export const hairline = StyleSheet.hairlineWidth;

// The front of a satellite receiver in a dark room: graphite plastic, black glass, and one amber light that speaks for
// the TV. Amber is only for what the TV says and for OK; everything else is plastic.
// Hex mirror of the RGB channels in global.css: change a token in both places.
const night = {
  background: "#101113",
  foreground: "#f3f1ec",
  card: "#1d1f22",
  cardForeground: "#f3f1ec",
  primary: "#ffb02e",
  primaryForeground: "#1f1300",
  secondary: "#2c2f34",
  secondaryForeground: "#f3f1ec",
  muted: "#2c2f34",
  mutedForeground: "#a9abb0",
  destructive: "#ff7a6b",
  destructiveForeground: "#240500",
  border: "#303338",
  input: "#26292d",
  glass: "#060708",
} as const;

// The app is always dark (`userInterfaceStyle` in app.json).
export const palette = { light: night, dark: night } as const;

export const fonts = {
  text: "IBMPlexSansArabic_500Medium",
  heading: "IBMPlexSansArabic_700Bold",
  /** The receiver's dot-matrix display. */
  display: "Handjet_600SemiBold",
} as const;

export type ColorScheme = keyof typeof palette;
export type ThemeColors = (typeof palette)[ColorScheme];

// NativeWind's store is what `dark:` utilities read, so hook colors and utilities cannot disagree.
export function useAppColorScheme(): ColorScheme {
  return useColorScheme().colorScheme === "dark" ? "dark" : "light";
}

export function useThemeColors(): ThemeColors {
  return palette[useAppColorScheme()];
}

/**
 * A color with a light and a dark value, for style props on every platform (`DynamicColorIOS` throws on Android).
 *
 * iOS swaps it natively when the appearance changes. Android and web return the value for the scheme at the time
 * of the call, so call it while rendering a component that re-renders on a scheme change (one using `useThemeColors`).
 */
export function dynamicColor(light: string, dark: string): ColorValue {
  if (Platform.OS === "ios") return DynamicColorIOS({ light, dark });
  return colorScheme.get() === "dark" ? dark : light;
}

function navigationTheme(scheme: ColorScheme, base: Theme): Theme {
  const colors = palette[scheme];
  return {
    ...base,
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.foreground,
      border: colors.border,
      notification: colors.destructive,
    },
  };
}

export const navigationThemes: Record<ColorScheme, Theme> = {
  light: navigationTheme("light", DefaultTheme),
  dark: navigationTheme("dark", DarkTheme),
};
