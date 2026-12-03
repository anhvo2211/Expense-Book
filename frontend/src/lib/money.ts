// Money helpers. The database does the money arithmetic; the app formats
// amounts for display. Where the app must add numbers (the receipt review
// table blocks Save until items + tax + tip = total), it uses integer cents.

const formatters = new Map<string, Intl.NumberFormat>();

export function formatMoney(amount: number | null | undefined, currency = "USD"): string {
  let f = formatters.get(currency);
  if (!f) {
    f = new Intl.NumberFormat("en-US", { style: "currency", currency });
    formatters.set(currency, f);
  }
  return f.format(amount ?? 0);
}

export function formatCents(cents: number, currency = "USD"): string {
  return formatMoney(cents / 100, currency);
}

/** A database amount (numeric(12,2), received as a JSON number) as integer cents. */
export function toCents(amount: number | null | undefined): number {
  return Math.round((amount ?? 0) * 100);
}

/**
 * Integer cents as the number sent to an RPC. For integer cents, n / 100 is
 * the double whose shortest form has at most 2 decimals, so JSON carries the
 * exact decimal ("21.6") and Postgres reads it exactly into numeric.
 */
export function centsToAmount(cents: number): number {
  return cents / 100;
}

/** Parse what the user typed ("12", "12.5", "1,234.56", "-1.00") into cents, or null. */
export function parseCents(input: string, { allowNegative = false } = {}): number | null {
  const s = input.replace(/[$\s,]/g, "");
  const m = s.match(/^(-)?(\d*)(?:\.(\d{0,2}))?$/);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) return null;
  if (m[1] && !allowNegative) return null;
  const cents = Number(m[2] || "0") * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -cents : cents;
}

/** Cents as an editable string: 2160 -> "21.60". */
export function centsToInput(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Line total in cents for a quantity and a unit price, rounded like Postgres round(q * p, 2). */
export function lineCents(quantity: number, unitCents: number): number {
  const exact = quantity * unitCents;
  return Math.sign(exact) * Math.round(Math.abs(exact));
}
