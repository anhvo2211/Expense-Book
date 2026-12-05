import { router } from "expo-router";
import { useState } from "react";
import { useCurrency } from "@/features/auth/AuthProvider";
import { formatMoney } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Avatar, Button, Card, Empty, ErrorText, Field, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { balanceLine, splittable, useFriends } from "./queries";

/**
 * Friends are just names: nobody needs an account or has to accept anything.
 * Each one is stored as a private profile only the user can see (add_guest).
 */
export default function FriendsScreen() {
  const currency = useCurrency();
  const money = (n: number) => formatMoney(n, currency);
  const friends = useFriends();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const people = splittable(friends.data);
  const balanceOf = (id: string) => friends.data?.find((f) => f.user_id === id)?.balance ?? 0;

  async function add() {
    setBusy(true);
    setError(null);
    setInfo(null);
    const { error } = await supabase.rpc("add_guest", { p_display_name: name });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    setInfo(`${name.trim()} added.`);
    setName("");
    friends.reload();
  }

  return (
    <Screen title="Friends" back refreshing={friends.loading} onRefresh={friends.reload}>
      <Card>
        <SectionTitle>Add a friend</SectionTitle>
        <Field label="Name" value={name} onChangeText={setName} placeholder="Carol" maxLength={60} onSubmitEditing={() => name.trim() && add()} />
        <Button title="Add friend" onPress={add} busy={busy} disabled={!name.trim()} />
        <Muted>Just a name, so you can split bills with them. Only you can see your friends list.</Muted>
      </Card>
      <ErrorText>{error ?? friends.error}</ErrorText>
      {info && <Muted>{info}</Muted>}

      <SectionTitle>Your friends</SectionTitle>
      {!friends.loading && people.length === 0 && <Empty>No friends yet.</Empty>}
      {people.map((p, i) => (
        <ListRow
          key={p.user_id}
          left={<Avatar name={p.display_name} />}
          title={p.display_name}
          subtitle={balanceLine(p.display_name, balanceOf(p.user_id), money)}
          onPress={() => router.push(`/person/${p.user_id}`)}
          last={i === people.length - 1}
        />
      ))}
    </Screen>
  );
}
