import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { useCategories } from "@/features/expenses/queries";
import { monthName, todayIso } from "@/lib/dates";
import { centsToAmount, centsToInput, formatMoney, parseCents, toCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Button, Card, Chip, ChipRow, Empty, ErrorText, Field, LinkText, Muted, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";

/**
 * Monthly budgets: one for all spending and/or one per expense category.
 * Spent and remaining come from SQL (get_budget_progress); writes go through
 * set_budget / delete_budget.
 */
export function BudgetsSection() {
  const currency = useCurrency();
  const money = (n: number | null | undefined) => formatMoney(n, currency);
  const today = todayIso();
  const progress = useAsync(async () => unwrap(await supabase.rpc("get_budget_progress", { p_month: today })), [today]);
  const categories = useCategories("expense");

  const [editing, setEditing] = useState<{ categoryId: number | null } | null>(null); // the form is open
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = progress.data ?? [];
  const cents = parseCents(amount);

  function open(categoryId: number | null, current?: number | null) {
    setError(null);
    setEditing({ categoryId });
    setAmount(current ? centsToInput(toCents(current)) : "");
  }

  async function save() {
    if (!editing || cents === null || cents <= 0) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("set_budget", { p_amount: centsToAmount(cents), p_category_id: editing.categoryId ?? undefined });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    setEditing(null);
    setAmount("");
    progress.reload();
  }

  function remove(id: number, name: string) {
    Alert.alert(`Remove the ${name} budget?`, undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          const { error } = await supabase.rpc("delete_budget", { p_budget_id: id });
          if (error) setError(errorMessage(error));
          progress.reload();
        },
      },
    ]);
  }

  return (
    <View style={{ gap: 10 }}>
      <SectionTitle right={<LinkText onPress={() => (editing ? setEditing(null) : open(null))}>{editing ? "Cancel" : "+ Add budget"}</LinkText>}>
        Budgets · {monthName(new Date(`${today}T12:00:00`))}
      </SectionTitle>

      {editing && (
        <Card style={{ gap: 10 }}>
          <Muted>Budget for</Muted>
          <ChipRow>
            <Chip label="All spending" on={editing.categoryId === null} onPress={() => setEditing({ categoryId: null })} />
            {(categories.data ?? []).map((c) => (
              <Chip key={c.category_id} label={c.label} on={editing.categoryId === c.category_id} onPress={() => setEditing({ categoryId: c.category_id })} />
            ))}
          </ChipRow>
          <Field label="Each month" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="500.00" />
          <Button title="Save budget" onPress={save} busy={busy} disabled={cents === null || cents <= 0} />
          <Muted>Setting a budget that already exists changes its amount.</Muted>
        </Card>
      )}

      {!progress.loading && list.length === 0 && !editing && <Empty>No budgets yet. Add one to see how much you have left each month.</Empty>}
      {list.map((b) => {
        const over = (b.remaining ?? 0) < 0;
        const used = Math.min(b.pct_used ?? 0, 100); // the bar stops at full; the label says by how much it is over
        return (
          <Pressable
            key={b.budget_id}
            onPress={() => open(b.category_id, b.budget)}
            onLongPress={() => b.budget_id !== null && remove(b.budget_id, b.name ?? "")}
            accessibilityRole="button"
            accessibilityHint="Tap to change, long-press to remove"
          >
            <Card style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text, flex: 1 }} numberOfLines={1}>
                  {b.name}
                </Text>
                <Text style={{ color: colors.text, fontVariant: ["tabular-nums"] }}>
                  {money(b.spent)} <Text style={{ color: colors.muted }}>of {money(b.budget)}</Text>
                </Text>
              </View>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.softer, overflow: "hidden" }}>
                <View style={{ width: `${used}%`, height: 8, borderRadius: 4, backgroundColor: over ? colors.expense : colors.primary }} />
              </View>
              <Text style={{ fontSize: 13, color: over ? colors.expense : colors.muted, fontWeight: over ? "600" : "400" }}>
                {over ? `⚠ Over by ${money(-(b.remaining ?? 0))}` : `${money(b.remaining)} left · ${b.pct_used}% used`}
              </Text>
            </Card>
          </Pressable>
        );
      })}
      {list.length > 0 && <Muted>Tap a budget to change it, or press and hold to remove it.</Muted>}
      <ErrorText>{error ?? progress.error ?? categories.error}</ErrorText>
    </View>
  );
}
