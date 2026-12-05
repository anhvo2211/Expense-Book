import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useUserId } from "@/features/auth/AuthProvider";
import { receiptUrls } from "@/features/scan/api";
import { formatLongDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { errorMessage, supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Big, Button, Card, ErrorText, ListRow, Loading, Muted, Screen, SectionTitle } from "@/ui/components";
import { colors, radius } from "@/ui/theme";

export default function ExpenseDetailScreen() {
  const me = useUserId();
  const { id } = useLocalSearchParams<{ id: string }>();
  const txnId = Number(id);
  const [error, setError] = useState<string | null>(null);

  const detail = useAsync(async () => {
    // The expense with its places, splits, items and photos in one request (embedded selects),
    // then one request that signs every photo URL.
    const { expense_splits: splits, transaction_items: items, attachments, ...txn } = unwrap(
      await supabase
        .from("transactions")
        .select(
          `transaction_id, occurred_on, description, subtotal, tax_amount, tip_amount, total_amount, currency, paid_by, created_by,
           transaction_places(position, merchants(name, address)), categories(name),
           expense_splits(user_id, share_amount, profiles(display_name)),
           transaction_items(item_id, name, quantity, unit_price, discount_amount, line_total, ocr_confidence, split_by, position, item_splits(user_id, share)),
           attachments(attachment_id, storage_path)`,
        )
        .eq("transaction_id", txnId)
        .order("share_amount", { referencedTable: "expense_splits", ascending: false })
        .order("position", { referencedTable: "transaction_items" })
        .single(),
    );
    const photos = await receiptUrls(attachments.map((a) => a.storage_path));
    return { txn, splits, items, photos };
  }, [txnId]);

  if (!detail.data) {
    return (
      <Screen title="Expense" back>
        {detail.error ? <ErrorText>{detail.error}</ErrorText> : <Loading />}
      </Screen>
    );
  }

  const { txn, splits, items, photos } = detail.data;
  const cur = txn.currency;
  const names = new Map(splits.map((s) => [s.user_id, s.user_id === me ? "You" : (s.profiles?.display_name ?? "Someone")]));
  const payerName = txn.paid_by === me ? "You" : (names.get(txn.paid_by) ?? "A friend");
  const places = [...txn.transaction_places].sort((a, b) => a.position - b.position).map((p) => p.merchants);

  function confirmDelete() {
    Alert.alert("Delete expense?", "This also changes what friends owe.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          const { error } = await supabase.rpc("delete_expense", { p_transaction_id: txnId });
          if (error) setError(errorMessage(error));
          else router.back();
        },
      },
    ]);
  }

  return (
    <Screen title={places.map((p) => p.name).join(", ") || txn.description || "Expense"} back refreshing={detail.loading} onRefresh={detail.reload}>
      <View style={{ gap: 4 }}>
        <Muted>
          {formatLongDate(txn.occurred_on)}
          {txn.categories?.name ? ` · ${txn.categories.name}` : ""}
        </Muted>
        <Big>{formatMoney(txn.total_amount, cur)}</Big>
        <Muted>{payerName} paid</Muted>
        {txn.description && places.length > 0 && <Muted>{txn.description}</Muted>}
      </View>

      {places.length > 1 || places.some((p) => p.address) ? (
        <>
          <SectionTitle>{places.length > 1 ? "Places" : "Place"}</SectionTitle>
          <View>
            {places.map((p, i) => (
              <ListRow key={`${p.name}-${i}`} title={p.name} subtitle={p.address ?? undefined} last={i === places.length - 1} />
            ))}
          </View>
        </>
      ) : null}

      {items.length > 0 && (
        <>
          <SectionTitle>Items</SectionTitle>
          <View>
            {items.map((it, i) => (
              <ListRow
                key={it.item_id}
                title={it.name}
                subtitle={`${it.quantity !== 1 ? `${it.quantity} × ${formatMoney(it.unit_price, cur)} · ` : ""}${
                  it.discount_amount > 0 ? `${it.quantity === 1 ? `${formatMoney(it.unit_price, cur)} ` : ""}− ${formatMoney(it.discount_amount, cur)} off · ` : ""
                }${it.item_splits
                  .map((s) => {
                    const who = names.get(s.user_id) ?? "?";
                    if (s.share === null) return who;
                    return it.split_by === "quantity" ? `${who} ×${s.share}` : `${who} ${formatMoney(s.share, cur)}`;
                  })
                  .join(", ")}`}
                right={formatMoney(it.line_total, cur)}
                last={i === items.length - 1}
              />
            ))}
          </View>
          <Card style={{ backgroundColor: colors.softer, borderColor: colors.softer, gap: 4 }}>
            <Muted>
              Subtotal {formatMoney(txn.subtotal, cur)} · Tax {formatMoney(txn.tax_amount, cur)} · Tip {formatMoney(txn.tip_amount, cur)}
            </Muted>
          </Card>
        </>
      )}

      <SectionTitle>Shares</SectionTitle>
      <View>
        {splits.map((s, i) => {
          const name = names.get(s.user_id) ?? "Someone";
          const result = s.user_id === txn.paid_by ? "paid" : txn.paid_by === me ? "owes you" : s.user_id === me ? `you owe ${payerName}` : `owes ${payerName}`;
          return <ListRow key={s.user_id} title={name} subtitle={result} right={formatMoney(s.share_amount, cur)} last={i === splits.length - 1} />;
        })}
      </View>

      {photos.map((uri) => (
        <Image key={uri} source={{ uri }} style={{ width: "100%", aspectRatio: 0.6, borderRadius: radius.lg, backgroundColor: colors.soft }} contentFit="contain" />
      ))}

      <ErrorText>{error}</ErrorText>
      {txn.created_by === me && <Button title="Delete expense" variant="danger" onPress={confirmDelete} />}
      {txn.created_by !== me && <Text style={{ color: colors.muted, fontSize: 12 }}>Only the person who added this expense can change it.</Text>}
    </Screen>
  );
}
