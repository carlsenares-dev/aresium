import { hasWholeCurrencyUnits } from "../currencies.js";
import { amountInCurrency } from "./values.js";
import { settle, type Evidence, type ReaderOptions } from "./currency.js";
import { inferenceBalance, type InferenceBalance } from "./resolve-row.js";
import { BankFileError } from "./errors.js";
import type { BankFile, BankTxn, CsvLayout } from "./types.js";

export const PREVIEW_PAYMENTS = 5;

export function bookingOrder(payments: readonly BankTxn[]): BankTxn[] {
  return [...payments].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate));
}

export type CompletedReading = { file: BankFile; numberAmbiguous: boolean; balancesForInference: () => InferenceBalance[] };

// Read the complete candidate before using its payments, including when a container has combined its members.
export function readCandidate(read: () => Evidence, options: ReaderOptions): CompletedReading {
  const evidence = read();
  const file = settle(evidence, options);
  const final = new Map(file.transactions.map((row) => [row.externalId, row.currency]));
  const codes = [...final.values()];
  const mixedUnits = codes.some(hasWholeCurrencyUnits) && codes.some((code) => !hasWholeCurrencyUnits(code));
  const groups = [...(evidence.commaGroups ?? [])].flatMap((row) => final.get(row.externalId) ?? []);
  const numberAmbiguous = (mixedUnits && groups.length > 0) || Boolean(evidence.decimalComma && groups.some(hasWholeCurrencyUnits));
  // A balance can inform the sign of a proposed booking even if its final currency removes the balance.
  return { file, numberAmbiguous, balancesForInference: () => evidence.file.transactions.map((row) =>
    inferenceBalance(amountInCurrency({ amount: row.balance ?? null, commaGrouped: evidence.groupedAmounts?.get(row)?.balance },
      evidence.balanceCodes?.get(row) ?? evidence.stated.get(row)), evidence.stated.get(row), evidence.balanceCodes?.get(row))) };
}

// A currency refusal is specific to its binding. Other bindings of the same layout can still read the file.
export function firstReadableBinding<T extends { layout: CsvLayout }>(layouts: readonly T[], read: (candidate: T) => CompletedReading) {
  let firstRefusal: BankFileError | undefined;
  for (const candidate of layouts) {
    try { return { layout: candidate.layout, reading: read(candidate) }; }
    catch (error) {
      if (!(error instanceof BankFileError) || !error.details || layouts.length < 2) throw error;
      firstRefusal ??= error;
    }
  }
  if (firstRefusal) throw firstRefusal;
  throw new Error("A reading needs a layout.");
}

export function previewOf(file: BankFile, inBookingOrder = false) {
  const transactions = inBookingOrder ? bookingOrder(file.transactions) : file.transactions;
  return { preview: transactions.slice(0, PREVIEW_PAYMENTS),
    ...(file.currencyCheck ? { currencyCheck: file.currencyCheck } : {}) };
}
