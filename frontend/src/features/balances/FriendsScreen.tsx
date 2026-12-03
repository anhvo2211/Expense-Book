import { useState } from "react";
import { Alert } from "react-native";
import { errorMessage, supabase } from "@/lib/supabase";
import { Avatar, Button, Card, ErrorText, Field, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { useFriends, type Friend } from "./queries";

export default function FriendsScreen() {
  const friends = useFriends();
  const [email, setEmail] = useState("");
  const [guestName, setGuestName] = useState("");
  const [busy, setBusy] = useState<"friend" | "guest" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const all = friends.data ?? [];
  const registered = all.filter((f) => f.status === "accepted" && !f.is_guest);
  const guests = all.filter((f) => f.is_guest);

  async function addFriend() {
    setBusy("friend");
    setError(null);
    setInfo(null);
    const { error } = await supabase.rpc("send_friend_request", { p_email: email });
    setBusy(null);
    if (error) return setError(errorMessage(error));
    setInfo(`Request sent to ${email.trim()}.`);
    setEmail("");
    friends.reload();
  }

  async function addGuest() {
    setBusy("guest");
    setError(null);
    setInfo(null);
    const { error } = await supabase.rpc("add_guest", { p_display_name: guestName });
    setBusy(null);
    if (error) return setError(errorMessage(error));
    setInfo(`${guestName.trim()} added as a guest.`);
    setGuestName("");
    friends.reload();
  }

  function mergeGuest(guest: Friend) {
    if (registered.length === 0) {
      Alert.alert("No registered friends", `When ${guest.display_name} joins, add them as a friend, then merge the guest into them.`);
      return;
    }
    Alert.alert(`Merge ${guest.display_name}`, "Move this guest's expenses and debts onto a friend who has joined:", [
      ...registered.map((f) => ({
        text: f.display_name ?? "",
        onPress: async () => {
          const { error } = await supabase.rpc("merge_guest", { p_guest: guest.user_id!, p_friend: f.user_id! });
          if (error) setError(errorMessage(error));
          else setInfo(`${guest.display_name} merged into ${f.display_name}.`);
          friends.reload();
        },
      })),
      { text: "Cancel", style: "cancel" as const },
    ]);
  }

  return (
    <Screen title="Friends" back>
      <Card>
        <SectionTitle>Add a friend</SectionTitle>
        <Field label="Their email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="bob@example.com" />
        <Button title="Send request" onPress={addFriend} busy={busy === "friend"} disabled={!email.includes("@")} />
      </Card>
      <Card>
        <SectionTitle>Add a guest</SectionTitle>
        <Muted>For someone who is not on the app yet. Only you can see a guest.</Muted>
        <Field label="Name" value={guestName} onChangeText={setGuestName} placeholder="Carol" />
        <Button title="Add guest" onPress={addGuest} busy={busy === "guest"} disabled={!guestName.trim()} />
      </Card>
      <ErrorText>{error ?? friends.error}</ErrorText>
      {info && <Muted>{info}</Muted>}

      {guests.length > 0 && (
        <>
          <SectionTitle>Guests</SectionTitle>
          {guests.map((g, i) => (
            <ListRow
              key={g.user_id}
              left={<Avatar name={g.display_name ?? "?"} />}
              title={g.display_name ?? ""}
              subtitle="Tap to merge into a friend who joined"
              onPress={() => mergeGuest(g)}
              last={i === guests.length - 1}
            />
          ))}
        </>
      )}
    </Screen>
  );
}
