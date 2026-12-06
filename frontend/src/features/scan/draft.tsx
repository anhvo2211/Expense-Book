// The receipt being reviewed and split, shared by the Review and Share screens.
// Amounts are kept as the strings the user edits; sums use integer cents.
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { centsToAmount, centsToInput, lineCents, parseCents } from "@/lib/money";
import { todayIso } from "@/lib/dates";
import { newPlace, type PlaceDraft } from "@/features/expenses/places";
import type { ExpenseItemInput } from "@/features/expenses/queries";

/** Cells below this OCR confidence are highlighted (design.md section 4). */
export const LOW_CONFIDENCE = 90;

/** How one item is split between the people on it (transaction_items.split_by). */
export type SplitBy = "equal" | "quantity" | "amount";

/** Stands for the signed-in user in DraftItem.people (their id is not known when a draft is made). */
export const ME = "me";

export interface DraftItem {
  key: string;
  name: string;
  qty: string;
  price: string; // unit price, as printed
  discount: string; // amount off this line, "" or "0.00" for none
  confidence: number | null; // null for manual rows
  people: string[]; // who shares this item: ME and/or friend ids; starts as just ME (not shared)
  splitBy: SplitBy;
  shares: Record<string, string>; // per person, as typed: units (quantity) or money (amount)
}

export interface ExpenseDraft {
  attachmentId: number | null; // the uploaded receipt photo; create_expense links it to the expense
  photoUri: string | null; // the same photo on this device, to show while reviewing
  places: PlaceDraft[]; // where the money was spent; the first one comes from the scan
  date: string;
  tax: string;
  tip: string;
  total: string;
  categoryId: number | null;
  accountId: number | null;
  items: DraftItem[];
  lowConfidence: { merchant: boolean; date: boolean; tax: boolean; tip: boolean; total: boolean };
  warnings: string[];
  payer: string | null; // null = me
}

export function blankItem(): DraftItem {
  return { key: newKey(), name: "", qty: "1", price: "", discount: "", confidence: null, people: [ME], splitBy: "equal", shares: {} };
}

/** Shape returned by the scan-receipt Edge Function (backend/supabase/functions/scan-receipt/parse.ts). */
export interface ReceiptDraft {
  merchant_name: { value: string | null; confidence: number };
  merchant_address: { value: string | null; confidence: number };
  occurred_on: { value: string | null; confidence: number };
  subtotal_cents: { value: number | null; confidence: number };
  tax_cents: { value: number | null; confidence: number };
  tip_cents: { value: number | null; confidence: number };
  total_cents: { value: number | null; confidence: number };
  items: { name: string; quantity: number; unit_price_cents: number; discount_cents: number; line_total_cents: number; confidence: number }[];
  warnings: string[];
}

let keySeq = 0;
export function newKey(): string {
  keySeq += 1;
  return `item-${keySeq}`;
}

export function emptyDraft(date = todayIso()): ExpenseDraft {
  return {
    attachmentId: null,
    photoUri: null,
    places: [newPlace()],
    date,
    tax: "0.00",
    tip: "0.00",
    total: "",
    categoryId: null,
    accountId: null,
    items: [],
    lowConfidence: { merchant: false, date: false, tax: false, tip: false, total: false },
    warnings: [],
    payer: null,
  };
}

/** `fallbackDate` is used when the receipt shows no date (the calendar day the scan started from). */
export function draftFromScan(attachmentId: number, photoUri: string, r: ReceiptDraft, fallbackDate = todayIso()): ExpenseDraft {
  const low = (c: number) => c < LOW_CONFIDENCE;
  return {
    ...emptyDraft(r.occurred_on.value ?? fallbackDate),
    attachmentId,
    photoUri,
    places: [newPlace(r.merchant_name.value ?? "", r.merchant_address.value ?? "")],
    tax: centsToInput(r.tax_cents.value ?? 0),
    tip: centsToInput(r.tip_cents.value ?? 0),
    total: r.total_cents.value !== null ? centsToInput(r.total_cents.value) : "",
    items: r.items.map((i) => ({
      key: newKey(),
      name: i.name,
      qty: String(i.quantity),
      price: centsToInput(i.unit_price_cents),
      discount: i.discount_cents ? centsToInput(i.discount_cents) : "",
      confidence: i.confidence,
      people: [ME],
      splitBy: "equal",
      shares: {},
    })),
    lowConfidence: {
      merchant: low(r.merchant_name.confidence),
      date: low(r.occurred_on.confidence),
      tax: low(r.tax_cents.confidence),
      tip: low(r.tip_cents.confidence),
      total: low(r.total_cents.confidence),
    },
    warnings: r.warnings,
  };
}

export interface DraftTotals {
  valid: boolean; // every number parses
  itemsCents: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
  balanced: boolean; // items + tax + tip = total
}

export function parseQty(s: string): number | null {
  if (!/^\d+(\.\d{1,3})?$/.test(s.trim())) return null;
  const q = Number(s);
  return q > 0 ? q : null;
}

/** The discount in cents (0 when blank), or null when it does not parse. */
export function itemDiscountCents(i: DraftItem): number | null {
  return i.discount.trim() === "" ? 0 : parseCents(i.discount);
}

/** quantity * price - discount, in cents, or null when a cell does not parse or the discount exceeds the price. */
export function itemLineCents(i: DraftItem): number | null {
  const q = parseQty(i.qty);
  const p = parseCents(i.price, { allowNegative: true });
  const d = itemDiscountCents(i);
  if (q === null || p === null || d === null) return null;
  const gross = lineCents(q, p);
  return d > Math.max(gross, 0) ? null : gross - d;
}

/** Quantity as thousandths, so quantities add up exactly (quantity has at most 3 decimals). */
function qtyMilli(s: string): number | null {
  const q = parseQty(s);
  return q === null ? null : Math.round(q * 1000);
}

export interface SplitCheck {
  ok: boolean;
  message: string; // what is wrong, or a summary when ok
}

/**
 * Whether an item's split is complete: quantities add up to its quantity, or
 * amounts (in cents) to its line total. The database checks the same rules.
 */
export function checkSplit(i: DraftItem, nameOf: (id: string) => string, formatCents: (c: number) => string): SplitCheck {
  if (i.people.length === 0) return { ok: false, message: "Add at least one person" };
  const names = i.people.map(nameOf).join(", ");
  if (i.people.length === 1) return { ok: true, message: `${nameOf(i.people[0])} only` };
  if (i.splitBy === "equal") return { ok: true, message: `Shared equally by ${names}` };

  if (i.splitBy === "quantity") {
    const want = qtyMilli(i.qty);
    const got = i.people.map((p) => qtyMilli(i.shares[p] ?? ""));
    if (want === null) return { ok: false, message: "Fix the item's quantity on the Review step" };
    if (got.some((g) => g === null)) return { ok: false, message: "Enter a quantity for each person" };
    const sum = got.reduce<number>((a, g) => a + (g ?? 0), 0);
    if (sum !== want) return { ok: false, message: `Quantities add up to ${sum / 1000}, but the item has ${want / 1000}` };
    return { ok: true, message: `Split by quantity` };
  }

  const want = itemLineCents(i);
  const got = i.people.map((p) => {
    const c = parseCents(i.shares[p] ?? "");
    return c !== null && c > 0 ? c : null;
  });
  if (want === null) return { ok: false, message: "Fix the item's price on the Review step" };
  if (got.some((g) => g === null)) return { ok: false, message: "Enter an amount for each person" };
  const sum = got.reduce<number>((a, g) => a + (g ?? 0), 0);
  if (sum !== want) {
    const diff = want - sum;
    return { ok: false, message: diff > 0 ? `${formatCents(diff)} of the item is not assigned yet` : `Amounts are ${formatCents(-diff)} more than the item` };
  }
  return { ok: true, message: "Split by amount" };
}

export function draftTotals(d: ExpenseDraft): DraftTotals {
  const lines = d.items.map(itemLineCents);
  const tax = parseCents(d.tax || "0");
  const tip = parseCents(d.tip || "0");
  const total = parseCents(d.total);
  const valid = lines.every((l) => l !== null) && tax !== null && tip !== null && total !== null && total > 0 && d.items.every((i) => i.name.trim());
  const itemsCents = lines.reduce<number>((s, l) => s + (l ?? 0), 0);
  return {
    valid,
    itemsCents,
    taxCents: tax ?? 0,
    tipCents: tip ?? 0,
    totalCents: total ?? 0,
    balanced: valid && itemsCents + (tax ?? 0) + (tip ?? 0) === total,
  };
}

/** A draft item as create_expense / preview_expense_shares take it. */
export function toItemInput(i: DraftItem, me: string): ExpenseItemInput {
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

/** Friends on any item of the draft (the user excluded): the people who can be the payer. */
export function draftFriends(d: ExpenseDraft): string[] {
  return [...new Set(d.items.flatMap((i) => i.people))].filter((p) => p !== ME);
}

/** Who paid: the chosen friend if they are still on an item, otherwise the user. */
export function draftPayer(d: ExpenseDraft, me: string): string {
  return d.payer && draftFriends(d).includes(d.payer) ? d.payer : me;
}

interface DraftContextValue {
  draft: ExpenseDraft;
  setDraft: (update: ExpenseDraft | ((d: ExpenseDraft) => ExpenseDraft)) => void;
  updateItem: (key: string, patch: Partial<DraftItem>) => void;
}

const DraftContext = createContext<DraftContextValue | null>(null);

export function ScanDraftProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<ExpenseDraft>(() => emptyDraft());
  const updateItem = useCallback((key: string, patch: Partial<DraftItem>) => {
    setDraft((d) => ({ ...d, items: d.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }));
  }, []);
  return <DraftContext.Provider value={{ draft, setDraft, updateItem }}>{children}</DraftContext.Provider>;
}

export function useDraft(): DraftContextValue {
  const ctx = useContext(DraftContext);
  if (!ctx) throw new Error("useDraft outside ScanDraftProvider");
  return ctx;
}
