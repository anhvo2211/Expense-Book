import { router } from "expo-router";
import { addMonths, toIsoDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { supabase, type Views } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";
import { Avatar, ListRow } from "@/ui/components";

export type MyTransaction = Views<"v_my_transactions">;

/** Every transaction of the month that `month` falls in, newest day first. */
export function useMonthTransactions(month: Date) {
  const first = toIsoDate(new Date(month.getFullYear(), month.getMonth(), 1));
  const next = toIsoDate(addMonths(new Date(month.getFullYear(), month.getMonth(), 1), 1));
  return useAsync(
    async () =>
      unwrap(
        await supabase
          .from("v_my_transactions")
          .select("*")
          .gte("occurred_on", first)
          .lt("occurred_on", next)
          .order("occurred_on", { ascending: false })
          .order("transaction_id", { ascending: false }),
      ),
    [first],
  );
}

const TYPE_LABEL: Record<NonNullable<MyTransaction["txn_type"]>, string> = {
  expense: "Expense",
  transfer: "Transfer",
  settlement: "Settle up",
  opening: "Opening balance",
  income: "Income",
};

export function transactionTitle(t: MyTransaction): string {
  return t.place_names || t.description || t.category_name || (t.txn_type ? TYPE_LABEL[t.txn_type] : "Transaction");
}

function transactionMeta(t: MyTransaction): string {
  if (t.txn_type === "expense") {
    return [t.category_name, t.i_paid ? "you paid" : `${t.paid_by_name} paid`, t.account_names, (t.people_count ?? 1) > 1 ? `${t.people_count} people` : null]
      .filter(Boolean)
      .join(" · ");
  }
  return [t.txn_type ? TYPE_LABEL[t.txn_type] : null, t.account_names].filter(Boolean).join(" · ");
}

/**
 * Does the transaction match a search? Looks at the place, description,
 * category, accounts, who paid, the type, and the amounts as typed
 * ("12.5", "$12.50"). Matching only: no amounts are computed here.
 */
export function matchesSearch(t: MyTransaction, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/[$,]/g, "");
  if (!q) return true;
  const amounts = [t.my_amount, t.total_amount]
    .filter((n): n is number => n !== null)
    .flatMap((n) => [String(n), n.toFixed(2), String(Math.abs(n)), Math.abs(n).toFixed(2)]);
  const haystack = [t.place_names, t.description, t.category_name, t.account_names, t.paid_by_name, t.txn_type ? TYPE_LABEL[t.txn_type] : null, ...amounts]
    .filter(Boolean)
    .join(" | ")
    .toLowerCase();
  return q.split(/\s+/).every((word) => haystack.includes(word));
}

export function TransactionRow({ t, currency, last, onOpen }: { t: MyTransaction; currency: string; last?: boolean; onOpen?: () => void }) {
  const title = transactionTitle(t);
  const cur = t.currency ?? currency;
  const shared = t.txn_type === "expense" && (t.people_count ?? 1) > 1;
  return (
    <ListRow
      left={<Avatar name={title} />}
      title={title}
      subtitle={transactionMeta(t)}
      right={formatMoney(t.my_amount, cur)}
      rightSub={shared ? `of ${formatMoney(t.total_amount, cur)}` : undefined}
      onPress={
        t.txn_type === "expense"
          ? () => {
              onOpen?.();
              router.push(`/expense/${t.transaction_id}`);
            }
          : undefined
      }
      last={last}
    />
  );
}
