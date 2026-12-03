import { unwrap, useAsync } from "@/lib/useAsync";
import { supabase, type Tables, type Views } from "@/lib/supabase";

export type AccountBalance = Views<"v_account_balances">;
export type AccountType = Tables<"account_types">;

export function useAccounts({ includeArchived = false } = {}) {
  return useAsync(async () => {
    let q = supabase.from("v_account_balances").select("*").order("sort_order").order("name");
    if (!includeArchived) q = q.eq("is_archived", false);
    return unwrap(await q);
  }, [includeArchived]);
}

export function useAccountTypes() {
  return useAsync(
    async () =>
      unwrap(
        await supabase
          .from("account_types")
          .select("*")
          .order("sort_order")
          .order("name"),
      ),
    [],
  );
}

/** "Debit Card · Default wallet" / "Credit Card · owed" */
export function accountMeta(a: AccountBalance): string {
  const parts = [a.type_name ?? ""];
  if (a.is_default) parts.push("Default wallet");
  if (a.nature === "liability") parts.push("owed");
  if (a.is_archived) parts.push("archived");
  return parts.filter(Boolean).join(" · ");
}
