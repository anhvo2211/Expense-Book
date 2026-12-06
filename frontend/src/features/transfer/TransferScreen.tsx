import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { AccountPicker } from "@/features/accounts/AccountPicker";
import { useAccounts } from "@/features/accounts/queries";
import { useCurrency } from "@/features/auth/AuthProvider";
import { ReceiptCapture, type CapturedReceipt } from "@/features/scan/ReceiptCapture";
import { parseIsoDate, todayIso } from "@/lib/dates";
import { centsToAmount, centsToInput, formatCents, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Card, ErrorText, Field, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";

export default function TransferScreen() {
  const currency = useCurrency();
  const params = useLocalSearchParams<{ date?: string }>();
  const accounts = useAccounts();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(params.date ?? todayIso());
  const [receipt, setReceipt] = useState<CapturedReceipt | null>(null);
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = accounts.data ?? [];
  const cents = parseCents(amount);
  const fromAcc = list.find((a) => a.account_id === from);
  const toAcc = list.find((a) => a.account_id === to);
  const valid = cents !== null && cents > 0 && !!fromAcc && !!toAcc && parseIsoDate(date) !== null;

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
      p_occurred_on: date,
      p_note: note.trim() || undefined,
      p_attachment_id: receipt?.attachmentId,
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    // Back to the calendar, which reloads and shows the new transaction.
    router.dismissAll();
    router.navigate("/calendar");
  }

  return (
    <Screen title="Transfer" back footer={<Button title="Save" onPress={confirm} busy={busy} disabled={!valid} />}>
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" style={{ fontSize: 28, fontWeight: "700" }} />
      <SectionTitle>From</SectionTitle>
      <AccountPicker accounts={list} selected={from} disabledId={to} onSelect={setFrom} currency={currency} />
      <SectionTitle>To</SectionTitle>
      <AccountPicker accounts={list} selected={to} disabledId={from} onSelect={setTo} currency={currency} />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Card bill" />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
      <ReceiptCapture
        value={receipt}
        onChange={setReceipt}
        onRead={(d) => {
          if (!amount.trim() && d.total_cents.value) setAmount(centsToInput(d.total_cents.value));
          if (!note.trim() && d.merchant_name.value) setNote(d.merchant_name.value);
          if (d.occurred_on.value) setDate(d.occurred_on.value);
        }}
      />
      <Card style={{ backgroundColor: colors.soft, borderColor: colors.soft }}>
        <Muted>
          {effect ? `${effect} ` : ""}Transfers move money between your accounts and never count as spending.
        </Muted>
      </Card>
      <ErrorText>{error ?? accounts.error}</ErrorText>
    </Screen>
  );
}

