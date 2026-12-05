import { router } from "expo-router";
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
  transactions,
  loading,
  currency,
  onClose,
}: {
  date: string | null; // null = closed
  spending: number; // my spending that day, from get_calendar_month
  transactions: MyTransaction[];
  loading: boolean;
  currency: string;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!date} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(15, 39, 66, 0.35)" }} onPress={onClose} accessibilityLabel="Close" />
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
              <Muted>Spent {formatMoney(spending, currency)}</Muted>
            </View>
            <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
              <Text style={{ fontSize: 24, color: colors.muted }}>×</Text>
            </Pressable>
          </View>
          <Button
            title="+ Add expense"
            onPress={() => {
              onClose();
              router.push({ pathname: "/expense/new", params: { date: date ?? undefined } });
            }}
          />
        </View>
        <ScrollView style={{ marginTop: 8 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
          {!loading && transactions.length === 0 && <Empty>No transactions on this day.</Empty>}
          {transactions.map((t, i) => (
            <TransactionRow key={t.transaction_id} t={t} currency={currency} last={i === transactions.length - 1} onOpen={onClose} />
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
