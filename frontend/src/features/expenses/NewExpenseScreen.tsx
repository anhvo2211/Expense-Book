import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useCurrency, useUserId } from "@/features/auth/AuthProvider";
import { useAccounts } from "@/features/accounts/queries";
import { splittable, useFriends } from "@/features/balances/queries";
import { parseIsoDate, todayIso } from "@/lib/dates";
import { centsToAmount, formatMoney, parseCents } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { Button, Chip, ChipRow, ErrorText, Field, LinkText, ListRow, Muted, Screen, SectionTitle } from "@/ui/components";
import { newPlace, PlacesEditor, placesPayload, type PlaceDraft } from "./places";
import { previewShares, useCategories, type SharePreview } from "./queries";

export default function NewExpenseScreen() {
  const me = useUserId();
  const currency = useCurrency();
  const params = useLocalSearchParams<{ date?: string }>();
  const accounts = useAccounts();
  const categories = useCategories();
  const friends = useFriends();
  const candidates = splittable(friends.data);

  const [amount, setAmount] = useState("");
  const [places, setPlaces] = useState<PlaceDraft[]>(() => [newPlace()]);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(params.date ?? todayIso());
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [pickedAccount, setAccountId] = useState<number | null>(null);
  const [payer, setPayer] = useState<string>(me);
  const [people, setPeople] = useState<string[]>([me]);
  const [previewState, setPreviewState] = useState<{ key: string; shares: SharePreview[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultAccount = accounts.data?.find((a) => a.is_default)?.account_id ?? null;
  const accountId = pickedAccount ?? defaultAccount;

  const cents = parseCents(amount);
  const previewKey = JSON.stringify([cents, people]);
  const canPreview = !!cents && cents > 0 && people.length > 0;
  const preview = canPreview && previewState?.key === previewKey ? previewState.shares : null;
  const nameOf = (id: string) => (id === me ? "You" : (candidates.find((c) => c.user_id === id)?.display_name ?? "Someone"));

  useEffect(() => {
    if (!canPreview || cents === null) return;
    let live = true;
    const timer = setTimeout(() => {
      previewShares(centsToAmount(cents), [], people)
        .then((shares) => live && setPreviewState({ key: previewKey, shares }))
        .catch(() => undefined); // the preview is optional; save shows real errors
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [cents, people, canPreview, previewKey]);

  function toggle(id: string) {
    setPeople((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  }

  const valid =
    cents !== null && cents > 0 && !!parseIsoDate(date) && people.length > 0 && (payer !== me || accountId !== null) && (payer === me || people.includes(me));

  async function save() {
    if (cents === null) return;
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.rpc("create_expense", {
      p_occurred_on: date,
      p_paid_by: payer,
      p_account_id: payer === me ? (accountId ?? undefined) : undefined,
      p_merchant: placesPayload(places),
      p_category_id: categoryId ?? undefined,
      p_total: centsToAmount(cents),
      p_split_with: people,
      p_description: note.trim() || undefined,
    });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    router.replace(`/expense/${data}`);
  }

  return (
    <Screen
      title="Add expense"
      back
      right={<LinkText onPress={() => router.replace({ pathname: "/scan", params: { date } })}>Scan</LinkText>}
      footer={<Button title="Save expense" onPress={save} busy={busy} disabled={!valid} />}
    >
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" style={{ fontSize: 28, fontWeight: "700" }} />
      <PlacesEditor places={places} onChange={setPlaces} />
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="Weekly groceries" />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />

      <SectionTitle right={<LinkText onPress={() => router.push("/categories")}>Edit</LinkText>}>Category</SectionTitle>
      <ChipRow>
        {(categories.data ?? []).map((c) => (
          <Chip key={c.category_id} label={c.label} on={c.category_id === categoryId} onPress={() => setCategoryId(c.category_id)} />
        ))}
      </ChipRow>

      <SectionTitle>Split equally with</SectionTitle>
      <ChipRow>
        <Chip label="You" on={people.includes(me)} onPress={() => toggle(me)} />
        {candidates.map((c) => (
          <Chip key={c.user_id} label={c.display_name} on={people.includes(c.user_id)} onPress={() => toggle(c.user_id)} />
        ))}
      </ChipRow>
      <Muted>To split item by item, scan the receipt or enter its items instead.</Muted>

      <SectionTitle>Who paid?</SectionTitle>
      <ChipRow>
        <Chip label="Me" on={payer === me} onPress={() => setPayer(me)} />
        {people
          .filter((p) => p !== me)
          .map((id) => (
            <Chip key={id} label={nameOf(id)} on={payer === id} onPress={() => setPayer(id)} />
          ))}
      </ChipRow>
      {payer === me && (
        <>
          <SectionTitle>Paid from</SectionTitle>
          <ChipRow>
            {(accounts.data ?? []).map((a) => (
              <Chip key={a.account_id} label={a.name ?? ""} on={a.account_id === accountId} onPress={() => setAccountId(a.account_id)} />
            ))}
          </ChipRow>
        </>
      )}
      {payer !== me && !people.includes(me) && <Muted>When a friend paid, you need to be one of the people sharing it.</Muted>}

      {preview && preview.length > 1 && (
        <>
          <SectionTitle>Shares</SectionTitle>
          {preview.map((s, i, all) => (
            <ListRow key={s.user_id} title={nameOf(s.user_id)} right={formatMoney(s.share, currency)} last={i === all.length - 1} />
          ))}
        </>
      )}
      <ErrorText>{error ?? accounts.error ?? friends.error}</ErrorText>
    </Screen>
  );
}
