import { router } from "expo-router";
import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { todayIso } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { unwrap, useAsync } from "@/lib/useAsync";
import { errorMessage, supabase, type Enums } from "@/lib/supabase";
import { Button, Card, ErrorText, Field, LinkText, ListRow, Muted, Screen, SectionTitle, Segmented } from "@/ui/components";
import { colors } from "@/ui/theme";
import { accountMeta, useAccountTypes, useAccounts, type AccountBalance } from "./queries";

export default function AccountsScreen() {
  const currency = useCurrency();
  const [showArchived, setShowArchived] = useState(false);
  const accounts = useAccounts({ includeArchived: showArchived });
  const types = useAccountTypes();
  const [error, setError] = useState<string | null>(null);

  const [typeName, setTypeName] = useState("");
  const [typeNature, setTypeNature] = useState<Enums<"account_nature">>("asset");
  const [addingType, setAddingType] = useState(false);
  const [busy, setBusy] = useState(false);

  // Totals come from SQL (home-currency accounts only); the app never adds money up.
  const totals = useAsync(async () => unwrap(await supabase.rpc("get_home_summary", { p_today: todayIso() }).single()), []);
  const list = accounts.data ?? [];

  async function run(action: () => PromiseLike<{ error: unknown }>) {
    setError(null);
    const { error } = await action();
    if (error) setError(errorMessage(error));
    accounts.reload();
    totals.reload();
  }

  function openActions(a: AccountBalance) {
    if (a.is_archived || a.account_id === null) return;
    const id = a.account_id;
    const buttons: { text: string; style?: "cancel" | "destructive"; onPress?: () => void }[] = [];
    if (a.nature === "asset" && !a.is_default) {
      buttons.push({ text: "Make default wallet", onPress: () => run(() => supabase.rpc("set_default_account", { p_account_id: id })) });
    }
    buttons.push({
      text: "Archive",
      style: "destructive",
      onPress: () => run(() => supabase.rpc("archive_account", { p_account_id: id })),
    });
    buttons.push({ text: "Cancel", style: "cancel" });
    Alert.alert(a.name ?? "Account", "An account can be archived once its balance is 0.", buttons);
  }

  async function addType() {
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_account_type", { p_name: typeName, p_nature: typeNature });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    setTypeName("");
    setAddingType(false);
    types.reload();
  }

  function section(title: string, rows: AccountBalance[]) {
    return (
      <View>
        <SectionTitle>{title}</SectionTitle>
        {rows.length === 0 && <Muted style={{ paddingVertical: 8 }}>None yet.</Muted>}
        {rows.map((a, i) => (
          <ListRow
            key={a.account_id}
            title={a.name ?? ""}
            subtitle={
              a.credit_limit
                ? `${accountMeta(a)} · available ${formatMoney(a.available_credit, a.currency ?? currency)} of ${formatMoney(a.credit_limit, a.currency ?? currency)}`
                : accountMeta(a)
            }
            right={formatMoney(a.display_amount, a.currency ?? currency)}
            onPress={() => openActions(a)}
            last={i === rows.length - 1}
          />
        ))}
      </View>
    );
  }

  return (
    <Screen
      title="Accounts"
      right={<LinkText onPress={() => router.push("/add-account")}>+ Add</LinkText>}
      refreshing={accounts.loading}
      onRefresh={accounts.reload}
    >
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Card style={{ flex: 1 }}>
          <Muted>Assets</Muted>
          <Text style={{ fontSize: 20, fontWeight: "700", color: colors.text }}>{formatMoney(totals.data?.total_assets, currency)}</Text>
        </Card>
        <Card style={{ flex: 1 }}>
          <Muted>Liabilities</Muted>
          <Text style={{ fontSize: 20, fontWeight: "700", color: colors.text }}>{formatMoney(totals.data?.total_liabilities, currency)}</Text>
        </Card>
      </View>
      <Button title="Transfer between accounts" variant="secondary" onPress={() => router.push("/transfer")} />
      <ErrorText>{error ?? accounts.error}</ErrorText>
      {section("Assets", list.filter((a) => a.nature === "asset"))}
      {section("Liabilities", list.filter((a) => a.nature === "liability"))}
      <LinkText onPress={() => setShowArchived((v) => !v)}>{showArchived ? "Hide archived" : "Show archived"}</LinkText>

      <SectionTitle right={<LinkText onPress={() => setAddingType((v) => !v)}>{addingType ? "Cancel" : "+ Custom type"}</LinkText>}>
        Account types
      </SectionTitle>
      {addingType && (
        <Card>
          <Field label="Type name" value={typeName} onChangeText={setTypeName} placeholder="Gift Card" />
          <Segmented
            options={[
              { value: "asset", label: "Asset (money I have)" },
              { value: "liability", label: "Liability (money I owe)" },
            ]}
            value={typeNature}
            onChange={setTypeNature}
            small
          />
          <Button title="Add type" onPress={addType} busy={busy} disabled={!typeName.trim()} />
        </Card>
      )}
      <View>
        {(types.data ?? []).map((t, i, all) => (
          <ListRow key={t.account_type_id} title={t.name} subtitle={`${t.user_id ? "custom" : "built-in"} · ${t.nature}`} last={i === all.length - 1} />
        ))}
      </View>
      <Muted>Tap an account to make it your default wallet or archive it. An account can be archived once its balance is $0.00.</Muted>
    </Screen>
  );
}
