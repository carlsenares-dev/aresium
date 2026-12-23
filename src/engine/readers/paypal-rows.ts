// PayPal rows the reader can't place: without a transaction code (left out), not completed, or of a type that no list of
// the engine knows. They are only reported; what is read and what counts stays the same.
import { isPaypalBankFunding, isPaypalBankWithdrawal, isPaypalConversion } from "../paypal.js";
import { pick } from "./compat/util.js";
import { displayName } from "./finish.js";
import type { BankFile, BankTxn } from "./types.js";
import { addAmounts } from "./values.js";

/** What a PayPal file's reader says about such rows; a blank status or type is "". */
export type PaypalRowReport = {
  withoutId: number;
  notCompleted: { status: string; count: number }[];
  /** Counted as payments all the same. `total`: their amounts added up, as `BankTxn.amount`. */
  unknownTypes: { type: string; currency: string; count: number; total: string }[];
};

// Types that are payments or refunds, so that a payment counts under them. This list only keeps a type out of the report:
// a payment type missing here is reported and counts all the same. Holds, releases, sweeps, bonuses and fees are left out.
//   Labels of the CSV download: hledger's PayPal rules (examples/csv/other/paypal-2018.csv.rules), AxCrypt-Net
//   (PayPalTransactionCsvConverterExtensions.cs), kesh (kesh-import/src/paypal_api.rs), and the made-up files in fixtures/.
//   PayPal's names of its transaction event codes: https://developer.paypal.com/docs/transaction-search/transaction-event-codes/
const PAYMENT_TYPES = new Set([
  "express checkout payment", "general payment", "mass payment", "mobile payment", "preapproved payment bill user payment",
  "subscription payment", "website payment", "donation payment", "payment refund", "payment reversal",
  "allgemeine zahlung", "paypal express-zahlung", "rückzahlung",
  // T0003–T0019 and T0023, payments
  "preapproved payment from a user for a recurring bill", "ebay auction payment", "credit card payment", "standard web checkout payment",
  "postage payment", "gift certificate payment (purchase)", "third-party auction payment", "virtual terminal payment",
  "rebate payment or cash back with a payment", "third-party payout", "chained payment or refund", "pos payment",
  "generic instrument funded payment", "business payment",
  // T0500, T0501 and T1000, purchases with PayPal's card and paid bills
  "general paypal debit card transaction", "virtual paypal debit card transaction", "billpay transaction",
  // T1102, T1113–T1115 and T1120, refunds and reversals of payments
  "reversal of debit card transaction", "non-reference credit payment", "mass payment reversal", "mass payment refund",
  "payment refund referenced to an authorization transaction",
]);
const COMPLETED = new Set(["completed", "abgeschlossen"]);
const TYPE_COLUMNS = ["Type", "Typ", "Beschreibung", "Description"];

type Raw = Record<string, string>;
const plain = (text: string) => displayName(text).replace(/\s+/g, " ").toLowerCase();
// A row's cell in the first of these columns the file has; undefined when it has none of them.
const cellOf = (raw: Raw, columns: string[]) =>
  columns.some((name) => raw[name] !== undefined) ? displayName(pick(raw, columns) ?? "") : undefined;
const ownMove = (t: BankTxn) => isPaypalBankFunding(t) || isPaypalBankWithdrawal(t);

/** One file's rows for the report, still apart, so that a ZIP can count a row that two of its files hold once. */
export type UnplacedRows = { withoutId: readonly string[]; notCompleted: readonly { id: string; status: string }[] };

/** `withoutId`: the rows left out for want of a transaction code. */
export function unplacedRows(payments: readonly BankTxn[], withoutId: readonly Raw[]): UnplacedRows {
  return {
    withoutId: withoutId.map((raw) => JSON.stringify(raw)),
    notCompleted: payments.flatMap((t) => {
      const status = cellOf(t.raw as Raw, ["Status"]);
      // PayPal's own deposits often stay "Pending" after they are done, and neither they nor withdrawals count in a total.
      return status === undefined || COMPLETED.has(plain(status)) || ownMove(t) ? [] : [{ id: t.externalId, status }];
    }),
  };
}

/**
 * The rows of a ZIP's files together, a row in several of them once: by its transaction code, and without one by its cells
 * (equal rows of one file stay as many as they are). A payment pending in any of the files counts as pending.
 */
export function unplacedInArchive(files: readonly UnplacedRows[]): UnplacedRows {
  const withoutId = new Map<string, number>(), notCompleted = new Map<string, { id: string; status: string }>();
  for (const file of files) {
    const own = new Map<string, number>();
    for (const row of file.withoutId) own.set(row, (own.get(row) ?? 0) + 1);
    for (const [row, count] of own) withoutId.set(row, Math.max(withoutId.get(row) ?? 0, count));
    for (const row of file.notCompleted) if (!notCompleted.has(row.id)) notCompleted.set(row.id, row);
  }
  return { withoutId: [...withoutId].flatMap(([row, count]) => Array<string>(count).fill(row)), notCompleted: [...notCompleted.values()] };
}

/** The report of a complete file, whose payments have their final currency; undefined when there is nothing to report. */
export function paypalRowReport(file: BankFile, { withoutId, notCompleted }: UnplacedRows): PaypalRowReport | undefined {
  const statuses = new Map<string, number>();
  for (const { status } of notCompleted) statuses.set(status, (statuses.get(status) ?? 0) + 1);
  const types = new Map<string, PaypalRowReport["unknownTypes"][number]>();
  for (const t of file.transactions) {
    const type = cellOf(t.raw as Raw, TYPE_COLUMNS);
    if (type === undefined || PAYMENT_TYPES.has(plain(type)) || ownMove(t) || isPaypalConversion(t)) continue;
    const key = JSON.stringify([type, t.currency]), seen = types.get(key);
    types.set(key, seen ? { ...seen, count: seen.count + 1, total: addAmounts(seen.total, t.amount) } : { type, currency: t.currency, count: 1, total: t.amount });
  }
  if (!withoutId.length && !statuses.size && !types.size) return undefined;
  return { withoutId: withoutId.length, notCompleted: [...statuses].map(([status, count]) => ({ status, count })), unknownTypes: [...types.values()] };
}
