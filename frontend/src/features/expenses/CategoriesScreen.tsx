import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useUserId } from "@/features/auth/AuthProvider";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Empty, ErrorText, Field, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors } from "@/ui/theme";
import { useCategories, type CategoryOption } from "./queries";

/**
 * The user's own category list. Every category, the defaults included, can be
 * renamed or deleted; deleting one leaves its expenses uncategorized.
 * Categories are not money tables, so they are written directly (RLS limits
 * each user to their own rows).
 */
export default function CategoriesScreen() {
  const me = useUserId();
  const categories = useCategories();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const friendly = (e: unknown) => {
    const msg = errorMessage(e);
    return /duplicate|unique/i.test(msg) ? "You already have a category with that name." : msg;
  };

  async function add() {
    setBusy(true);
    setError(null);
    const { error } = await supabase.from("categories").insert({ user_id: me, name: name.trim() });
    setBusy(false);
    if (error) return setError(friendly(error));
    setName("");
    categories.reload();
  }

  async function rename() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.from("categories").update({ name: editing.name.trim() }).eq("category_id", editing.id);
    setBusy(false);
    if (error) return setError(friendly(error));
    setEditing(null);
    categories.reload();
  }

  function confirmDelete(c: CategoryOption) {
    Alert.alert(`Delete "${c.label}"?`, "Expenses in this category stay, but become uncategorized.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setError(null);
          const { error } = await supabase.from("categories").delete().eq("category_id", c.category_id);
          if (error) setError(friendly(error));
          if (editing?.id === c.category_id) setEditing(null);
          categories.reload();
        },
      },
    ]);
  }

  const list = categories.data ?? [];

  return (
    <Screen title="Categories" back refreshing={categories.loading} onRefresh={categories.reload}>
      <Field label="New category" value={name} onChangeText={setName} placeholder="Pets" maxLength={40} onSubmitEditing={add} />
      <Button title="Add category" onPress={add} busy={busy && !editing} disabled={!name.trim()} />

      <SectionTitle>Your categories</SectionTitle>
      <Muted>Tap a name to rename it. You can delete any category, including the ones you started with.</Muted>
      <View>
        {!categories.loading && list.length === 0 && <Empty>No categories. Add one above.</Empty>}
        {list.map((c, i) =>
          editing?.id === c.category_id ? (
            <View key={c.category_id} style={{ gap: 8, paddingVertical: 8 }}>
              <Field label="Rename" value={editing.name} onChangeText={(v) => setEditing({ ...editing, name: v })} maxLength={40} autoFocus onSubmitEditing={rename} />
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button title="Save" onPress={rename} busy={busy} disabled={!editing.name.trim()} style={{ flex: 1 }} />
                <Button title="Cancel" variant="secondary" onPress={() => setEditing(null)} style={{ flex: 1 }} />
              </View>
            </View>
          ) : (
            <ListRow
              key={c.category_id}
              title={c.label}
              onPress={() => setEditing({ id: c.category_id, name: c.label })}
              action={
                <Pressable onPress={() => confirmDelete(c)} hitSlop={10} accessibilityLabel={`Delete ${c.label}`}>
                  <Text style={{ color: colors.danger, fontWeight: "600" }}>Delete</Text>
                </Pressable>
              }
              last={i === list.length - 1}
            />
          ),
        )}
      </View>
      <ErrorText>{error ?? categories.error}</ErrorText>
    </Screen>
  );
}
