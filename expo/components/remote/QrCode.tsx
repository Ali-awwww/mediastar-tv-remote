import { View } from "react-native";
import Svg, { Rect } from "react-native-svg";
import { toQR } from "toqr";

/** A QR drawn from the tiny toqr encoder (13 KB) with the SVG renderer the app already ships. */
export function QrCode({ value, size = 180 }: { value: string; size?: number }) {
  const modules = toQR(value);
  const side = Math.round(Math.sqrt(modules.length));
  const quiet = 2;
  const total = side + quiet * 2;
  const runs: { x: number; y: number; width: number }[] = [];
  for (let y = 0; y < side; y++) {
    let x = 0;
    while (x < side) {
      if (!modules[y * side + x]) {
        x++;
        continue;
      }
      let width = 1;
      while (x + width < side && modules[y * side + x + width]) width++;
      runs.push({ x: x + quiet, y: y + quiet, width });
      x += width;
    }
  }
  return (
    <View
      accessibilityLabel={`رمز QR: ${value}`}
      style={{ width: size, height: size, backgroundColor: "#ffffff", borderRadius: 12, overflow: "hidden" }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${total} ${total}`}>
        <Rect x={0} y={0} width={total} height={total} fill="#ffffff" />
        {runs.map((run) => (
          <Rect key={`${run.x}-${run.y}`} x={run.x} y={run.y} width={run.width} height={1} fill="#000000" />
        ))}
      </Svg>
    </View>
  );
}
