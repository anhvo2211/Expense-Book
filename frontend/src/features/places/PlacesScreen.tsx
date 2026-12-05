import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Avatar, Empty, ErrorText, Field, ListRow, Screen } from "@/ui/components";

/** Restaurants and stores where the user has had expenses, most recent first (names only). */
export default function PlacesScreen() {
  const [search, setSearch] = useState("");
  const places = useAsync(
    async () => unwrap(await supabase.from("v_my_places").select("*").order("last_visit", { ascending: false }).order("name")),
    [],
  );
  const q = search.trim().toLowerCase();
  const list = (places.data ?? []).filter((p) => !q || `${p.name} ${p.address ?? ""}`.toLowerCase().includes(q));

  return (
    <Screen title="Places" back refreshing={places.loading} onRefresh={places.reload}>
      <Field label="Search" value={search} onChangeText={setSearch} placeholder="Restaurant or store" autoCorrect={false} />
      <ErrorText>{places.error}</ErrorText>
      {!places.loading && (places.data ?? []).length === 0 && <Empty>No places yet. They appear when you add an expense with a place.</Empty>}
      {(places.data ?? []).length > 0 && list.length === 0 && <Empty>Nothing matches “{search.trim()}”.</Empty>}
      {list.map((p, i) => (
        <ListRow
          key={p.merchant_id}
          left={<Avatar name={p.name ?? "?"} />}
          title={p.name ?? ""}
          last={i === list.length - 1}
        />
      ))}
    </Screen>
  );
}
