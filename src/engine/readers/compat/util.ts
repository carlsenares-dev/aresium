import { FIRST_YEAR, LAST_YEAR } from "../../dates.js";
// Number/date helpers shared by the CSV + CAMT parsers.

// Normalises "1.234,56" (de), "1,234.56" (en), "-42,99", "42.99" → "1234.56" etc.
export function parseAmount(input: string): string {
  let v = input.trim().replace(/\s/g, "").replace(/[€$]/g, "");
  if (v.includes(",") && v.includes(".")) {
    // whichever separator comes last is the decimal point
    if (v.lastIndexOf(",") > v.lastIndexOf(".")) v = v.replace(/\./g, "").replace(",", ".");
    else v = v.replace(/,/g, "");
  } else if (v.includes(",")) {
    v = v.replace(",", ".");
  }
  return v || "0";
}

function fullYear(y: string): number {
  const n = parseInt(y, 10);
  return n < 100 ? 2000 + n : n;
}

// Handles YYYY-MM-DD, YYYYMMDD, DD.MM.YYYY (de), MM/DD/YYYY (PayPal en). Anything else, a day the calendar does not
// have (31.02.) or a year outside FIRST_YEAR..LAST_YEAR gives an invalid Date: never the clock's day, never a day
// rolled into the next month.
export function parseDateFlexible(input: string): Date {
  const t = input.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return calendarDay(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(t);
  if (m) return calendarDay(fullYear(m[3]), +m[2], +m[1]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(t);
  if (m) return calendarDay(fullYear(m[3]), +m[1], +m[2]);
  return new Date(NaN);
}

function calendarDay(year: number, month: number, day: number): Date {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = year >= FIRST_YEAR && year <= LAST_YEAR && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? date : new Date(NaN);
}

// A currency code as the file writes it, trimmed and in capitals ("eur" → "EUR"); undefined when empty or not text.
export function currencyCode(input: unknown): string | undefined {
  const code = typeof input === "string" ? input.trim().toUpperCase() : "";
  return code || undefined;
}

// A missing or empty currency code denotes euros.
export function sameCurrency(a: unknown, b: unknown): boolean {
  return (currencyCode(a) ?? "EUR") === (currencyCode(b) ?? "EUR");
}

export function isEuro(code: unknown): boolean {
  return sameCurrency(code, "EUR");
}

// Counting's rule: a payment counts when its code is the home currency's (a checked, capitalised code such as "GBP");
// a missing or empty code denotes the home currency.
export function isHome(code: unknown, home: string): boolean {
  return (currencyCode(code) ?? home) === home;
}

// Looks up the first present, non-empty column from a list of candidate names.
export function pick(row: Record<string, string>, candidates: string[]): string | undefined {
  for (const c of candidates) if (row[c] !== undefined && row[c].trim() !== "") return row[c].trim();
  return undefined;
}
