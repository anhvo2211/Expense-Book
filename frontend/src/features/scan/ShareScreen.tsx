import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useCurrency, useUserId } from "@/features/auth/AuthProvider";
import { splittable, useFriends } from "@/features/balances/queries";
import { placesLabel, placesPayload } from "@/features/expenses/places";
import { previewShares, type ExpenseItemInput, type SharePreview } from "@/features/expenses/queries";
import { centsToAmount, formatMoney, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Chip, ChipRow, ErrorText, ListRow, Muted, Screen, SectionTitle, Segmented } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { draftTotals, emptyDraft, itemDiscountCents, parseQty, useDraft, type DraftItem } from "./draft";
import { Steps } from "./ReviewScreen";

function sharedWith(item: DraftItem, me: string, people: string[]): string[] {
  if (item.mode === "none") return [me];
  if (item.mode === "all") return [me, ...people];
  return item.some.filter((u) => u === me || people.includes(u));
}

export default function ShareScreen() {
  const me = useUserId();
  const currency = useCurrency();
  const { draft, setDraft, updateItem } = useDraft();
  const friends = useFriends();
  const candidates = splittable(friends.data);
  const nameOf = (id: string) => (id === me ? "You" : (candidates.find((c) => c.user_id === id)?.display_name ?? "Someone"));

  const t = draftTotals(draft);
  const items: ExpenseItemInput[] = useMemo(
    () =>
      draft.items.map((i) => ({
        name: i.name.trim(),
        quantity: parseQty(i.qty) ?? 1,
        unit_price: centsToAmount(parseCents(i.price, { allowNegative: true }) ?? 0),
        discount: centsToAmount(itemDiscountCents(i) ?? 0),
        ...(i.confidence !== null ? { ocr_confidence: i.confidence } : {}),
        shared_with: sharedWith(i, me, draft.people),
      })),
    [draft.items, draft.people, me],
  );
  const everyItemHasPeople = items.every((i) => i.shared_with.length > 0);
  const payer = draft.payer ?? me;

  // Each preview remembers the input it was computed for, so a stale one is never shown.
  const [previewState, setPreviewState] = useState<{ key: string; shares: SharePreview[] } | null>(null);
  const previewKey = JSON.stringify([t.totalCents, items]);
  const canPreview = t.balanced && everyItemHasPeople;
  const preview = canPreview && previewState?.key === previewKey ? previewState.shares : null;
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canPreview) return;
    let live = true;
    const timer = setTimeout(() => {
      previewShares(centsToAmount(t.totalCents), items)
        .then((shares) => {
          if (!live) return;
          setPreviewState({ key: previewKey, shares });
          setPreviewError(null);
        })
        .catch((e) => live && setPreviewError(errorMessage(e)));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [items, t.totalCents, canPreview, previewKey]);

  function togglePerson(id: string) {
    setDraft((d) => {
      const people = d.people.includes(id) ? d.people.filter((p) => p !== id) : [...d.people, id];
      return { ...d, people, payer: d.payer && !people.includes(d.payer) ? null : d.payer };
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.rpc("create_expense", {
      p_occurred_on: draft.date,
      p_paid_by: payer,
      p_account_id: payer === me ? (draft.accountId ?? undefined) : undefined,
      p_merchant: placesPayload(draft.places),
      p_category_id: draft.categoryId ?? undefined,
      p_subtotal: centsToAmount(t.itemsCents),
      p_tax: centsToAmount(t.taxCents),
      p_tip: centsToAmount(t.tipCents),
      p_total: centsToAmount(t.totalCents),
      p_items: items as unknown as never,
      p_attachment_id: draft.attachmentId ?? undefined,
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    setDraft(emptyDraft());
    router.dismissAll();
    router.push(`/expense/${data}`);
  }

  const payerName = nameOf(payer);
  const canSave = t.balanced && everyItemHasPeople && (payer !== me || draft.accountId !== null);

  return (
    <Screen
      title={`Split ${placesLabel(draft.places) || "receipt"}`}
      back
      footer={<Button title={`Save expense · ${formatMoney(centsToAmount(t.totalCents), currency)}`} onPress={save} busy={busy} disabled={!canSave} />}
    >
      <Steps at={2} />
      <SectionTitle>Split this bill with</SectionTitle>
      <ChipRow>
        <Chip label="You" on />
        {candidates.map((c) => (
          <Chip key={c.user_id} label={c.is_guest ? `${c.display_name} (guest)` : c.display_name} on={draft.people.includes(c.user_id)} onPress={() => togglePerson(c.user_id)} />
        ))}
      </ChipRow>
      {candidates.length === 0 && <Muted>Add friends or guests from the Owe/Owed tab to split with them.</Muted>}

      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: 12 }}>
        {draft.items.map((item, idx) => {
          const sw = items[idx]?.shared_with ?? [];
          return (
            <View key={item.key} style={{ paddingVertical: 12, gap: 8, borderBottomWidth: idx < draft.items.length - 1 ? 1 : 0, borderBottomColor: colors.border }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text, flex: 1 }} numberOfLines={1}>
                  {item.name}{" "}
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>
                    · qty {item.qty} · {item.price}
                    {item.discount.trim() && parseCents(item.discount) ? ` · −${item.discount}` : ""}
                  </Text>
                </Text>
              </View>
              {draft.people.length > 0 && (
                <Segmented
                  small
                  options={[
                    { value: "all", label: "All" },
                    { value: "some", label: "Some" },
                    { value: "none", label: "Just me" },
                  ]}
                  value={item.mode}
                  onChange={(mode) => updateItem(item.key, { mode, some: mode === "some" && item.some.length === 0 ? [me] : item.some })}
                />
              )}
              {item.mode === "some" && (
                <ChipRow>
                  {[me, ...draft.people].map((id) => (
                    <Chip
                      key={id}
                      label={nameOf(id)}
                      on={item.some.includes(id)}
                      onPress={() => updateItem(item.key, { some: item.some.includes(id) ? item.some.filter((u) => u !== id) : [...item.some, id] })}
                    />
                  ))}
                </ChipRow>
              )}
              <Text style={{ fontSize: 12, color: sw.length ? colors.muted : colors.warning }}>
                {sw.length === 0 ? "Pick at least one person" : sw.length === 1 ? `${nameOf(sw[0])} only` : `Shared by ${sw.map(nameOf).join(", ")}`}
              </Text>
            </View>
          );
        })}
      </View>

      <SectionTitle>Who paid?</SectionTitle>
      <ChipRow>
        <Chip label="Me" on={payer === me} onPress={() => setDraft((d) => ({ ...d, payer: null }))} />
        {draft.people.map((id) => (
          <Chip key={id} label={`A friend: ${nameOf(id)}`} on={payer === id} onPress={() => setDraft((d) => ({ ...d, payer: id }))} />
        ))}
      </ChipRow>
      {payer === me && draft.accountId === null && <Muted>Pick the wallet you paid from on the Review step.</Muted>}

      <SectionTitle>Shares</SectionTitle>
      <View>
        {(preview ?? []).map((s, i, all) => {
          const name = nameOf(s.user_id);
          let result: string;
          if (s.user_id === payer) result = `Paid ${formatMoney(centsToAmount(t.totalCents), currency)}`;
          else if (payer === me) result = `Owes you ${formatMoney(s.share, currency)}`;
          else if (s.user_id === me) result = `You owe ${payerName} ${formatMoney(s.share, currency)}`;
          else result = `Owes ${payerName} ${formatMoney(s.share, currency)}`;
          return <ListRow key={s.user_id} title={name} subtitle={result} right={formatMoney(s.share, currency)} last={i === all.length - 1} />;
        })}
      </View>
      <Muted>Tax and tip are shared in proportion to each person’s items. Shares are rounded so they add up exactly to the total.</Muted>
      <ErrorText>{error ?? previewError ?? friends.error}</ErrorText>
    </Screen>
  );
}
