// occurred_on is a date in the user's local time, sent as "YYYY-MM-DD".

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

/** Parse "YYYY-MM-DD" as a local date (not UTC). */
export function parseIsoDate(s: string): Date | null {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 ? d : null;
}

export function formatLongDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d ? d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : iso;
}

export function formatShortDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : iso;
}

export function monthName(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "long" });
}

export function monthTitle(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
