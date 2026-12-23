import { hasTwoDecimals, hasWholeCurrencyUnits } from "../currencies.js";
import { amountInCurrency, otherFormat, provenFormat, readMonetaryCell, thousandsFormat, type NumberFormat } from "./values.js";
import { settle, type Evidence, type ReaderOptions } from "./currency.js";
import { inferenceBalance, type InferenceBalance } from "./resolve-row.js";
import { BankFileError } from "./errors.js";
import { paypalRowReport } from "./paypal-rows.js";
import type { BankFile, BankTxn, CsvLayout } from "./types.js";

export const PREVIEW_PAYMENTS = 5;

export function bookingOrder(payments: readonly BankTxn[]): BankTxn[] {
  return [...payments].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate));
}

export type CompletedReading = {
  file: BankFile;
  numbers: ShownNumbers;
  damagedAmounts: number; // bookings left out for an amount that is written and can't be read
  balancesForInference: () => InferenceBalance[];
};

/**
 * What the payments' own amount cells show about the file's number format; no other cell has a say. A cell that reads in one
 * format only proves it. "2,100" speaks for the format in which it is 2100, except in a currency with three decimals.
 */
export type ShownNumbers = {
  /** The format that is proven while no payment speaks for the other one. */
  settled?: NumberFormat;
  /**
   * Without it, the format to read first: the one with thousands, or with decimals where only a three-decimal currency is
   * open. Where the payments contradict each other or read alike in both, the one that most of them prove, if any.
   */
  first?: NumberFormat;
  /** The payments with another amount in the other format. */
  changed: ReadonlySet<BankTxn>;
  /** Whether a payment is written as in the other format than this one. */
  contradicts: (format: NumberFormat) => boolean;
};

function shownNumbers(cells: NonNullable<Evidence["amountCells"]>, paymentAt: ReadonlyMap<number | undefined, BankTxn>): ShownNumbers {
  const tally = () => ({ de: 0, en: 0 });
  const proven = tally(), whole = tally(), thousands = tally(), decimals = tally();
  const lead = ({ de, en }: { de: number; en: number }): NumberFormat | undefined => de === en ? undefined : de > en ? "de" : "en";
  const changed = new Set<BankTxn>();
  for (const { row, value } of cells) {
    const proof = provenFormat(value), group = thousandsFormat(value);
    const payment = paymentAt.get(row), code = payment?.currency ?? "EUR";
    if (proof) {
      proven[proof]++;
      // "0,500" proves the decimal comma, and still reads as 500 with a decimal point.
      if (payment && !hasWholeCurrencyUnits(code) && readMonetaryCell(value, otherFormat(proof)).amount !== null) changed.add(payment);
      continue;
    }
    if (!group) continue;
    if (hasWholeCurrencyUnits(code)) { whole[group]++; continue; } // the same amount in both formats
    if (hasTwoDecimals(code)) thousands[group]++;
    else decimals[otherFormat(group)]++;
    if (payment) changed.add(payment);
  }
  const shows = (format: NumberFormat) => proven[format] + thousands[format] + whole[format] > 0;
  const settled = (["de", "en"] as const).find((format) => proven[format] > 0 && !shows(otherFormat(format)));
  const contradictory = shows("de") && shows("en");
  return { settled, first: contradictory || !changed.size ? lead(proven) : lead(thousands) ?? lead(decimals) ?? lead(proven), changed,
    // Whole numbers read alike in both formats, so alone they contradict none.
    contradicts: (format) => proven[otherFormat(format)] > 0 || (changed.size > 0 && shows(otherFormat(format))) };
}

// The layout in this number format. The booking ids keep the format they had, and where that is another one the layout says
// that its format is settled (a shared layout keeps only a settled one).
export function inNumberFormat(layout: CsvLayout, numberFormat: NumberFormat): CsvLayout {
  const { idNumberFormat: _, commaGrouping: __, ...rest } = layout;
  const idNumberFormat = layout.idNumberFormat ?? layout.numberFormat;
  return { ...rest, numberFormat, ...(numberFormat === idNumberFormat ? {} : { idNumberFormat, commaGrouping: "format" }) };
}

// The layout as it is offered to the person: once confirmed, payments that only speak against its format ask no second time.
export const offeredLayout = (layout: CsvLayout, { numbers }: CompletedReading): CsvLayout =>
  numbers.contradicts(layout.numberFormat) ? { ...layout, commaGrouping: "currency" } : layout;

/** `reading` settles the payments' currencies, `evidence` is what a ZIP adds up. */
export type FormatReading = { layout: CsvLayout; evidence: Evidence; reading: () => CompletedReading };

/**
 * The file read with a saved or known layout. Where a payment contradicts the layout's number format, `asks` is true and the
 * readings are those in both formats, as far as they can be read, in the order to offer them.
 */
export function readInFormats(layout: CsvLayout, read: (layout: CsvLayout) => Evidence, options: ReaderOptions): { asks: boolean; readings: FormatReading[] } {
  const inFormat = (candidate: CsvLayout): FormatReading => {
    const evidence = read(candidate);
    let reading: CompletedReading | undefined;
    return { layout: candidate, evidence, reading: () => reading ??= readCandidate(() => evidence, options) };
  };
  const other = otherFormat(layout.numberFormat);
  const inOther = () => {
    try { const found = inFormat(inNumberFormat(layout, other)); found.reading(); return found; }
    catch (error) { if (!(error instanceof BankFileError)) throw error; }
  };
  let own: FormatReading;
  try { own = inFormat(layout); }
  catch (error) {
    // Too few amounts read in the layout's format: ask when the payments prove the other one.
    const found = error instanceof BankFileError ? inOther() : undefined;
    if (found?.reading().numbers.settled !== other) throw error;
    return { asks: true, readings: [found] };
  }
  // The other format shows in a payment at all. Only then is the reading completed here.
  const shown = own.evidence.amountCells?.some(({ value }) => (provenFormat(value) ?? thousandsFormat(value)) === other);
  const asks = shown && (layout.commaGrouping === "currency" ? own.reading().numbers.settled === other
    : own.reading().numbers.contradicts(layout.numberFormat));
  if (!asks) return { asks: false, readings: [own] };
  const found = inOther();
  const readings = !found ? [own] : own.reading().numbers.first === other ? [found, own] : [own, found];
  return { asks: true, readings };
}

// Read the complete candidate before using its payments, including when a container has combined its members.
export function readCandidate(read: () => Evidence, options: ReaderOptions): CompletedReading {
  const evidence = read();
  const settled = settle(evidence, options);
  const paypalRows = evidence.unplaced && paypalRowReport(settled, evidence.unplaced);
  const file = paypalRows ? { ...settled, paypalRows } : settled;
  const byId = new Map(file.transactions.map((row) => [row.externalId, row]));
  const paymentAt = new Map([...(evidence.sourceRows ?? [])].flatMap(([row, source]) => {
    const payment = byId.get(row.externalId);
    return payment ? [[source, payment] as const] : [];
  }));
  // A balance can inform the sign of a proposed booking even if its final currency removes the balance.
  return { file, numbers: shownNumbers(evidence.amountCells ?? [], paymentAt), damagedAmounts: evidence.damagedAmounts ?? 0, balancesForInference: () => evidence.file.transactions.map((row) =>
    inferenceBalance(amountInCurrency({ amount: row.balance ?? null, grouped: evidence.groupedAmounts?.get(row)?.balance },
      evidence.balanceCodes?.get(row) ?? evidence.stated.get(row)), evidence.stated.get(row), evidence.balanceCodes?.get(row))) };
}

// A currency refusal is specific to its binding. Other bindings of the same layout can still read the file.
export function firstReadableBinding<T extends { layout: CsvLayout }, R>(layouts: readonly T[], read: (candidate: T) => R): T & { reading: R } {
  let firstRefusal: BankFileError | undefined;
  for (const candidate of layouts) {
    try { return { ...candidate, reading: read(candidate) }; }
    catch (error) {
      if (!(error instanceof BankFileError) || !error.details || layouts.length < 2) throw error;
      firstRefusal ??= error;
    }
  }
  if (firstRefusal) throw firstRefusal;
  throw new Error("A reading needs a layout.");
}

// The payments the person sees first. The first of the `changed` ones, whose amounts the other number format reads
// differently, leads, so that the two readings can be told apart.
export function previewOf(file: BankFile, inBookingOrder = false, changed?: ReadonlySet<BankTxn>) {
  let transactions = inBookingOrder ? bookingOrder(file.transactions) : file.transactions;
  const lead = transactions.find((txn) => changed?.has(txn));
  if (lead) transactions = [lead, ...transactions.filter((txn) => txn !== lead)];
  return { preview: transactions.slice(0, PREVIEW_PAYMENTS),
    ...(file.currencyCheck ? { currencyCheck: file.currencyCheck } : {}) };
}
