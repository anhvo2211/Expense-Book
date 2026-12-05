// The receipt being reviewed and split, shared by the Review and Share screens.
// Amounts are kept as the strings the user edits; sums use integer cents.
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { centsToInput, lineCents, parseCents } from "@/lib/money";
import { todayIso } from "@/lib/dates";
import { newPlace, type PlaceDraft } from "@/features/expenses/places";

/** Cells below this OCR confidence are highlighted (design.md section 4). */
export const LOW_CONFIDENCE = 90;

export type ShareMode = "all" | "some" | "none";

export interface DraftItem {
  key: string;
  name: string;
  qty: string;
  price: string; // unit price, as printed
  discount: string; // amount off this line, "" or "0.00" for none
  confidence: number | null; // null for manual rows
  mode: ShareMode;
  some: string[]; // user ids when mode = "some"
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
  people: string[]; // the friends picked to split with (the user is always included)
  payer: string | null; // null = me
}

export function blankItem(): DraftItem {
  return { key: newKey(), name: "", qty: "1", price: "", discount: "", confidence: null, mode: "all", some: [] };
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
    people: [],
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
      mode: "all",
      some: [],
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
