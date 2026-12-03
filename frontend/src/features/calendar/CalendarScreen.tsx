import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { addMonths, formatLongDate, monthTitle, toIsoDate, todayIso } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Avatar, Button, Card, Empty, ErrorText, ListRow, Muted, Screen } from "@/ui/components";
import { colors, radius } from "@/ui/theme";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHADES = [colors.white, "#E8F2FF", "#C7DDF8", "#8DBBF0", "#4A8BDF"];

export default function CalendarScreen() {
  const currency = useCurrency();
  const [month, setMonth] = useState(() => addMonths(new Date(), 0));
  const [selected, setSelected] = useState(todayIso());
  const monthIso = toIsoDate(month);

  const days = useAsync(async () => unwrap(await supabase.rpc("get_calendar_month", { p_month: monthIso })), [monthIso]);
  const month_total = useAsync(
    async () => unwrap(await supabase.rpc("get_month_total", { p_month: monthIso })),
    [monthIso],
  );
  const dayExpenses = useAsync(
    async () =>
      unwrap(
        await supabase
          .from("v_my_expenses")
          .select("transaction_id, description, merchant_name, category_name, my_share, total_amount, paid_by_name, i_paid, people_count, currency")
          .eq("occurred_on", selected)
          .order("transaction_id"),
      ),
    [selected],
  );

  const byDay = useMemo(() => new Map((days.data ?? []).map((d) => [d.occurred_on, d.my_spending])), [days.data]);
  const max = Math.max(0, ...byDay.values());

  // 6x7 grid starting on the Sunday on or before the 1st
  const cells = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [month]);

  function shade(amount: number | undefined): string {
    if (!amount || max <= 0) return SHADES[0];
    return SHADES[Math.min(4, 1 + Math.floor((amount / max) * 3.999))];
  }

  return (
    <Screen refreshing={days.loading} onRefresh={() => (days.reload(), dayExpenses.reload(), month_total.reload())}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Pressable onPress={() => setMonth((m) => addMonths(m, -1))} hitSlop={12} accessibilityLabel="Previous month">
          <Text style={{ fontSize: 28, color: colors.text }}>‹</Text>
        </Pressable>
        <Text style={{ fontSize: 20, fontWeight: "700", color: colors.text }}>{monthTitle(month)}</Text>
        <Pressable onPress={() => setMonth((m) => addMonths(m, 1))} hitSlop={12} accessibilityLabel="Next month">
          <Text style={{ fontSize: 28, color: colors.text }}>›</Text>
        </Pressable>
      </View>
      <Card style={{ backgroundColor: colors.soft, borderColor: colors.soft }}>
        <Muted>My spending this month</Muted>
        <Text style={{ fontSize: 24, fontWeight: "700", color: colors.text }}>{formatMoney(month_total.data, currency)}</Text>
      </Card>
      <ErrorText>{days.error ?? month_total.error}</ErrorText>

      <View>
        <View style={{ flexDirection: "row" }}>
          {WEEKDAYS.map((w) => (
            <Text key={w} style={{ flex: 1, textAlign: "center", fontSize: 11, color: colors.muted, fontWeight: "600" }}>
              {w}
            </Text>
          ))}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {cells.map((d) => {
            const iso = toIsoDate(d);
            const inMonth = d.getMonth() === month.getMonth();
            const amount = byDay.get(iso);
            const isSel = iso === selected;
            return (
              <Pressable
                key={iso}
                onPress={() => setSelected(iso)}
                accessibilityLabel={`${iso}${amount ? `, spent ${formatMoney(amount, currency)}` : ""}`}
                style={{ width: `${100 / 7}%`, aspectRatio: 0.9, padding: 2 }}
              >
                <View
                  style={{
                    flex: 1,
                    borderRadius: radius.sm,
                    backgroundColor: inMonth ? shade(amount) : colors.white,
                    borderWidth: isSel ? 2 : 0,
                    borderColor: colors.primary,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: inMonth ? 1 : 0.35,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>{d.getDate()}</Text>
                  {amount ? (
                    <Text style={{ fontSize: 9, color: colors.text }} numberOfLines={1}>
                      {Math.round(amount)}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, justifyContent: "flex-end", marginTop: 6 }}>
          <Muted>Less</Muted>
          {SHADES.slice(1).map((c) => (
            <View key={c} style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: c }} />
          ))}
          <Muted>More</Muted>
        </View>
      </View>

      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>{formatLongDate(selected)}</Text>
        <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>{formatMoney(byDay.get(selected) ?? 0, currency)}</Text>
      </View>
      <View>
        {dayExpenses.data?.length === 0 && <Empty>No spending on this day.</Empty>}
        {(dayExpenses.data ?? []).map((e, i, all) => {
          const name = e.merchant_name ?? e.description ?? e.category_name ?? "Expense";
          const meta = [e.category_name, e.i_paid ? "you paid" : `${e.paid_by_name} paid`, (e.people_count ?? 1) > 1 ? `${e.people_count} people` : null]
            .filter(Boolean)
            .join(" · ");
          return (
            <ListRow
              key={e.transaction_id}
              left={<Avatar name={name} />}
              title={name}
              subtitle={meta}
              right={formatMoney(e.my_share, e.currency ?? currency)}
              rightSub={(e.people_count ?? 1) > 1 ? `of ${formatMoney(e.total_amount, e.currency ?? currency)}` : undefined}
              onPress={() => router.push(`/expense/${e.transaction_id}`)}
              last={i === all.length - 1}
            />
          );
        })}
      </View>
      <Button title="+ Add expense on this day" variant="secondary" onPress={() => router.push({ pathname: "/expense/new", params: { date: selected } })} />
    </Screen>
  );
}
