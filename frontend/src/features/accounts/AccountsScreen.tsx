import { router } from "expo-router";
import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { todayIso } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { unwrap, useAsync } from "@/lib/useAsync";
import { errorMessage, supabase } from "@/lib/supabase";
import { Card, ErrorText, LinkText, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";
import { BudgetsSection } from "./BudgetsSection";
import { accountMeta, useAccounts, type AccountBalance } from "./queries";

export default function AccountsScreen() {
  const currency = useCurrency();
  const accounts = useAccounts();
  const [error, setError] = useState<string | null>(null);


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

  // The one action on an account: make an asset account the default wallet.
  function openActions(a: AccountBalance) {
    if (a.account_id === null || a.nature !== "asset" || a.is_default) return;
    const id = a.account_id;
    Alert.alert(a.name ?? "Account", "Make this your default wallet? Repayments from friends land there.", [
      { text: "Cancel", style: "cancel" },
      { text: "Make default wallet", onPress: () => run(() => supabase.rpc("set_default_account", { p_account_id: id })) },
    ]);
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
      <ErrorText>{error ?? accounts.error}</ErrorText>
      {section("Assets", list.filter((a) => a.nature === "asset"))}
      {section("Liabilities", list.filter((a) => a.nature === "liability"))}
      <Muted>Tap a cash, debit or saving account to make it your default wallet.</Muted>
      <BudgetsSection />
    </Screen>
  );
}
