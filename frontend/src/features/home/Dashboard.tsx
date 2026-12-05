import { Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { monthName } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Card, Empty, ErrorText, Muted, SectionTitle } from "@/ui/components";
import { colors, SERIES, SERIES_OTHER } from "@/ui/theme";

/**
 * This month at a glance: headline numbers and where the money went by
 * category. Every number comes from SQL (get_month_stats,
 * get_category_breakdown); the app only lays them out.
 */
export function Dashboard({ today, reloadKey }: { today: string; reloadKey: number }) {
  const currency = useCurrency();
  const money = (n: number | null | undefined) => formatMoney(n, currency);
  const stats = useAsync(async () => unwrap(await supabase.rpc("get_month_stats", { p_month: today, p_today: today }).single()), [today, reloadKey]);
  const breakdown = useAsync(async () => unwrap(await supabase.rpc("get_category_breakdown", { p_month: today })), [today, reloadKey]);

  const st = stats.data;
  const rows = breakdown.data ?? [];
  const maxPct = Math.max(0, ...rows.map((r) => r.pct ?? 0)); // the longest bar; scaling for display only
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
            {/* Ranked horizontal bars, largest first, one hue: bars on one baseline compare
                more exactly than slices. Each bar's length is relative to the largest category. */}
            <View style={{ gap: 12 }} accessibilityLabel={`Spending by category: ${rows.map((r) => `${r.name} ${r.pct}%`).join(", ")}`}>
              {rows.map((r) => (
                <View key={`${r.category_id}-${r.name}`} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                    <Text style={{ flex: 1, color: colors.text, fontSize: 15 }} numberOfLines={1}>
                      {r.name}
                    </Text>
                    <Text style={{ color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{money(r.amount)}</Text>
                    <Text style={{ width: 52, textAlign: "right", color: colors.muted, fontVariant: ["tabular-nums"] }}>{r.pct}%</Text>
                  </View>
                  <View style={{ height: 8, flexDirection: "row" }}>
                    <View
                      style={{
                        width: `${maxPct > 0 ? Math.max(((r.pct ?? 0) / maxPct) * 100, 1) : 0}%`,
                        backgroundColor: r.category_id === null && r.name === "Other" ? SERIES_OTHER : SERIES[0],
                        borderTopRightRadius: 4,
                        borderBottomRightRadius: 4,
                      }}
                    />
                  </View>
                </View>
              ))}
            </View>
          </>
        )}
      </Card>
      <ErrorText>{stats.error ?? breakdown.error}</ErrorText>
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
