import { router } from "expo-router";
import { useState } from "react";
import { AccountPicker } from "@/features/accounts/AccountPicker";
import { useAccounts } from "@/features/accounts/queries";
import { useCurrency } from "@/features/auth/AuthProvider";
import { todayIso } from "@/lib/dates";
import { centsToAmount, formatCents, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Card, ErrorText, Field, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";

export default function TransferScreen() {
  const currency = useCurrency();
  const accounts = useAccounts();
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = accounts.data ?? [];
  const cents = parseCents(amount);
  const fromAcc = list.find((a) => a.account_id === from);
  const toAcc = list.find((a) => a.account_id === to);
  const valid = cents !== null && cents > 0 && !!fromAcc && !!toAcc;

  let effect = "";
  if (fromAcc && toAcc && cents) {
    const amt = formatCents(cents, fromAcc.currency ?? currency);
    if (toAcc.nature === "liability" && fromAcc.nature === "asset") effect = `Pays ${amt} off ${toAcc.name}.`;
    else if (fromAcc.nature === "liability" && toAcc.nature === "asset") effect = `Borrows ${amt} from ${fromAcc.name} into ${toAcc.name}.`;
    else effect = `Moves ${amt} from ${fromAcc.name} to ${toAcc.name}.`;
  }

  async function confirm() {
    if (!valid || from === null || to === null || cents === null) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_transfer", {
      p_from_account: from,
      p_to_account: to,
      p_amount: centsToAmount(cents),
      p_occurred_on: todayIso(),
      p_note: note.trim() || undefined,
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    router.back();
  }

  return (
    <Screen title="Transfer" back footer={<Button title="Confirm transfer" onPress={confirm} busy={busy} disabled={!valid} />}>
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" style={{ fontSize: 28, fontWeight: "700" }} />
      <SectionTitle>From</SectionTitle>
      <AccountPicker accounts={list} selected={from} disabledId={to} onSelect={setFrom} currency={currency} />
      <SectionTitle>To</SectionTitle>
      <AccountPicker accounts={list} selected={to} disabledId={from} onSelect={setTo} currency={currency} />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Card bill" />
      <Card style={{ backgroundColor: colors.soft, borderColor: colors.soft }}>
        <Muted>
          {effect ? `${effect} ` : ""}Transfers move money between your accounts and never count as spending.
        </Muted>
      </Card>
      <ErrorText>{error ?? accounts.error}</ErrorText>
    </Screen>
  );
}

