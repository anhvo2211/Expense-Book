import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Alert, Platform, View } from "react-native";
import { useAccounts } from "@/features/accounts/queries";
import { useCurrency, useUserId } from "@/features/auth/AuthProvider";
import { splittable, useFriends } from "@/features/balances/queries";
import { placesLabel, placesPayload } from "@/features/expenses/places";
import { previewShares, useCategories, type SharePreview } from "@/features/expenses/queries";
import { formatLongDate } from "@/lib/dates";
import { centsToAmount, formatCents, formatMoney, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Big, Button, Card, ErrorText, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { draftPayer, draftTotals, emptyDraft, itemLineCents, ME, toItemInput, useDraft } from "./draft";
import { Steps } from "./ReviewScreen";

/**
 * Step 3: the whole expense, laid out like the expense page, before anything
 * is saved. Save writes it with one create_expense call and returns to the
 * calendar; Delete throws the draft away.
 */
export default function OverviewScreen() {
  const me = useUserId();
  const currency = useCurrency();
  const { draft, setDraft } = useDraft();
  const friends = useFriends();
  const categories = useCategories();
  const accounts = useAccounts();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const people = splittable(friends.data);
  const nameOf = (id: string) => (id === ME || id === me ? "You" : (people.find((p) => p.user_id === id)?.display_name ?? "Someone"));
  const t = draftTotals(draft);
  const items = useMemo(() => draft.items.map((i) => toItemInput(i, me)), [draft.items, me]);
  const payer = draftPayer(draft, me);
  const payerName = nameOf(payer);
  const category = categories.data?.find((c) => c.category_id === draft.categoryId)?.label;
  const account = accounts.data?.find((a) => a.account_id === draft.accountId);

  // Each person's share, from the same SQL create_expense uses.
  const [shares, setShares] = useState<{ key: string; rows: SharePreview[] } | null>(null);
  const key = JSON.stringify([t.totalCents, items]);
  useEffect(() => {
    if (!t.balanced) return; // nothing to preview (e.g. the draft was just cleared after saving)
    let live = true;
    previewShares(centsToAmount(t.totalCents), items)
      .then((rows) => live && setShares({ key, rows }))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [items, t.totalCents, t.balanced, key]);
  const rows = shares?.key === key ? shares.rows : [];

  function backToCalendar() {
    setDraft(emptyDraft());
    router.dismissAll();
    router.navigate("/calendar");
  }

  async function save() {
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_expense", {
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
    backToCalendar(); // the calendar reloads and shows the new expense
  }

  function discard() {
    const go = () => backToCalendar();
    if (Platform.OS === "web") return go(); // Alert has no buttons on web
    Alert.alert("Delete this expense?", "Nothing has been saved yet. The receipt and everything you entered will be discarded.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: go },
    ]);
  }

  return (
    <Screen title={placesLabel(draft.places) || "Expense"} back>
      <Steps at={3} />
      <View style={{ gap: 4 }}>
        <Muted>
          {formatLongDate(draft.date)}
          {category ? ` · ${category}` : ""}
        </Muted>
        <Big>{formatCents(t.totalCents, currency)}</Big>
        <Muted>
          {payerName} paid
          {payer === me && account ? ` from ${account.name}` : ""}
        </Muted>
      </View>

      {draft.places.filter((p) => p.name.trim()).length > 1 || draft.places.some((p) => p.address.trim()) ? (
        <>
          <SectionTitle>{draft.places.filter((p) => p.name.trim()).length > 1 ? "Places" : "Place"}</SectionTitle>
          <View>
            {draft.places
              .filter((p) => p.name.trim())
              .map((p, i, all) => (
                <ListRow key={p.key} title={p.name} subtitle={p.address || undefined} last={i === all.length - 1} />
              ))}
          </View>
        </>
      ) : null}

      <SectionTitle>Items</SectionTitle>
      <View>
        {draft.items.map((it, i) => {
          const line = itemLineCents(it);
          const discount = it.discount.trim() ? parseCents(it.discount) : null;
          const who = it.people
            .map((p) => {
              const share = it.shares[p];
              if (it.people.length < 2 || it.splitBy === "equal" || !share) return nameOf(p);
              return it.splitBy === "quantity" ? `${nameOf(p)} ×${share}` : `${nameOf(p)} ${formatCents(parseCents(share) ?? 0, currency)}`;
            })
            .join(", ");
          return (
            <ListRow
              key={it.key}
              title={it.name}
              subtitle={`${it.qty !== "1" ? `${it.qty} × ${it.price} · ` : ""}${discount ? `− ${formatCents(discount, currency)} off · ` : ""}${who}`}
              right={line === null ? "—" : formatCents(line, currency)}
              last={i === draft.items.length - 1}
            />
          );
        })}
      </View>
      <Card style={{ backgroundColor: colors.softer, borderColor: colors.softer, gap: 4 }}>
        <Muted>
          Subtotal {formatCents(t.itemsCents, currency)} · Tax {formatCents(t.taxCents, currency)} · Tip {formatCents(t.tipCents, currency)}
        </Muted>
      </Card>

      <SectionTitle>Shares</SectionTitle>
      <View>
        {rows.map((s, i) => {
          const result = s.user_id === payer ? "paid" : payer === me ? "owes you" : s.user_id === me ? `you owe ${payerName}` : `owes ${payerName}`;
          return <ListRow key={s.user_id} title={nameOf(s.user_id)} subtitle={result} right={formatMoney(s.share, currency)} last={i === rows.length - 1} />;
        })}
      </View>

      {draft.photoUri && (
        <Image
          source={{ uri: draft.photoUri }}
          style={{ width: "100%", aspectRatio: 0.6, borderRadius: radius.lg, backgroundColor: colors.soft }}
          contentFit="contain"
          accessibilityLabel="Receipt photo"
        />
      )}

      <ErrorText>{error ?? friends.error}</ErrorText>
      <Button title="Save" onPress={save} busy={busy} disabled={!t.balanced} />
      <Button title="Delete expense" variant="danger" onPress={discard} disabled={busy} />
    </Screen>
  );
}
