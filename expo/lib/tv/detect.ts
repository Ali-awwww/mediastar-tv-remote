/** Automatic device kind: is this install the screen, or the phone remote? Pure, so it is tested. */

export type DeviceSignals = {
  /** Android TV uiMode / tvOS, from Platform.isTV. */
  isTV?: boolean;
  os?: string;
  model?: string;
  brand?: string;
  manufacturer?: string;
  width?: number;
  height?: number;
};

const TV_WORDS = /(^|[^a-z])(tv|androidtv|googletv|maxhub|mediastar|bravia|webos|tizen|hisense|tcl|skyworth|coocaa|sharp aquos)([^a-z]|$)/i;

/**
 * A TV announces itself through uiMode; some large panels run plain Android, so a TV-ish
 * model on a big landscape panel also counts. Everything else is a phone: a wrong "phone"
 * on a panel is one settings tap to correct, a wrong "screen" on a phone would strand it.
 */
export function detectMode(signals: DeviceSignals): "phone" | "screen" {
  if (signals.isTV) return "screen";
  if (signals.os !== "android") return "phone";
  const name = `${signals.brand ?? ""} ${signals.manufacturer ?? ""} ${signals.model ?? ""}`;
  const width = signals.width ?? 0;
  const height = signals.height ?? 0;
  const bigLandscape = width >= 960 && width > height;
  return bigLandscape && TV_WORDS.test(name) ? "screen" : "phone";
}
