import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { addMonths, formatLongDate, monthName, monthTitle, toIsoDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Card, Empty, ErrorText, Field, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { DaySheet } from "./DaySheet";
import { TransactionRow, matchesSearch, useMonthTransactions, type MyTransaction } from "./transactions";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// Light red tints for how much was spent; light enough that the red and green amounts stay readable.
const SHADES = [colors.white, "#FDF0EF", "#FADCD9", "#F6C4BF", "#F0A8A1"];

export default function CalendarScreen() {
  const currency = useCurrency();
  const [month, setMonth] = useState(() => addMonths(new Date(), 0));
  const [selected, setSelected] = useState<string | null>(null); // the day whose sheet is open
  const [search, setSearch] = useState("");
  const monthIso = toIsoDate(month);

  const days = useAsync(async () => unwrap(await supabase.rpc("get_calendar_month", { p_month: monthIso })), [monthIso]);
  const month_total = useAsync(
    async () => unwrap(await supabase.rpc("get_month_total", { p_month: monthIso })),
    [monthIso],
  );
  const monthTx = useMonthTransactions(month);
  const allTx = useMemo(() => monthTx.data ?? [], [monthTx.data]);
  const dayTx = useMemo(() => allTx.filter((t) => t.occurred_on === selected), [allTx, selected]);
  // Search results, grouped by day (newest first, as loaded).
  const groups = useMemo(() => {
    const out: { day: string; items: MyTransaction[] }[] = [];
    for (const t of allTx.filter((x) => matchesSearch(x, search))) {
      const day = t.occurred_on ?? "";
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1)!.items.push(t);
    }
    return out;
  }, [allTx, search]);

  function openDay(d: Date) {
    // A greyed-out day of the next or previous month moves the calendar there.
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    setSelected(toIsoDate(d));
  }

  const byDay = useMemo(() => new Map((days.data ?? []).map((d) => [d.occurred_on, d.my_spending])), [days.data]);
  const incomeByDay = useMemo(() => new Map((days.data ?? []).map((d) => [d.occurred_on, d.my_income])), [days.data]);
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
    <Screen refreshing={days.loading} onRefresh={() => (days.reload(), monthTx.reload(), month_total.reload())}>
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
      <ErrorText>{days.error ?? month_total.error ?? monthTx.error}</ErrorText>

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
            const earned = incomeByDay.get(iso);
            const isSel = iso === selected;
            return (
              <Pressable
                key={iso}
                onPress={() => openDay(d)}
                accessibilityLabel={`${iso}${amount ? `, spent ${formatMoney(amount, currency)}` : ""}${earned ? `, earned ${formatMoney(earned, currency)}` : ""}`}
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
                    <Text style={{ fontSize: 9, fontWeight: "600", color: colors.expense }} numberOfLines={1} adjustsFontSizeToFit>
                      -{amount.toFixed(2)}
                    </Text>
                  ) : null}
                  {earned ? (
                    <Text style={{ fontSize: 9, fontWeight: "600", color: colors.income }} numberOfLines={1} adjustsFontSizeToFit>
                      +{earned.toFixed(2)}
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

      <SectionTitle>Transactions in {monthName(month)}</SectionTitle>
      <Field
        label="Search"
        value={search}
        onChangeText={setSearch}
        placeholder="Restaurant, account, category, amount…"
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      {!monthTx.loading && allTx.length === 0 && <Empty>No transactions this month. Tap a day to log one.</Empty>}
      {allTx.length > 0 && groups.length === 0 && <Empty>Nothing matches “{search.trim()}”.</Empty>}
      {groups.map((g) => (
        <View key={g.day}>
          <Text style={{ fontSize: 13, fontWeight: "700", color: colors.muted, marginBottom: 2 }}>{formatLongDate(g.day)}</Text>
          {g.items.map((t, i) => (
            <TransactionRow key={t.transaction_id} t={t} currency={currency} last={i === g.items.length - 1} />
          ))}
        </View>
      ))}

      <DaySheet
        date={selected}
        spending={selected ? (byDay.get(selected) ?? 0) : 0}
        income={selected ? (incomeByDay.get(selected) ?? 0) : 0}
        transactions={dayTx}
        loading={monthTx.loading}
        currency={currency}
        onClose={() => setSelected(null)}
      />
    </Screen>
  );
}
