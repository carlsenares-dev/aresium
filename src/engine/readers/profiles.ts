// Known CSV layouts: each bank's export described once, by its header names. A file is recognised by the header
// names in `match` (all in one row, anywhere in the first 60 lines); the profile with the most matching names
// wins. A bank whose export has no header row (Targobank) is recognised by the shape of its rows instead.
// The profile then becomes a CsvLayout (column numbers) for that file, so known banks and layouts the person
// confirmed are read by the same code (table.ts).
import { COLS as VR_COLUMNS } from "./compat/vrbank-csv.js";
import { currencyMap } from "./bindings.js";
import type { ReaderOptions } from "./currency.js";
import type { Separator } from "./csv.js";
import { paymentCell, readRowMoney } from "./resolve-row.js";
import { excludedByStatus, findHeaderRow, trimRow, uniqueHeader } from "./table.js";
import { absolute, addAmounts, columnDateFormats, DATE_FORMATS, headerKey, monetaryHeading, negate, normalizeIban, parseAmountStrict, parseDate, readMonetaryCell, sameAmount, type DateFormat, type NumberFormat } from "./values.js";
import type { CsvLayout } from "./types.js";
import { BANK_PROFILES } from "./bank-profiles.js";

// A header name as the bank writes it (a repeated name is "Name (2)"), or for a file without a header row the
// column's number, counted from 0. A list names the same column as different versions of the export call it;
// the first one the file has is used.
type Column = string | number | (string | number)[];

export type BankProfile = {
  id: string;
  bank: string; // shown as the account's name: "Sparkasse ••3000"
  variant?: string; // which of the bank's exports
  sources: string[]; // format documentation or pinned parser source
  unconfirmed?: string; // required for layouts without a source
  separator: Separator | Separator[];
  match: (string | string[])[]; // header names that identify the layout (a list: any one of them); [] with `headerless`
  bankInPreamble?: string[]; // the first of these names found above the table is the bank (shared layouts)
  // The first of these names found in that column's cells is the bank (a shared layout whose rows name the bank).
  bankInColumn?: { column: string; names: string[] };
  headerless?: { columnCount: number; ibanColumn?: number }; // rows of this width, with the account's IBAN there
  dateFormat: DateFormat | DateFormat[]; // the bank's documented formats, preferred when several read the column
  numberFormat: NumberFormat | "either"; // "either": the decimal mark changes between files of the same bank
  columns: {
    date: Column;
    valueDate?: Column;
    amount?: Column;
    debit?: Column;
    credit?: Column;
    sign?: Column;
    counterparty?: Column[]; // the first of these that is filled in the row
    payer?: Column;
    payee?: Column;
    text?: Column[];
    kind?: Column;
    iban?: Column;
    accountIban?: Column;
    balance?: Column;
    currency?: Column;
    reference?: Column;
    status?: Column;
    fees?: Column[];
    addAmounts?: Column[];
  };
  labelledText?: CsvLayout["labelledText"];
  skipStatus?: string[];
  keepStatus?: string[];
  invertSign?: boolean;
  currency?: string;
  // A header on line 1 selects the direct VR Bank CSV parser.
  reader?: "vrbank";
};

export { BANK_PROFILES };

const formats = (profile: BankProfile) => (Array.isArray(profile.dateFormat) ? profile.dateFormat : [profile.dateFormat]);
const names = (column: Column): (string | number)[] => (Array.isArray(column) ? column : [column]);

function fitsHeaderless(profile: BankProfile, rows: string[][]): boolean {
  const shape = profile.headerless!;
  const first = rows.find((r) => r.some((v) => v.trim() !== ""));
  if (!first || first.length !== shape.columnCount || typeof profile.columns.date !== "number") return false;
  if (!DATE_FORMATS.some((f) => parseDate(first[profile.columns.date as number] ?? "", f) !== null)) return false;
  return shape.ibanColumn === undefined || normalizeIban(first[shape.ibanColumn] ?? "") !== null;
}

// The profile and header row (-1: no header row) for this file's rows, if a known layout fits. The table that
// comes first wins recognition, then the profile naming more columns. The reader refuses a second table.
// Recognition uses the cells alone, regardless of the separator.
export function findProfile(rows: string[][], _separator?: Separator, options?: ReaderOptions): { profile: BankProfile; headerRow: number } | null {
  let best: { profile: BankProfile; headerRow: number } | null = null;
  const observed = options ? rows.slice(0, 60).map((row) =>
    new Set(row.flatMap((value) => [headerKey(value), headerKey(monetaryHeading(value))]))) : undefined;
  for (const profile of BANK_PROFILES) {
    // Spreadsheets change separators without changing the bank's columns. The header (or the strict
    // headerless shape) identifies the bank; the detected separator only says how its cells were split.
    if (profile.headerless) {
      if (!best && fitsHeaderless(profile, rows)) best = { profile, headerRow: -1 };
      continue;
    }
    const keys = profile.match.map((m) => (Array.isArray(m) ? m : [m]).map(headerKey));
    const headerRow = observed
      ? observed.findIndex((present) => keys.every((group) => group.some((key) => present.has(key))))
      : findHeaderRow(rows, keys);
    if (headerRow < 0) continue;
    if (!best || best.headerRow < 0 || headerRow < best.headerRow
      || (headerRow === best.headerRow && profile.match.length > best.profile.match.length)) best = { profile, headerRow };
  }
  return best;
}

// "either": the decimal mark the amounts of this file use.
function fileNumberFormat(rows: string[][], columns: number[], preferred: NumberFormat, options?: ReaderOptions): NumberFormat {
  let de = 0, en = 0;
  const reads = (value: string, format: NumberFormat) =>
    (options ? readMonetaryCell(value, format).amount : parseAmountStrict(value, format)) !== null;
  for (const row of rows) for (const j of columns) {
    const v = row[j] ?? "";
    if (reads(v, "de")) de++;
    if (reads(v, "en")) en++;
  }
  return en === de ? preferred : en > de ? "en" : "de";
}

// Whether a fee or an add-on takes the row's whole amount: no money moved.
function netsToZero(row: string[], { fees = [], addAmounts: extras = [], ...columns }: CsvLayout["columns"]): boolean {
  return (["de", "en"] as const).some((format) => {
    const amount = readRowMoney(row, columns, format).payment.amount, read = (j: number) => readMonetaryCell(row[j] ?? "", format).amount ?? "0.00";
    const parts = [...fees.map((j) => negate(absolute(read(j)))), ...extras.map(read)];
    return amount !== null && parts.length > 0 && sameAmount(parts.reduce(addAmounts, amount), "0.00");
  });
}

// A documented slash format remains the bank's contract. If another format was rewritten to slash dates,
// and no value in the whole booking column settles their order, ask the person instead of importing it.
export function profileDateAmbiguous(profile: BankProfile, rows: string[][], headerRow: number, layout: CsvLayout): boolean {
  if (formats(profile).includes(layout.dateFormat)) return false;
  const choices = columnDateFormats(rows.slice(headerRow + 1).map((r) => r[layout.columns.date] ?? ""));
  return choices.includes("DD/MM/YYYY") && choices.includes("MM/DD/YYYY");
}

// The bank whose file this is. A shared layout can say so: above the table (Postbank's files in Deutsche Bank's
// layout) or in a column of its rows (a Sparda-Bank's files in the VR banks' layout). Otherwise the profile's bank.
export function fileBank(profile: BankProfile, rows: string[][], headerRow: number): string {
  const above = rows.slice(0, Math.max(headerRow, 0)).map((r) => r.join(" ").toLowerCase());
  const inPreamble = profile.bankInPreamble?.find((n) => above.some((line) => line.includes(n.toLowerCase())));
  if (inPreamble) return inPreamble;
  const named = profile.bankInColumn;
  if (named && headerRow >= 0) {
    const column = rows[headerRow].findIndex((h) => headerKey(h) === headerKey(named.column));
    const cells = column < 0 ? [] : rows.slice(headerRow + 1).map((r) => (r[column] ?? "").toLowerCase());
    const inColumn = named.names.find((n) => cells.some((cell) => cell.includes(n.toLowerCase())));
    if (inColumn) return inColumn;
  }
  return profile.bank;
}

// The exact component headings used in the booking id.
export function profileComponentHeading(profile: BankProfile, role: "fees" | "addAmounts", heading: string): boolean {
  const key = headerKey(heading);
  return (profile.columns[role] ?? []).flatMap(names).some((name) => typeof name === "string" && headerKey(name) === key);
}

// The profile as a layout for this file. Null when a column the reading needs is missing.
export function profileLayout(profile: BankProfile, rows: string[][], headerRow: number, separator: Separator, options?: ReaderOptions): CsvLayout | null {
  const header = headerRow >= 0 ? trimRow(rows[headerRow]) : [];
  const keys = uniqueHeader(headerRow >= 0 ? rows[headerRow].map((h) => h.trim()) : []).map(headerKey);
  const at = (column: Column | undefined) => {
    for (const name of column === undefined ? [] : names(column)) {
      if (typeof name === "number") return name;
      const i = keys.indexOf(headerKey(name));
      if (i >= 0) return i;
      if (options) {
        const base = header.findIndex((value) => headerKey(monetaryHeading(value)) === headerKey(name));
        if (base >= 0) return base;
      }
    }
    return undefined;
  };
  const p = profile.columns;
  const columns: CsvLayout["columns"] = { date: at(p.date) ?? -1 };
  for (const role of ["valueDate", "amount", "debit", "credit", "sign", "payer", "payee", "kind", "iban",
    "accountIban", "balance", "currency", "reference", "status"] as const) {
    const i = at(p[role]);
    if (i !== undefined) columns[role] = i;
  }
  for (const role of ["counterparty", "text", "fees", "addAmounts"] as const) {
    const list = (p[role] ?? []).map(at).filter((i): i is number => i !== undefined);
    if (list.length > 0) columns[role] = list;
  }
  if (options && profile.reader === "vrbank") {
    const sign = at(VR_COLUMNS.sign);
    if (sign !== undefined) columns.sign = sign;
  }
  if (columns.date < 0) return null;
  if (columns.amount === undefined && (columns.debit === undefined || columns.credit === undefined)) return null;
  const amountColumns = [columns.amount, columns.debit, columns.credit].filter((i): i is number => i !== undefined);
  const data = rows.slice(headerRow + 1).filter((r) => r.some((v) => v.trim() !== ""));
  const dateFormat = columnDateFormats(data.map((r) => r[columns.date] ?? ""), formats(profile))[0] ?? formats(profile)[0];
  const preferred = profile.numberFormat === "either" ? "de" : profile.numberFormat;
  // With reader options only the cells of rows that become payments say how the file writes its amounts.
  const booked = (row: string[]) => parseDate(row[columns.date] ?? "", dateFormat) !== null && !excludedByStatus(row, columns.status, profile) && !netsToZero(row, columns);
  const numberFormat = options ? fileNumberFormat(data.filter(booked).map((row) => [paymentCell(row, columns, preferred) ?? ""]), [0], preferred, options)
    : fileNumberFormat(data, amountColumns, preferred);
  const idNumberFormat = options && fileNumberFormat(data, amountColumns, preferred);
  const layout: CsvLayout = {
    version: 1,
    name: fileBank(profile, rows, headerRow),
    profile: profile.id,
    separator,
    header,
    ...(profile.headerless ? { columnCount: profile.headerless.columnCount } : {}),
    dateFormat,
    numberFormat,
    ...(idNumberFormat && idNumberFormat !== numberFormat ? { idNumberFormat } : {}),
    columns,
    ...(profile.skipStatus ? { skipStatus: profile.skipStatus } : {}),
    ...(profile.keepStatus ? { keepStatus: profile.keepStatus } : {}),
    ...(profile.invertSign ? { invertSign: true } : {}),
    ...(profile.currency ? { currency: profile.currency } : {}),
    ...(profile.labelledText ? { labelledText: profile.labelledText } : {}),
  };
  if (options) delete columns.currency;
  return layout;
}

// A matched profile nominates the columns. Its currency map also serves the confirmation path.
export function profileCurrencyMap(
  profile: BankProfile, rows: string[][], headerRow: number, layout: CsvLayout,
) {
  return currencyMap(rows[headerRow] ?? [], rows.slice(headerRow + 1), layout.columns, profile.id);
}
