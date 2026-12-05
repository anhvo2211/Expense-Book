import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAuth, useCurrency } from "@/features/auth/AuthProvider";
import { formatLongDate, todayIso } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Avatar, Big, Card, ErrorText, Muted, Screen } from "@/ui/components";
import { colors } from "@/ui/theme";
import { AccountMenu } from "./AccountMenu";
import { Dashboard } from "./Dashboard";

export default function HomeScreen() {
  const { profile } = useAuth();
  const currency = useCurrency();
  const money = (n: number | null | undefined) => formatMoney(n, currency);
  const today = todayIso();

  const summary = useAsync(async () => unwrap(await supabase.rpc("get_home_summary", { p_today: today }).single()), [today]);
  const s = summary.data;
  const [menuOpen, setMenuOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0); // pull to refresh reloads the dashboard too

  return (
    <Screen refreshing={summary.loading} onRefresh={() => (summary.reload(), setReloadKey((k) => k + 1))}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View>
          <Muted>{formatLongDate(today)}</Muted>
          <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>Hi, {profile?.display_name ?? ""}</Text>
        </View>
        <Pressable onPress={() => setMenuOpen(true)} accessibilityLabel="Account menu" accessibilityRole="button">
          <Avatar name={profile?.display_name ?? "?"} size={40} />
        </Pressable>
      </View>

      <ErrorText>{summary.error}</ErrorText>

      <Card style={{ backgroundColor: colors.soft, borderColor: colors.soft }}>
        <Muted>Net worth</Muted>
        <Big>{money(s?.net_worth)}</Big>
        <View style={{ flexDirection: "row", gap: 24 }}>
          <View>
            <Muted>Assets</Muted>
            <Text style={{ fontWeight: "600", color: colors.text }}>{money(s?.total_assets)}</Text>
          </View>
          <View>
            <Muted>Liabilities</Muted>
            <Text style={{ fontWeight: "600", color: colors.text }}>{money(s?.total_liabilities)}</Text>
          </View>
        </View>
      </Card>
      <Dashboard today={today} reloadKey={reloadKey} />
      <AccountMenu open={menuOpen} onClose={() => setMenuOpen(false)} />
    </Screen>
  );
}
