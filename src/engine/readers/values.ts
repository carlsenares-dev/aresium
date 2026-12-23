import { hasWholeCurrencyUnits, isReadableCurrency } from "../currencies.js";
import type { StatementProblem } from "./types.js";
import { FIRST_YEAR, LAST_YEAR } from "../dates.js";

// Reading single cells: dates and amounts in a stated format, IBANs, and header names for comparison.
// Strict on purpose: the layout guesser decides what a column holds by which of these accept its values.

export type DateFormat = "DD.MM.YYYY" | "DD.MM.YY" | "YYYY-MM-DD" | "DD/MM/YYYY" | "MM/DD/YYYY" | "DD-MM-YYYY" | "YYYYMMDD" | "DD MMM YYYY";
export const DATE_FORMATS: readonly DateFormat[] = ["DD.MM.YYYY", "DD.MM.YY", "YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "DD-MM-YYYY", "YYYYMMDD"];
// With reader options also English month names ("13 Nov 2026"), tried last. Such a layout can't be shared (./share.ts).
export const ALL_DATE_FORMATS: readonly DateFormat[] = [...DATE_FORMATS, "DD MMM YYYY"];

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// A month's number from its digits, its English name, the name's first three letters or "Sept"; 0 for any other word.
const monthNumber = (month: string): number => /^\d/.test(month) ? +month
  : MONTHS.findIndex((name) => [name, name.slice(0, 3), ...(name === "september" ? ["sept"] : [])].includes(month.toLowerCase())) + 1;

// "de": 1.234,56 (decimal comma); "en": 1,234.56 (decimal point).
export type NumberFormat = "de" | "en";

const DATE_PATTERNS: Record<DateFormat, { re: RegExp; order: [number, number, number] }> = {
  // order: the match groups holding year, month, day. A time after the date ("2025-01-05 10:20:30") is ignored.
  "DD.MM.YYYY": { re: /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:$|[\sT,])/, order: [3, 2, 1] },
  "DD.MM.YY": { re: /^(\d{1,2})\.(\d{1,2})\.(\d{2})(?:$|[\sT,])/, order: [3, 2, 1] },
  "YYYY-MM-DD": { re: /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[\sT,])/, order: [1, 2, 3] },
  "DD/MM/YYYY": { re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|[\sT,])/, order: [3, 2, 1] },
  "MM/DD/YYYY": { re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|[\sT,])/, order: [3, 1, 2] },
  "DD-MM-YYYY": { re: /^(\d{1,2})-(\d{1,2})-(\d{4})(?:$|[\sT,])/, order: [3, 2, 1] },
  "YYYYMMDD": { re: /^(\d{4})(\d{2})(\d{2})$/, order: [1, 2, 3] },
  "DD MMM YYYY": { re: /^(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4})(?:$|[\sT,])/i, order: [3, 2, 1] },
};

// "YYYY-MM-DD" when the cell is a real calendar date in that format, else null.
export function parseDate(value: string, format: DateFormat): string | null {
  const { re, order } = DATE_PATTERNS[format];
  const m = re.exec(value.trim());
  if (!m) return null;
  let year = +m[order[0]];
  if (m[order[0]].length === 2) year += 2000;
  const month = monthNumber(m[order[1]]), day = +m[order[2]];
  if (year < FIRST_YEAR || year > LAST_YEAR || month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Every row votes, including rows beyond the preview. Prefer the bank's documented format on a tie;
// rewritten slash dates default to the usual US spreadsheet form, but both orders must be confirmed.
export function columnDateFormats(values: string[], preferred: readonly DateFormat[] = []): DateFormat[] {
  const order = [...new Set([...preferred, "MM/DD/YYYY" as const, ...DATE_FORMATS])];
  const counts = order.map((format) => values.filter((value) => parseDate(value, format) !== null).length);
  const most = Math.max(...counts);
  return most === 0 ? [] : order.filter((_, i) => counts[i] === most);
}

// A plain decimal string: optional "-", digits, "." and at least two decimals ("12.30", "-1234.56", "0.1234").
// Equal amounts always give the same string, which the payment ids rely on.
export function canonicalAmount(negative: boolean, whole: string, fraction: string): string {
  const intPart = whole.replace(/^0+(?=\d)/, "") || "0";
  let frac = fraction.padEnd(2, "0");
  while (frac.length > 2 && frac.endsWith("0")) frac = frac.slice(0, -1);
  const zero = /^0*$/.test(intPart + frac);
  return `${negative && !zero ? "-" : ""}${intPart}.${frac}`;
}

const MINUS = /^[-−–]/;

// Reads an amount such as "-1.234,56", "1.234,56 €", "12,34-", "+12,34", "(12.34)", "EUR 12.34" in the given
// format. Returns null for anything else (so dates, account numbers and words are rejected).
export function parseAmountStrict(value: string, format: NumberFormat): string | null {
  const clean = compactAmount(value).replace(/^(EUR|USD|GBP|CHF|€|\$|£)/i, "").replace(/(EUR|USD|GBP|CHF|€|\$|£)$/i, "");
  return parseDecimal(clean, format);
}

const compactAmount = (value: string) => value.trim().replace(/[\s  ']/g, "");

function parseDecimal(value: string, format: NumberFormat): string | null {
  let v = value;
  let negative = false;
  if (/^\(.*\)$/.test(v)) { negative = true; v = v.slice(1, -1); }
  if (MINUS.test(v)) { negative = !negative; v = v.slice(1); }
  else if (v.startsWith("+")) v = v.slice(1);
  else if (/[-−]$/.test(v)) { negative = !negative; v = v.slice(0, -1); }
  else if (v.endsWith("+")) v = v.slice(0, -1);
  const [group, decimal] = format === "de" ? [".", ","] : [",", "."];
  const groupRe = group === "." ? "\\." : ",";
  const decimalRe = decimal === "." ? "\\." : ",";
  const re = new RegExp(`^(\\d{1,3}(?:${groupRe}\\d{3})+|\\d+)(?:${decimalRe}(\\d+))?$|^${decimalRe}(\\d+)$`);
  const m = re.exec(v);
  if (!m) return null;
  if (m[3] !== undefined) return canonicalAmount(negative, "0", m[3]);
  return canonicalAmount(negative, m[1].split(group).join(""), m[2] ?? "");
}

export type MonetaryCell = {
  amount: string | null;
  unit: CurrencyCell | { kind: "conflicting" };
  grouped?: string; // of a number with one group ("2,100", "2.100"): the whole number
};

function monetaryParts(value: string) {
  let number = compactAmount(value);
  const tokens: CurrencyCell[] = [];
  const strip = (token: string) => {
    const unit = decodeCurrencyCell(token);
    tokens.push(unit);
    return unit.kind === "valid" || token === "$" ? "" : token;
  };
  number = number.replace(/^([(+\-−–]*)([A-Z]{3}|[€$£])/i, (_, sign: string, token: string) => sign + strip(token))
    .replace(/([A-Z]{3}|[€$£])([-−+)]*)$/i, (_, token: string, sign: string) => strip(token) + sign);
  const codes = [...new Set(tokens.flatMap((unit) => unit.kind === "valid" ? [unit.code] : []))];
  const unit = codes.length > 1 ? { kind: "conflicting" as const }
    : codes.length === 1 ? { kind: "valid" as const, code: codes[0] }
      : { kind: tokens.length ? "invalid" as const : "absent" as const };
  return { number, unit };
}

const SINGLE_GROUP = /^\(?[+\-−–]?(\d{1,3})([.,])\d{3}[-−+]?\)?$/;

// Read a number and any units attached to that number as a single cell.
export function readMonetaryCell(value: string, format: NumberFormat, decimalCommaGroup = false): MonetaryCell {
  const { number, unit } = monetaryParts(value);
  const mark = SINGLE_GROUP.exec(number)?.[2];
  const amount = parseDecimal(number, mark === "," && decimalCommaGroup ? "de" : format);
  const grouped = mark ? parseDecimal(number, mark === "," ? "en" : "de") : null;
  return { amount, unit, ...(grouped ? { grouped } : {}) };
}

// A currency without decimals reads "2,100" and "2.100" as 2100 in either number format.
export function amountInCurrency(money: Pick<MonetaryCell, "amount" | "grouped">, code: string | null | undefined): string | null {
  return money.grouped && hasWholeCurrencyUnits(code ?? undefined) ? money.grouped : money.amount;
}

// The one number format an amount reads in ("-12,50", "1,234,567", "0,500"): proof of how its column is written. None for an
// amount that reads in both ("40", "2,100") or in neither.
export function provenFormat(value: string): NumberFormat | undefined {
  const { number } = monetaryParts(value);
  const [, digits, mark] = SINGLE_GROUP.exec(number) ?? [];
  if (digits?.startsWith("0")) return mark === "," ? "de" : "en"; // no thousands behind a zero
  const en = parseDecimal(number, "en") !== null, de = parseDecimal(number, "de") !== null;
  return en === de ? undefined : en ? "en" : "de";
}

// The format in which a single mark before exactly three last digits separates thousands: "2,100" is English, "2.100" German.
export function thousandsFormat(value: string): NumberFormat | undefined {
  const [, digits, mark] = SINGLE_GROUP.exec(monetaryParts(value).number) ?? [];
  return !mark || digits.startsWith("0") ? undefined : mark === "," ? "en" : "de";
}

export const otherFormat = (format: NumberFormat): NumberFormat => (format === "en" ? "de" : "en");

// "€" and "£" as codes; a code in capitals.
export const signCurrency = (sign: string) => (sign === "€" ? "EUR" : sign === "£" ? "GBP" : sign.toUpperCase());

// The currency codes an amount column's header names ("Amount (EUR)", "Umsatz in EUR").
export const headerCodesWithoutOptions = (header: string) =>
  [...new Set(header.toUpperCase().match(/\b(EUR|USD|GBP|CHF|JPY|CAD|AUD|CNY|DKK|NOK|SEK|PLN|CZK|HUF)\b/g) ?? [])];

export type CurrencyCell = { kind: "absent" | "invalid" } | { kind: "valid"; code: string };

export function decodeCurrencyCell(value: string | undefined): CurrencyCell {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return { kind: "absent" };
  const code = signCurrency(trimmed);
  return isReadableCurrency(code) ? { kind: "valid", code } : { kind: "invalid" };
}

const unitList = (value: string): string[] => {
  const cells = value.split(/\s*(?:\/|\||,|\band\b)\s*/i).map(decodeCurrencyCell);
  return cells.every((cell) => cell.kind === "valid") ? [...new Set(cells.map((cell) => cell.code))] : [];
};

function headerQualifier(header: string): { heading: string; codes: string[] } {
  const trimmed = header.trim();
  const bracket = /^(.*?)\s*((?:\([^()]+\)|\[[^\[\]]+\])(?:\s*[/|,]\s*(?:\([^()]+\)|\[[^\[\]]+\]))*)$/.exec(trimmed);
  const match = bracket ?? /^(.*?)\s+in\s+(.+)$/i.exec(trimmed)
    ?? /^(.*?\b(?:amount|betrag|umsatz|total|value|debit|credit|soll|haben|balance|saldo|kontostand|fee|gebühr|tax))\s*((?:[A-Z]{3}|[€£])(?:\s*[/|,]\s*(?:[A-Z]{3}|[€£]))*)$/i.exec(trimmed);
  const codes = match ? unitList(bracket ? match[2].replace(/[()\[\]]/g, "") : match[2]) : [];
  return { heading: codes.length && match ? match[1].trim() : trimmed, codes };
}

export const monetaryHeading = (header: string): string => headerQualifier(header).heading;
export const headerCodes = (header: string): string[] => headerQualifier(header).codes;

// True when the amount string is negative.
export const isNegative = (amount: string) => amount.startsWith("-");
export const negate = (amount: string) => (isNegative(amount) ? amount.slice(1) : /^0\.0+$/.test(amount) ? amount : `-${amount}`);
export const absolute = (amount: string) => (isNegative(amount) ? amount.slice(1) : amount);

// Adds two canonical amounts exactly (in hundred-thousandths, enough for any bank amount).
const SCALE = 5;
function toUnits(amount: string): bigint {
  const negative = isNegative(amount);
  const [whole, fraction = ""] = absolute(amount).split(".");
  const units = BigInt(whole) * 10n ** BigInt(SCALE) + BigInt(fraction.padEnd(SCALE, "0").slice(0, SCALE) || "0");
  return negative ? -units : units;
}
function fromUnits(units: bigint): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(SCALE + 1, "0");
  return canonicalAmount(negative, digits.slice(0, -SCALE), digits.slice(-SCALE));
}
export const addAmounts = (a: string, b: string) => fromUnits(toUnits(a) + toUnits(b));
export const sameAmount = (a: string, b: string) => toUnits(a) === toUnits(b);

// IBAN check (ISO 13616, mod 97). Spaces are allowed, as banks print them in groups of four.
export function normalizeIban(value: string): string | null {
  const v = value.replace(/[\s'"]/g, "").toUpperCase(); // Targobank writes 'DE…'
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return null;
  const moved = v.slice(4) + v.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const n = ch >= "A" ? ch.charCodeAt(0) - 55 : +ch;
    rest = n >= 10 ? (rest * 100 + n) % 97 : (rest * 10 + n) % 97;
  }
  return rest === 1 ? v : null;
}

export { headerKey } from "./header-words.cjs";

// Text cells joined with single spaces.
export function cleanText(...parts: (string | undefined)[]): string {
  return parts.map((p) => (p ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
}

const SEPA_KEYS = /(EREF|KREF|MREF|CRED|DEBT|SVWZ|ABWA|ABWE|COAM|OAMT|IBAN|BIC)\+/g;

// The payment text of a SEPA text with keys (MT940 :86:, and CSVs made from it): the "SVWZ+" part; without one,
// the text before the first key; "" when the text holds only keys. A text without keys stays as it is.
export function sepaPaymentText(text: string): string {
  const keys = [...text.matchAll(SEPA_KEYS)];
  const svwz = keys.findIndex((m) => m[1] === "SVWZ");
  if (svwz < 0) return cleanText(text.slice(0, keys[0]?.index ?? text.length));
  const start = keys[svwz].index! + 5;
  const end = keys[svwz + 1]?.index ?? text.length;
  return cleanText(text.slice(start, end));
}

export function statementProblem(reason: StatementProblem["reason"], bookingDays: readonly (string | null)[],
                                 start: string | null, end: string | null): StatementProblem {
  if (start !== null && end !== null && start > end) return { reason };
  const allDated = reason === "skippedBooked" && !bookingDays.includes(null);
  let firstDay = start, lastDay = end;
  for (const day of bookingDays) {
    if (!day) continue;
    if (firstDay === null || day < firstDay) firstDay = day;
    if (lastDay === null || day > lastDay) lastDay = day;
  }
  return {
    reason,
    ...((start !== null || allDated) && firstDay !== null ? { firstDay } : {}),
    ...((end !== null || allDated) && lastDay !== null ? { lastDay } : {}),
  };
}

// Account identifiers use the same comparison form across bank formats.
export const accountIdentity = (value: string): string => value.replace(/\s/g, "").toUpperCase();
