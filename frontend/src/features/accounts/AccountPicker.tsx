import { Pressable, Text, View } from "react-native";
import { formatMoney } from "@/lib/money";
import { Muted } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { accountMeta, type AccountBalance } from "./queries";

export function AccountPicker({
  accounts,
  selected,
  disabledId,
  onSelect,
  currency,
}: {
  accounts: AccountBalance[];
  selected: number | null;
  disabledId?: number | null;
  onSelect: (id: number) => void;
  currency: string;
}) {
  return (
    <View style={{ gap: 8 }}>
      {accounts.map((a) => {
        const on = a.account_id === selected;
        const off = a.account_id === disabledId;
        return (
          <Pressable
            key={a.account_id}
            disabled={off}
            onPress={() => a.account_id !== null && onSelect(a.account_id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: off }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              padding: 12,
              borderRadius: radius.md,
              borderWidth: on ? 2 : 1,
              borderColor: on ? colors.primary : colors.border,
              backgroundColor: on ? colors.highlight : colors.white,
              opacity: off ? 0.4 : 1,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: "600", color: colors.text }}>{a.name}</Text>
              <Muted>{accountMeta(a)}</Muted>
            </View>
            <Text style={{ fontWeight: "600", color: colors.text }}>{formatMoney(a.display_amount, a.currency ?? currency)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
