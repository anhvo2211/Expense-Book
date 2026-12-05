import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { useAuth, useCurrency } from "@/features/auth/AuthProvider";
import { accountMeta, useAccounts } from "@/features/accounts/queries";
import { useFriends } from "@/features/balances/queries";
import { formatLongDate, monthName, todayIso } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Avatar, Big, Button, Card, Empty, ErrorText, LinkText, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";

export default function HomeScreen() {
  const { profile } = useAuth();
  const currency = useCurrency();
  const money = (n: number | null | undefined) => formatMoney(n, currency);
  const today = todayIso();

  const summary = useAsync(async () => unwrap(await supabase.rpc("get_home_summary", { p_today: today }).single()), [today]);
  const accounts = useAccounts();
  const friends = useFriends();

  const reload = () => {
    summary.reload();
    accounts.reload();
    friends.reload();
  };
  const s = summary.data;
  const owing = (friends.data ?? []).filter((f) => (f.balance ?? 0) !== 0).slice(0, 4);

  return (
    <Screen refreshing={summary.loading} onRefresh={reload}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View>
          <Muted>{formatLongDate(today)}</Muted>
          <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>Hi, {profile?.display_name ?? ""}</Text>
        </View>
        <Pressable onPress={() => supabase.auth.signOut()} accessibilityLabel="Sign out">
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

      <View style={{ flexDirection: "row", gap: 12 }}>
        <Card style={{ flex: 1 }}>
          <Muted>Owed to you</Muted>
          <Text style={{ fontSize: 18, fontWeight: "700", color: colors.success }}>{money(s?.owed_to_me)}</Text>
        </Card>
        <Card style={{ flex: 1 }}>
          <Muted>You owe friends</Muted>
          <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>{money(s?.i_owe)}</Text>
        </Card>
      </View>

      <Card>
        <Muted>Spent in {monthName(new Date())}</Muted>
        <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>{money(s?.month_spending)}</Text>
        <Muted>Your share of expenses. Transfers and card payments are not spending.</Muted>
      </Card>

      <View style={{ flexDirection: "row", gap: 12 }}>
        <Button title="+ Add expense" onPress={() => router.push("/expense/new")} style={{ flex: 1 }} />
        <Button title="Scan receipt" variant="secondary" onPress={() => router.push("/scan")} style={{ flex: 1 }} />
      </View>

      <SectionTitle right={<LinkText onPress={() => router.push("/balances")}>See all</LinkText>}>Friends</SectionTitle>
      <View>
        {friends.data?.length === 0 && (
          <Card>
            <Muted>Add friends to split bills and keep track of who owes whom.</Muted>
            <Button title="+ Add a friend" onPress={() => router.push("/friends")} />
          </Card>
        )}
        {!!friends.data?.length && owing.length === 0 && <Empty>Nobody owes anybody.</Empty>}
        {owing.map((f, i) => {
          const bal = f.balance ?? 0;
          return (
            <ListRow
              key={f.user_id}
              left={<Avatar name={f.display_name ?? "?"} />}
              title={bal > 0 ? `${f.display_name} owes you` : `You owe ${f.display_name}`}
              right={money(Math.abs(bal))}
              onPress={() => router.push(`/person/${f.user_id}`)}
              last={i === owing.length - 1}
            />
          );
        })}
      </View>

      <SectionTitle
        right={
          <View style={{ flexDirection: "row", gap: 16 }}>
            <LinkText onPress={() => router.push("/transfer")}>Transfer</LinkText>
            <LinkText onPress={() => router.push("/accounts")}>Manage</LinkText>
          </View>
        }
      >
        Accounts
      </SectionTitle>
      <ErrorText>{accounts.error}</ErrorText>
      <View>
        {accounts.data?.length === 0 && (
          <Card>
            <Muted>Add your first account to start tracking.</Muted>
            <Button title="Add account" onPress={() => router.push("/add-account")} />
          </Card>
        )}
        {(accounts.data ?? []).map((a, i, all) => (
          <ListRow
            key={a.account_id}
            title={a.name ?? ""}
            subtitle={accountMeta(a)}
            right={formatMoney(a.display_amount, a.currency ?? currency)}
            onPress={() => router.push("/accounts")}
            last={i === all.length - 1}
          />
        ))}
      </View>
    </Screen>
  );
}
