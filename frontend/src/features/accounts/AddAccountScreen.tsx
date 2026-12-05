import { router } from "expo-router";
import { useState } from "react";
import { todayIso } from "@/lib/dates";
import { centsToAmount, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Muted, Screen, SectionTitle } from "@/ui/components";
import { CategoryPicker, categoryPayload, describeCategory, type Category, type NewCategory } from "./CategoryPicker";
import { useAccountTypes } from "./queries";

export default function AddAccountScreen() {
  const types = useAccountTypes();
  const [category, setCategory] = useState<Category | null>(null);
  const [added, setAdded] = useState<NewCategory[]>([]);
  const [name, setName] = useState("");
  const [opening, setOpening] = useState("");
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const info = describeCategory(category, types.data ?? [], added);
  const isLiability = info?.nature === "liability";
  // A blank name falls back to the category's name ("Cash").
  const finalName = name.trim() || info?.label || "";
  const openingCents = opening.trim() === "" ? 0 : parseCents(opening);
  const limitCents = limit.trim() === "" ? null : parseCents(limit);
  const valid =
    !!category && !!info && !!finalName && openingCents !== null && (limit.trim() === "" || (limitCents !== null && limitCents > 0));

  async function save() {
    if (!category || openingCents === null) return;
    setBusy(true);
    setError(null);
    // create_wallets (with one element) also creates a custom category, in the same transaction.
    const { error } = await supabase.rpc("create_wallets", {
      p_wallets: [
        {
          name: finalName,
          ...categoryPayload(category, added),
          opening_balance: centsToAmount(openingCents),
          credit_limit: isLiability && limitCents ? centsToAmount(limitCents) : null,
        },
      ],
      p_occurred_on: todayIso(),
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    router.back();
  }

  return (
    <Screen title="Add account" back footer={<Button title="Save account" onPress={save} busy={busy} disabled={!valid} />}>
      <SectionTitle>Category</SectionTitle>
      <CategoryPicker types={types.data ?? []} added={added} value={category} onChange={setCategory} onAdd={(c) => setAdded((cs) => [...cs, c])} />
      <Field
        label="Account name"
        value={name}
        onChangeText={setName}
        placeholder={info?.label || (isLiability ? "Visa, or Mom" : "Everyday Debit")}
        hint={info?.label ? `Leave blank to call it "${info.label}".` : undefined}
        maxLength={60}
      />
      <Field
        label={isLiability ? "Amount you owe now" : "Current balance"}
        value={opening}
        onChangeText={setOpening}
        keyboardType="decimal-pad"
        placeholder="0.00"
        hint={isLiability ? "Enter what you owe as a positive number." : undefined}
      />
      {isLiability && <Field label="Credit limit (credit cards only)" value={limit} onChangeText={setLimit} keyboardType="decimal-pad" placeholder="1500.00" />}
      <Muted>Your first asset account becomes your default wallet: repayments from friends land there.</Muted>
      <ErrorText>{error ?? types.error}</ErrorText>
    </Screen>
  );
}
