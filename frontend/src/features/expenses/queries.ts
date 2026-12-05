import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";

export interface CategoryOption {
  category_id: number;
  label: string;
}

/** The user's own categories of one kind (each user has their own editable lists). */
export function useCategories(kind: "expense" | "income" = "expense") {
  return useAsync(async () => {
    const rows = unwrap(await supabase.from("categories").select("category_id, name").eq("kind", kind).order("name"));
    return rows.map((r): CategoryOption => ({ category_id: r.category_id, label: r.name }));
  }, [kind]);
}

export interface SharePreview {
  user_id: string;
  share: number;
}

export interface ExpenseItemInput {
  name: string;
  quantity: number;
  unit_price: number;
  discount?: number; // amount off this item
  ocr_confidence?: number;
  split_by?: "equal" | "quantity" | "amount"; // how the item is split; equal when left out
  shared_with: (string | { user_id: string; share: number })[]; // user ids (equal) or each person's units / amount
}

/** Each person's share, computed by the database with the same rounding create_expense uses. */
export async function previewShares(totalAmount: number, items: ExpenseItemInput[], splitWith?: string[]): Promise<SharePreview[]> {
  return unwrap(
    await supabase.rpc("preview_expense_shares", {
      p_total: totalAmount,
      p_items: items as unknown as never,
      p_split_with: splitWith,
    }),
  );
}
