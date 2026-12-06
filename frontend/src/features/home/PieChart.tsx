import Svg, { Circle, Path } from "react-native-svg";
import { colors } from "@/ui/theme";

export interface Slice {
  key: string;
  pct: number; // share of the whole, from SQL
  color: string;
}

/**
 * A pie of shares. Geometry only: angles come from the percentages SQL
 * returned, so the app does no money arithmetic. Slices are separated by a
 * thin surface-colored stroke so neighbours stay distinct.
 */
export function PieChart({ slices, size = 180, label }: { slices: Slice[]; size?: number; label: string }) {
  const r = size / 2;
  const total = slices.reduce((s, x) => s + x.pct, 0);
  const shown = slices.filter((s) => s.pct > 0);

  if (total <= 0 || shown.length === 0) return null;
  if (shown.length === 1) {
    return (
      <Svg width={size} height={size} accessibilityLabel={label}>
        <Circle cx={r} cy={r} r={r - 1} fill={shown[0].color} />
      </Svg>
    );
  }

  // Each slice's start and end angle, from 12 o'clock clockwise.
  const arcs = shown.map((s, i) => {
    const before = shown.slice(0, i).reduce((sum, x) => sum + x.pct, 0);
    const start = -Math.PI / 2 + (before / total) * Math.PI * 2;
    return { ...s, start, angle: (s.pct / total) * Math.PI * 2 };
  });
  return (
    <Svg width={size} height={size} accessibilityLabel={label}>
      {arcs.map(({ start, angle, ...s }) => {
        const end = start + angle;
        const x1 = r + r * Math.cos(start);
        const y1 = r + r * Math.sin(start);
        const x2 = r + r * Math.cos(end);
        const y2 = r + r * Math.sin(end);
        const large = angle > Math.PI ? 1 : 0;
        const d = `M ${r} ${r} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
        return <Path key={s.key} d={d} fill={s.color} stroke={colors.white} strokeWidth={2} strokeLinejoin="round" />;
      })}
    </Svg>
  );
}
