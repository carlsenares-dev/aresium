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

// A year written with two digits is this century's; four digits are that year (so 0001 is out of range).
function fullYear(y: string): number {
  return y.length === 2 ? 2000 + Number(y) : Number(y);
}

export type SlashOrder = "month-first" | "day-first";

// Handles YYYY-MM-DD, YYYYMMDD, DD.MM.YYYY (de) and slash dates in the given order (PayPal en: MM/DD/YYYY by default).
// A date is whole: it may be followed only by the end, a space, "T" or a comma, and its year has two or four digits.
// Anything else, a day the calendar does not have (31.02.) or a year outside FIRST_YEAR..LAST_YEAR gives an invalid
// Date: never the clock's day, never a day rolled into the next month. With no order (null), slash dates are invalid.
export function parseDateFlexible(input: string, slashOrder: SlashOrder | null = "month-first"): Date {
  const t = input.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[\sT,])/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return calendarDay(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:$|[\sT,])/.exec(t);
  if (m) return calendarDay(fullYear(m[3]), +m[2], +m[1]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:$|[\sT,])/.exec(t);
  if (m && slashOrder === "month-first") return calendarDay(fullYear(m[3]), +m[1], +m[2]);
  if (m && slashOrder === "day-first") return calendarDay(fullYear(m[3]), +m[2], +m[1]);
  return new Date(NaN);
}

/**
 * How a file's dates are read. `from`: its own dates decide, the person's answer, or neither ("default", the month first);
 * left out when no date has a day and month to tell apart (years first). `conflict`: the position of the first cell that
 * contradicts an earlier one; then no order fits (null).
 */
export type DateReading = { order: SlashOrder | null; from?: "file" | "answer" | "default"; conflict?: number };

// Decided once from all of a file's date cells: a first part above 12 anywhere means day-first, a second part above 12
// month-first. Only a file that shows neither takes the answer. Dates with dots are day-first as written.
export function fileDateOrder(cells: readonly string[], answer?: SlashOrder): DateReading {
  let shown: SlashOrder | undefined, slashes = false, dots = false;
  for (const [position, cell] of cells.entries()) {
    const m = /^(\d{1,2})([/.])(\d{1,2})\2/.exec(cell.trim());
    if (!m) continue;
    if (m[2] === ".") { dots = true; continue; }
    slashes = true;
    const dayFirst = +m[1] > 12, monthFirst = +m[3] > 12;
    if ((dayFirst && (monthFirst || shown === "month-first")) || (monthFirst && shown === "day-first")) return { order: null, conflict: position };
    if (dayFirst || monthFirst) shown = dayFirst ? "day-first" : "month-first";
  }
  if (shown) return { order: shown, from: "file" };
  if (slashes) return answer ? { order: answer, from: "answer" } : { order: "month-first", from: "default" };
  return dots ? { order: "day-first", from: "file" } : { order: "month-first" };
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
