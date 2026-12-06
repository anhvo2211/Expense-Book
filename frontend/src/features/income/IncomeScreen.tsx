import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { AccountPicker } from "@/features/accounts/AccountPicker";
import { useAccounts } from "@/features/accounts/queries";
import { useCurrency, useUserId } from "@/features/auth/AuthProvider";
import { useCategories } from "@/features/expenses/queries";
import { ReceiptCapture, type CapturedReceipt } from "@/features/scan/ReceiptCapture";
import { parseIsoDate, todayIso } from "@/lib/dates";
import { centsToAmount, centsToInput, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Chip, ChipRow, ErrorText, Field, Screen, SectionTitle } from "@/ui/components";

/** Money coming in: pay, a refund, a gift. Saved with create_income. */
export default function IncomeScreen() {
  const currency = useCurrency();
  const me = useUserId();
  const categories = useCategories("income");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newCategory, setNewCategory] = useState("");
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

  // Income categories are the user's own rows in `categories` (kind = income).
  async function addCategory() {
    setError(null);
    const { data, error } = await supabase
      .from("categories")
      .insert({ user_id: me, name: newCategory.trim(), kind: "income" })
      .select("category_id")
      .single();
    if (error) return setError(errorMessage(error));
    setCategoryId(data.category_id);
    setNewCategory("");
    setAdding(false);
    categories.reload();
  }

  async function save() {
    if (!valid || cents === null || accountId === null) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_income", {
      p_account_id: accountId,
      p_amount: centsToAmount(cents),
      p_occurred_on: date,
      p_description: source.trim() || undefined,
      p_category_id: categoryId ?? undefined,
      p_attachment_id: receipt?.attachmentId,
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    // Back to the calendar, which reloads and shows the new transaction.
    router.dismissAll();
    router.navigate("/calendar");
  }

  return (
    <Screen title="Log income" back footer={<Button title="Save" onPress={save} busy={busy} disabled={!valid} />}>
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" style={{ fontSize: 28, fontWeight: "700" }} />
      <SectionTitle>From</SectionTitle>
      <ChipRow>
        {(categories.data ?? []).map((c) => (
          <Chip key={c.category_id} label={c.label} on={c.category_id === categoryId} onPress={() => setCategoryId(c.category_id === categoryId ? null : c.category_id)} />
        ))}
        <Chip label={adding ? "Cancel" : "+ Add"} on={adding} onPress={() => setAdding(!adding)} />
      </ChipRow>
      {adding && (
        <>
          <Field label="New income category" value={newCategory} onChangeText={setNewCategory} placeholder="Tutoring" maxLength={40} autoFocus />
          <Button title="Add category" variant="secondary" onPress={addCategory} disabled={!newCategory.trim()} />
        </>
      )}
      <Field label="Note (optional)" value={source} onChangeText={setSource} placeholder="December paycheck" maxLength={200} />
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
      <ErrorText>{error ?? accounts.error ?? categories.error}</ErrorText>
    </Screen>
  );
}
