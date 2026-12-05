import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { AccountPicker } from "@/features/accounts/AccountPicker";
import { useAccounts } from "@/features/accounts/queries";
import { useCurrency } from "@/features/auth/AuthProvider";
import { ReceiptCapture, type CapturedReceipt } from "@/features/scan/ReceiptCapture";
import { parseIsoDate, todayIso } from "@/lib/dates";
import { centsToAmount, centsToInput, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Screen, SectionTitle } from "@/ui/components";

/** Money coming in: pay, a refund, a gift. Saved with create_income. */
export default function IncomeScreen() {
  const currency = useCurrency();
  const params = useLocalSearchParams<{ date?: string }>();
  const accounts = useAccounts();
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState("");
  const [date, setDate] = useState(params.date ?? todayIso());
  const [picked, setAccountId] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<CapturedReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Until the user picks one, the money goes into the default wallet.
  const list = accounts.data ?? [];
  const accountId = picked ?? list.find((a) => a.is_default)?.account_id ?? null;

  const cents = parseCents(amount);
  const valid = cents !== null && cents > 0 && accountId !== null && parseIsoDate(date) !== null;

  async function save() {
    if (!valid || cents === null || accountId === null) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_income", {
      p_account_id: accountId,
      p_amount: centsToAmount(cents),
      p_occurred_on: date,
      p_description: source.trim() || undefined,
      p_attachment_id: receipt?.attachmentId,
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    if (router.canGoBack()) router.back();
    else router.replace("/calendar");
  }

  return (
    <Screen title="Log income" back footer={<Button title="Save income" onPress={save} busy={busy} disabled={!valid} />}>
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" style={{ fontSize: 28, fontWeight: "700" }} />
      <Field label="From" value={source} onChangeText={setSource} placeholder="Salary, refund, gift…" maxLength={200} />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
      <SectionTitle>Into account</SectionTitle>
      <AccountPicker accounts={list} selected={accountId} onSelect={setAccountId} currency={currency} />
      <ReceiptCapture
        value={receipt}
        onChange={setReceipt}
        onRead={(d) => {
          if (!amount.trim() && d.total_cents.value) setAmount(centsToInput(d.total_cents.value));
          if (!source.trim() && d.merchant_name.value) setSource(d.merchant_name.value);
          if (d.occurred_on.value) setDate(d.occurred_on.value);
        }}
      />
      <ErrorText>{error ?? accounts.error}</ErrorText>
    </Screen>
  );
}
