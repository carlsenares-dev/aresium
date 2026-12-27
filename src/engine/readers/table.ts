import { dateConfirmation } from "./read.js";
import { readInFormats } from "./candidate.js";
// Reading a CSV export with a layout: find the table under any account details the bank puts above it, then
// turn each row into a payment. Rows without a readable date or amount (totals, "offen", empty lines) and rows
// that are not booked yet are skipped and counted.
import { detectSeparator, inspectCsv, type Separator } from "./csv.js";
import { bookingIds } from "./ids.js";
import { currencyCode, parseAmount as parseCellAmount } from "./compat/util.js";
import { currencyCandidates, currencyMap, type CurrencyMap } from "./bindings.js";
import { analyseCsvTable } from "./guess.js";
import { createRowResolver, paymentCell, readRowMoney } from "./resolve-row.js";
import { findProfile, profileComponentHeading, profileLayout, type BankProfile } from "./profiles.js";
import { declaredProfileCurrency } from "./bank-profiles.js";
import { englishReader, evidenceOf, readerOptions, statedCode, type Evidence, type MonetaryComponent, type ReaderOptions } from "./currency.js";
import {
  absolute, accountIdentity, addAmounts, ALL_DATE_FORMATS, amountInCurrency, cleanText, DATE_FORMATS, decodeCurrencyCell, headerCodes, headerCodesWithoutOptions, headerKey, negate, normalizeIban, readMonetaryCell,
  parseAmountStrict, parseDate, sameAmount, sepaPaymentText,
} from "./values.js";
import type { BankAccount, BankFile, BankTable, BankTxn, CsvLayout } from "./types.js";

import { BankFileError } from "./errors.js";
export { BankFileError } from "./errors.js";
export type { BankFileErrorCode } from "./errors.js";

// Unlike format detection, an import must inspect the entire file, including its final quoted field.
export function checkedCsvRows(text: string, separator: Separator): string[][] {
  const result = inspectCsv(text.replace(/^\uFEFF/, ""), separator);
  if (result.damaged) throw new BankFileError("unknown", "The file has a broken or unfinished quoted field. Download it again.");
  return result.rows;
}

export type CheckedTable = { separator: Separator; rows: string[][] };

export function checkTable(text: string, separator = detectSeparator(text.trimStart())): CheckedTable {
  const { rows, damaged } = inspectCsv(text, separator);
  if (damaged) throw new BankFileError("unknown", "The file has a broken or unfinished quoted field. Download it again.");
  return { separator, rows };
}

/** The table as `BankFile.tables` names it; `headerRow` -1: one without headings, which starts with its payments. */
export function bankTable(rows: readonly string[][], headerRow: number, separator: Separator): BankTable {
  if (headerRow >= 0) return { header: [...rows[headerRow]], separator };
  return { header: [], separator, columns: rows.find((row) => row.some((cell) => cell.trim() !== ""))?.length ?? 0 };
}

/** What a table is recognised by, as `findTable` does: its separator and its headings, however they are spelled; without
 * headings its width. */
export function tableKey({ header, separator, columns }: BankTable): string {
  const headings = trimRow(header).map(headerKey);
  return JSON.stringify([separator, headings.length ? headings : columns]);
}

export const withoutBom = (text: string): string => text.replace(/^\uFEFF/, "");

// Trailing empty cells (a separator at the end of the line) do not count.
export function trimRow(row: string[]): string[] {
  let end = row.length;
  while (end > 0 && row[end - 1].trim() === "") end--;
  return row.slice(0, end).map((cell) => cell.trim());
}

// The first row, among the first 60, that holds one of each group of `keys` (header keys, see headerKey).
export function findHeaderRow(rows: string[][], keys: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const present = new Set(rows[i].map(headerKey));
    if (keys.every((group) => group.some((k) => present.has(k)))) return i;
  }
  return -1;
}

// Where the layout's table starts in these rows: the row that equals its header (compared as header keys), or,
// for a layout without a header row, -1 when the first row has the layout's width and a date in its date column.
// Null when the rows do not fit the layout.
export function findTable(rows: string[][], layout: CsvLayout, options?: ReaderOptions): number | null {
  if (layout.header.length === 0) {
    const first = rows.find((r) => r.some((v) => v.trim() !== ""));
    const fits = first !== undefined && (layout.columnCount === undefined || first.length === layout.columnCount)
      && parseDate(cell(first, layout.columns.date), layout.dateFormat) !== null;
    if (fits) return -1;
    if (options && first && layout.columnCount === first.length && first.some((value) =>
      ALL_DATE_FORMATS.some((format) => parseDate(value, format) !== null)) &&
      rows.some((row) => row.length === first.length && parseDate(cell(row, layout.columns.date), layout.dateFormat) !== null)) return -1;
    return null;
  }
  const want = trimRow(layout.header).map(headerKey).join("\u001f");
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    if (trimRow(rows[i]).map(headerKey).join("\u001f") === want) return i;
  }
  return null;
}

// Header names as record keys; a name that repeats gets " (2)", " (3)", ... (ING has two "Währung" columns).
export function uniqueHeader(header: string[]): string[] {
  const seen = new Map<string, number>();
  return header.map((name, i) => {
    const base = name.trim() || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

// A valid IBAN anywhere in a cell ("DE12 3456 ... / Girokonto").
export function findIban(text: string): string | undefined {
  for (const m of text.toUpperCase().matchAll(/[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}/g)) {
    // The match may run into following words; shorten it until the check digits fit.
    const compact = m[0].replace(/\s/g, "");
    for (let len = compact.length; len >= 15; len--) {
      const iban = normalizeIban(compact.slice(0, len));
      if (iban) return iban;
    }
  }
  return undefined;
}

// The part of `text` after `label` (followed by ":" or "."), up to the next of `labels`. The label "" is the
// part before the first label.
function labelledPart(text: string, label: string, labels: string[]): string {
  const escape = (l: string) => l.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const start = label === "" ? { index: 0, 0: "" } : new RegExp(`(?:^|\\s)${escape(label)}\\s*[:.]`, "i").exec(text);
  if (!start) return "";
  const rest = text.slice(start.index + start[0].length);
  const next = new RegExp(`(?:^|\\s)(?:${labels.map(escape).join("|")})\\s*[:.]`, "i").exec(rest);
  return cleanText(next ? rest.slice(0, next.index) : rest);
}

const DEBIT_MARK = /^(s|soll|d|db|dbit|debit|belastung|lastschrift|-)$/i;
const CREDIT_MARK = /^(h|haben|c|cr|crdt|credit|gutschrift|\+)$/i;

// What a sign column's cell says: money out (S, Soll, D, Debit, Lastschrift, -), money in (H, Haben, C, Credit,
// Gutschrift, +), or neither (the amount keeps its own sign).
export function signMark(value: string, english = false): "debit" | "credit" | null {
  const v = value.trim();
  return DEBIT_MARK.test(v) || (english && /^dr$/i.test(v)) ? "debit" : CREDIT_MARK.test(v) ? "credit" : null;
}

// A column of nothing but marks, for money out and for money in.
export function hasBothMarks(values: readonly string[], english = false): boolean {
  const marks = values.filter((v) => v.trim() !== "").map((v) => signMark(v, english));
  return marks.every(Boolean) && marks.includes("debit") && marks.includes("credit");
}

// A line about the account, not a booking: "Endsaldo", "Beginning balance as of 09/01/2026", "Zwischensumme".
// "Übertrag" is also the type of a transfer ("Übertrag / Überweisung", "Übertrag auf Tagesgeld"): it has to fill its cell.
const ACCOUNT_LINE = /(?:^|\s)(?:(?:end|anfangs|schluss|tages)?saldo(?:vortrag)?|(?:end|anfangs)bestand|(?:zwischen|gesamt)?summe|(?:sub)?total|balance|kontostand|(?:brought|carried) forward)\b/i;
const CARRIED_OVER = /^(?:saldo)?(?:ü|ue)bertrag(?: (?:(?:vom|per|zum) )?[\d./-]+)?:?$/i;
const isAccountLine = (row: string[]) => ACCOUNT_LINE.test(cleanText(...row)) || row.some((value) => CARRIED_OVER.test(cleanText(value).normalize("NFC")));

export function accountName(bank: string, iban?: string): string {
  return iban ? `${bank} ••${iban.slice(-4)}` : bank;
}

function cell(row: string[], index: number | undefined): string {
  return index === undefined ? "" : (row[index] ?? "").trim();
}

function bookingAmount(row: string[], columns: CsvLayout["columns"], parse: (value: string) => string | null): string | null {
  if (columns.amount !== undefined) return parse(cell(row, columns.amount));
  const debit = parse(cell(row, columns.debit));
  const credit = parse(cell(row, columns.credit));
  if (debit && !/^0\.0+$/.test(debit)) return negate(absolute(debit));
  return credit ? absolute(credit) : debit;
}

function bookingIdKey(row: Omit<BankTxn, "externalId">, amount: string): string {
  return JSON.stringify([row.bookingDate, amount, row.raw]);
}

// A currency qualifier can make a profile readable where the same file needed a column guess.
// Keep the guessed IDs for those bookings while reading their currency through the matched profile.
function guessedProfileIds(
  rows: string[][], headerIndex: number, layout: CsvLayout, match: { profile: BankProfile; headerRow: number } | null,
): Map<string, string[]> | undefined {
  if (!match || match.headerRow !== headerIndex || layout.profile !== match.profile.id ||
    profileLayout(match.profile, rows, headerIndex, layout.separator)) return undefined;
  const nominated = profileLayout(match.profile, rows, headerIndex, layout.separator, {});
  const idColumns = ["date", "amount", "debit", "credit", "sign", "payer", "payee", "counterparty", "text",
    "iban", "reference", "fees", "addAmounts"] as const;
  if (!nominated || layout.invertSign !== nominated.invertSign || idColumns.some((role) =>
    JSON.stringify(layout.columns[role]) !== JSON.stringify(nominated.columns[role]))) return undefined;
  try {
    const { guess, payments } = analyseCsvTable({ rows, separator: layout.separator });
    const guessedColumns = guess.layout?.columns;
    if (guess.headerRow !== headerIndex || !guessedColumns ||
      (["amount", "debit", "credit"] as const).some((role) => guessedColumns[role] !== layout.columns[role])) return undefined;
    const ids = new Map<string, string[]>();
    for (const row of payments) {
      const key = bookingIdKey(row, row.amount);
      const group = ids.get(key);
      if (group) group.push(row.externalId);
      else ids.set(key, [row.externalId]);
    }
    return ids;
  } catch (error) {
    if (!(error instanceof BankFileError)) throw error;
    return undefined;
  }
}

// Reads the CSV text with a layout, as returned by guessCsvLayout or a known profile and confirmed by the person.
// With currency options, see ./currency.ts and readTableEvidence.
export function readCsv(text: string, layout: CsvLayout, options?: ReaderOptions): BankFile {
  const checked = readerOptions(options);
  const rows = checked ? checkTable(withoutBom(text), layout.separator).rows : checkedCsvRows(text, layout.separator);
  if (rows.length === 0) throw new BankFileError("empty", "The file is empty.");
  const headerIndex = findTable(rows, layout, checked);
  if (headerIndex === null) throw new BankFileError("headerMismatch", "The file's header row does not match the layout.");
  if (!checked) return readTable(rows, headerIndex, layout);
  const map = layoutCurrencyMap(rows, headerIndex, layout, checked);
  if (map.unsure) {
    return { format: "csv", transactions: [], needsLayout: dateConfirmation(rows, headerIndex, layout, checked, ["currency"], false, map) };
  }
  const [candidate] = currencyCandidates(layout, map);
  const { asks, readings: [first] } = readInFormats(candidate.layout, (layout) => readTableEvidence(rows, headerIndex, layout, checked, candidate.map), checked);
  if (asks) return { format: "csv", transactions: [], needsLayout: dateConfirmation(rows, headerIndex, layout, checked, ["numberFormat"], false, map) };
  return first.reading().file;
}

// Whether the bank says of this row that it isn't booked.
export function excludedByStatus(row: string[], column: number | undefined, { skipStatus = [], keepStatus = [] }: Pick<CsvLayout, "skipStatus" | "keepStatus">): boolean {
  const status = cell(row, column).toLowerCase(), has = (word: string) => status.includes(word.toLowerCase());
  return column !== undefined && (skipStatus.some(has) || (keepStatus.length > 0 && !keepStatus.some(has)));
}

// Reads the rows below the header row (all rows when headerIndex is -1: a file without a header row).
export function readTable(rows: string[][], headerIndex: number, layout: CsvLayout): BankFile {
  return readTableEvidence(rows, headerIndex, layout).file;
}

export function layoutCurrencyMap(rows: string[][], headerIndex: number, layout: CsvLayout, options: ReaderOptions, confirmed = true): CurrencyMap {
  const match = findProfile(rows, layout.separator, options);
  return currencyMap(rows[headerIndex] ?? [], rows.slice(headerIndex + 1), layout.columns,
    match?.headerRow === headerIndex ? match.profile.id : undefined, confirmed ? layout : undefined);
}

// Read booking records and their evidence in source-row order.
export function readTableEvidence(rows: string[][], headerIndex: number, layout: CsvLayout): Evidence;
export function readTableEvidence(
  rows: string[][], headerIndex: number, layout: CsvLayout, options: ReaderOptions, map: CurrencyMap,
): Evidence;
export function readTableEvidence(
  rows: string[][], headerIndex: number, layout: CsvLayout, options?: ReaderOptions, map?: CurrencyMap,
): Evidence {
  const c = layout.columns;
  const width = layout.columnCount ?? Math.max(0, ...rows.slice(0, 50).map((r) => r.length));
  const names = uniqueHeader(headerIndex >= 0 ? rows[headerIndex].map((h) => h.trim()) : new Array<string>(width).fill(""));
  const transactions: Omit<BankTxn, "externalId">[] = [];
  const idFields: string[] = [];
  const groupedIdFields: string[] = [];
  const references: (string | undefined)[] = [];
  const sourceRows: number[] = [];
  let skipped = 0;
  let unreadable = 0;
  let unreadBookings = 0; // of those, the rows the file gives as a booking
  let damagedAmounts = 0; // of those, the ones with something written as their amount
  let ownIban: string | undefined;
  let ownIbanRow: number | undefined;
  let ownIbanColumn: string | undefined;
  const accountColumn = layout.header.findIndex((h) => /^(kontoname|accountname|bezeichnungauftragskonto|kontonummerauftragskonto)$/.test(headerKey(h)));
  let ownAccount: string | undefined;
  const header = rows[headerIndex] ?? [];
  const firstAmountColumn = c.amount ?? c.debit ?? c.credit;
  const headerCurrencies = headerCodesWithoutOptions(cell(layout.header, firstAmountColumn));
  if (!options && headerCurrencies.length > 1 && c.currency === undefined) {
    throw new BankFileError("unknown", "The amount column names several currencies without identifying each payment's currency.");
  }
  let currency = currencyCode(layout.currency) ?? headerCurrencies[0] ?? "EUR";
  const balanceCodes: (string | null | undefined)[] = [];
  const components: MonetaryComponent[][] = [];
  const matched = options ? findProfile(rows, layout.separator, options) : null;
  const guessedIds = guessedProfileIds(rows, headerIndex, layout, matched);
  const priorIds: (string | undefined)[] = [];
  const profileCode = matched?.headerRow === headerIndex ? declaredProfileCurrency(matched.profile.id) : undefined;
  const resolve = map ? createRowResolver(header, c, map, profileCode) : undefined;
  const groupedAmounts: { amount?: string; balance?: string }[] = [];
  const stated: (string | undefined)[] = [];
  const amountCells: { row: number; value: string }[] = [];
  const vr = options && layout.idStyle === "vrbank";
  const idFormat = options ? layout.idNumberFormat ?? layout.numberFormat : layout.numberFormat;
  const parse = (value: string) => parseAmountStrict(value, idFormat);
  // BankFile holds one account. Refuse a second table rather than omit it or put its payments on the first.
  const dateHeader = headerIndex >= 0 ? headerKey(rows[headerIndex][c.date] ?? "") : "";
  const isDate = (value: string) => (options ? ALL_DATE_FORMATS : DATE_FORMATS).some((f) => parseDate(value, f) !== null);
  const datedRows = rows.slice(headerIndex + 1).filter((row) => isDate(cell(row, c.date)));
  // Some banks omit consistently empty trailing fields (C24). A shorter payment row among otherwise whole
  // rows is damage; a final newline is optional and says nothing about whether a row is complete.
  const expectedWidth = Math.min(layout.columnCount ?? layout.header.length,
    datedRows.reduce((n, row) => Math.max(n, row.length), 0));

  const groupingAllowed = options && layout.commaGrouping !== "decimal";
  const decimalCommaGroup = layout.commaGrouping === "decimal";

  for (let r = headerIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.every((v) => v.trim() === "")) continue;
    if (row.length < expectedWidth && isDate(cell(row, c.date))) {
      throw new BankFileError("unknown", "A payment row is cut off or has missing columns. Download the file again.");
    }
    if (dateHeader && headerKey(cell(row, c.date)) === dateHeader) {
      throw new BankFileError("unknown", "This file contains several payment tables or accounts. Export each account separately.");
    }
    const keys = row.map(headerKey);
    if (keys.some((k) => /^(date|bookingdate|buchungstag|buchungsdatum|buchung|umsatztag|belegdatum)$/.test(k))
      && keys.some((k) => /^(amount|amounteur|betrag|betrageur|umsatzineur|debit|soll)$/.test(k))) {
      throw new BankFileError("unknown", "This file contains several payment tables or accounts. Export each account separately.");
    }
    const date = parseDate(cell(row, c.date), layout.dateFormat);
    if (excludedByStatus(row, c.status, layout)) { skipped++; continue; }
    if (!date) {
      skipped++;
      const dateCell = cell(row, c.date);
      const notice = /^(offen|pending|vorgemerkt|--)$/.test(dateCell.toLowerCase())
        || /^(summe|total|saldo|anfangssaldo|endsaldo|alter kontostand|neuer kontostand)\b/i.test(cleanText(...row));
      if (!notice && isDate(dateCell)) {
        throw new BankFileError("unknown", "The date column mixes incompatible formats. Check how its dates are written.");
      }
      if (!notice) unreadable++;
      // A day that is no date beside an amount. Without any day the row is not booked, and other words are no booking.
      if (options && !notice && /^\d/.test(dateCell) && readRowMoney(row, c, layout.numberFormat, decimalCommaGroup).payment.amount) unreadBookings++;
      continue;
    }

    const money = options ? readRowMoney(row, c, layout.numberFormat, decimalCommaGroup) : undefined;
    let amount = money ? money.payment.amount : bookingAmount(row, c, parse);
    if (money) {
      const value = paymentCell(row, c, layout.numberFormat, money);
      if (value !== undefined) amountCells.push({ row: r, value });
    }
    if (!amount || money?.damaged) {
      skipped++;
      unreadable++;
      if (money?.damaged) damagedAmounts++;
      if (money?.damaged || !isAccountLine(row)) unreadBookings++;
      continue;
    }
    const sign = cell(row, c.sign);
    const mark = signMark(sign, !layout.profile && englishReader(options));
    const signedBooking = (value: string) => {
      if (c.amount !== undefined) {
        if (vr ? /^(s|d|soll)/i.test(sign) : mark === "debit") value = negate(absolute(value));
        else if (!vr && mark === "credit") value = absolute(value);
      }
      return layout.invertSign ? negate(value) : value;
    };
    const idMoney = options && idFormat !== layout.numberFormat ? readRowMoney(row, c, idFormat) : money;
    let idAmount = signedBooking(options ? bookingAmount(row, c, parse) ?? idMoney?.payment.amount ?? amount : amount);
    amount = signedBooking(amount);
    const grouped = groupingAllowed && money?.payment.grouped ? signedBooking(money.payment.grouped) : undefined;
    let groupedIdAmount = groupingAllowed && idMoney?.payment.grouped
      ? signedBooking(idMoney.payment.grouped) : undefined;
    const pending: MonetaryComponent[] = [];
    for (const [component, indexes] of [["fee", c.fees], ["addAmount", c.addAmounts]] as const) {
      for (const j of indexes ?? []) {
        const value = cell(row, j);
        const signed = (amount: string) => component === "fee" ? negate(absolute(amount)) : amount;
        const idPart = parse(value);
        const role = component === "fee" ? "fees" : "addAmounts";
        if (idPart && (!matched || layout.profile !== matched.profile.id || matched.headerRow !== headerIndex ||
          profileComponentHeading(matched.profile, role, header[j] ?? "") ||
          headerCodes(header[j] ?? "").length === 0)) {
          const groupedPart = groupingAllowed ? readMonetaryCell(value, idFormat).grouped : undefined;
          if (groupedIdAmount !== undefined || groupedPart !== undefined) {
            groupedIdAmount = addAmounts(groupedIdAmount ?? idAmount, signed(groupedPart ?? idPart));
          }
          idAmount = addAmounts(idAmount, signed(idPart));
        }
        if (!options) {
          if (idPart) amount = addAmounts(amount, signed(idPart));
          continue;
        }
        const parsed = readMonetaryCell(value, layout.numberFormat, decimalCommaGroup);
        if (!parsed.amount) {
          if (value && !/^(?:-|–|—|--|n\/a)$/i.test(value)) throw new BankFileError("unknown", "A payment component could not be read in this number format.",
            { reason: "componentAmount", column: header[j], row: r, component });
          continue;
        }
        const owner = map?.owners.get(j);
        const unitColumn = owner?.column;
        const unitCell = decodeCurrencyCell(cell(row, unitColumn));
        const named = owner?.qualifier ?? [];
        const codes = new Set([...named, ...(parsed.unit.kind === "valid" ? [parsed.unit.code] : []),
          ...(unitCell.kind === "valid" ? [unitCell.code] : [])]);
        const column = unitCell.kind === "valid" ? header[unitColumn!] : header[j];
        const valueAmount = signed(parsed.amount);
        const currency = parsed.unit.kind === "conflicting" || codes.size > 1 ? null : [...codes][0];
        pending.push({ amount: valueAmount, grouped: groupingAllowed && parsed.grouped ? signed(parsed.grouped) : undefined, currency, column, row: r, component });
      }
    }
    if (/^-?0\.0+$/.test(amount) && !pending.some((part) => !/^0\.0+$/.test(part.amount))) { skipped++; continue; }

    const code = resolve && money ? resolve(row, r, money, false, false).payment : undefined;
    const zeroWithComponents = pending.length > 0 && sameAmount(pending.reduce((net, part) =>
      addAmounts(net, amountInCurrency({ amount: part.amount, grouped: part.grouped }, code)!),
      amountInCurrency({ amount, grouped }, code)!), "0.00");
    if (zeroWithComponents && code && pending.every((part) => part.currency === undefined || part.currency === code)) {
      skipped++;
      continue;
    }

    const out = idAmount.startsWith("-");
    let counterparty = (out ? cell(row, c.payee) || cell(row, c.payer) : cell(row, c.payer) || cell(row, c.payee))
      || (c.counterparty ?? []).map((i) => cell(row, i)).find(Boolean) || "";
    let paymentText = sepaPaymentText(cleanText(...(c.text ?? []).map((i) => cell(row, i))));
    if (layout.labelledText) {
      const { labels, counterparty: names, text: texts } = layout.labelledText;
      const whole = paymentText;
      counterparty ||= names.map((l) => labelledPart(whole, l, labels)).find(Boolean) ?? "";
      const labelled = texts.map((l) => labelledPart(whole, l, labels)).find(Boolean);
      if (labelled !== undefined) paymentText = labelled;
      else if (counterparty) paymentText = "";
    }
    let description = paymentText || cleanText(cell(row, c.kind)) || cleanText(counterparty) || "(no description)";
    if (layout.idStyle === "vrbank") {
      // The id includes spacing in the first nonempty purpose cell and the precision of the amount.
      description = (c.text ?? []).map((i) => cell(row, i)).find(Boolean) || cell(row, c.kind) || "(no description)";
    }
    const valueDate = c.valueDate !== undefined ? parseDate(cell(row, c.valueDate), layout.dateFormat) : undefined;
    const balance = money ? money.balance.amount : c.balance !== undefined ? parse(cell(row, c.balance)) : undefined;
    const codeCell = cell(row, c.currency);
    const rowCurrency = (/^[A-Za-z]{3}$/.test(codeCell) ? currencyCode(codeCell) : undefined) ?? currency;
    currency = rowCurrency;
    if (resolve && money) {
      const resolved = resolve(row, r, money, true, !zeroWithComponents);
      stated.push(resolved.payment);
      balanceCodes.push(resolved.balance);
      components.push(pending);
      groupedAmounts.push({ amount: grouped, balance: groupingAllowed ? money.balance.grouped : undefined });
    }
    const rowIban = c.accountIban !== undefined ? normalizeIban(cell(row, c.accountIban)) ?? undefined : undefined;
    const rowAccount = accountColumn >= 0 ? cell(row, accountColumn) : "";
    if ((ownIban && rowIban && ownIban !== rowIban) || (ownAccount && rowAccount && ownAccount !== rowAccount)) {
      const index = ownIban && rowIban && ownIban !== rowIban ? c.accountIban! : accountColumn;
      throw new BankFileError("unknown", "This file contains payments from several accounts. Export each account separately.",
        options ? { reason: "accountCurrency", column: header[index], row: r } : undefined);
    }
    if (!ownIban && rowIban) { ownIbanRow = r; ownIbanColumn = header[c.accountIban!]; }
    ownIban ??= rowIban;
    ownAccount ??= rowAccount || undefined;
    // Only a real IBAN: some banks' "Kontonummer" columns hold an old account number.
    const counterpartyIban = c.iban !== undefined ? normalizeIban(cell(row, c.iban)) : null;

    const raw: Record<string, string> = {};
    names.forEach((name, i) => { raw[name] = (row[i] ?? "").trim(); });
    transactions.push({
      bookingDate: `${date}T00:00:00.000Z`,
      ...(c.valueDate !== undefined || vr ? { valueDate: valueDate ? `${valueDate}T00:00:00.000Z` : null } : {}),
      amount,
      ...(c.balance !== undefined || vr ? { balance: balance ?? null } : {}),
      currency: rowCurrency,
      description,
      counterparty: (vr ? counterparty : cleanText(counterparty)) || null,
      ...(counterpartyIban ? { counterpartyIban } : {}),
      raw,
    });
    if (guessedIds) priorIds.push(guessedIds.get(bookingIdKey(transactions[transactions.length - 1], idAmount))?.shift());
    // The booking fields identify the booking: date and amount as read, the parties' and text cells as written
    // (before any SEPA or label parsing), the other party's IBAN. Not the whole row: some banks export columns
    // the person edits in online banking (category, note, flag), which would give the booking a new id.
    if (layout.idStyle === "vrbank") {
      let cellAmount = parseCellAmount(cell(row, c.amount));
      if (/^(s|d|soll)/i.test(cell(row, c.sign)) && !cellAmount.startsWith("-")) cellAmount = `-${cellAmount}`;
      idFields.push(`${date}T00:00:00.000Z|${cellAmount}|${description}|${counterparty}`);
    } else {
      const tail = [...[c.payer, c.payee, ...(c.counterparty ?? []), ...(c.text ?? [])].map((i) => cleanText(cell(row, i))),
        cell(row, c.iban).replace(/\s/g, "")];
      idFields.push([date, idAmount, ...tail].join("|"));
      if (options) groupedIdFields.push([date, groupedIdAmount ?? idAmount, ...tail].join("|"));
    }
    sourceRows.push(r);
    references.push(cell(row, c.reference).replace(/^'+|'+$/g, "") || undefined); // Amex writes 'AT123…'
  }

  if (transactions.length === 0) throw new BankFileError("noTable", "No readable booked payments were found in this file.");
  if (unreadable > transactions.length) throw new BankFileError("unknown", "Most payment rows could not be read. Check the file's columns and formats.");

  let preamble: Evidence["declarations"] = [];
  if (options || !ownIban) for (let r = 0; r < headerIndex; r++) {
    const found = findIban(rows[r].join(" "));
    if (!found) continue;
    if (options) preamble = [{ kind: "identity", value: accountIdentity(found),
      column: rows[r].find((value) => headerKey(value) === "iban") ?? "Preamble", row: r }];
    ownIban ??= found;
    break;
  }
  const hashed = bookingIds(idFields);
  const ids = withReferences(references, hashed);
  const name = layout.name ?? "Bank";
  const account: BankAccount = { name: accountName(name, ownIban), currency };
  if (ownIban) account.iban = ownIban;
  const file: BankFile = {
    format: "csv",
    account,
    transactions: transactions.map((t, i) => ({ externalId: priorIds[i] ?? ids[i], ...t })),
    skipped,
    ...(options && unreadBookings ? { skippedBookedCount: unreadBookings } : {}),
    layout,
    ...(options ? { tables: [bankTable(rows, headerIndex, layout.separator)] } : {}),
  };
  const evidence = evidenceOf(file, stated, { suggestion: statedCode(layout.currency) });
  if (options) {
    if (damagedAmounts) evidence.damagedAmounts = damagedAmounts;
    evidence.sourceRows = new Map(file.transactions.map((row, i) => [row, sourceRows[i]]));
    evidence.declarations = ownIban && ownIbanRow !== undefined
      ? [...preamble, { kind: "identity", value: accountIdentity(ownIban), column: ownIbanColumn ?? "IBAN", row: ownIbanRow }]
      : preamble;
    if (!vr && groupedIdFields.some((fields, i) => fields !== idFields[i])) {
      const groupedIds = withReferences(references, bookingIds(groupedIdFields));
      evidence.groupedIds = new Map(file.transactions.flatMap((row, i) =>
        priorIds[i] !== undefined || groupedIds[i] === row.externalId ? [] : [[row, groupedIds[i]]]));
    }
    evidence.amountCells = amountCells;
    evidence.groupedAmounts = new Map(file.transactions.flatMap((row, i) => {
      const grouped = groupedAmounts[i];
      return grouped.amount || grouped.balance ? [[row, grouped]] : [];
    }));
    evidence.balanceCodes = new Map(file.transactions.flatMap((row, i) => {
      const code = balanceCodes[i];
      return code === undefined ? [] : [[row, code]];
    }));
  }
  if (components.some((parts) => parts.length > 0)) {
    evidence.components = new Map(file.transactions.flatMap((row, i) => components[i].length ? [[row, components[i]]] : []));
  }
  return evidence;
}

// The bank's reference where the row has one; a reference that repeats in the file falls back to the hash.
function withReferences(references: (string | undefined)[], hashed: string[]): string[] {
  const counts = new Map<string, number>();
  for (const ref of references) if (ref) counts.set(ref, (counts.get(ref) ?? 0) + 1);
  return references.map((ref, i) => (ref && counts.get(ref) === 1 ? ref : hashed[i]));
}
