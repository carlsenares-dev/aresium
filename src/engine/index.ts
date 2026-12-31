// Payment inputs and results are JSON-friendly; setLocalPlaces also accepts a native byte buffer.
// The direct parsers return Date objects; these wrappers expose bookingDate/valueDate as UTC ISO strings.
import { parseVrBankCsv as vrBank } from "./readers/compat/vrbank-csv.js";
import { parseCamt as camt } from "./readers/compat/camt.js";
import { parsePaypalCsv as paypal } from "./readers/paypal.js";
import type { NormalizedTxn, ParsedFile } from "./readers/compat/types.js";
import { ImportFileError } from "./readers/compat/errors.js";
import { BankFileError } from "./readers/errors.js";
import { finishedFile, finishedPreview } from "./readers/finish.js";
import { detectBankFile, isPaypalShortLayout, readBankFile as readFile, readBankText as readText } from "./readers/read.js";
import { readCsv as readTable } from "./readers/table.js";
import { guessCsvLayout as guessLayout } from "./readers/guess.js";
import { readCamt as readCamtFile } from "./readers/camt.js";
import { readMt940 as readMt940File } from "./readers/mt940.js";
import { readingsOfUnknownFile as readings } from "./readers/readings.js";
import { readReceipt as receipt, finishedReceipt } from "./receipts/read.js";

export { buildDashboard } from "./dashboard.js";
export { DEFAULT_CATEGORIES, BUILT_IN_CATEGORIES, CATEGORY_LOOK, CUSTOM_CATEGORY_LOOK, categoryLook } from "./categories.js";
export type { Category, CategoryKind, CategoryLook } from "./categories.js";
export { merchantKey, cardMerchant } from "./sorting/merchant.js";
export { serviceOnlyKeys, shopIdentities } from "./sorting/shop-identity.js";
export type { SortingPayment } from "./sorting/merchant.js";
export { STARTER_RULES, starterCategory } from "./sorting/starter-rules.js";
export { sortPayments, learn } from "./sorting/sort.js";
export type { Learned, SortResult } from "./sorting/sort.js";
export { findLocalPlace, indexLocalPlaces, setLocalPlaces } from "./sorting/local-places.js";
export type { LocalPlacesData, LocalPlacesInput, LocalPlacesIndex, LocalPlaceMatch } from "./sorting/local-places.js";
export const version = "0.2.0";

// ---- Dashboard source and own transfers ----
export { buildDashboardSource, validatePaybackLinks } from "./source.js";
// The currencies a dashboard can count in (`homeCurrency`), each with its decimals; EUR when none is given.
export { HOME_CURRENCIES, DEFAULT_HOME_CURRENCY } from "./currencies.js";
export type { DashboardSourceInput, SourcePayment, SourceCategory, SourceReceipt } from "./source.js";
export type { PaymentLink, PaybackMarks, PaybackIgnored } from "./counting.js";
export { ownTransfers, OWN_TRANSFERS, paypalTopUps } from "./sorting/transfers.js";
export type { TransferPayment, OwnTransfer } from "./sorting/transfers.js";
export type { CardPurchase, PaypalCard } from "./paypal-card.js";
export type { PaypalPair } from "./paypal-pairs.js";

type EngineTxn = Omit<NormalizedTxn, "bookingDate" | "valueDate"> & {
  bookingDate: string;
  valueDate?: string | null;
};
type EngineFile = Omit<ParsedFile, "transactions"> & { transactions: EngineTxn[] };
function isoDates(file: ParsedFile): EngineFile {
  return {
    ...file,
    transactions: file.transactions.map(({ bookingDate, valueDate, ...txn }) => ({
      ...txn,
      bookingDate: bookingDate.toISOString(),
      ...(valueDate === undefined ? {} : { valueDate: valueDate?.toISOString() ?? null }),
    })),
  };
}
// The older readers refuse only with a BankFileError (docs/odd-input.md): missing columns are `headerMismatch`, a file
// that is no CAMT statement or no XML `camt`, and a table the CSV parser cannot read (a broken quote) `unknown`.
function refusingOnlyWithCodes(read: () => EngineFile, unreadable: "camt" | "unknown"): EngineFile {
  try {
    return read();
  } catch (error) {
    if (error instanceof BankFileError) throw error;
    if (error instanceof ImportFileError) {
      const code = error.key === "camtDocument" || error.key === "camtType" ? "camt" : error.key === "invalidFile" ? "unknown" : "headerMismatch";
      throw new BankFileError(code, error.message);
    }
    throw new BankFileError(unreadable, unreadable === "camt"
      ? "This XML file is not a CAMT bank statement (camt.052, .053 or .054)."
      : "This file could not be read. Download the file again.");
  }
}
export const parseVrBankCsv = (text: string): EngineFile => refusingOnlyWithCodes(() => finishedFile(isoDates(vrBank(text))), "unknown");
export const parseCamt = (text: string): EngineFile => refusingOnlyWithCodes(() => finishedFile(isoDates(camt(text))), "camt");
export const parsePaypalCsv = (text: string): EngineFile => refusingOnlyWithCodes(() => finishedFile(isoDates(paypal(text))), "unknown");

// ── Bank files: any bank's CSV, CAMT or MT940, read on the phone ──────────────────────────────
export { decodeBankFile } from "./readers/decode.js";
// Every reader's result passes finishedFile (./readers/finish.ts, docs/odd-input.md): an amount or date it cannot
// count is refused, and names are text a screen can show.
export { detectBankFile, isPaypalShortLayout };
export const readBankFile: typeof readFile = (...args) => finishedFile(readFile(...args));
export const readBankText: typeof readText = (...args) => finishedFile(readText(...args));
export type { Detection } from "./readers/read.js";
export const readCsv: typeof readTable = (...args) => finishedFile(readTable(...args));
export const guessCsvLayout: typeof guessLayout = (...args) => finishedPreview(guessLayout(...args));
export const readCamt: typeof readCamtFile = (...args) => finishedFile(readCamtFile(...args));
export const readMt940: typeof readMt940File = (...args) => finishedFile(readMt940File(...args));
export { AMOUNT_LIMIT, NAME_LIMIT } from "./readers/finish.js";
export { FIRST_YEAR, LAST_YEAR } from "./dates.js";
export { BANK_PROFILES } from "./readers/profiles.js";
export type { BankProfile } from "./readers/profiles.js";
export type { BankFile, BankTable, BankTxn, StatementProblem, CsvLayout, LayoutGuess, ColumnInfo } from "./readers/types.js";
export type { PaypalRowReport } from "./readers/paypal-rows.js";
// The readers' optional last argument: every payment says whether its file states its currency.
export type { RefusalDetails } from "./readers/errors.js";
export type { DateOrder, ReaderOptions, CurrencyCheck, CurrencyEvidence } from "./readers/currency.js";
// ── end of bank files ─────────────────────────────────────────────────────────────────────────────────────

// ── Unknown banks: readings to choose from, and a layout people can send us ──────────────────────
export const readingsOfUnknownFile: typeof readings = (...args) => readings(...args).map(finishedPreview);
export type { FileReading, ReadingReason } from "./readers/readings.js";
export { looksPersonal, shareableLayout } from "./readers/share.js";
export type { ShareableLayout, NotShareable } from "./readers/share.js";
// ── end of unknown banks ──────────────────────────────────────────────────────────────────────────────────

// ── Receipts: read a receipt, find its bank payment; buildDashboardSource counts them (`receipts`) ──
export const readReceipt: typeof receipt = (...args) => finishedReceipt(receipt(...args));
export type { ReceiptInput, ReceiptReading, Observation, Language } from "./receipts/read.js";
export { matchReceipt } from "./receipts/match.js";
export type { MatchReceipt, MatchPayment, ReceiptMatch, ReceiptCandidate, CandidateReason } from "./receipts/match.js";
export type { ReceiptMarks } from "./counting.js";
// Cash beyond the bank: `SourceReceipt` takes `direction`, `kind` and `paidFrom`; the dashboard's `cash`.
export type { CashView, CashMonth, CashMovement } from "./counting.js";
// ── end of receipts ───────────────────────────────────────────────────────────────────────────────────────

// Ledger totals and reconciliation from explicit inputs.
export { buildLedgerDashboard, emptyLedgerSettings } from "./ledger-dashboard.js";
export { fixedCostEntries, fixedCostList, monthlyAverage, nextFixedDay } from "./fixed-costs.js";
export type { FixedCostMark, FixedCostEntry, FixedCostList } from "./fixed-costs.js";
export { paybackChoices, planPaybacks, applyPlan } from "./payback-plan.js";
export { selectionSummary } from "./selection.js";
export { quickSortGroups } from "./quick-sort.js";

export type { Dashboard, DashboardSource, SourceTxn, Txn } from "./dashboard.js";
export type { Month } from "./counting.js";
export type { PhoneLedger, PhoneCoverage, ImportSpan, PhoneAccount, TypedBalance,
  BalanceObservation, BalanceBreak, SuspendedPayback } from "./phone-ledger.js";
export type { AccountsProjection, AccountsProjectionError, AccountsMonth, AccountsPoint, AccountBalanceRow, Reconciliation, TransferRow } from "./accounts.js";
