import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAuth } from "@/features/auth/AuthProvider";
import { todayIso } from "@/lib/dates";
import { centsToAmount, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Big, Button, Card, Chip, ChipRow, ErrorText, Field, LinkText, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";
import { useAccountTypes, type AccountType } from "./queries";

interface Row {
  key: string;
  typeId: number;
  name: string;
  amount: string; // what is in it now (or owed on it), required
  limit: string; // credit limit, optional, liabilities only
}

let seq = 0;
function newRow(t: AccountType): Row {
  seq += 1;
  return { key: `acc-${seq}`, typeId: t.account_type_id, name: t.name, amount: "", limit: "" };
}

/**
 * First run: the user creates the accounts they use and enters what is in
 * each one now. Shown until they own at least one account; everything is
 * created in one call (create_wallets), so a mistake leaves nothing half done.
 */
export default function SetupScreen() {
  const { profile, refreshSetup } = useAuth();
  const types = useAccountTypes();
  const [edited, setEdited] = useState<Row[] | null>(null); // null until the user changes the list
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start with Cash and Debit Card; the user removes or adds as needed.
  const typeList = useMemo(() => types.data ?? [], [types.data]);
  const defaults = useMemo(
    () =>
      typeList
        .filter((t) => t.user_id === null && (t.name === "Cash" || t.name === "Debit Card"))
        .map((t): Row => ({ key: `default-${t.account_type_id}`, typeId: t.account_type_id, name: t.name, amount: "", limit: "" })),
    [typeList],
  );
  const rows = edited ?? defaults;
  const setRows = (change: (rs: Row[]) => Row[]) => setEdited(change(rows));

  const typeOf = (id: number) => typeList.find((t) => t.account_type_id === id);
  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const parsed = rows.map((r) => ({
    row: r,
    type: typeOf(r.typeId),
    amount: r.amount.trim() === "" ? null : parseCents(r.amount),
    limit: r.limit.trim() === "" ? null : parseCents(r.limit),
  }));
  const names = rows.map((r) => r.name.trim().toLowerCase());
  const duplicate = names.some((n, i) => n && names.indexOf(n) !== i);
  const valid =
    rows.length > 0 &&
    !duplicate &&
    parsed.every((p) => p.row.name.trim() && p.type && p.amount !== null && (p.row.limit.trim() === "" || (p.limit !== null && p.limit > 0)));

  async function save() {
    setBusy(true);
    setError(null);
    const wallets = parsed.map((p) => ({
      name: p.row.name.trim(),
      account_type_id: p.row.typeId,
      opening_balance: centsToAmount(p.amount ?? 0),
      credit_limit: p.type?.nature === "liability" && p.limit ? centsToAmount(p.limit) : null,
    }));
    const { error } = await supabase.rpc("create_wallets", { p_wallets: wallets, p_occurred_on: todayIso() });
    if (error) {
      setBusy(false);
      return setError(errorMessage(error));
    }
    await refreshSetup(); // leaves setup for the home screen
  }

  return (
    <Screen
      footer={
        <>
          {duplicate && <Text style={{ textAlign: "center", color: colors.warning }}>Give each account a different name.</Text>}
          <Button title={rows.length === 1 ? "Create account" : `Create ${rows.length} accounts`} onPress={save} busy={busy} disabled={!valid} />
        </>
      }
    >
      <View style={{ gap: 6, marginTop: 24 }}>
        <Big>Welcome{profile?.display_name ? `, ${profile.display_name}` : ""}</Big>
        <Muted>Add the accounts you use and how much is in each one right now. You can add more later.</Muted>
      </View>

      <SectionTitle>Add an account</SectionTitle>
      <ChipRow>
        {typeList.map((t) => (
          <Chip key={t.account_type_id} label={`+ ${t.name}`} onPress={() => setRows((rs) => [...rs, newRow(t)])} />
        ))}
      </ChipRow>

      {parsed.map(({ row, type }) => {
        const liability = type?.nature === "liability";
        return (
          <Card key={row.key} style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.muted }}>
                {type?.name ?? "Account"} · {liability ? "money you owe" : "money you have"}
              </Text>
              <Pressable onPress={() => setRows((rs) => rs.filter((r) => r.key !== row.key))} hitSlop={8} accessibilityLabel={`Remove ${row.name || "account"}`}>
                <Text style={{ color: colors.muted, fontSize: 20 }}>×</Text>
              </Pressable>
            </View>
            <Field label="Name" value={row.name} onChangeText={(v) => update(row.key, { name: v })} maxLength={60} />
            <Field
              label={liability ? "Amount you owe now" : "Amount in it now"}
              value={row.amount}
              onChangeText={(v) => update(row.key, { amount: v })}
              keyboardType="decimal-pad"
              placeholder="0.00"
              hint={liability ? "A positive number, or 0 if you owe nothing." : "Enter 0 if it is empty."}
            />
            {type?.name === "Credit Card" && (
              <Field label="Credit limit (optional)" value={row.limit} onChangeText={(v) => update(row.key, { limit: v })} keyboardType="decimal-pad" placeholder="1500.00" />
            )}
          </Card>
        );
      })}
      {rows.length === 0 && !types.loading && <Muted>Pick at least one account type above.</Muted>}

      <Muted>Your first cash, debit or saving account becomes your default wallet: repayments from friends land there.</Muted>
      <ErrorText>{error ?? types.error}</ErrorText>
      <LinkText onPress={() => supabase.auth.signOut()}>Sign out</LinkText>
    </Screen>
  );
}
