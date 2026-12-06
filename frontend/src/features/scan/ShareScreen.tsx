import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useCurrency, useUserId } from "@/features/auth/AuthProvider";
import { AccountPicker } from "@/features/accounts/AccountPicker";
import { useAccounts } from "@/features/accounts/queries";
import { splittable, useFriends } from "@/features/balances/queries";
import { placesLabel, placesPayload } from "@/features/expenses/places";
import { previewShares, type ExpenseItemInput, type SharePreview } from "@/features/expenses/queries";
import { centsToAmount, formatCents, formatMoney, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Chip, ChipRow, ErrorText, ListRow, Muted, Screen, SectionTitle, Segmented, styles as ui } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { checkSplit, draftTotals, emptyDraft, itemDiscountCents, itemLineCents, ME, parseQty, useDraft, type DraftItem, type SplitBy } from "./draft";
import { Steps } from "./ReviewScreen";

/** The item as create_expense / preview_expense_shares take it. */
function toInput(i: DraftItem, me: string): ExpenseItemInput {
  const id = (p: string) => (p === ME ? me : p);
  const weighted = i.people.length > 1 && i.splitBy !== "equal";
  return {
    name: i.name.trim(),
    quantity: parseQty(i.qty) ?? 1,
    unit_price: centsToAmount(parseCents(i.price, { allowNegative: true }) ?? 0),
    discount: centsToAmount(itemDiscountCents(i) ?? 0),
    ...(i.confidence !== null ? { ocr_confidence: i.confidence } : {}),
    split_by: weighted ? i.splitBy : "equal",
    shared_with: weighted
      ? i.people.map((p) => ({
          user_id: id(p),
          share: i.splitBy === "quantity" ? (parseQty(i.shares[p] ?? "") ?? 0) : centsToAmount(parseCents(i.shares[p] ?? "") ?? 0),
        }))
      : i.people.map(id),
  };
}

export default function ShareScreen() {
  const me = useUserId();
  const currency = useCurrency();
  const { draft, setDraft, updateItem } = useDraft();
  const friends = useFriends();
  const accounts = useAccounts();
  // The wallet is only asked for when the user paid; until they pick one it is their default wallet.
  const accountId = draft.accountId ?? accounts.data?.find((a) => a.is_default)?.account_id ?? null;
  const candidates = splittable(friends.data);
  const nameOf = (id: string) => (id === ME || id === me ? "You" : (candidates.find((c) => c.user_id === id)?.display_name ?? "Someone"));
  const [addingTo, setAddingTo] = useState<string | null>(null); // item key whose friend list is open

  const t = draftTotals(draft);
  const checks = draft.items.map((i) => checkSplit(i, nameOf, (c) => formatCents(c, currency)));
  const allSplit = checks.every((c) => c.ok);
  const items: ExpenseItemInput[] = useMemo(() => draft.items.map((i) => toInput(i, me)), [draft.items, me]);
  // Everyone on any item (besides the user) can be the payer.
  const people = useMemo(() => [...new Set(draft.items.flatMap((i) => i.people))].filter((p) => p !== ME), [draft.items]);
  const payer = draft.payer && people.includes(draft.payer) ? draft.payer : me;

  // Each preview remembers the input it was computed for, so a stale one is never shown.
  const [previewState, setPreviewState] = useState<{ key: string; shares: SharePreview[] } | null>(null);
  const previewKey = JSON.stringify([t.totalCents, items]);
  const canPreview = t.balanced && allSplit;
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

  function addPerson(item: DraftItem, id: string) {
    updateItem(item.key, { people: [...item.people, id] });
    setAddingTo(null);
  }
  function removePerson(item: DraftItem, id: string) {
    const shares = { ...item.shares };
    delete shares[id];
    updateItem(item.key, { people: item.people.filter((p) => p !== id), shares });
  }

  async function save() {
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_expense", {
      p_occurred_on: draft.date,
      p_paid_by: payer,
      p_account_id: payer === me ? (accountId ?? undefined) : undefined,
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
    // Close the scan steps and go back to the calendar, which reloads and shows the new expense.
    router.dismissAll();
    router.navigate("/calendar");
  }

  const payerName = nameOf(payer);
  // The database only accepts an expense the user paid for or shares in.
  const meOnAnItem = draft.items.some((i) => i.people.includes(ME));
  const canSave = t.balanced && allSplit && (payer === me ? accountId !== null : meOnAnItem);

  return (
    <Screen
      title={`Split ${placesLabel(draft.places) || "receipt"}`}
      back
      footer={<Button title={`Save · ${formatMoney(centsToAmount(t.totalCents), currency)}`} onPress={save} busy={busy} disabled={!canSave} />}
    >
      <Steps at={2} />
      <Muted>Every item is yours unless you add friends to it. With more than one person, split it equally, by quantity or by amount.</Muted>

      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: 12 }}>
        {draft.items.map((item, idx) => {
          const check = checks[idx];
          const lineCents = itemLineCents(item);
          const addable = candidates.filter((c) => !item.people.includes(c.user_id));
          const weighted = item.people.length > 1 && item.splitBy !== "equal";
          return (
            <View key={item.key} style={{ paddingVertical: 12, gap: 8, borderBottomWidth: idx < draft.items.length - 1 ? 1 : 0, borderBottomColor: colors.border }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text, flex: 1 }} numberOfLines={1}>
                  {item.name}{" "}
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>
                    · qty {item.qty} · {item.price}
                    {item.discount.trim() && parseCents(item.discount) ? ` · −${item.discount}` : ""}
                  </Text>
                </Text>
                <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text }}>{lineCents === null ? "—" : formatCents(lineCents, currency)}</Text>
              </View>

              <ChipRow>
                {item.people.map((p) => (
                  <Chip key={p} label={`${nameOf(p)}  ×`} on onPress={() => removePerson(item, p)} />
                ))}
                {!item.people.includes(ME) && <Chip label="+ You" onPress={() => addPerson(item, ME)} />}
                <Chip label={addingTo === item.key ? "Close" : "+ Add friend"} onPress={() => setAddingTo(addingTo === item.key ? null : item.key)} />
              </ChipRow>
              {addingTo === item.key && (
                <ChipRow>
                  {addable.map((c) => (
                    <Chip key={c.user_id} label={c.display_name} onPress={() => addPerson(item, c.user_id)} />
                  ))}
                  {addable.length === 0 && (
                    <Muted>{candidates.length === 0 ? "No friends yet. Add them on the Owe/Owed tab." : "Everyone is already on this item."}</Muted>
                  )}
                </ChipRow>
              )}

              {item.people.length > 1 && (
                <Segmented<SplitBy>
                  small
                  options={[
                    { value: "equal", label: "Equally" },
                    { value: "quantity", label: "By quantity" },
                    { value: "amount", label: "By amount" },
                  ]}
                  value={item.splitBy}
                  onChange={(splitBy) => updateItem(item.key, { splitBy, shares: {} })}
                />
              )}
              {weighted &&
                item.people.map((p) => (
                  <View key={p} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ flex: 1, color: colors.text }}>{nameOf(p)}</Text>
                    <TextInput
                      value={item.shares[p] ?? ""}
                      onChangeText={(v) => updateItem(item.key, { shares: { ...item.shares, [p]: v } })}
                      placeholder={item.splitBy === "quantity" ? "Qty" : "0.00"}
                      placeholderTextColor={colors.subtle}
                      keyboardType="decimal-pad"
                      accessibilityLabel={`${item.splitBy === "quantity" ? "Quantity" : "Amount"} for ${nameOf(p)} on ${item.name}`}
                      style={[ui.input, { width: 96, textAlign: "right" }]}
                    />
                  </View>
                ))}

              <Text style={{ fontSize: 12, color: check.ok ? colors.muted : colors.warning }}>{check.message}</Text>
            </View>
          );
        })}
      </View>

      <SectionTitle>Who paid?</SectionTitle>
      <ChipRow>
        <Chip label="Me" on={payer === me} onPress={() => setDraft((d) => ({ ...d, payer: null }))} />
        {people.map((id) => (
          <Chip key={id} label={`A friend: ${nameOf(id)}`} on={payer === id} onPress={() => setDraft((d) => ({ ...d, payer: id }))} />
        ))}
      </ChipRow>
      {payer === me && (
        <>
          <SectionTitle>Paid from</SectionTitle>
          <AccountPicker
            accounts={accounts.data ?? []}
            selected={accountId}
            onSelect={(id) => setDraft((d) => ({ ...d, accountId: id }))}
            currency={currency}
          />
        </>
      )}
      {payer !== me && !meOnAnItem && <Muted>You are not on any item, so this can only be saved if you paid.</Muted>}

      <SectionTitle>Shares</SectionTitle>
      {!allSplit && <Muted>Finish splitting every item to see each person’s share.</Muted>}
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
      <ErrorText>{error ?? previewError ?? friends.error ?? accounts.error}</ErrorText>
    </Screen>
  );
}
