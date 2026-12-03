import { router } from "expo-router";
import { useState } from "react";
import { centsToAmount, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Chip, ChipRow, ErrorText, Field, Muted, Screen, SectionTitle } from "@/ui/components";
import { useAccountTypes } from "./queries";

export default function AddAccountScreen() {
  const types = useAccountTypes();
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState<number | null>(null);
  const [opening, setOpening] = useState("");
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const type = types.data?.find((t) => t.account_type_id === typeId);
  const isLiability = type?.nature === "liability";
  const openingCents = opening.trim() === "" ? 0 : parseCents(opening);
  const limitCents = limit.trim() === "" ? null : parseCents(limit);
  const valid = !!name.trim() && !!type && openingCents !== null && (limit.trim() === "" || (limitCents !== null && limitCents > 0));

  async function save() {
    if (!type || openingCents === null) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_wallet", {
      p_name: name,
      p_account_type_id: type.account_type_id,
      p_opening_balance: centsToAmount(openingCents),
      p_credit_limit: isLiability && limitCents ? centsToAmount(limitCents) : undefined,
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    router.back();
  }

  return (
    <Screen title="Add account" back footer={<Button title="Save account" onPress={save} busy={busy} disabled={!valid} />}>
      <SectionTitle>Type</SectionTitle>
      <ChipRow>
        {(types.data ?? []).map((t) => (
          <Chip key={t.account_type_id} label={`${t.name} · ${t.nature}`} on={t.account_type_id === typeId} onPress={() => setTypeId(t.account_type_id)} />
        ))}
      </ChipRow>
      <Field label="Name" value={name} onChangeText={setName} placeholder={isLiability ? "Visa, or Mom" : "Everyday Debit"} />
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
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
