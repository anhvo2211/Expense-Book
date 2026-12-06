import { Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { useCategories } from "@/features/expenses/queries";
import { monthName } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Card, Empty, ErrorText, Muted, SectionTitle } from "@/ui/components";
import { colors, SERIES, SERIES_OTHER } from "@/ui/theme";
import { PieChart } from "./PieChart";

/**
 * This month at a glance: headline numbers and where the money went by
 * category. Every number comes from SQL (get_month_stats,
 * get_category_breakdown); the app only lays them out.
 */
export function Dashboard({ today, reloadKey }: { today: string; reloadKey: number }) {
  const currency = useCurrency();
  const money = (n: number | null | undefined) => formatMoney(n, currency);
  const stats = useAsync(async () => unwrap(await supabase.rpc("get_month_stats", { p_month: today, p_today: today }).single()), [today, reloadKey]);
  const categories = useCategories("expense");
  const breakdown = useAsync(async () => unwrap(await supabase.rpc("get_category_breakdown", { p_month: today })), [today, reloadKey]);

  const st = stats.data;
  const rows = breakdown.data ?? [];
  // A category keeps its color whatever its rank or month: slots go by category id, in a
  // fixed order, never cycled. "Other", uncategorized, and anything past slot 8 are gray.
  const slotOf = new Map(
    [...(categories.data ?? [])].sort((a, b) => a.category_id - b.category_id).map((c, i) => [c.category_id, i] as const),
  );
  const colorOf = (r: { category_id: number | null }) => {
    const slot = r.category_id === null ? undefined : slotOf.get(r.category_id);
    return slot !== undefined && slot < SERIES.length ? SERIES[slot] : SERIES_OTHER;
  };
  const month = monthName(new Date(`${today}T12:00:00`));
  const change = st?.change_pct;

  return (
    <View style={{ gap: 12 }}>
      <SectionTitle>{month} so far</SectionTitle>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Tile label="Spent" value={money(st?.spent)} color={colors.expense} />
        <Tile label="Earned" value={money(st?.earned)} color={colors.income} />
      </View>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Tile label="Net" value={money(st?.net)} />
        <Tile label="Per day" value={money(st?.avg_per_day)} />
      </View>
      <Card style={{ gap: 6 }}>
        <Line label="vs last month">
          {change === null || change === undefined
            ? "—"
            : `${change > 0 ? "▲" : change < 0 ? "▼" : ""} ${Math.abs(change)}% ${change > 0 ? "more" : change < 0 ? "less" : "the same"} (${money(st?.last_month_spent)})`}
        </Line>
        <Line label="Expenses">{String(st?.expense_count ?? 0)}</Line>
        <Line label="Biggest expense">{st?.biggest_amount ? `${money(st.biggest_amount)} · ${st.biggest_place}` : "—"}</Line>
        <Line label="Top place">{st?.top_place ? `${st.top_place} · ${money(st.top_place_amount)}` : "—"}</Line>
      </Card>

      <SectionTitle>Spending by category</SectionTitle>
      <Card style={{ gap: 12 }}>
        {rows.length === 0 && !breakdown.loading ? (
          <Empty>No spending yet this month.</Empty>
        ) : (
          <>
            <View style={{ alignItems: "center" }}>
              <PieChart
                slices={rows.map((r) => ({ key: `${r.category_id}-${r.name}`, pct: r.pct ?? 0, color: colorOf(r) }))}
                label={`Spending by category: ${rows.map((r) => `${r.name} ${r.pct}%`).join(", ")}`}
              />
            </View>
            {/* The legend: a swatch per row, with the figures the pie cannot show exactly. */}
            <View style={{ gap: 10 }}>
              {rows.map((r) => (
                <View key={`${r.category_id}-${r.name}`} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: colorOf(r) }} />
                  <Text style={{ flex: 1, color: colors.text, fontSize: 15 }} numberOfLines={1}>
                    {r.name}
                  </Text>
                  <Text style={{ color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{money(r.amount)}</Text>
                  <Text style={{ width: 52, textAlign: "right", color: colors.muted, fontVariant: ["tabular-nums"] }}>{r.pct}%</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </Card>
      <ErrorText>{stats.error ?? breakdown.error ?? categories.error}</ErrorText>
    </View>
  );
}

function Tile({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Card style={{ flex: 1, gap: 2 }}>
      <Muted>{label}</Muted>
      <Text style={{ fontSize: 20, fontWeight: "700", color: color ?? colors.text, fontVariant: ["tabular-nums"] }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </Card>
  );
}

function Line({ label, children }: { label: string; children: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
      <Muted>{label}</Muted>
      <Text style={{ flex: 1, textAlign: "right", color: colors.text, fontWeight: "500" }} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}
