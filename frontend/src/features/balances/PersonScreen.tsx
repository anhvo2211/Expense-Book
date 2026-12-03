import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { AccountPicker } from "@/features/accounts/AccountPicker";
import { useAccounts } from "@/features/accounts/queries";
import { useCurrency, useUserId } from "@/features/auth/AuthProvider";
import { formatShortDate, todayIso } from "@/lib/dates";
import { centsToAmount, centsToInput, formatMoney, parseCents, toCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { unwrap, unwrapMaybe, useAsync } from "@/lib/useAsync";
import { Avatar, Big, Button, Card, Empty, ErrorText, Field, ListRow, Loading, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";

export default function PersonScreen() {
  const me = useUserId();
  const currency = useCurrency();
  const { id } = useLocalSearchParams<{ id: string }>();
  const accounts = useAccounts();

  const data = useAsync(async () => {
    const friend = unwrapMaybe(await supabase.from("v_my_friends").select("*").eq("user_id", id).maybeSingle());
    const theirSplits = unwrap(await supabase.from("expense_splits").select("transaction_id").eq("user_id", id));
    const ids = theirSplits.map((s) => s.transaction_id);
    const filter = ids.length ? `paid_by.eq.${id},transaction_id.in.(${ids.join(",")})` : `paid_by.eq.${id}`;
    const expenses = unwrap(
      await supabase
        .from("v_my_expenses")
        .select("transaction_id, occurred_on, merchant_name, description, total_amount, my_share, i_paid, paid_by_name, currency")
        .or(filter)
        .order("occurred_on", { ascending: false })
        .limit(50),
    );
    return { friend, expenses };
  }, [id]);

  const balance = data.data?.friend?.balance ?? 0; // positive: they owe me
  const name = data.data?.friend?.display_name ?? "Friend";
  const isGuest = !!data.data?.friend?.is_guest;

  const [editedAmount, setAmount] = useState<string | null>(null);
  const [pickedAccount, setAccountId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Until the user edits it, the amount is the full balance.
  const amount = editedAmount ?? (balance !== 0 ? centsToInput(Math.abs(toCents(balance))) : "");
  const defaultAccount = accounts.data?.find((a) => a.is_default)?.account_id ?? null;
  const accountId = pickedAccount ?? defaultAccount;

  if (!data.data) {
    return (
      <Screen title="" back>
        {data.error ? <ErrorText>{data.error}</ErrorText> : <Loading />}
      </Screen>
    );
  }

  const cents = parseCents(amount);
  const theyOwe = balance > 0;
  const wallet = accounts.data?.find((a) => a.account_id === accountId);

  async function settle() {
    if (cents === null || accountId === null) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("settle_up", {
      p_from_user: theyOwe ? id : me,
      p_to_user: theyOwe ? me : id,
      p_amount: centsToAmount(cents),
      p_account_id: accountId,
      p_occurred_on: todayIso(),
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    setAmount(null);
    data.reload();
    accounts.reload();
  }

  const note = theyOwe
    ? `${name}'s payment lands in ${wallet?.name ?? "your wallet"} and is recorded as a settlement.${isGuest ? " As a guest, their side comes from outside your accounts." : ` It leaves ${name}'s default wallet.`}`
    : `Your payment leaves ${wallet?.name ?? "your wallet"} and is recorded as a settlement.${isGuest ? "" : ` It lands in ${name}'s default wallet.`}`;

  return (
    <Screen title={name} back refreshing={data.loading} onRefresh={data.reload}>
      <View style={{ alignItems: "center", gap: 6 }}>
        <Avatar name={name} size={56} />
        <Muted>{balance > 0 ? `${name} owes you` : balance < 0 ? `You owe ${name}` : "All settled up"}</Muted>
        <Big style={{ color: balance > 0 ? colors.success : colors.text }}>{formatMoney(Math.abs(balance), currency)}</Big>
      </View>

      <SectionTitle>Shared expenses</SectionTitle>
      <View>
        {data.data.expenses.length === 0 && <Empty>No shared expenses yet.</Empty>}
        {data.data.expenses.map((e, i, all) => (
          <ListRow
            key={e.transaction_id}
            title={e.merchant_name ?? e.description ?? "Expense"}
            subtitle={`${formatShortDate(e.occurred_on ?? "")} · ${e.i_paid ? "you paid" : `${e.paid_by_name} paid`} ${formatMoney(e.total_amount, e.currency ?? currency)}`}
            right={formatMoney(e.my_share, e.currency ?? currency)}
            rightSub="your share"
            onPress={() => router.push(`/expense/${e.transaction_id}`)}
            last={i === all.length - 1}
          />
        ))}
      </View>

      {balance !== 0 && (
        <Card>
          <SectionTitle>Settle up</SectionTitle>
          <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
          <Muted>{theyOwe ? "Into" : "From"}</Muted>
          <AccountPicker accounts={accounts.data ?? []} selected={accountId} onSelect={setAccountId} currency={currency} />
          <Muted>{note}</Muted>
          <ErrorText>{error}</ErrorText>
          <Button
            title={`Settle up ${cents ? formatMoney(centsToAmount(cents), currency) : ""}`}
            onPress={settle}
            busy={busy}
            disabled={!cents || cents <= 0 || accountId === null}
          />
        </Card>
      )}
    </Screen>
  );
}
