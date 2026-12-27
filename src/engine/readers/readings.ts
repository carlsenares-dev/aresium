// Several readings of a CSV whose layout is not known, for the app's "Does this look right?": the guessed layout
// first, then the same layout with one thing changed that the guess may have got wrong (day and month swapped, money
// out and money in the other way round, the other party and the payment text swapped, ...). The app shows the first
// payments of one reading; "No" shows the next. Every reading is a complete layout, ready to save, that reads every
// payment the file has. A known bank also gets date readings when a spreadsheet rewrote its dates ambiguously;
// its column rules stay intact. Layouts the person confirmed before are read directly by readBankFile.
//
// The changes the guess itself is unsure of come first (LayoutGuess.unsure); then the ones it has no proof against
// (a credit card that lists purchases as positive amounts, say), so a confident wrong guess can still be corrected.
import { inNumberFormat, offeredLayout, PREVIEW_PAYMENTS, previewOf, readCandidate, readInFormats, type CompletedReading } from "./candidate.js";
import { currencyCandidates, type CurrencyMap } from "./bindings.js";
import { analyseCsv, analyseCsvTable, balanceFits, complementary, type AnalysedColumn } from "./guess.js";
import { bankTableInput, dateConfirmation, detectBankFile, locateBankTable } from "./read.js";
import { englishReader, readerOptions, type CurrencyCheck, type ReaderOptions } from "./currency.js";
import { BankFileError, checkedCsvRows, findTable, hasBothMarks, layoutCurrencyMap, readTable, readTableEvidence } from "./table.js";
import { type InferenceBalance } from "./resolve-row.js";
import { parseAmountStrict, readMonetaryCell, type DateFormat } from "./values.js";
import type { BankFile, BankTxn, CsvLayout, LayoutGuess } from "./types.js";

// What a reading changes in the guessed layout:
// - dateFormat: day and month the other way round (03/04 is 3 April or 4 March)
// - debitCredit: the money-out and money-in columns the other way round, or two amount columns that are never filled
//   in the same row read as money out and money in, where the guess read only one of them
// - amount: another amount column is the payment's amount
// - sign: a column of S/H, Soll/Haben, Lastschrift/Gutschrift marks says which way the money went
// - invertSign: every amount the other way round (cards that list purchases as positive amounts)
// - counterpartyText: the column read as the payment text is the other party (and the other way round)
// - counterparty: another text column is the other party
// - valueDate: the booking date and the value date the other way round
// - currency: another column labels the selected amount
// - numberFormat: the amounts' commas and points the other way round (2,100 is 2100 or 2.10)
export type ReadingReason = "dateFormat" | "debitCredit" | "amount" | "sign" | "invertSign" | "counterpartyText"
  | "counterparty" | "valueDate" | "currency" | "numberFormat";

export type FileReading = {
  layout: CsvLayout;
  // What this reading changes in the guess; null for the guess itself, which comes first whenever it reads the file.
  reason: ReadingReason | null;
  preview: BankTxn[]; // the first payments read with this layout, as readBankFile gives them
  // With currency options (./currency.ts): what every payment of this reading says about its currency.
  currencyCheck?: CurrencyCheck;
};

export const MAX_READINGS = 4;
export { PREVIEW_PAYMENTS } from "./candidate.js";

// The order in which changes are offered, among the doubted ones and then among the rest.
const ORDER: readonly ReadingReason[] = ["dateFormat", "debitCredit", "amount", "sign", "invertSign", "counterpartyText",
  "counterparty", "valueDate", "numberFormat"];

const OTHER_DAY_ORDER: Partial<Record<DateFormat, DateFormat>> = { "DD/MM/YYYY": "MM/DD/YYYY", "MM/DD/YYYY": "DD/MM/YYYY" };

type Candidate = { layout: CsvLayout; reason: ReadingReason; doubted: boolean };

// The column numbers a layout reads.
function usedColumns(layout: CsvLayout): Set<number> {
  return new Set(Object.values(layout.columns).flat().filter((i): i is number => typeof i === "number"));
}

// The guessed layout with some of its columns replaced; a column set to undefined is left out.
function withColumns(layout: CsvLayout, change: Partial<CsvLayout["columns"]>): CsvLayout {
  const columns: Record<string, unknown> = { ...layout.columns, ...change };
  for (const key of Object.keys(columns)) if (columns[key] === undefined) delete columns[key];
  return { ...layout, columns: columns as CsvLayout["columns"] };
}

// The other layouts worth showing for this guess, each with one change.
function alternatives(
  guess: LayoutGuess & { layout: CsvLayout }, columns: AnalysedColumn[], guessed: BankTxn[], options?: ReaderOptions, labelsOnly = false, otherLayout?: CsvLayout,
): Candidate[] {
  const layout = guess.layout, c = layout.columns;
  const unsure = new Set(guess.unsure);
  const used = usedColumns(layout);
  const freeText = columns.filter((col) => col.kind === "text" && !used.has(col.index));
  const out: Candidate[] = [];
  const offer = (reason: ReadingReason, changed: CsvLayout, doubted: boolean) => out.push({ layout: changed, reason, doubted });

  const otherOrder = OTHER_DAY_ORDER[layout.dateFormat];
  if (otherOrder) offer("dateFormat", { ...layout, dateFormat: otherOrder }, unsure.has("dateFormat"));

  // Money out and in: only when the guess had nothing to go by (no header words, balance or minus signs), or only the
  // labels of "Debit Amount" and "Credit Amount", which a ledger seen from the bank's side uses the other way round.
  if (c.debit !== undefined && c.credit !== undefined && (unsure.has("amount") || labelsOnly)) {
    offer("debitCredit", withColumns(layout, { debit: c.credit, credit: c.debit }), true);
  }
  if (c.amount !== undefined && unsure.has("amount")) {
    for (const col of columns.filter((col) => col.kind === "amount" && !used.has(col.index))) {
      offer("amount", withColumns(layout, { amount: col.index }), true);
    }
  }
  // An amount column the guess left out, filled exactly where the guessed one is empty ("Betrag Soll", "Betrag
  // Haben"): the two are money out and money in. The one with minus signs is money out; else the left one, as German
  // exports put Soll before Haben.
  if (c.amount !== undefined && c.sign === undefined) {
    const amounts = (j: number) => columns[j].values.map((v) => options ? readMonetaryCell(v, layout.numberFormat).amount : parseAmountStrict(v, layout.numberFormat));
    for (const col of columns.filter((col) => col.kind === "amount" && !used.has(col.index))) {
      if (!complementary(amounts(c.amount), amounts(col.index))) continue;
      const [left, right] = [c.amount, col.index].sort((a, b) => a - b);
      const minus = (j: number) => amounts(j).filter((v) => v !== null && !/^-?0\.0+$/.test(v)).every((v) => v!.startsWith("-"));
      const [debit, credit] = minus(right) && !minus(left) ? [right, left] : [left, right];
      const pair = { amount: undefined, debit, credit };
      offer("debitCredit", withColumns(layout, pair), true);
      offer("debitCredit", withColumns(layout, { ...pair, debit: credit, credit: debit }), true);
    }
  }

  if (c.amount !== undefined && c.sign === undefined) {
    // A column of marks the reader understands, with money out and money in both in it.
    for (const col of columns.filter((col) => col.index !== c.date && col.index !== c.amount)) {
      if (hasBothMarks(col.values, englishReader(options))) offer("sign", withColumns(layout, { sign: col.index }), unsure.has("sign"));
    }
    // A balance that moves by the amounts proves their direction; without one, the amounts may be the other way round.
    const marked = englishReader(options) && (columns.some((col) => col.kind === "sign") || out.some((x) => x.reason === "sign"));
    if (!marked && (options || !balanceFitsDirection(layout, guessed, guessed.map((t) => ({ amount: t.balance ?? null }))))) {
      offer("invertSign", { ...layout, invertSign: true }, unsure.has("sign"));
    }
  }

  const party = c.counterparty, text = c.text;
  const unsureText = unsure.has("text") || unsure.has("counterparty");
  if (party?.length && text?.length) offer("counterpartyText", withColumns(layout, { counterparty: text, text: party }), unsureText);
  else if (text?.length) {
    // No column for the other party: the text column may be it, with another text column as the text; or another
    // text column (the longest) may be the other party.
    const longest = [...freeText].sort((a, b) => average(b) - average(a))[0];
    offer("counterpartyText", withColumns(layout, { counterparty: text, text: longest ? [longest.index] : undefined }), unsureText);
    if (longest) offer("counterparty", withColumns(layout, { counterparty: [longest.index] }), unsureText);
  } else if (party?.length) offer("counterpartyText", withColumns(layout, { counterparty: undefined, text: party }), unsureText);

  if (c.valueDate !== undefined) offer("valueDate", withColumns(layout, { date: c.valueDate, valueDate: c.date }), unsure.has("date"));

  if (otherLayout) offer("numberFormat", otherLayout, true);

  const rank = (x: Candidate) => (x.doubted ? 0 : ORDER.length) + ORDER.indexOf(x.reason);
  return out.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map(({ x }) => x);
}

function balanceFitsDirection(layout: CsvLayout, payments: BankTxn[], balances: InferenceBalance[]): boolean {
  return layout.columns.balance !== undefined && balanceFits(payments.map((t) => t.amount), balances) >= 0.8;
}

const average = (col: AnalysedColumn) => col.values.reduce((n, v) => n + v.length, 0) / Math.max(col.values.length, 1);

// What the person sees of a payment: its day, the other party, the text and the amount.
const shown = (preview: BankTxn[]) => JSON.stringify(preview.map((t) => [t.bookingDate.slice(0, 10), t.counterparty ?? "", t.description, t.amount]));

type Evaluated = { layout: CsvLayout; reason: ReadingReason | null; file: BankFile; damagedAmounts?: number; currencyChoice?: boolean;
  changed?: ReadonlySet<BankTxn> }; // the payments with another amount in the other number format, where the file leaves it open

function offerReadings(candidates: Evaluated[], options?: ReaderOptions, inBookingOrder = false): FileReading[] {
  // A candidate that loses rows another reads cannot read the whole file. A damaged amount is no such row: the column is
  // right, and the reader counts the booking as unread. Nor, with reader options, is a damaged date that the value date
  // would stand in for: the reading by value date must not push the others out.
  const reads = ({ file, damagedAmounts = 0 }: Evaluated) => file.transactions.length + damagedAmounts;
  const most = Math.max(0, ...candidates.filter(({ reason }) => !options || reason !== "valueDate")
    .map(({ file }) => file.transactions.length));
  const offered: FileReading[] = [];
  const seen = new Set<string>();
  for (const [i, candidate] of candidates.entries()) {
    const { layout, reason, file, currencyChoice, changed } = candidate;
    // The other number format keeps a place among the readings: only its amounts show a wrong thousandfold.
    const places = MAX_READINGS - (candidates.slice(i + 1).some((later) => later.reason === "numberFormat") ? 1 : 0);
    if (!file.transactions.length || (!currencyChoice && reason !== "numberFormat" &&
      (reads(candidate) < most || offered.length >= places))) continue;
    const presentation = previewOf(file, inBookingOrder, changed);
    const key = options ? JSON.stringify([layout.columns.currency ?? null, layout.currencyByAmount, currencyChoice ? layout.columns.amount : null, file.transactions.map((t) =>
      [t.bookingDate, t.counterparty, t.description, t.amount, t.currency, t.currencyEvidence])]) : shown(presentation.preview);
    if (seen.has(key)) continue;
    seen.add(key);
    offered.push({ layout, reason, ...presentation });
  }
  return offered;
}

function readingsWithoutOptions(text: string, savedLayouts: readonly CsvLayout[]): FileReading[] {
  const clean = text.replace(/^\uFEFF/, "");
  const detected = detectBankFile(clean, savedLayouts);
  if (detected.format !== "csv") return [];
  if (detected.layout) {
    if (!detected.dateAmbiguous) return [];
    const rows = checkedCsvRows(clean, detected.separator);
    const first = dateConfirmation(rows, detected.headerRow, detected.layout).layout!;
    return [first, { ...first, dateFormat: OTHER_DAY_ORDER[first.dateFormat]! }].map((layout, i) => ({
      layout, reason: i === 0 ? null : "dateFormat",
      preview: readTable(rows, detected.headerRow, layout).transactions.slice(0, PREVIEW_PAYMENTS),
    }));
  }
  const { guess, columns, rows, payments } = analyseCsv(clean);
  if (!guess.layout) return [];
  const candidates: Evaluated[] = [{ layout: guess.layout, reason: null, file: { format: "csv", transactions: payments } }];
  for (const { layout, reason } of alternatives({ ...guess, layout: guess.layout }, columns, payments)) {
    const start = findTable(rows, layout);
    if (start === null) continue;
    try { candidates.push({ layout, reason, file: readTable(rows, start, layout) }); }
    catch (error) { if (!(error instanceof BankFileError)) throw error; }
  }
  return offerReadings(candidates);
}

function readingsWithOptions(
  text: string, savedLayouts: readonly CsvLayout[], options: ReaderOptions, inBookingOrder = false,
): FileReading[] {
  const { detected, table, bindings: profileBindings } = locateBankTable(text, savedLayouts, options);
  if (detected.format !== "csv" || !table) return [];
  const { rows } = table;
  const evaluated = new Map<string, CompletedReading | undefined>();
  const read = (layout: CsvLayout, map: CurrencyMap) => {
    const key = JSON.stringify(layout);
    if (!evaluated.has(key)) {
      const start = findTable(rows, layout, options);
      let reading: CompletedReading | undefined;
      if (start !== null) {
        try { reading = readCandidate(() => readTableEvidence(rows, start, layout, options, map), options); }
        catch (error) { if (!(error instanceof BankFileError)) throw error; }
      }
      evaluated.set(key, reading);
    }
    return evaluated.get(key);
  };
  const start = detected.headerRow;
  // The columns the first reading takes its amounts from: what they contradict is on offer with it. A reading with another
  // amount column is asked about when it is chosen.
  let offered: string | undefined, formatOpen = false;
  const amountColumns = ({ amount, debit, credit }: CsvLayout["columns"]) => [amount, debit, credit].sort().join();
  const bind = (layout: CsvLayout, confirmed = false) => layoutCurrencyMap(rows, start, layout, options, confirmed);
  const make = (layout: CsvLayout, reason: ReadingReason | null, map: CurrencyMap) =>
    currencyCandidates(layout, map).flatMap((candidate, i): Evaluated[] => {
      const reading = read(candidate.layout, candidate.map);
      if (!reading) return [];
      if (reason === "invertSign") {
        const original = read({ ...candidate.layout, invertSign: false }, candidate.map);
        if (original && balanceFitsDirection(candidate.layout, original.file.transactions, original.balancesForInference())) return [];
      }
      return [{ layout: offered === amountColumns(candidate.layout.columns) ? offeredLayout(candidate.layout, reading) : candidate.layout, reason: i > 0 && reason === null ? "currency" : reason,
        file: reading.file, damagedAmounts: reading.damagedAmounts, currencyChoice: map.unsure,
        ...(formatOpen && (reason === null || reason === "numberFormat") ? { changed: reading.numbers.changed } : {}) }];
    });

  if (detected.layout) {
    const map = profileBindings ?? bind(detected.layout, !detected.profile);
    const layout = detected.profile && detected.layout.profile === "volksbank" && start === 0
      ? { ...detected.layout, idStyle: "vrbank" as const } : detected.layout;
    const otherDate = detected.dateAmbiguous && OTHER_DAY_ORDER[layout.dateFormat];
    const candidates = currencyCandidates(layout, map).flatMap((candidate, i): Evaluated[] => {
      try {
        const { asks, readings } = readInFormats(candidate.layout, (at) => readTableEvidence(rows, start, at, options, candidate.map), options);
        formatOpen ||= asks;
        return readings.map((read, n) => {
          const reading = read.reading();
          return { layout: offeredLayout(read.layout, reading), reason: n > 0 ? "numberFormat" : i > 0 ? "currency" : null, file: reading.file,
            damagedAmounts: reading.damagedAmounts, currencyChoice: map.unsure, ...(asks ? { changed: reading.numbers.changed } : {}) };
        });
      } catch (error) { if (!(error instanceof BankFileError)) throw error; return []; }
    });
    if (!map.unsure && !detected.dateAmbiguous && !formatOpen) return [];
    if (otherDate) candidates.push(...make({ ...inNumberFormat(layout, candidates[0]?.layout.numberFormat ?? layout.numberFormat), dateFormat: otherDate }, "dateFormat", map));
    return offerReadings(candidates, options, inBookingOrder);
  }

  const { guess, columns, payments, reading, bindings, unbound, labelsOnly, otherLayout, readWith } = analyseCsvTable(table, options);
  if (!guess.layout || !reading || !bindings || !unbound) return [];
  const primary = guess.layout;
  formatOpen = otherLayout !== undefined;
  offered = amountColumns(primary.columns);
  evaluated.set(JSON.stringify(readWith), reading);
  const primaryReadings = make(unbound, null, bindings);
  const amountChanges = columns.filter((col) => col.kind === "amount" && !usedColumns(primary).has(col.index))
    .map((col) => withColumns(unbound, { amount: col.index, debit: undefined, credit: undefined }))
    .flatMap((layout) => {
      const bound = bind(layout);
      return bound.scopedColumns.has(layout.columns.amount!) ? make(layout, "amount", bound) : [];
    });
  const extra = alternatives({ ...guess, layout: unbound }, columns, payments, options, labelsOnly, otherLayout)
    .flatMap(({ layout, reason }) => make(layout, reason, bind(layout)));
  const others = [...amountChanges, ...extra];
  if (englishReader(options)) {
    // A positive purchase may sit beside a negative refund. Keep reversal reachable even then.
    const rank = ({ reason }: Evaluated) => {
      if (reason === "dateFormat" && guess.unsure.includes("dateFormat")) return 0;
      if (reason === "numberFormat") return 1;
      if (reason === "invertSign") return 2;
      return 3;
    };
    others.sort((a, b) => rank(a) - rank(b));
  }
  return offerReadings([...primaryReadings, ...others], options, inBookingOrder);
}

// A known layout already reads the file unless its date order or currency binding needs confirmation.
export function readingsOfUnknownText(text: string, savedLayouts: readonly CsvLayout[] = [], options?: ReaderOptions): FileReading[] {
  const checked = readerOptions(options);
  return checked ? readingsWithOptions(text, savedLayouts, checked) : readingsWithoutOptions(text, savedLayouts);
}

// The readings of an unknown bank CSV from its bytes (see readingsOfUnknownText). Call it after readBankFile came back
// with `needsLayout`; save the layout the person confirms (with a name) and read the file again with it.
export function readingsOfUnknownFile(
  bytes: ArrayLike<number>, savedLayouts: readonly CsvLayout[] = [], options?: ReaderOptions,
): FileReading[] {
  const checked = readerOptions(options);
  let input: ReturnType<typeof bankTableInput>;
  try { input = bankTableInput(bytes, savedLayouts, checked); }
  catch (error) {
    // Readings are optional suggestions. The import reports any container error through readBankFile.
    if (error instanceof BankFileError) return [];
    throw error;
  }
  return checked ? readingsWithOptions(input.text, savedLayouts, checked, input.inBookingOrder)
    : readingsWithoutOptions(input.text, savedLayouts);
}
