import { useState } from "react";
import { View } from "react-native";
import type { Enums } from "@/lib/supabase";
import { Button, Chip, ChipRow, Field, Segmented } from "@/ui/components";
import type { AccountType } from "./queries";

type Nature = Enums<"account_nature">;

/**
 * A category the user added on this screen but that is not saved yet. The
 * screen keeps one list of them, so a category added in one account's box is
 * offered in every box. create_wallets creates it together with the accounts
 * that use it (only those: an unused new category is not saved).
 */
export interface NewCategory {
  name: string;
  nature: Nature;
}

/** An account's category: a saved account type, or a new one (by its name). */
export type Category = { kind: "existing"; typeId: number } | { kind: "new"; name: string };

export interface CategoryInfo {
  label: string;
  nature: Nature;
  isCreditCard: boolean;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function describeCategory(c: Category | null, types: AccountType[], added: NewCategory[]): CategoryInfo | null {
  if (!c) return null;
  if (c.kind === "new") {
    const n = added.find((x) => same(x.name, c.name));
    return n ? { label: n.name, nature: n.nature, isCreditCard: false } : null;
  }
  const t = types.find((x) => x.account_type_id === c.typeId);
  return t ? { label: t.name, nature: t.nature, isCreditCard: t.user_id === null && t.name === "Credit Card" } : null;
}

/** The category part of one element of create_wallets' p_wallets. */
export function categoryPayload(
  c: Category,
  added: NewCategory[],
): { account_type_id: number } | { type_name: string; nature: Nature } {
  if (c.kind === "existing") return { account_type_id: c.typeId };
  const n = added.find((x) => same(x.name, c.name));
  return { type_name: c.name, nature: n?.nature ?? "asset" };
}

export function CategoryPicker({
  types,
  added,
  value,
  onChange,
  onAdd,
}: {
  types: AccountType[];
  added: NewCategory[];
  value: Category | null;
  onChange: (c: Category) => void;
  onAdd: (c: NewCategory) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [nature, setNature] = useState<Nature>("asset");

  function add() {
    const trimmed = name.trim();
    if (!trimmed) return;
    // A name that already exists just selects that category.
    const saved = types.find((t) => same(t.name, trimmed));
    const pending = added.find((x) => same(x.name, trimmed));
    if (saved) onChange({ kind: "existing", typeId: saved.account_type_id });
    else {
      if (!pending) onAdd({ name: trimmed, nature });
      onChange({ kind: "new", name: pending?.name ?? trimmed });
    }
    setAdding(false);
    setName("");
    setNature("asset");
  }

  return (
    <View style={{ gap: 10 }}>
      <ChipRow>
        {types.map((t) => (
          <Chip
            key={t.account_type_id}
            label={t.name}
            on={value?.kind === "existing" && value.typeId === t.account_type_id}
            onPress={() => onChange({ kind: "existing", typeId: t.account_type_id })}
          />
        ))}
        {added.map((n) => (
          <Chip key={`new-${n.name}`} label={n.name} on={value?.kind === "new" && same(value.name, n.name)} onPress={() => onChange({ kind: "new", name: n.name })} />
        ))}
        <Chip label={adding ? "×" : "+"} on={adding} onPress={() => setAdding(!adding)} />
      </ChipRow>
      {adding && (
        <>
          <Field label="New category" value={name} onChangeText={setName} placeholder="Venmo, Gift card, Family loan" maxLength={40} autoFocus />
          <Segmented
            small
            options={[
              { value: "asset", label: "Money I have" },
              { value: "liability", label: "Money I owe" },
            ]}
            value={nature}
            onChange={setNature}
          />
          <Button title="Add category" variant="secondary" onPress={add} disabled={!name.trim()} />
        </>
      )}
    </View>
  );
}
