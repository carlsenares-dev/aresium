// One entry for any bank file: decode the bytes, find the format, read it.
// Order: CAMT (XML), MT940, PayPal CSV, a layout the person confirmed before, a known bank layout, and last an
// unknown CSV, whose guessed layout comes back for the person to confirm (nothing is imported until then).
import { firstReadableBinding, offeredLayout, previewOf, readCandidate, readInFormats } from "./candidate.js";
import { currencyCandidates, type CurrencyMap } from "./bindings.js";
import { archiveBankMembers, archiveBankTexts, readArchive, readArchiveEvidence } from "./archive.js";
import { isZip, unzipBankEntries, unzipBankFile } from "./zip.js";
import { isXlsx, xlsxTableText } from "./xlsx.js";
import { readPaypalCsv } from "./paypal.js";
import { unplacedRows, type UnplacedRows } from "./paypal-rows.js";
import { COLS as VR_COLUMNS, parseVrBankCsv } from "./compat/vrbank-csv.js";
import { COLS as PAYPAL_COLUMNS } from "./compat/paypal-csv.js";
import { pick } from "./compat/util.js";
import type { ParsedFile } from "./compat/types.js";
import { readCamt, readCamtEvidence } from "./camt.js";
import { evidenceOf, readerOptions, statesNothing, type Evidence, type ReaderOptions } from "./currency.js";
import { conversionReference } from "../paypal.js";
import { detectSeparator, inspectCsv, splitCsv, type Separator } from "./csv.js";
import { decodeBankFileWithEncoding } from "./decode.js";
import { analyseCsvTable, findTableStart, guessCsvLayout } from "./guess.js";
import { withOccurrences } from "./ids.js";
import { readMt940, readMt940Evidence } from "./mt940.js";
import { BANK_PROFILES, findProfile, profileCurrencyMap, profileDateAmbiguous, profileLayout, type BankProfile } from "./profiles.js";
import { accountName, BankFileError, bankTable, checkedCsvRows, findTable, layoutCurrencyMap, readTable, readTableEvidence, withoutBom, type CheckedTable } from "./table.js";
import {
  decodeCurrencyCell, headerKey, isNegative, negate, normalizeIban, parseAmountStrict, parseDate,
} from "./values.js";
import type { BankFile, BankTxn, ColumnInfo, CsvLayout, LayoutGuess } from "./types.js";

export type Detection =
  | { format: "camt"; message?: string } // e.g. "camt.053.001.08"
  | { format: "mt940" }
  | { format: "paypal"; separator: Separator; headerRow: number }
  // headerRow -1: a CSV without a header row
  | { format: "csv"; separator: Separator; headerRow: number; layout?: CsvLayout; profile?: { id: string; bank: string }; dateAmbiguous?: boolean }
  | { format: "unknown"; reason: "empty" | "zip" | "xml" | "noTable" };

const isPaypalHeader = (row: readonly string[]) => {
  const keys = new Set(row.map(headerKey));
  return (keys.has("transaktionscode") || keys.has("transactionid"))
    && ["netto", "net", "brutto", "gross"].some((k) => keys.has(k));
};

// The ten columns that PayPal's short downloads have in common. Neither has both a transaction code and a gross or net
// amount, so a payment has no id and its deposits can't be told from its purchases.
const PAYPAL_SHORT_COLUMNS = ["date", "time", "timezone", "name", "type", "status", "currency", "amount", "receiptid", "balance"];

/** Whether a header row is one of PayPal's short layouts, which reader options refuse: all their columns together. */
export function isPaypalShortLayout(header: readonly string[]): boolean {
  const keys = new Set(header.map(headerKey));
  return PAYPAL_SHORT_COLUMNS.every((key) => keys.has(key)) && !isPaypalHeader(header);
}

// A saved layout fits when one of the first lines equals its header row (or, for a layout without a header row,
// when the first row has its width and a date in its date column). Layouts with a header row are tried first.
function savedLayoutFor(text: string, saved: readonly CsvLayout[]): { layout: CsvLayout; headerRow: number } | null {
  const bySeparator = new Map<Separator, string[][]>();
  const ordered = [...saved].sort((a, b) => Number(a.header.length === 0) - Number(b.header.length === 0));
  for (const layout of ordered) {
    if (!bySeparator.has(layout.separator)) bySeparator.set(layout.separator, splitCsv(text.slice(0, 200000), layout.separator));
    const headerRow = findTable(bySeparator.get(layout.separator)!, layout);
    if (headerRow !== null) return { layout, headerRow };
  }
  return null;
}

// What kind of bank file this text is; for a CSV its separator, header row and, for a known bank or a saved
// layout, the layout that reads it.
export function detectBankFile(text: string, savedLayouts: readonly CsvLayout[] = []): Detection {
  const head = text.replace(/^\uFEFF/, "").trimStart();
  const nonTable = sniffBankText(head);
  if (nonTable) return nonTable;
  const separator = detectSeparator(head);
  // Header discovery is bounded, but date order must use the whole column, even in large exports.
  const rows = splitCsv(head, separator);
  const paypalRow = rows.slice(0, 5).findIndex(isPaypalHeader);
  if (paypalRow >= 0) return { format: "paypal", separator, headerRow: paypalRow };
  const saved = savedLayoutFor(head, savedLayouts);
  if (saved) return { format: "csv", separator: saved.layout.separator, headerRow: saved.headerRow, layout: saved.layout };
  const known = findProfile(rows);
  const layout = known ? profileLayout(known.profile, rows, known.headerRow, separator) : null;
  if (known && layout) {
    return { format: "csv", separator, headerRow: known.headerRow, layout, profile: { id: known.profile.id, bank: known.profile.bank },
      ...(profileDateAmbiguous(known.profile, rows, known.headerRow, layout) ? { dateAmbiguous: true } : {}) };
  }
  const table = findTableStart(rows);
  return table ? { format: "csv", separator, headerRow: table.headerRow } : { format: "unknown", reason: "noTable" };
}

function sniffBankText(head: string): Detection | undefined {
  if (head === "") return { format: "unknown", reason: "empty" };
  if (head.startsWith("PK\u0003\u0004")) return { format: "unknown", reason: "zip" };
  if (head.startsWith("<")) {
    if (!/<(\w+:)?Document[\s>]/.test(head) || !/BkToCstmr/.test(head)) return { format: "unknown", reason: "xml" };
    const message = /camt\.05[234]\.\d{3}\.\d{2}/.exec(head)?.[0];
    return message ? { format: "camt", message } : { format: "camt" };
  }
  if (/^:20:/m.test(head) && /^:(61|60F|60M):/m.test(head)) return { format: "mt940" };

}

type LocatedBankTable =
  // One of PayPal's short layouts: found like a table, and refused where it would be read.
  | { detected: { format: "paypalShort" }; table?: undefined; bindings?: undefined }
  | { detected: Exclude<Detection, { format: "csv" | "paypal" }>; table?: undefined; bindings?: undefined }
  | { detected: Extract<Detection, { format: "csv" | "paypal" }>; table: CheckedTable; bindings?: CurrencyMap };

export function locateBankTable(text: string, saved: readonly CsvLayout[], options: ReaderOptions): LocatedBankTable {
  const clean = withoutBom(text);
  const sniffed = sniffBankText(clean.trimStart());
  if (sniffed && sniffed.format !== "csv" && sniffed.format !== "paypal") return { detected: sniffed };
  const separator = detectSeparator(clean.trimStart());
  // Split once per separator. PayPal detection precedes saved layouts, even when a saved layout uses another separator.
  const inspected = new Map<Separator, ReturnType<typeof inspectCsv>>();
  const rowsFor = (sep: Separator) => {
    let result = inspected.get(sep);
    if (!result) {
      result = inspectCsv(clean, sep);
      inspected.set(sep, result);
    }
    return result;
  };
  const located = (detected: Extract<Detection, { format: "csv" | "paypal" }>) => {
    const { rows, damaged } = rowsFor(detected.separator);
    if (damaged) throw new BankFileError("unknown", "The file has a broken or unfinished quoted field. Download it again.");
    return { detected, table: { rows, separator: detected.separator } };
  };
  const rows = rowsFor(separator).rows;
  const top = rows.slice(0, 60);
  const paypalRow = top.findIndex(isPaypalHeader);
  if (paypalRow >= 0) return located({ format: "paypal", separator, headerRow: paypalRow });
  if (top.some(isPaypalShortLayout)) return { detected: { format: "paypalShort" } };
  for (const layout of [...saved].sort((a, b) => Number(a.header.length === 0) - Number(b.header.length === 0))) {
    const headerRow = findTable(rowsFor(layout.separator).rows, layout, options);
    if (headerRow !== null) return located({ format: "csv", separator: layout.separator, headerRow, layout });
  }
  const known = findProfile(rows, separator, options);
  const layout = known ? profileLayout(known.profile, rows, known.headerRow, separator, options) : null;
  if (known && layout) {
    const bindings = profileCurrencyMap(known.profile, rows, known.headerRow, layout);
    return { ...located({ format: "csv", separator, headerRow: known.headerRow, layout,
      profile: { id: known.profile.id, bank: known.profile.bank },
      ...(profileDateAmbiguous(known.profile, rows, known.headerRow, layout) ? { dateAmbiguous: true } : {}) }),
      bindings };
  }
  const table = findTableStart(rows, options);
  if (table) return located({ format: "csv", separator, headerRow: table.headerRow });
  if (rowsFor(separator).damaged) throw new BankFileError("unknown", "The file has a broken or unfinished quoted field. Download it again.");
  return { detected: { format: "unknown", reason: "noTable" } };
}

function isoTransactions(file: ParsedFile): BankTxn[] {
  return file.transactions.map(({ bookingDate, valueDate, ...txn }) => ({
    ...txn,
    bookingDate: bookingDate.toISOString(),
    ...(valueDate === undefined ? {} : { valueDate: valueDate?.toISOString() ?? null }),
  }));
}

const findKnown = (id: string) => BANK_PROFILES.find((p) => p.id === id);
const bankName = (profile: BankProfile) => (profile.variant ? `${profile.bank} (${profile.variant})` : profile.bank);

// A known bank with rewritten ambiguous dates, or with payments written in the other number format than its layout's, keeps
// all its column and status rules in the confirmation.
// Guessing the columns afresh could lose fees, currency, purpose text or pending-row rules.
export function dateConfirmation(
  rows: string[][], headerRow: number, layout: CsvLayout, options?: ReaderOptions, unsure = ["dateFormat"], inBookingOrder = false, bindings?: CurrencyMap,
): LayoutGuess {
  const checked = readerOptions(options);
  if (layout.profile === "volksbank" && headerRow === 0) layout = { ...layout, idStyle: "vrbank" };
  let file: BankFile, changed: ReadonlySet<BankTxn> | undefined;
  if (checked) {
    const map = bindings ?? layoutCurrencyMap(rows, headerRow, layout, checked);
    if (map.unsure && !unsure.includes("currency")) unsure = [...unsure, "currency"];
    const { asks, readings: [first] } = firstReadableBinding(currencyCandidates(layout, map), (candidate) => {
      const inFormats = readInFormats(candidate.layout, (at) => readTableEvidence(rows, headerRow, at, checked, candidate.map), checked);
      inFormats.readings[0].reading(); // a refusal is this binding's
      return inFormats;
    }).reading;
    const reading = first.reading();
    if (asks && !unsure.includes("numberFormat")) unsure = [...unsure, "numberFormat"];
    layout = offeredLayout(first.layout, reading);
    if (asks) changed = reading.numbers.changed;
    file = reading.file;
  } else {
    file = readTable(rows, headerRow, layout);
  }
  const data = rows.slice(headerRow + 1);
  const c = layout.columns;
  const names = layout.header.length ? layout.header : Array.from({ length: layout.columnCount ?? 0 }, (_, i) => `Column ${i + 1}`);
  const columns: ColumnInfo[] = names.map((header, index) => ({
    index, header, kind: index === c.date || index === c.valueDate ? "date"
      : [c.amount, c.debit, c.credit, c.balance, ...(c.fees ?? []), ...(c.addAmounts ?? [])].includes(index) ? "amount"
        : [c.iban, c.accountIban].includes(index) ? "iban" : index === c.currency ? "currency" : index === c.sign ? "sign" : "text",
    samples: data.map((r) => r[index] ?? "").filter(Boolean).slice(0, 3),
    ...(index === layout.columns.date ? { dateFormat: layout.dateFormat } : {}),
  }));
  return { layout, confidence: 0.7, unsure, missing: [], separator: layout.separator,
    header: layout.header, headerRow, columns, ...previewOf(file, inBookingOrder, changed) };
}

// The other party's IBAN in a CSV row kept as a record (column name → cell), from the profile's IBAN column.
export function recordCounterpartyIban(record: unknown, profile: BankProfile): string | undefined {
  if (!record || typeof record !== "object" || profile.columns.iban === undefined) return undefined;
  const names = [profile.columns.iban].flat().filter((name): name is string => typeof name === "string");
  for (const name of names) {
    const value = (record as Record<string, unknown>)[name];
    const iban = typeof value === "string" ? normalizeIban(value) : null;
    if (iban) return iban;
  }
  return undefined;
}

// VR Bank and Sparda-Bank CSVs with the header on line 1 use the cells' exact text for ids.
// Require a booking date, distinguish repeated payments and read the other party's IBAN from the row. Dates and amounts
// are read in the layout's formats; the ids keep the direct parser's reading of the amount cell.
function readVrBank(text: string, profile: BankProfile, bank: string, layout: Pick<CsvLayout, "dateFormat" | "numberFormat">): BankFile {
  const readDate = (cell: string) => {
    const day = parseDate(cell, layout.dateFormat);
    return new Date(day ? `${day}T00:00:00.000Z` : NaN);
  };
  const parsed = parseVrBankCsv(text, readDate);
  // The amount and balance as the layout's number format reads the cells; a balance it cannot read is left out.
  const amountOf = (raw: Record<string, string>) => {
    const amount = parseAmountStrict(pick(raw, VR_COLUMNS.amount) ?? "", layout.numberFormat);
    const debit = /^(s|d|soll)/i.test(pick(raw, VR_COLUMNS.sign) ?? "");
    return amount !== null && debit && !isNegative(amount) ? negate(amount) : amount;
  };
  const balanceOf = (raw: Record<string, string>) => parseAmountStrict(pick(raw, VR_COLUMNS.balance) ?? "", layout.numberFormat);
  const kept = parsed.transactions.filter((t) => amountOf(t.raw as Record<string, string>) !== null);
  const ids = withOccurrences(kept.map((t) => ({
    id: t.externalId,
    fields: `${t.bookingDate.toISOString()}|${t.amount}|${t.description}|${t.counterparty ?? ""}`,
  })));
  const transactions = isoTransactions({ ...parsed, transactions: kept }).map((t, i) => {
    const raw = t.raw as Record<string, string>;
    const counterpartyIban = recordCounterpartyIban(raw, profile);
    return {
      ...t,
      externalId: ids[i],
      amount: amountOf(raw)!,
      ...(t.balance ? { balance: balanceOf(raw) } : {}),
      ...(counterpartyIban ? { counterpartyIban } : {}),
    };
  });
  const name = bank === profile.bank ? parsed.account.name : accountName(bank, parsed.account.iban);
  const account = { name, currency: parsed.account.currency, ...(parsed.account.iban ? { iban: parsed.account.iban } : {}) };
  return {
    format: "csv",
    bank: { id: profile.id, name: bankName(profile) },
    account,
    transactions,
    skipped: parsed.transactions.length - kept.length,
  };
}

// PayPal's table with its header at `headerRow`, and the rows it can't place. With options the file says how its dates were
// read, and a refusal names the row and column.
function readPaypalTable({ rows, separator }: CheckedTable, headerRow: number, options?: ReaderOptions): { file: BankFile; unplaced: UnplacedRows } {
  const header = rows[headerRow];
  const lines = rows.flatMap((r, i) => (i > headerRow && r.some((v) => v.trim() !== "") ? [i] : []));
  const data = lines.map((i) => rows[i]);
  if (data.length === 0) throw new BankFileError("noTable", "No readable booked payments were found in this file.");
  const width = Math.min(header.length, data.reduce((n, row) => Math.max(n, row.length), 0));
  if (data.some((r) => r.length < width)) throw new BankFileError("unknown", "A payment row is cut off or has missing columns. Download the file again.");
  // PayPal transaction codes identify the rows. Skip any preamble. Without reader options blank lines stay in: one right
  // below the header refuses the file, as it always has.
  const table = [header, ...(options ? data : rows.slice(headerRow + 1))].map((row) => row.map((v) => `"${v.replace(/"/g, '""')}"`).join(",")).join("\n");
  const { file: parsed, withoutId, ...dates } = readPaypalCsv(table, options && { answer: options.answeredDateOrder, lines });
  const file: BankFile = {
    format: "paypal",
    bank: { id: "paypal", name: "PayPal" },
    account: { name: parsed.account.name, currency: parsed.account.currency },
    transactions: isoTransactions(parsed),
    ...(options ? { ...dates, tables: [bankTable(rows, headerRow, separator)] } : {}),
  };
  return { file, unplaced: unplacedRows(file.transactions, withoutId) };
}

// Converted purchases and conversion rows in the purchase's currency are left out of the vote.
function paypalEvidence(file: BankFile): Evidence {
  const payments = file.transactions;
  const stated = payments.map((row) => {
    const cell = decodeCurrencyCell(pick(row.raw as Record<string, string>, PAYPAL_COLUMNS.currency));
    return cell.kind === "valid" ? cell.code : undefined;
  });
  const references = payments.map(conversionReference);
  const named = new Set(references.filter((id) => id !== undefined));
  const purchases = new Map<string, number>();
  payments.forEach((row, i) => {
    if (references[i] === undefined && !purchases.has(row.externalId)) purchases.set(row.externalId, i);
  });
  const voters = payments.map((row, i) => {
    if (stated[i] === undefined) return false;
    const reference = references[i];
    if (reference === undefined) return !named.has(row.externalId);
    const purchase = purchases.get(reference);
    return purchase === undefined || stated[purchase] !== stated[i];
  });
  return evidenceOf(file, stated, { voters });
}

// Reads a bank export from its bytes. `savedLayouts` are layouts the person confirmed before (see LayoutGuess).
// An unknown CSV comes back with no transactions and `needsLayout`: show its preview, let the person confirm
// or change the layout, save it, and call again with it (or call readCsv with the decoded text).
// `options`: each payment says whether the file states its currency, and the file sums it up (./currency.ts).
export function readBankFile(bytes: ArrayLike<number>, savedLayouts: readonly CsvLayout[] = [], options?: ReaderOptions): BankFile {
  const checked = readerOptions(options);
  return checked ? readBankFileWithOptions(bytes, savedLayouts, checked) : readBankFileWithoutOptions(bytes, savedLayouts);
}

function readBankFileWithoutOptions(bytes: ArrayLike<number>, savedLayouts: readonly CsvLayout[]): BankFile {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new BankFileError("xls", "Old Excel (.xls) files cannot be read. Export as CSV or save as .xlsx.");
  }
  if (isZip(bytes)) {
    const files = unzipBankFile(bytes);
    if (isXlsx(files)) return readBankText(xlsxText(files, savedLayouts), savedLayouts);
    return readArchive(archiveBankTexts(files, isBankText), (text) => readBankText(text, savedLayouts));
  }
  const { text, encoding } = decodeBankFileWithEncoding(bytes);
  return { ...readBankText(text, savedLayouts), encoding };
}

function bankZipContents(bytes: ArrayLike<number>) {
  const entries = unzipBankEntries(bytes, true);
  const files = new Map(entries.map(({ name, bytes }) => [name, bytes]));
  if (!isXlsx(files)) return { entries };
  if (files.size !== entries.length) {
    throw new BankFileError("zip", "This ZIP archive is damaged or uses an unsupported ZIP format.");
  }
  return { workbook: files };
}

function readBankFileWithOptions(bytes: ArrayLike<number>, savedLayouts: readonly CsvLayout[], checked: ReaderOptions): BankFile {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new BankFileError("xls", "Old Excel (.xls) files cannot be read. Export as CSV or save as .xlsx.");
  }
  if (isZip(bytes)) {
    const { entries, workbook } = bankZipContents(bytes);
    if (workbook) {
      const text = xlsxText(workbook, savedLayouts, checked);
      return readCandidate(() => readBankTextEvidence(text, savedLayouts, checked), checked).file;
    }
    const located = new Map<string, LocatedBankTable | BankFileError>();
    const members = archiveBankMembers(entries, (text) => {
      try {
        const table = locateBankTable(text, savedLayouts, checked);
        if (table.detected.format === "unknown") return false;
        located.set(text, table);
        return true;
      } catch (error) {
        if (!(error instanceof BankFileError)) throw error;
        located.set(text, error);
        return isBankText(text);
      }
    }, true);
    const kinds = members.map((member) => {
      const table = located.get(member.text);
      const readable = table && !(table instanceof BankFileError) && table.detected.format !== "paypalShort";
      return { ...member, ...(readable ? { paypal: table.detected.format === "paypal" } : {}) };
    });
    // A ZIP votes once per booking. Each overlap is checked using the final currency of that booking.
    return readCandidate(() => readArchiveEvidence(kinds, (text) => {
      const table = located.get(text);
      if (table instanceof BankFileError) throw table;
      return readBankTextEvidence(text, savedLayouts, checked, table, members.length === 1);
    }), checked).file;
  }
  const { text, encoding } = decodeBankFileWithEncoding(bytes);
  return { ...readBankText(text, savedLayouts, checked), encoding };
}

const isBankText = (text: string) => detectBankFile(text).format !== "unknown";
function isBankTextWithOptions(text: string, saved: readonly CsvLayout[], options: ReaderOptions): boolean {
  try { return locateBankTable(text, saved, options).detected.format !== "unknown"; }
  catch (error) {
    if (error instanceof BankFileError) return isBankText(text);
    throw error;
  }
}

function xlsxText(files: Map<string, Uint8Array>, saved: readonly CsvLayout[], options?: ReaderOptions): string {
  const hasTable = (text: string, layouts: readonly CsvLayout[]) => {
    const format = options ? locateBankTable(text, layouts, options).detected.format : detectBankFile(text, layouts).format;
    return format === "csv" || format === "paypal" || format === "paypalShort";
  };
  if (!options) return xlsxTableText(files, (text) => hasTable(text, saved));
  // A second table is refused, never left out unseen. A saved layout only counts when no sheet has a table of its own.
  try {
    return xlsxTableText(files, (text) => hasTable(text, []), true);
  } catch (error) {
    if (!(error instanceof BankFileError) || error.code !== "zip" || !saved.length) throw error;
    return xlsxTableText(files, (text) => hasTable(text, saved), true);
  }
}

// Use the same cells and ordering for preview alternatives and for the confirmed import.
export function bankTableInput(bytes: ArrayLike<number>, saved: readonly CsvLayout[] = [], options?: ReaderOptions) {
  if (!isZip(bytes)) return { text: decodeBankFileWithEncoding(bytes).text, inBookingOrder: false };
  if (!options) {
    const files = unzipBankFile(bytes);
    if (isXlsx(files)) return { text: xlsxText(files, saved), inBookingOrder: false };
    const texts = archiveBankTexts(files, isBankText);
    if (texts.length === 1) return { text: texts[0], inBookingOrder: false };
  } else {
    const { entries, workbook } = bankZipContents(bytes);
    if (workbook) return { text: xlsxText(workbook, saved, options), inBookingOrder: false };
    const members = archiveBankMembers(entries, (text) => isBankTextWithOptions(text, saved, options), true);
    if (members.length === 1) return { text: members[0].text, inBookingOrder: true };
  }
  throw new BankFileError("zipLayout", "A bank file inside this ZIP needs its columns confirmed. Import that file separately first.");
}

// The same for text that is already decoded.
function readBankTextWithoutOptions(text: string, savedLayouts: readonly CsvLayout[] = []): BankFile {
  const detected = detectBankFile(text, savedLayouts);
  switch (detected.format) {
    case "camt": return readCamt(text);
    case "mt940": return readMt940(text);
    case "paypal": return readPaypalTable({ rows: checkedCsvRows(text, detected.separator), separator: detected.separator }, detected.headerRow).file;
    case "csv": {
      const rows = checkedCsvRows(text, detected.separator);
      const { layout, profile } = detected;
      const known = profile ? findKnown(profile.id) : undefined;
      if (layout && detected.dateAmbiguous) {
        return { format: "csv", transactions: [], needsLayout: dateConfirmation(rows, detected.headerRow, layout) };
      }
      if (known?.reader === "vrbank" && detected.headerRow === 0 && layout) {
        // Check table coverage even when individual rows have valid dates and amounts.
        const checked = readTable(rows, detected.headerRow, layout);
        // Exclude invalid rows so a missing date or malformed amount cannot produce a booking.
        const c = layout.columns;
        const kept = rows.filter((r, i) => i === 0 || (parseDate(r[c.date] ?? "", layout.dateFormat) !== null
          && parseAmountStrict(r[c.amount!] ?? "", layout.numberFormat) !== null));
        // The direct parser accepts commas and semicolons. Quote each cell to preserve spaces and delimiters.
        const compatible = kept.length !== rows.length || detected.separator === "\t" || detected.separator === "|"
          ? kept
            .map((row) => row.map((v) => `"${v.replace(/"/g, '""')}"`).join(";")).join("\n")
          : text;
        const file = readVrBank(compatible, known, layout.name ?? known.bank, layout);
        // A row the table reader kept but the direct parser leaves out is counted too, never lost unseen.
        return { ...file, skipped: (checked.skipped ?? 0) + Math.max(0, kept.length - 1 - file.transactions.length) };
      }
      if (layout) {
        const file = readTable(rows, detected.headerRow, layout);
        return known ? { ...file, bank: { id: known.id, name: bankName(known) } } : file;
      }
      return { format: "csv", transactions: [], needsLayout: guessCsvLayout(text.replace(/^\uFEFF/, "")) };
    }
    case "unknown": return unknownFormat(detected.reason);
  }
}

// The same for text that is already decoded.
export function readBankText(text: string, savedLayouts: readonly CsvLayout[] = [], options?: ReaderOptions): BankFile {
  const checked = readerOptions(options);
  if (!checked) return readBankTextWithoutOptions(text, savedLayouts);
  return readCandidate(() => readBankTextEvidence(text, savedLayouts, checked), checked).file;
}

// readBankText with what the file states about its payments' currencies (./currency.ts).
function readBankTextEvidence(
  text: string, savedLayouts: readonly CsvLayout[], options: ReaderOptions,
  located = locateBankTable(text, savedLayouts, options), inBookingOrder = false,
): Evidence {
  const { detected, table } = located;
  switch (detected.format) {
    case "camt": return readCamtEvidence(text, true);
    case "mt940": return readMt940Evidence(text, true);
    case "paypalShort":
      throw new BankFileError("unknown", "This PayPal file has no transaction codes or no gross and net amounts. Download the complete activity as CSV from PayPal.",
        { reason: "paypalShortLayout" });
    case "paypal": {
      const { rows } = table!;
      if (rows.slice(detected.headerRow + 1).some(isPaypalHeader)) {
        throw new BankFileError("unknown", "This file contains several payment tables or accounts. Export each account separately.");
      }
      const { file, unplaced } = readPaypalTable(table!, detected.headerRow, options);
      return { ...paypalEvidence(file), unplaced };
    }
    case "csv": {
      const rows = table!.rows;
      const { layout, profile } = detected;
      const known = profile ? findKnown(profile.id) : undefined;
      if (layout) {
        const { headerRow } = detected;
        const bindings = located.bindings ?? layoutCurrencyMap(rows, headerRow, layout, options, !known);
        const unsure = [...(detected.dateAmbiguous ? ["dateFormat"] : []), ...(bindings.unsure ? ["currency"] : [])];
        if (unsure.length) {
          return statesNothing({ format: "csv", transactions: [],
            needsLayout: dateConfirmation(rows, headerRow, layout, options, unsure, inBookingOrder, bindings) });
        }
        const vr = known?.reader === "vrbank" && headerRow === 0;
        const bound = vr ? { ...layout, idStyle: "vrbank" as const } : layout;
        const [candidate] = currencyCandidates(bound, bindings);
        const { asks, readings: [{ evidence: read }] } = readInFormats(candidate.layout,
          (at) => readTableEvidence(rows, headerRow, at, options, candidate.map), options);
        if (asks) {
          return statesNothing({ format: "csv", transactions: [],
            needsLayout: dateConfirmation(rows, headerRow, bound, options, ["numberFormat"], inBookingOrder, bindings) });
        }
        if (!known) return read;
        const bank = { id: known.id, name: bankName(known) };
        if (vr) {
          const { layout: _, ...file } = read.file;
          return { ...read, file: { ...file, bank } };
        }
        return { ...read, file: { ...read.file, bank } };
      }
      return statesNothing({ format: "csv", transactions: [], needsLayout: analyseCsvTable(table!, options, inBookingOrder).guess });
    }
    case "unknown": return unknownFormat(detected.reason);
  }
}

function unknownFormat(reason: Extract<Detection, { format: "unknown" }>["reason"]): never {
  const messages = {
    empty: "The file is empty.",
    zip: "This is a ZIP archive; open it and import the files inside.",
    xml: "This XML file is not a CAMT bank statement (camt.052, .053 or .054).",
    noTable: "No table with a header row and dates was found in this file.",
  } as const;
  const code = reason === "xml" ? "camt" : reason;
  throw new BankFileError(code, messages[reason]);
}
