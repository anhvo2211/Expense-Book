import { View } from "react-native";
import type { Enums } from "@/lib/supabase";
import { Chip, ChipRow, Field, Segmented } from "@/ui/components";
import type { AccountType } from "./queries";

type Nature = Enums<"account_nature">;

/**
 * An account's category: one of the account types (Cash, Debit Card, Credit
 * Card, or one the user made before), or a new custom one the user names here.
 * A custom category is created by create_wallets together with the account.
 */
export type Category = { kind: "existing"; typeId: number } | { kind: "custom"; name: string; nature: Nature };

export interface CategoryInfo {
  label: string; // "Cash", or the custom name as typed
  nature: Nature;
  isCreditCard: boolean;
  complete: boolean; // false while a custom category has no name
}

export function describeCategory(c: Category, types: AccountType[]): CategoryInfo | null {
  if (c.kind === "custom") {
    const label = c.name.trim();
    return { label, nature: c.nature, isCreditCard: false, complete: label.length > 0 };
  }
  const t = types.find((x) => x.account_type_id === c.typeId);
  return t ? { label: t.name, nature: t.nature, isCreditCard: t.user_id === null && t.name === "Credit Card", complete: true } : null;
}

/** The category part of one element of create_wallets' p_wallets. */
export function categoryPayload(c: Category): { account_type_id: number } | { type_name: string; nature: Nature } {
  return c.kind === "existing" ? { account_type_id: c.typeId } : { type_name: c.name.trim(), nature: c.nature };
}

export function CategoryPicker({
  types,
  value,
  onChange,
}: {
  types: AccountType[];
  value: Category | null;
  onChange: (c: Category) => void;
}) {
  const custom = value?.kind === "custom" ? value : null;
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
        <Chip label="+ Custom" on={!!custom} onPress={() => onChange(custom ?? { kind: "custom", name: "", nature: "asset" })} />
      </ChipRow>
      {custom && (
        <>
          <Field
            label="Category name"
            value={custom.name}
            onChangeText={(name) => onChange({ ...custom, name })}
            placeholder="Venmo, Gift card, Family loan"
            maxLength={40}
          />
          <Segmented
            small
            options={[
              { value: "asset", label: "Money I have" },
              { value: "liability", label: "Money I owe" },
            ]}
            value={custom.nature}
            onChange={(nature) => onChange({ ...custom, nature })}
          />
        </>
      )}
    </View>
  );
}
