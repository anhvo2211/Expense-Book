// Turns OCR.space text into a draft receipt.
//
// OCR.space returns text lines but no per-word confidence, so each field gets
// a parser confidence (0-100) instead: how sure the parser is that it read the
// field correctly. The app highlights cells below LOW_CONFIDENCE (90).
//
// All amounts are integer cents. Nothing here is written to the database; the
// user reviews and corrects the draft before create_expense saves it.

export const LOW_CONFIDENCE = 90;

export interface DraftField<T> {
  value: T | null;
  confidence: number;
}

export interface DraftItem {
  name: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
  confidence: number;
}

export interface ReceiptDraft {
  merchant_name: DraftField<string>;
  merchant_address: DraftField<string>;
  occurred_on: DraftField<string>; // YYYY-MM-DD
  subtotal_cents: DraftField<number>;
  tax_cents: DraftField<number>;
  tip_cents: DraftField<number>;
  total_cents: DraftField<number>;
  items: DraftItem[];
  warnings: string[];
}

const MONEY_AT_END =
  /(-)?\$?\s?(\d{1,3}(?:,\d{3})+|\d+)[.,](\d{2})\s*(-)?\s*[A-Z*]{0,2}\s*$/;
const SUBTOTAL = /\bsub\s*-?\s*total\b/i;
const TAX = /\b(tax|hst|gst|pst|vat)\b/i;
const TIP = /\b(tip|gratuity|service charge)\b/i;
const TOTAL = /\b(total|amount due|balance due|grand total)\b/i;
const NOT_AN_ITEM =
  /\b(change|cash|visa|mastercard|master card|amex|discover|debit|credit|card|tend(er|ered)?|payment|paid|auth|approval|approved|balance|you saved|savings|items sold|item count|loyalty|points|rewards|ref|terminal|account|acct|tel|phone|thank)\b/i;
const QTY_AT_PRICE = /^\s*(\d+(?:\.\d+)?)\s*(?:@|x|X|\*)\s*\$?(\d+[.,]\d{2})\b/;
const LEADING_QTY = /^\s*(\d{1,3})\s*(?:x|X|@)?\s+(?=[A-Za-z])/;
const ADDRESS =
  /\b\d{1,6}\s+[A-Za-z0-9.' ]+\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|way|ln|lane|hwy|highway|pkwy|ct|pl|plaza|sq)\b\.?/i;
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Parse "1,234.56" style pieces from MONEY_AT_END into signed cents. */
function toCents(m: RegExpMatchArray): number {
  const whole = Number(m[2].replace(/,/g, ""));
  const cents = whole * 100 + Number(m[3]);
  return m[1] || m[4] ? -cents : cents;
}

function moneyAtEnd(line: string): { cents: number; rest: string; commaDecimal: boolean } | null {
  const m = line.match(MONEY_AT_END);
  if (!m || m.index === undefined) return null;
  const commaDecimal = m[0].includes(",") && !m[2].includes(",");
  return { cents: toCents(m), rest: line.slice(0, m.index).trim(), commaDecimal };
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function validDate(y: number, mo: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

export function findDate(text: string): DraftField<string> {
  let m = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) {
    const v = validDate(+m[1], +m[2], +m[3]);
    if (v) return { value: v, confidence: 95 };
  }
  m = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
  if (m) {
    // US receipts: month first. If the first part cannot be a month, swap.
    const a = +m[1], b = +m[2];
    const v = a <= 12 ? validDate(+m[3], a, b) : validDate(+m[3], b, a);
    if (v) return { value: v, confidence: a <= 12 && b <= 12 ? 85 : 92 };
  }
  m = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (m) {
    const v = validDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
    if (v) return { value: v, confidence: 92 };
  }
  return { value: null, confidence: 0 };
}

/** Score an item name: lower when it looks like OCR noise. */
function nameConfidence(name: string): number {
  const letters = (name.match(/[A-Za-z]/g) ?? []).length;
  if (letters < 3) return 60;
  const noise = (name.match(/[^A-Za-z0-9 .,'&%/-]/g) ?? []).length;
  if (noise > 2) return 70;
  if (letters / name.replace(/\s/g, "").length < 0.5) return 80;
  return 96;
}

function cleanName(name: string): string {
  return name
    .replace(/\t+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s*#-]+|[\s*#:-]+$/g, "")
    .trim();
}

export function parseReceipt(text: string): ReceiptDraft {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\t/g, "  ").trim())
    .filter((l) => l.length > 0);

  const draft: ReceiptDraft = {
    merchant_name: { value: null, confidence: 0 },
    merchant_address: { value: null, confidence: 0 },
    occurred_on: findDate(text),
    subtotal_cents: { value: null, confidence: 0 },
    tax_cents: { value: null, confidence: 0 },
    tip_cents: { value: null, confidence: 0 },
    total_cents: { value: null, confidence: 0 },
    items: [],
    warnings: [],
  };

  // Merchant: the first line with real words near the top; address just after it.
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const line = lines[i];
    if ((line.match(/[A-Za-z]/g) ?? []).length >= 3 && !moneyAtEnd(line) && !ADDRESS.test(line)) {
      draft.merchant_name = { value: cleanName(line), confidence: i === 0 ? 90 : 80 };
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        if (ADDRESS.test(lines[j])) {
          const next = lines[j + 1] && /\b[A-Z]{2}\s+\d{5}\b/.test(lines[j + 1]) ? `, ${lines[j + 1]}` : "";
          draft.merchant_address = { value: `${lines[j]}${next}`, confidence: 85 };
          break;
        }
      }
      break;
    }
  }

  let totalsStarted = false;
  for (const line of lines) {
    const money = moneyAtEnd(line);
    const qtyOnly = line.match(QTY_AT_PRICE);

    // "5 @ 0.40" on its own line belongs to the item above it.
    const afterQty = qtyOnly ? line.slice(qtyOnly[0].length) : "";
    if (qtyOnly && !/[A-Za-z]/.test(afterQty)) {
      const prev = draft.items[draft.items.length - 1];
      if (prev && !totalsStarted) {
        const qty = Number(qtyOnly[1]);
        const unit = Math.round(Number(qtyOnly[2].replace(",", ".")) * 100);
        const ownTotal = moneyAtEnd(afterQty);
        const lineTotal = ownTotal ? ownTotal.cents : prev.line_total_cents;
        prev.quantity = qty;
        prev.unit_price_cents = unit;
        prev.line_total_cents = lineTotal;
        prev.confidence = Math.min(prev.confidence, Math.round(qty * unit) === lineTotal ? 92 : 70);
      }
      continue;
    }
    if (!money) continue;
    const label = money.rest;
    const penalty = money.commaDecimal ? 10 : 0;

    if (SUBTOTAL.test(label)) {
      totalsStarted = true;
      draft.subtotal_cents = { value: money.cents, confidence: 95 - penalty };
    } else if (TIP.test(label)) {
      totalsStarted = true;
      draft.tip_cents = { value: money.cents, confidence: 93 - penalty };
    } else if (TAX.test(label)) {
      totalsStarted = true;
      draft.tax_cents = {
        value: (draft.tax_cents.value ?? 0) + money.cents, // several tax lines add up
        confidence: 93 - penalty,
      };
    } else if (TOTAL.test(label)) {
      totalsStarted = true;
      // keep the first total; later "total" lines are usually payment echoes
      if (draft.total_cents.value === null) {
        draft.total_cents = { value: money.cents, confidence: 95 - penalty };
      }
    } else if (!totalsStarted && !NOT_AN_ITEM.test(label) && /[A-Za-z]{2,}/.test(label)) {
      let name = label;
      let quantity = 1;
      let unit = money.cents;
      let confidence = nameConfidence(cleanName(name)) - penalty;

      const inline = name.match(/(\d+(?:\.\d+)?)\s*(?:@|x|X)\s*\$?(\d+[.,]\d{2})\s*$/);
      const leading = name.match(LEADING_QTY);
      if (inline) {
        quantity = Number(inline[1]);
        unit = Math.round(Number(inline[2].replace(",", ".")) * 100);
        name = name.slice(0, inline.index).trim();
        if (Math.round(quantity * unit) !== money.cents) confidence = Math.min(confidence, 70);
      } else if (leading && Number(leading[1]) > 1) {
        quantity = Number(leading[1]);
        name = name.slice(leading[0].length);
        const exactUnit = money.cents / quantity;
        if (Number.isInteger(exactUnit)) {
          unit = exactUnit;
          confidence = Math.min(confidence, 88);
        } else {
          quantity = 1; // the line total cannot be split evenly: keep it as one line
          confidence = Math.min(confidence, 75);
        }
      }
      name = cleanName(name);
      if (name.length === 0) continue;
      draft.items.push({
        name,
        quantity,
        unit_price_cents: unit,
        line_total_cents: money.cents,
        confidence: Math.max(0, Math.min(100, confidence)),
      });
    }
  }

  // Cross-checks: fill gaps and lower confidence when the numbers disagree.
  const itemsSum = draft.items.reduce((s, i) => s + i.line_total_cents, 0);
  const tax = draft.tax_cents.value ?? 0;
  const tip = draft.tip_cents.value ?? 0;
  if (draft.tax_cents.value === null) draft.tax_cents = { value: 0, confidence: 70 };
  if (draft.tip_cents.value === null) draft.tip_cents = { value: 0, confidence: 95 };

  if (draft.subtotal_cents.value === null && draft.items.length > 0) {
    draft.subtotal_cents = { value: itemsSum, confidence: 70 };
  }
  if (draft.total_cents.value === null && draft.subtotal_cents.value !== null) {
    draft.total_cents = { value: draft.subtotal_cents.value + tax + tip, confidence: 60 };
    draft.warnings.push("No total found; it was computed from the subtotal, tax and tip.");
  }
  if (draft.subtotal_cents.value !== null && draft.items.length > 0 && itemsSum !== draft.subtotal_cents.value) {
    draft.warnings.push(
      `Items add up to ${(itemsSum / 100).toFixed(2)} but the subtotal reads ${(draft.subtotal_cents.value / 100).toFixed(2)}.`,
    );
    for (const item of draft.items) item.confidence = Math.min(item.confidence, 80);
  }
  if (
    draft.subtotal_cents.value !== null && draft.total_cents.value !== null &&
    draft.subtotal_cents.value + tax + tip !== draft.total_cents.value
  ) {
    draft.warnings.push("Subtotal + tax + tip does not equal the total.");
    draft.total_cents.confidence = Math.min(draft.total_cents.confidence, 75);
    draft.tax_cents.confidence = Math.min(draft.tax_cents.confidence, 75);
  }
  if (draft.items.length === 0) draft.warnings.push("No line items were recognised.");
  if (draft.occurred_on.value === null) draft.warnings.push("No date found.");
  return draft;
}
