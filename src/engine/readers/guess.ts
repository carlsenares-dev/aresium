// Finding the layout of an unknown bank CSV from its values, helped by the header words (German and English).
// No AI and nothing leaves the phone: a column is a date column when its cells are dates, an amount column when
// they are amounts, a balance when it moves by exactly the amounts, and so on. The header words then tell the
// booking date from the value date, the payment text from the counterparty. The person sees the first rows read
// this way and confirms or changes a column once; the app saves the layout for the next file.
import { currencyCandidates, currencyMap, type CurrencyMap } from "./bindings.js";
import { balanceCanInform, createRowResolver, readInferenceBalance, readRowMoney, type InferenceBalance } from "./resolve-row.js";
import { englishReader, readerOptions, type DateOrder, type ReaderOptions } from "./currency.js";
import { firstReadableBinding, inNumberFormat, offeredLayout, previewOf, readCandidate, type CompletedReading } from "./candidate.js";
import { findProfile } from "./profiles.js";
import { declaredProfileCurrency } from "./bank-profiles.js";
import { currencyCode } from "./compat/util.js";
import { hasWholeCurrencyUnits } from "../currencies.js";
import { detectSeparator, type Separator } from "./csv.js";
import { BankFileError, checkedCsvRows, checkTable, readTableEvidence, trimRow, withoutBom, type CheckedTable } from "./table.js";
import {
  addAmounts, ALL_DATE_FORMATS, DATE_FORMATS, decodeCurrencyCell, headerKey, monetaryHeading, normalizeIban, otherFormat, parseAmountStrict, parseDate, provenFormat, readMonetaryCell, sameAmount, thousandsFormat,
  type DateFormat, type NumberFormat,
} from "./values.js";
import { wordScore, type Role } from "./header-words.cjs";
import { balanceDirection, clearMoneyPair } from "./money-pair.js";
import type { BankTxn, ColumnInfo, ColumnKind, CsvLayout, LayoutGuess } from "./types.js";

const hasLetter = (v: string) => /\p{L}/u.test(v);
const DE_DECIMAL = /\d,\d{1,2}(?!\d)/;
const EN_DECIMAL = /\d\.\d{1,2}(?!\d)/;
const isDateIn = (formats: readonly DateFormat[]) => (v: string) => formats.some((f) => parseDate(v, f) !== null);
const isPlainDate = isDateIn(DATE_FORMATS);
const AMOUNT_ROLES = ["amount", "debit", "credit"] as const;
const TEXT_ROLES = ["text", "counterparty", "kind", "reference", "status"] as const;
const SKIP_STATUS = ["vorgemerkt", "pending", "offen", "reverted", "declined", "failed", "storniert"];
const PARTNER_HEADER = /partner|empfaenger|zahlungsbeteiligter|auftraggeber(?!konto)|beguenstigter|gegenkonto|payee|counterparty|beneficiary/;
const SIGN_VALUE = /^(s|h|soll|haben|d|c|db|cr|dbit|crdt|debit|credit|\+|-)$/i;

// Keep these spellings local to new guesses. Known profiles and shared layouts use their own header vocabulary.
function dateScore(name: string, options?: ReaderOptions): number {
  return englishReader(options) && headerKey(name) === "transdate"
    ? wordScore("Transaction Date", "date") : wordScore(name, "date");
}

// The header row: the first line, among the first 60, with three or more cells that are all words, followed by a
// line with a date in it. Lines above it are the account details some banks put there.
const hasDateAndAmountHeaders = (row: string[], options?: ReaderOptions): boolean =>
  row.some((value) => dateScore(value, options) > 0) &&
  row.some((value) => AMOUNT_ROLES.some((role) => wordScore(monetaryHeading(value), role) > 0));

function findHeader(rows: string[][], options: ReaderOptions | undefined, isDateLike: (v: string) => boolean): number {
  let first = -1;
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const cells = trimRow(rows[i]);
    // Planning tables contain dates and amounts too, but they are not booked payments.
    if (cells.some((v) => /^(plannedamount|forecastamount|budgetamount)/.test(headerKey(v)))) continue;
    const filled = cells.filter(Boolean);
    const recognised = options && hasDateAndAmountHeaders(cells, options);
    if (filled.length < (recognised ? 2 : 3) || filled.length < cells.length * 0.6) continue;
    if (!filled.every((v) => hasLetter(v) && !isDateLike(v) && !DE_DECIMAL.test(v) && !EN_DECIMAL.test(v))) continue;
    const next = rows.slice(i + 1, i + 6).map(trimRow).filter((r) => r.length > 0);
    if (!next.some((r) => r.length >= cells.length - 2 && r.some(isDateLike))) continue;
    if (!options || recognised) return i;
    if (first < 0) first = i;
  }
  return first;
}

function bestDateFormat(values: string[], formats: readonly DateFormat[], options?: ReaderOptions): { format: DateFormat; share: number; ambiguous: boolean } {
  let best: DateFormat = "DD.MM.YYYY", share = 0;
  for (const format of formats) {
    const ok = values.filter((v) => parseDate(v, format) !== null).length / Math.max(values.length, 1);
    if (ok > share) { best = format; share = ok; }
  }
  // Day and month both ≤ 12 everywhere: DD/MM and MM/DD both fit. The one that keeps the rows in order wins
  // (exports are sorted by date); with no difference, the order the caller's region writes, else the German one.
  // With reader options cells that are no date in either order (damaged ones) say nothing about it.
  let ambiguous = false;
  const sameEitherWay = (v: string) => (parseDate(v, "DD/MM/YYYY") === null) === (parseDate(v, "MM/DD/YYYY") === null);
  if (best === "DD/MM/YYYY" && (options || share === 1) && values.every(sameEitherWay)) {
    const sorted = (format: DateFormat) => {
      const dates = values.flatMap((v) => parseDate(v, format) ?? []);
      const up = dates.every((d, i) => i === 0 || dates[i - 1] <= d), down = dates.every((d, i) => i === 0 || dates[i - 1] >= d);
      return up || down;
    };
    const dm = sorted("DD/MM/YYYY"), md = sorted("MM/DD/YYYY");
    best = (dm === md ? options?.hints?.dateOrder === "mdy" : md) ? "MM/DD/YYYY" : "DD/MM/YYYY";
    ambiguous = true; // row order ranks previews but cannot prove the date order
  }
  return { format: best, share, ambiguous };
}

// The balance column moves by exactly the amount from row to row, whichever way the rows are sorted. The share of
// row pairs that fit (0–1).
export function balanceFits(amounts: (string | null)[], balances: InferenceBalance[]): number {
  let fits = 0, pairs = 0;
  for (let i = 1; i < amounts.length; i++) {
    const a0 = amounts[i - 1], a1 = amounts[i];
    const { amount: b0, currency: c0 } = balances[i - 1];
    const { amount: b1, currency: c1 } = balances[i];
    if (!a0 || !a1 || !b0 || !b1 || (c0 && c1 && c0 !== c1)) continue;
    pairs++;
    if (sameAmount(addAmounts(b0, a1), b1) || sameAmount(addAmounts(b1, a0), b0)) fits++;
  }
  return pairs === 0 ? 0 : fits / pairs;
}

const filledAmount = (v: string | null) => v !== null && !/^-?0\.0+$/.test(v);

// Two amount columns that are never both filled in one row, and each filled somewhere.
export function complementary(a: (string | null)[], b: (string | null)[]): boolean {
  return !a.some((v, i) => filledAmount(v) && filledAmount(b[i])) && a.some(filledAmount) && b.some(filledAmount);
}

// One signed amount per row from a money-out and a money-in column.
function outAndIn(out: (string | null)[], inn: (string | null)[]): (string | null)[] {
  return out.map((v, i) => (filledAmount(v) ? `-${v!.replace(/^-/, "")}` : filledAmount(inn[i]) ? inn[i]!.replace(/^-/, "") : null));
}

// Where the table starts: its header row, or (headerRow -1) a file without one that starts with its payments,
// each row with a date and an amount (Targobank). With reader options dates can have month names where the file has no
// table with other dates under a date's name; `formats` are the ones the table's dates can have.
type TableStart = { headerRow: number; width: number; formats: readonly DateFormat[] };
export function findTableStart(rows: string[][], options?: ReaderOptions): TableStart | null {
  const plain = tableStart(rows, DATE_FORMATS, options);
  if (!options || dateUnderHeader(rows, plain, options)) return plain;
  const named = tableStart(rows, ALL_DATE_FORMATS, options);
  return dateUnderHeader(rows, named, options) ? named : plain ?? named;
}

// A header that names a date and an amount, with a date under a date's name in one of the next lines.
function dateUnderHeader(rows: string[][], table: TableStart | null, options: ReaderOptions): boolean {
  const header = trimRow(rows[table?.headerRow ?? -1] ?? []);
  if (!table || !hasDateAndAmountHeaders(header, options)) return false;
  return rows.slice(table.headerRow + 1, table.headerRow + 6)
    .some((row) => header.some((name, j) => dateScore(name, options) > 0 && isDateIn(table.formats)(row[j] ?? "")));
}

function tableStart(rows: string[][], formats: readonly DateFormat[], options?: ReaderOptions): TableStart | null {
  const isDateLike = isDateIn(formats);
  const headerRow = findHeader(rows, options, isDateLike);
  if (headerRow >= 0) return { headerRow, width: trimRow(rows[headerRow]).length, formats };
  const filled = rows.filter((r) => r.some((v) => v.trim() !== ""));
  const sample = filled.slice(0, 5);
  const width = sample[0]?.length ?? 0;
  const isData = (r: string[]) => r.length === width && trimRow(r).length >= 3 && r.some(isDateLike)
    && r.some((v) => !isDateLike(v) && (DE_DECIMAL.test(v) || EN_DECIMAL.test(v) ||
      (options && [readMonetaryCell(v, "de"), readMonetaryCell(v, "en")].some((cell) => cell.amount && cell.unit.kind === "valid"))));
  return sample.length > 0 && sample.every(isData) ? { headerRow: -1, width, formats } : null;
}

// A column as the guesser saw it, with the values from every row that has a date.
export type AnalysedColumn = ColumnInfo & { values: string[]; ambiguous?: boolean };

// What the guesser worked out: its guess, the columns it was made from, the file's rows and every payment the guessed
// layout reads (empty without a layout). The other readings of an unknown file (readings.ts) start from these.
// `labelsOnly`: money out and money in come from a labelled pair (./money-pair.ts), and no balance proves which is which.
// `readWith`: the layout before it is marked as offered (offeredLayout), as `reading` read it.
// `otherLayout`: the payments leave the number format open, and this is the layout in the other one.
export type CsvAnalysis = { otherLayout?: CsvLayout; guess: LayoutGuess; columns: AnalysedColumn[]; rows: string[][]; payments: BankTxn[]; reading?: CompletedReading; readWith?: CsvLayout; bindings?: CurrencyMap; unbound?: CsvLayout; labelsOnly?: boolean };

// The format that most of these cells are written in; none for a tie.
function lead(cells: string[], formatOf: (value: string) => NumberFormat | undefined): NumberFormat | undefined {
  const votes = cells.map(formatOf), en = votes.filter((v) => v === "en").length, de = votes.filter((v) => v === "de").length;
  return en === de ? undefined : en > de ? "en" : "de";
}

// Guesses the layout of a CSV export from its values and header words; see LayoutGuess.
export function guessCsvLayout(text: string, options?: ReaderOptions): LayoutGuess {
  return analyseCsv(text, readerOptions(options)).guess;
}

// The guess with the columns behind it.
export function analyseCsv(text: string, options?: ReaderOptions): CsvAnalysis {
  if (options) return analyseCsvTable(checkTable(withoutBom(text)), options);
  const separator = detectSeparator(text);
  return analyseCsvTable({ separator, rows: checkedCsvRows(text, separator) });
}

// `labelledPair` false: without the rule for a labelled pair of amount columns, for a file that speaks against it once read.
// `monthNames` true: dates can have month names from the start, for a file whose other dates make no date column.
export function analyseCsvTable(
  { separator, rows }: CheckedTable, options?: ReaderOptions, inBookingOrder = false, labelledPair = true, monthNames = false,
): CsvAnalysis {
  const withCurrencies = options !== undefined;
  const wholeUnits = hasWholeCurrencyUnits(options?.assumedCurrency ?? options?.defaultCurrency);
  const wholeAmounts = englishReader(options);
  const table = monthNames ? tableStart(rows, ALL_DATE_FORMATS, options) : findTableStart(rows, options);
  if (!table) throw new BankFileError("noTable", "No table with a header row and dates was found in this file.");
  const { headerRow, width, formats } = table;
  const isDateLike = isDateIn(formats);
  const header = headerRow >= 0 ? trimRow(rows[headerRow]) : [];
  const names = headerRow >= 0 ? header : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  const data = rows.slice(headerRow + 1).map(trimRow)
    .filter((r) => r.length >= Math.ceil(width / 2) && r.some(isDateLike));
  const column = (j: number) => data.map((r) => r[j] ?? "");
  const heading = (name: string, role: Role) => withCurrencies && (role === "amount" || role === "debit" || role === "credit" || role === "balance")
    ? monetaryHeading(name) : name;
  const score = (name: string, role: Role) => {
    if (role === "date") return dateScore(name, options);
    if (role === "valueDate" && englishReader(options) && /^(post|posting)date$/.test(headerKey(name))) {
      return wordScore("Value Date", role);
    }
    return wordScore(heading(name, role), role);
  };

  // Check balances against every plausible payment column before they can vote on the numeric format.
  const excluded = new Set<number>();
  const boundDate = options ? names.findIndex((name, j) => score(name, "date") > 0 && data.some((row) => isDateLike(row[j] ?? ""))) : -1;
  const anyDate = boundDate >= 0 ? boundDate : options ? names.findIndex((_, j) => data.some((row) => isDateLike(row[j] ?? ""))) : -1;
  const balanceColumns = options ? names.flatMap((name, j) => score(name, "balance") > 0 ? [j] : []) : [];
  const matched = options ? findProfile(rows, separator, options) : null;
  const profile = matched?.headerRow === headerRow ? matched.profile.id : undefined;
  const profileCode = profile && declaredProfileCurrency(profile);
  const maps = new Map<string, CurrencyMap>();
  const bind = (columns: CsvLayout["columns"]) => {
    const key = JSON.stringify(columns);
    let map = maps.get(key);
    if (!map) {
      map = currencyMap(header, data, columns, profile);
      maps.set(key, map);
    }
    return map;
  };
  const nominate = (columns: CsvLayout["columns"]): CsvLayout => ({
    version: 1, header, separator, columns, dateFormat: "YYYY-MM-DD", numberFormat: "de",
  });
  const resolversFor = (columns: CsvLayout["columns"]) =>
    currencyCandidates(nominate(columns), bind(columns)).map(({ layout, map }) => ({
      columns: layout.columns, resolve: createRowResolver(header, layout.columns, map, profileCode || undefined),
    }));
  const rolesMap = options ? bind({ date: anyDate }) : undefined;
  if (options && anyDate >= 0) {
    const paymentCodes = data.map(() => new Set<string>());
    const dated = data.map((row) => isDateLike(row[anyDate] ?? ""));
    for (const [amount] of names.entries()) {
      if (amount === anyDate || balanceColumns.includes(amount) || rolesMap?.labelColumns.has(amount)) continue;
      const columns = { date: anyDate, amount };
      const resolvers = resolversFor(columns).filter((candidate) => candidate.columns.amount === amount);
      for (const [i, row] of data.entries()) {
        if (!dated[i] || isDateLike(row[amount] ?? "")) continue;
        const de = readRowMoney(row, columns, "de");
        const money = de.payment.amount ? de : readRowMoney(row, columns, "en");
        if (!filledAmount(money.payment.amount)) continue;
        const codes = resolvers.map(({ resolve }) => resolve(row, i, money, false).payment);
        for (const code of codes) if (code) paymentCodes[i].add(code);

      }
    }
    for (const balance of balanceColumns) {
      const columns = { date: anyDate, balance };
      const resolvers = resolversFor(columns);
      const foreign = data.some((row, i) => {
        if (!dated[i]) return false;
        const de = readRowMoney(row, columns, "de");
        const money = de.balance.amount ? de : readRowMoney(row, columns, "en");
        if (!money.balance.amount) return false;
        return resolvers.some(({ resolve }) => {
          const code = resolve(row, i, money, false).balance;
          return [...paymentCodes[i]].some((payment) => !balanceCanInform(payment, code));
        });
      });
      if (foreign) excluded.add(balance);
    }
  }
  // The ID uses the ordinary CSV guess, including its preamble selection and votes from text fields.
  const idTable = options ? findTableStart(rows) ?? table : table;
  const idRows = idTable.headerRow === headerRow && idTable.width === width ? data
    : rows.slice(idTable.headerRow + 1).map(trimRow)
      .filter((r) => r.length >= Math.ceil(idTable.width / 2) && r.some(isPlainDate));
  let idDe = 0, idEn = 0;
  for (const row of idRows) for (const value of row) {
    if (isPlainDate(value)) continue;
    if (DE_DECIMAL.test(value)) idDe++;
    if (EN_DECIMAL.test(value)) idEn++;
  }
  const idNumberFormat: NumberFormat = idEn > idDe ? "en" : "de";
  let numberFormat = idNumberFormat;
  // The format that finds the columns, and names a file whose payments read alike in both: what the columns that can hold
  // amounts prove, those under an amount's heading first, else the hint. The payments' own cells settle it below.
  let unnamed = idNumberFormat; // the format for a layout the person builds
  const hinted: NumberFormat = options?.hints?.decimalMark === "." ? "en" : "de";
  if (options) {
    const amounts: string[] = [], money: string[] = [];
    for (const [j, name] of names.entries()) {
      if (excluded.has(j)) continue;
      const cells = column(j).filter((v) => v && !isDateLike(v));
      const labelled = AMOUNT_ROLES.some((role) => score(name, role) > 0);
      if (labelled) amounts.push(...cells);
      if (labelled || score(name, "balance") > 0 || (!TEXT_ROLES.some((role) => wordScore(name, role) > 0) &&
        cells.filter((v) => readMonetaryCell(v, "de").amount || readMonetaryCell(v, "en").amount).length >= cells.length * 0.9)) money.push(...cells);
    }
    const proven = lead(amounts, provenFormat) ?? lead(money, provenFormat);
    numberFormat = proven ?? hinted;
    unnamed = lead(amounts, provenFormat) ?? lead(amounts, thousandsFormat) ?? proven ?? lead(money, thousandsFormat) ?? hinted;
  }
  const parse = (value: string) => options ? readMonetaryCell(value, numberFormat).amount : parseAmountStrict(value, numberFormat);
  const decimalMark = numberFormat === "de" ? DE_DECIMAL : EN_DECIMAL;

  const boundBalance = options ? names.findIndex((name) => score(name, "balance") > 0) : -1;
  const columns: AnalysedColumn[] = [];
  for (let j = 0; j < width; j++) {
    const all = column(j), values = all.filter(Boolean);
    let kind: ColumnKind = "text";
    let dateFormat: DateFormat | undefined, ambiguous = false;
    if (values.length === 0) kind = "empty";
    else {
      const date = bestDateFormat(values, formats, options);
      const amounts = values.filter((v) => parse(v) !== null).length / values.length;
      const amountLabel = options && AMOUNT_ROLES.some((role) => score(names[j], role) > 0);
      const balanceLabel = options && score(names[j], "balance") > 0;
      const ownerMap = anyDate >= 0 && (amountLabel || balanceLabel)
        ? bind(balanceLabel ? { date: anyDate, balance: j } : { date: anyDate, amount: j,
          ...(boundBalance >= 0 ? { balance: boundBalance } : {}) }) : undefined;
      const owner = ownerMap?.owners.get(j);
      const labelledMoney = owner?.qualifier.length || owner?.column !== undefined ||
        ownerMap?.mappings.some(({ currency }) => currency !== undefined) ||
        (amountLabel && wholeUnits &&
          values.some((value) => readMonetaryCell(value, "de").grouped));

      const money = values.filter((v) => decimalMark.test(v) ||
        (options && readMonetaryCell(v, numberFormat).unit.kind === "valid")).length / values.length;
      const codes = values.map((v) => /^[A-Za-z]{3}$/.test(v) ? currencyCode(v) : undefined);
      if (date.share >= 0.9) { kind = "date"; dateFormat = date.format; ambiguous = date.ambiguous; }
      else if (values.filter((v) => normalizeIban(v)).length / values.length >= 0.8) kind = "iban";
      else if (amounts >= 0.9 && (money >= 0.5 || labelledMoney)) kind = "amount";
      else if (withCurrencies && rolesMap?.labelColumns.has(j) && values.some((v) => decodeCurrencyCell(v).kind === "valid")) kind = "currency";
      else if (values.every((v) => SIGN_VALUE.test(v) || (englishReader(options) && /^dr$/i.test(v))) && new Set(values.map((v) => v.toLowerCase())).size <= 4) kind = "sign";
      else if ((!withCurrencies || rolesMap?.excludedColumns.has(j)) && codes.every(Boolean) && new Set(codes).size <= 3
        && !wordScore(names[j], "text") && !wordScore(names[j], "counterparty")
        && !wordScore(names[j], "kind") && !wordScore(names[j], "status")) kind = "currency";
      else if (values.every((v) => /^[\d\s/-]+$/.test(v))) kind = "number";
    }
    if (options && rolesMap?.excludedColumns.has(j) && kind === "text" && wordScore(names[j], "currency") > 0) kind = "currency";
    columns.push({ index: j, header: names[j], kind, samples: values.slice(0, 3), values: all, dateFormat, ambiguous });
  }

  const roles: Partial<Record<Role, number>> = {};
  const unsure = new Set<string>();
  const taken = new Set<number>();
  const take = (role: Role, j: number) => { roles[role] = j; taken.add(j); };
  const byWord = (role: Role, kinds: ColumnKind[]) => columns
    .filter((col) => !taken.has(col.index) && kinds.includes(col.kind) && score(col.header, role) > 0)
    .sort((a, b) => score(b.header, role) - score(a.header, role))[0];

  // Dates: the booking date by its words (else the first date column), then the value date.
  const dates = columns.filter((col) => col.kind === "date");
  if (options && !dates.length && formats === DATE_FORMATS && rows.some((row) => row.some(isDateIn(ALL_DATE_FORMATS.slice(DATE_FORMATS.length))))) {
    return analyseCsvTable({ separator, rows }, options, inBookingOrder, labelledPair, true);
  }
  const booking = [...dates].sort((a, b) =>
    (score(b.header, "date") - score(b.header, "valueDate")) - (score(a.header, "date") - score(a.header, "valueDate"))
    || a.index - b.index)[0];
  if (booking) {
    take("date", booking.index);
    if (score(booking.header, "date") === 0) unsure.add("date");
    const value = dates.find((col) => col !== booking && score(col.header, "valueDate") > 0) ?? dates.find((col) => col !== booking);
    if (value) take("valueDate", value.index);
  }

  // Amounts: balance, amount, debit and credit by their words; without words, by the values: the balance is the
  // column that moves by another column's amounts, and two amount columns never filled in the same row are money
  // out and money in (the balance, or the minus signs, tell which is which).
  const amountCols = columns.filter((col) => col.kind === "amount");
  const parsed = (j: number) => columns[j].values.map((v) => parse(v));
  const balanceStatus = options ? byWord("status", ["text"]) : undefined;
  const hasBalanceStatus = balanceStatus && new Set(balanceStatus.values).size <= 6;
  const isPending = (row: string[]) => hasBalanceStatus
    && SKIP_STATUS.some((word) => row[balanceStatus.index]?.toLowerCase().includes(word));
  const fittingBalances = (balance: number, amount?: number, debit?: number, credit?: number): InferenceBalance[] => {
    const date = roles.date;
    if (!options || date === undefined) return parsed(balance).map((amount) => ({ amount }));
    const columns = { date, amount, debit, credit, balance };
    const resolvers = resolversFor(columns).filter((candidate) => candidate.columns.amount === amount);
    return data.map((row, i) => {
      if (parseDate(row[date] ?? "", booking!.dateFormat!) === null || isPending(row)) return { amount: null };
      const money = readRowMoney(row, columns, numberFormat);
      if (!filledAmount(money.payment.amount)) return { amount: null };
      const balances = resolvers.map(({ resolve }) => readInferenceBalance(money, resolve(row, i, money, false)));
      return balances.length && balances.every(({ amount, currency }) => amount && currency === balances[0].currency) ? balances[0] : { amount: null };
    });
  };
  const balanceWord = byWord("balance", ["amount"]);
  if (balanceWord) take("balance", balanceWord.index);
  const splitKinds: ColumnKind[] = options ? ["amount", "empty"] : ["amount"];
  const debitWord = byWord("debit", splitKinds), creditWord = byWord("credit", splitKinds);
  const amountWord = byWord("amount", ["amount"]);
  // "Debit Amount" and "Credit Amount": with reader options, one clear pair is money out and money in.
  const labelled = options && labelledPair && booking ? clearMoneyPair({
    columns, read: parse, hasDecimals: (cell) => decimalMark.test(cell), wholeUnits, wholeAmounts,
    booked: data.filter((row) => parseDate(row[booking.index] ?? "", booking.dateFormat!) !== null && !isPending(row)),
    ordinary: (amountWord ?? amountCols.find((col) => !taken.has(col.index)))?.index,
  }) : null;
  // A balance of whole numbers, which the ordinary guess leaves out, shows the direction of the pair in any currency. It
  // joins the layout only in a currency without decimals.
  const numbers = labelled && !balanceWord ? byWord("balance", ["number", "text"]) : undefined;
  const wholeBalance = numbers?.values.every((v) => v === "" || parse(v) !== null) ? numbers.index : undefined;
  if (labelled) {
    take("debit", labelled.debit); take("credit", labelled.credit);
    if (wholeUnits && wholeBalance !== undefined) take("balance", wholeBalance);
    if (wholeUnits || wholeAmounts) {
      for (const j of [labelled.debit, labelled.credit, wholeUnits ? wholeBalance : undefined]) if (j !== undefined && columns[j].kind !== "empty") columns[j].kind = "amount";
    }
  } else if (amountWord) take("amount", amountWord.index);
  else if (debitWord && creditWord && (debitWord.kind === "amount" || creditWord.kind === "amount")) {
    take("debit", debitWord.index); take("credit", creditWord.index);
  }
  else {
    let rest = amountCols.filter((col) => !taken.has(col.index));
    if (roles.balance === undefined) {
      // The balance moves by one amount column, or by two (money out and money in) taken together.
      const movesBy = (b: number) => rest.some((a) => a.index !== b && balanceFits(parsed(a.index), fittingBalances(b, a.index)) >= 0.8)
        || rest.some((x) => rest.some((y) => x !== y && x.index !== b && y.index !== b
          && complementary(parsed(x.index), parsed(y.index)) && balanceFits(outAndIn(parsed(x.index), parsed(y.index)), fittingBalances(b, undefined, x.index, y.index)) >= 0.8));
      const moving = rest.find((col) => movesBy(col.index));
      if (moving) { take("balance", moving.index); rest = rest.filter((col) => col !== moving); }
    }
    const pair = rest.length === 2 ? debitCredit(rest[0].index, rest[1].index) : null;
    if (pair) {
      take("debit", pair.debit); take("credit", pair.credit);
      if (!pair.sure) unsure.add("amount");
    } else {
      const balanceCol = roles.balance;
      const fitting = balanceCol !== undefined ? rest.find((col) => balanceFits(parsed(col.index), fittingBalances(balanceCol, col.index)) >= 0.8) : undefined;
      if (fitting) take("amount", fitting.index);
      else if (rest[0]) { take("amount", rest[0].index); unsure.add("amount"); }
    }
  }
  if (roles.balance === undefined && roles.amount !== undefined) {
    const fitting = amountCols.find((col) => !taken.has(col.index) && !rolesMap?.scopedColumns.has(col.index) &&
      !rolesMap?.componentColumns.has(col.index) && balanceFits(parsed(roles.amount!), fittingBalances(col.index, roles.amount)) >= 0.8);
    if (fitting) take("balance", fitting.index);
  }

  // Two columns that are never both filled in one row: which is money out?
  function debitCredit(a: number, b: number): { debit: number; credit: number; sure: boolean } | null {
    const pa = parsed(a), pb = parsed(b);
    if (!complementary(pa, pb)) return null;
    if (debitWord?.index === a || creditWord?.index === b) return { debit: a, credit: b, sure: true };
    if (debitWord?.index === b || creditWord?.index === a) return { debit: b, credit: a, sure: true };
    if (roles.balance !== undefined) {
      const balance = fittingBalances(roles.balance, undefined, a, b);
      if (balanceFits(outAndIn(pa, pb), balance) >= 0.8) return { debit: a, credit: b, sure: true };
      if (balanceFits(outAndIn(pb, pa), fittingBalances(roles.balance, undefined, b, a)) >= 0.8) return { debit: b, credit: a, sure: true };
    }
    if (pa.filter(filledAmount).every((v) => v!.startsWith("-"))) return { debit: a, credit: b, sure: true };
    if (pb.filter(filledAmount).every((v) => v!.startsWith("-"))) return { debit: b, credit: a, sure: true };
    return { debit: a, credit: b, sure: false }; // German exports put "Soll" before "Haben"
  }

  // A sign column (S/H) when the amounts carry no sign themselves.
  const sign = columns.find((col) => col.kind === "sign");
  const anyNegative = roles.amount !== undefined && parsed(roles.amount).some((a) => a?.startsWith("-"));
  if (sign && roles.amount !== undefined && !anyNegative) taken.add(sign.index);
  else if (roles.amount !== undefined && !anyNegative) unsure.add("sign");

  // An own-account header is explicit. Otherwise the same valid IBAN must appear in every row to infer ownership.
  // With a plain "IBAN" header, a blank row makes even the account's own IBAN look like the counterparty's.
  for (const col of columns.filter((c) => c.kind === "iban" && !taken.has(c.index))) {
    if (PARTNER_HEADER.test(headerKey(col.header)) && !/eigen/.test(headerKey(col.header))) {
      if (roles.iban === undefined) take("iban", col.index);
      continue;
    }
    const distinct = new Set(col.values.map(normalizeIban));
    if ((distinct.size === 1 && !distinct.has(null) && data.length > 1) || wordScore(col.header, "accountIban") > 0) {
      if (roles.accountIban === undefined) take("accountIban", col.index);
    } else if (roles.iban === undefined) take("iban", col.index);
  }
  if (!options) {
    const currency = byWord("currency", ["currency", "text"]) ?? columns.find((col) => col.kind === "currency" && !taken.has(col.index));
    if (currency) take("currency", currency.index);
  }

  // Words for the rest.
  const status = byWord("status", ["text"]);
  if (status && new Set(status.values).size <= 6) take("status", status.index);
  const reference = byWord("reference", ["text", "number"]);
  if (reference && new Set(reference.values.filter(Boolean)).size === reference.values.filter(Boolean).length) take("reference", reference.index);
  const bookingType = (col: AnalysedColumn) => col.values.filter(Boolean).every((v) =>
    /^(lastschrift|sepa.lastschrift|überweisung|sepa.überweisung|gutschrift|kartenzahlung|kartenverfügung|dauerauftrag|card payment|transfer)$/i.test(v.trim()));
  // A purpose word can be part of a type word ("Vorgang/Verwendungszweck"). Assign explicit purposes first.
  // Conversely, where both Umsatzart and Buchungstext exist, short booking-type values identify the type;
  // the longer purpose text must stay available for sorting.
  const purpose = columns.filter((col) => col.kind === "text" && !taken.has(col.index)
    && wordScore(col.header, "text") > wordScore(col.header, "kind") && wordScore(col.header, "text") > 0)
    .sort((a, b) => wordScore(b.header, "text") - wordScore(a.header, "text"))[0];
  if (purpose) take("text", purpose.index);
  const type = columns.filter((col) => col.kind === "text" && !taken.has(col.index)
    && wordScore(col.header, "kind") > 0 && bookingType(col))
    .sort((a, b) => wordScore(b.header, "kind") - wordScore(a.header, "kind"))[0];
  if (type) take("kind", type.index);
  for (const role of ["kind", "counterparty", "text"] as const) {
    if (roles[role] !== undefined) continue;
    const col = byWord(role, ["text"]);
    if (col) take(role, col.index);
  }
  // No text column by its words: the free text column with the longest cells.
  const freeText = columns.filter((col) => col.kind === "text" && !taken.has(col.index));
  const avg = (col: (typeof columns)[number]) => col.values.reduce((n, v) => n + v.length, 0) / Math.max(col.values.length, 1);
  if (roles.text === undefined) {
    const longest = [...freeText].sort((a, b) => avg(b) - avg(a))[0];
    if (longest) { take("text", longest.index); unsure.add("text"); }
  }
  if (roles.counterparty === undefined) unsure.add("counterparty");

  const missing: string[] = [];
  if (roles.date === undefined) missing.push("date");
  if (roles.amount === undefined && (roles.debit === undefined || roles.credit === undefined)) missing.push("amount");
  const info: ColumnInfo[] = columns.map(({ index, header: h, kind, samples, dateFormat: f }) =>
    ({ index, header: h, kind, samples, ...(f ? { dateFormat: f } : {}) }));
  const dateCol = roles.date !== undefined ? columns[roles.date] : undefined;
  const dateFormat = dateCol?.dateFormat ?? "DD.MM.YYYY";
  if (dateCol?.ambiguous) unsure.add("dateFormat");
  if (missing.length > 0) {
    return {
      guess: { layout: null, confidence: 0, unsure: [...unsure], missing, separator,
        ...(options ? { numberFormat: unnamed } : {}), header, headerRow, columns: info, preview: [] },
      columns,
      rows,
      payments: [],
    };
  }

  let layout: CsvLayout = {
    version: 1,
    separator,
    header,
    ...(headerRow < 0 ? { columnCount: width } : {}),
    dateFormat,
    numberFormat: idNumberFormat,
    columns: {
      date: roles.date!,
      ...(roles.valueDate !== undefined ? { valueDate: roles.valueDate } : {}),
      ...(roles.amount !== undefined ? { amount: roles.amount } : { debit: roles.debit, credit: roles.credit }),
      ...(sign && roles.amount !== undefined && !anyNegative ? { sign: sign.index } : {}),
      ...(roles.counterparty !== undefined ? { counterparty: [roles.counterparty] } : {}),
      ...(roles.text !== undefined ? { text: [roles.text] } : {}),
      ...(roles.kind !== undefined ? { kind: roles.kind } : {}),
      ...(roles.iban !== undefined ? { iban: roles.iban } : {}),
      ...(roles.accountIban !== undefined ? { accountIban: roles.accountIban } : {}),
      ...(roles.balance !== undefined ? { balance: roles.balance } : {}),
      ...(roles.currency !== undefined ? { currency: roles.currency } : {}),
      ...(roles.reference !== undefined ? { reference: roles.reference } : {}),
      ...(roles.status !== undefined ? { status: roles.status } : {}),
    },
    ...(roles.status !== undefined ? { skipStatus: SKIP_STATUS.slice() } : {}),
  };

  let unbound = inNumberFormat(layout, numberFormat);
  layout = unbound;
  const bindings = options ? bind(layout.columns) : undefined;
  let reading: CompletedReading | undefined, readWith: CsvLayout | undefined, otherLayout: CsvLayout | undefined, labelsOnly = false;
  if (options && bindings) {
    if (bindings.unsure) unsure.add("currency");
    const readColumns = (columns: CsvLayout["columns"], base = unbound) => firstReadableBinding(currencyCandidates({ ...base, columns }, bind(columns)),
      (candidate) => readCandidate(() => readTableEvidence(rows, headerRow, candidate.layout, options, candidate.map), options));
    try {
      ({ layout, reading } = readColumns(unbound.columns));
      if (labelled) {
        const withBalance = wholeBalance === undefined || wholeUnits ? reading : readColumns({ ...unbound.columns, balance: wholeBalance }).reading;
        const direction = balanceDirection(withBalance.file.transactions);
        if (direction === "reversed") return analyseCsvTable({ separator, rows }, options, inBookingOrder, false, monthNames);
        labelsOnly = direction === null;
      }
    } catch (error) {
      // The column the ordinary guess leaves out can hold what the reader refuses.
      if (!labelled || !(error instanceof BankFileError)) throw error;
      return analyseCsvTable({ separator, rows }, options, inBookingOrder, false, monthNames);
    }
    const { settled, first, changed } = reading.numbers;
    // Where every payment reads alike in both formats, the balance's own decimals name the format before the hint does.
    const balance = changed.size || layout.columns.balance === undefined ? undefined : lead(column(layout.columns.balance), provenFormat);
    const wanted = settled ?? first ?? balance ?? hinted;
    if (wanted !== numberFormat) {
      const switched = inNumberFormat(unbound, wanted);
      try {
        ({ layout, reading } = readColumns(unbound.columns, switched));
        unbound = switched;
      } catch (error) { if (!(error instanceof BankFileError)) throw error; } // too few payments read in it
    }
    if (!settled && changed.size) {
      unsure.add("numberFormat");
      otherLayout = inNumberFormat(unbound, otherFormat(unbound.numberFormat));
    }
    readWith = layout;
    layout = offeredLayout(layout, reading);
  }
  const read = reading?.file ?? readTableEvidence(rows, headerRow, layout).file;
  const rowsRead = read.transactions.length / Math.max(data.length, 1);
  let confidence = Math.min(1, rowsRead);
  if (unsure.has("date")) confidence *= 0.85;
  if (unsure.has("dateFormat")) confidence *= 0.7;
  if (unsure.has("amount")) confidence *= 0.75;
  if (unsure.has("sign")) confidence *= 0.7;
  if (unsure.has("text")) confidence *= 0.9;
  if (unsure.has("counterparty")) confidence *= 0.9;
  return {
    guess: {
      layout,
      confidence: Math.round(confidence * 100) / 100,
      unsure: [...unsure],
      missing,
      separator,
      header,
      headerRow,
      columns: info,
      ...previewOf(read, inBookingOrder, otherLayout && reading?.numbers.changed),
    },
    columns,
    rows,
    payments: read.transactions,
    ...(reading ? { reading, readWith, bindings, unbound, labelsOnly } : {}),
    ...(otherLayout ? { otherLayout } : {}),
  };
}
