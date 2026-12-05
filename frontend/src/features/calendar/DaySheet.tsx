import { router, type Href } from "expo-router";
import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatLongDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { Button, Empty, Muted } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { TransactionRow, type MyTransaction } from "./transactions";

/** A bottom sheet for one day: add an expense on it, and scroll its transactions. */
export function DaySheet({
  date,
  spending,
  income,
  transactions,
  loading,
  currency,
  onClose,
}: {
  date: string | null; // null = closed
  spending: number; // my spending that day, from get_calendar_month
  income: number; // money in that day, from get_calendar_month
  transactions: MyTransaction[];
  loading: boolean;
  currency: string;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [choosing, setChoosing] = useState(false);
  const close = () => {
    setChoosing(false);
    onClose();
  };
  // Each kind can start from a receipt photo, but none needs one.
  function log(pathname: "/scan" | "/income" | "/transfer") {
    close();
    router.push({ pathname, params: { date: date ?? undefined } } as Href);
  }
  return (
    <Modal visible={!!date} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(15, 39, 66, 0.35)" }} onPress={close} accessibilityLabel="Close" />
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          maxHeight: "75%",
          backgroundColor: colors.white,
          borderTopLeftRadius: radius.lg,
          borderTopRightRadius: radius.lg,
          paddingTop: 8,
          paddingBottom: insets.bottom + 12,
        }}
      >
        <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 8 }} />
        <View style={{ paddingHorizontal: 20, gap: 12 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View>
              <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>{date ? formatLongDate(date) : ""}</Text>
              <Text>
                <Text style={{ color: colors.expense, fontWeight: "600" }}>Spent {formatMoney(spending, currency)}</Text>
                {income > 0 ? <Text style={{ color: colors.income, fontWeight: "600" }}>{`  ·  Earned ${formatMoney(income, currency)}`}</Text> : null}
              </Text>
            </View>
            <Pressable onPress={close} hitSlop={12} accessibilityLabel="Close">
              <Text style={{ fontSize: 24, color: colors.muted }}>×</Text>
            </Pressable>
          </View>
          {choosing ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button title="Expense" onPress={() => log("/scan")} style={{ flex: 1, backgroundColor: colors.expense }} />
                <Button title="Income" onPress={() => log("/income")} style={{ flex: 1, backgroundColor: colors.income }} />
                <Button title="Transfer" variant="secondary" onPress={() => log("/transfer")} style={{ flex: 1 }} />
              </View>
              <Muted>You can scan or attach a receipt for any of them, or skip it.</Muted>
            </View>
          ) : (
            <Button title="+ Log transaction" onPress={() => setChoosing(true)} />
          )}
        </View>
        <ScrollView style={{ marginTop: 8 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
          {!loading && transactions.length === 0 && <Empty>No transactions on this day.</Empty>}
          {transactions.map((t, i) => (
            <TransactionRow key={t.transaction_id} t={t} currency={currency} last={i === transactions.length - 1} onOpen={close} />
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
