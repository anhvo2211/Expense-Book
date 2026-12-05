import { router } from "expo-router";
import { useEffect } from "react";
import { Pressable, Text, TextInput, View, type StyleProp, type TextStyle } from "react-native";
import { useCurrency } from "@/features/auth/AuthProvider";
import { useAccounts } from "@/features/accounts/queries";
import { PlacesEditor } from "@/features/expenses/places";
import { useCategories } from "@/features/expenses/queries";
import { formatCents, formatMoney } from "@/lib/money";
import { Button, Card, Chip, ChipRow, ErrorText, Field, LinkText, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { blankItem, draftTotals, itemLineCents, LOW_CONFIDENCE, useDraft } from "./draft";
import { ReceiptPhoto } from "./ReceiptPhoto";

function Steps({ at }: { at: 1 | 2 }) {
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      {["Review", "Share", "Who paid"].map((s, i) => (
        <View key={s} style={{ flex: 1, alignItems: "center", gap: 4 }}>
          <View style={{ height: 4, alignSelf: "stretch", borderRadius: 2, backgroundColor: i + 1 <= at ? colors.primary : colors.border }} />
          <Text style={{ fontSize: 12, color: i + 1 <= at ? colors.primary : colors.muted, fontWeight: "600" }}>
            {i + 1} {s}
          </Text>
        </View>
      ))}
    </View>
  );
}
export { Steps };

const cell: StyleProp<TextStyle> = {
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 8,
  paddingHorizontal: 8,
  paddingVertical: 6,
  fontSize: 14,
  color: colors.text,
};
const lowCell: StyleProp<TextStyle> = { backgroundColor: colors.warningBg, borderColor: colors.warning };

export default function ReviewScreen() {
  const currency = useCurrency();
  const { draft, setDraft, updateItem } = useDraft();
  const accounts = useAccounts();
  const categories = useCategories();
  const t = draftTotals(draft);

  // Default the wallet to the default account once accounts load.
  const defaultAccount = accounts.data?.find((a) => a.is_default)?.account_id ?? null;
  useEffect(() => {
    if (draft.accountId === null && defaultAccount !== null) setDraft((d) => ({ ...d, accountId: defaultAccount }));
  }, [defaultAccount, draft.accountId, setDraft]);

  const anyLow =
    draft.items.some((i) => i.confidence !== null && i.confidence < LOW_CONFIDENCE) || Object.values(draft.lowConfidence).some(Boolean);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <Screen
      title="Review receipt"
      back
      footer={
        <>
          <Text style={{ textAlign: "center", fontWeight: "600", color: t.balanced ? colors.success : colors.warning }}>
            {!t.valid
              ? "Fill in every item name, quantity and price. A discount cannot be more than the item's price."
              : t.balanced
                ? "Items + tax + tip match the total"
                : `Items + tax + tip = ${formatCents(t.itemsCents + t.taxCents + t.tipCents, currency)}, but the total is ${formatCents(t.totalCents, currency)}`}
          </Text>
          <Button title="Next: share items" onPress={() => router.push("/scan/share")} disabled={!t.balanced} />
        </>
      }
    >
      <Steps at={1} />
      <ReceiptPhoto />
      <PlacesEditor
        places={draft.places}
        onChange={(places) => setDraft((d) => ({ ...d, places, lowConfidence: { ...d.lowConfidence, merchant: false } }))}
        highlightFirst={draft.lowConfidence.merchant}
      />
      <Field
        label="Date (YYYY-MM-DD)"
        value={draft.date}
        onChangeText={(v) => set({ date: v })}
        style={draft.lowConfidence.date ? lowCell : undefined}
        autoCapitalize="none"
      />
      {anyLow && (
        <Card style={{ backgroundColor: colors.warningBg, borderColor: colors.warningBg }}>
          <Text style={{ color: colors.warning }}>Check highlighted cells: the scan was less than {LOW_CONFIDENCE}% sure.</Text>
        </Card>
      )}
      {draft.warnings.map((w) => (
        <Muted key={w}>{w}</Muted>
      ))}

      <SectionTitle>Items</SectionTitle>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 4 }}>
          <Text style={{ flex: 1, fontSize: 12, color: colors.muted }}>Item</Text>
          <Text style={{ width: 40, fontSize: 12, color: colors.muted }}>Qty</Text>
          <Text style={{ width: 60, fontSize: 12, color: colors.muted }}>Price each</Text>
          <Text style={{ width: 52, fontSize: 12, color: colors.muted }}>Discount</Text>
          <Text style={{ width: 58, fontSize: 12, color: colors.muted, textAlign: "right" }}>Amount</Text>
          <View style={{ width: 20 }} />
        </View>
        {draft.items.map((item) => {
          const low = item.confidence !== null && item.confidence < LOW_CONFIDENCE ? lowCell : undefined;
          const line = itemLineCents(item);
          return (
            <View key={item.key} style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
              <TextInput
                style={[cell, low, { flex: 1 }]}
                value={item.name}
                onChangeText={(v) => updateItem(item.key, { name: v, confidence: null })}
                placeholder="Item"
                accessibilityLabel="Item name"
              />
              <TextInput
                style={[cell, low, { width: 40 }]}
                value={item.qty}
                onChangeText={(v) => updateItem(item.key, { qty: v, confidence: null })}
                keyboardType="decimal-pad"
                accessibilityLabel="Quantity"
              />
              <TextInput
                style={[cell, low, { width: 60 }]}
                value={item.price}
                onChangeText={(v) => updateItem(item.key, { price: v, confidence: null })}
                keyboardType="numbers-and-punctuation"
                placeholder="0.00"
                accessibilityLabel="Price each"
              />
              <TextInput
                style={[cell, low, { width: 52 }]}
                value={item.discount}
                onChangeText={(v) => updateItem(item.key, { discount: v, confidence: null })}
                keyboardType="decimal-pad"
                placeholder="0.00"
                accessibilityLabel="Discount on this item"
              />
              <Text style={{ width: 58, textAlign: "right", color: colors.text, fontVariant: ["tabular-nums"] }}>
                {line === null ? "—" : formatCents(line, currency)}
              </Text>
              <Pressable
                onPress={() => setDraft((d) => ({ ...d, items: d.items.filter((i) => i.key !== item.key) }))}
                hitSlop={8}
                accessibilityLabel={`Remove ${item.name || "item"}`}
                style={{ width: 20, alignItems: "center" }}
              >
                <Text style={{ color: colors.muted, fontSize: 18 }}>×</Text>
              </Pressable>
            </View>
          );
        })}
        <LinkText
          onPress={() => setDraft((d) => ({ ...d, items: [...d.items, blankItem()] }))}
        >
          + Add item
        </LinkText>
      </View>

      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Muted>Subtotal (items)</Muted>
          <Text style={{ fontWeight: "600", color: colors.text }}>{formatCents(t.itemsCents, currency)}</Text>
        </View>
        {(
          [
            ["Tax", "tax"],
            ["Tip", "tip"],
            ["Total", "total"],
          ] as const
        ).map(([label, key]) => (
          <View key={key} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: key === "total" ? colors.text : colors.muted, fontWeight: key === "total" ? "700" : "400" }}>{label}</Text>
            <TextInput
              style={[cell, { width: 100, textAlign: "right" }, draft.lowConfidence[key] ? lowCell : undefined]}
              value={draft[key]}
              onChangeText={(v) => setDraft((d) => ({ ...d, [key]: v, lowConfidence: { ...d.lowConfidence, [key]: false } }))}
              keyboardType="decimal-pad"
              accessibilityLabel={label}
            />
          </View>
        ))}
      </View>

      <Muted>Discount: the amount taken off that item (for example an instant saving printed under it). Whoever shares the item shares its discount.</Muted>

      <SectionTitle right={<LinkText onPress={() => router.push("/categories")}>Edit</LinkText>}>Category</SectionTitle>
      <ChipRow>
        {(categories.data ?? []).map((c) => (
          <Chip key={c.category_id} label={c.label} on={c.category_id === draft.categoryId} onPress={() => set({ categoryId: c.category_id })} />
        ))}
      </ChipRow>

      <SectionTitle>Wallet (if you paid)</SectionTitle>
      <ChipRow>
        {(accounts.data ?? []).map((a) => (
          <Chip
            key={a.account_id}
            label={`${a.name ?? ""} · ${formatMoney(a.display_amount, a.currency ?? currency)}`}
            on={a.account_id === draft.accountId}
            onPress={() => set({ accountId: a.account_id })}
          />
        ))}
      </ChipRow>
      <ErrorText>{accounts.error ?? categories.error}</ErrorText>
    </Screen>
  );
}
