import { supabase } from "@/lib/supabase";
import { unwrap, useAsync } from "@/lib/useAsync";

export interface CategoryOption {
  category_id: number;
  label: string;
}

/** Built-in and own categories, children labelled "Food › Groceries". */
export function useCategories() {
  return useAsync(async () => {
    const rows = unwrap(await supabase.from("categories").select("category_id, name, parent_id").order("name"));
    const byId = new Map(rows.map((r) => [r.category_id, r]));
    return rows
      .map((r): CategoryOption => {
        const parent = r.parent_id ? byId.get(r.parent_id) : undefined;
        return { category_id: r.category_id, label: parent ? `${parent.name} › ${r.name}` : r.name };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, []);
}

export interface SharePreview {
  user_id: string;
  share: number;
}

export interface ExpenseItemInput {
  name: string;
  quantity: number;
  unit_price: number;
  ocr_confidence?: number;
  shared_with: string[];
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
