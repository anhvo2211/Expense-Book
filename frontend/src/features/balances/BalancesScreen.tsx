import { router } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { todayIso } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Avatar, Button, Card, Empty, ErrorText, LinkText, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";
import { balanceLine, useFriends } from "./queries";

export default function BalancesScreen() {
  const currency = useCurrency();
  const money = (n: number | null | undefined) => formatMoney(n, currency);
  const friends = useFriends();
  const summary = useAsync(async () => unwrap(await supabase.rpc("get_home_summary", { p_today: todayIso() }).single()), []);
  const [error, setError] = useState<string | null>(null);

  const all = friends.data ?? [];
  const people = all.filter((f) => f.status === "accepted");
  const incoming = all.filter((f) => f.status === "pending" && !f.requested_by_me);
  const outgoing = all.filter((f) => f.status === "pending" && f.requested_by_me);

  async function respond(id: string, accept: boolean) {
    setError(null);
    const { error } = await supabase.rpc("respond_friend_request", { p_requester: id, p_accept: accept });
    if (error) setError(errorMessage(error));
    friends.reload();
  }

  return (
    <Screen
      refreshing={friends.loading}
      onRefresh={() => (friends.reload(), summary.reload())}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>Owe / Owed</Text>
        <LinkText onPress={() => router.push("/friends")}>+ Friends</LinkText>
      </View>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Card style={{ flex: 1 }}>
          <Muted>Owed to you</Muted>
          <Text style={{ fontSize: 20, fontWeight: "700", color: colors.success }}>{money(summary.data?.owed_to_me)}</Text>
        </Card>
        <Card style={{ flex: 1 }}>
          <Muted>You owe</Muted>
          <Text style={{ fontSize: 20, fontWeight: "700", color: colors.text }}>{money(summary.data?.i_owe)}</Text>
        </Card>
      </View>
      <ErrorText>{error ?? friends.error}</ErrorText>

      {incoming.length > 0 && (
        <>
          <SectionTitle>Friend requests</SectionTitle>
          {incoming.map((f) => (
            <Card key={f.user_id}>
              <Text style={{ fontWeight: "600", color: colors.text }}>
                {f.display_name} ({f.email}) wants to be friends
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button title="Accept" onPress={() => respond(f.user_id!, true)} style={{ flex: 1 }} />
                <Button title="Decline" variant="secondary" onPress={() => respond(f.user_id!, false)} style={{ flex: 1 }} />
              </View>
            </Card>
          ))}
        </>
      )}

      <SectionTitle>People</SectionTitle>
      <View>
        {people.length === 0 && <Empty>No friends yet. Add a friend by email, or a guest for someone who is not on the app.</Empty>}
        {people.map((f, i) => (
          <ListRow
            key={f.user_id}
            left={<Avatar name={f.display_name ?? "?"} />}
            title={`${f.display_name}${f.is_guest ? " · guest" : ""}`}
            subtitle={balanceLine(f.display_name ?? "", f.balance ?? 0, money)}
            right={(f.balance ?? 0) === 0 ? "" : money(Math.abs(f.balance ?? 0))}
            onPress={() => router.push(`/person/${f.user_id}`)}
            last={i === people.length - 1}
          />
        ))}
      </View>
      {outgoing.length > 0 && <Muted>Waiting for {outgoing.map((f) => f.display_name).join(", ")} to accept.</Muted>}
    </Screen>
  );
}
