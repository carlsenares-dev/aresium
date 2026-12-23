// What the bank-file readers return: plain JSON, so the iPhone app can take it straight from JavaScriptCore.
import type { NormalizedTxn } from "./compat/types.js";
import type { DateFormat, NumberFormat } from "./values.js";
import type { Separator } from "./csv.js";
import type { PaypalRowReport } from "./paypal-rows.js";
import type { CurrencyCheck, CurrencyEvidence, DateOrder } from "./currency.js";

// NormalizedTxn with its dates as ISO strings (midnight UTC for a date without a time).
export type BankTxn = Omit<NormalizedTxn, "bookingDate" | "valueDate"> & {
  bookingDate: string;
  valueDate?: string | null;
  // The other party's IBAN (checked, no spaces, upper case), where the file has one: a CSV's IBAN column, CAMT's
  // creditor or debtor account, MT940's ?31. Own transfers between the person's accounts are recognised by it.
  // Never part of the payment's id.
  counterpartyIban?: string;
  // The statement supplied both balances and its bookings reconcile to the closing.
  balanceChecked?: true;
  // With currency options (./currency.ts): whether the file states this payment's currency or the reader proposed it.
  currencyEvidence?: CurrencyEvidence;
};

export type BankFormat = "camt" | "mt940" | "paypal" | "csv";

// A CSV table's layout: which column holds what, and how to read it. Columns are counted from 0 in the header
// row. Plain JSON: the app saves a confirmed layout and passes it back with the next file of that bank, which is
// recognised by its header row.
export type CsvLayout = {
  version: 1;
  name?: string; // the bank's name, or what the person called it
  profile?: string; // the known profile this came from
  // A saved layout with this style hashes cell text. Without it the id uses normalized booking fields.
  idStyle?: "vrbank";
  separator: Separator;
  header: string[]; // the header row's cells, which find the table and recognise the next file; [] for a file
  // without a header row (Targobank), which is recognised by its width and a date in the date column
  columnCount?: number; // the rows' number of cells, for a file without a header row
  dateFormat: DateFormat;
  numberFormat: NumberFormat;
  // The format used for booking ids when currency evidence changes the amount reading.
  idNumberFormat?: NumberFormat;
  // How the format was settled. "format": apart from the booking ids, which keep `idNumberFormat`. "currency": the person
  // confirmed it although a payment is written as in the other format, and is asked again only when a file proves that one. "decimal": a comma is always
  // the decimal mark, in layouts saved before (a currency without decimals reads its groups as whole otherwise).
  commaGrouping?: "currency" | "format" | "decimal";
  columns: {
    date: number; // booking date
    valueDate?: number;
    amount?: number; // one signed amount column, or debit and credit
    debit?: number; // money out (its sign is ignored)
    credit?: number; // money in (its sign is ignored)
    sign?: number; // a marker column: S/H, Soll/Haben, D/C, Debit/Credit (needs `amount`)
    counterparty?: number[]; // the other party, whichever way the money went: the first of these cells that is filled
    payer?: number; // for banks with a payer and a payee column: the other party on money in
    payee?: number; // ... and on money out
    text?: number[]; // the payment text, joined with spaces
    kind?: number; // the booking type ("Lastschrift", "Card payment"), the text when there is none
    iban?: number; // the other party's IBAN
    accountIban?: number; // the account's own IBAN, in each row
    balance?: number; // balance after the booking
    currency?: number;
    reference?: number; // the bank's own unique id for the booking
    status?: number; // booked or pending
    fees?: number[]; // charges in their own column, taken off the amount (their sign is ignored)
    addAmounts?: number[]; // further signed amounts that belong to the payment (Trade Republic's fee and tax)
  };
  // Confirmed currency columns for individual amounts, balances or components.
  currencyByAmount?: Record<number, number>;
  // The payment currency column was selected from competing labels.
  currencyColumnConfirmed?: true;
  skipStatus?: string[]; // rows whose status contains one of these words are not booked yet (lower case)
  keepStatus?: string[]; // or: only rows whose status contains one of these words are booked
  invertSign?: boolean; // credit cards that show spending as positive amounts
  // One text cell holding labelled parts (comdirect: "Empfänger: … Kto/IBAN: … Buchungstext: …"): the
  // counterparty is the part after the first `counterparty` label found, the text the part after a `text` label
  // ("" for the part before the first label); every label in `labels` ends the part before it.
  labelledText?: { labels: string[]; counterparty: string[]; text: string[] };
  // When no column says (default EUR). With currency options it is no evidence: a suggestion for open payments.
  currency?: string;
};

export type ColumnKind = "date" | "amount" | "iban" | "sign" | "currency" | "text" | "number" | "empty";

// What the guesser saw in one column, for the app's "change a column" picker.
export type ColumnInfo = { index: number; header: string; kind: ColumnKind; samples: string[]; dateFormat?: DateFormat };

export type LayoutGuess = {
  layout: CsvLayout | null; // null when no date or amount column was found (see `missing`)
  confidence: number; // 0–1: how sure the guess is; the person confirms it either way
  unsure: string[]; // found only weakly: "date", "dateFormat", "numberFormat", "amount", "currency", "sign", "text", "counterparty"
  missing: string[]; // required and not found: "date", "amount"; the person picks them from `columns`
  separator: Separator; // with `header`, what the app needs to build a layout the person picked by hand
  // With reader options, only when `layout` is null: the number format a found layout would start from, for the one the
  // person builds by hand.
  numberFormat?: NumberFormat;
  header: string[];
  headerRow: number; // the header's line in the file, counted from 0
  columns: ColumnInfo[];
  preview: BankTxn[]; // the first rows read with the guessed layout
  currencyCheck?: CurrencyCheck; // the full reading with currency options
};

export type BankAccount = { iban?: string; name?: string; currency?: string };

export type StatementProblem = {
  reason: "skippedBooked" | "mismatch";
  // Each absent day leaves that end of the range open.
  firstDay?: string;
  lastDay?: string;
  // With currency options: the code the statement settles, else its payments' codes (sorted). The balances it
  // breaks are in these currencies.
  currencies?: string[];
};

/** A table that payments were read from. `header` is its heading row as the file writes it, not trimmed. */
export type BankTable = {
  header: string[];
  separator: Separator; // in an Excel file the one its sheets are read with, as in their layouts
  columns?: number; // the rows' number of cells, only for a table without headings (`header` is empty then)
};

export type BankFile = {
  format: BankFormat;
  bank?: { id: string; name: string }; // the known layout or bank, when recognised
  account?: BankAccount;
  transactions: BankTxn[];
  skipped?: number; // all skipped rows, including pending payments and notices
  skippedBookedCount?: number; // unreadable booked entries left out: CAMT, MT940, and CSV with reader options
  statementProblems?: StatementProblem[];
  layout?: CsvLayout; // the CSV layout used, for the app to save or show
  encoding?: string;
  needsLayout?: LayoutGuess; // an unknown CSV: confirm a layout, then read again with it
  currencyCheck?: CurrencyCheck; // with currency options, unless the file needs a layout
  // PayPal's file, with reader options: which way round its dates were read, and why: its own dates show it, the person
  // answered (ReaderOptions.answeredDateOrder), or neither: then the month came first and the person has to be asked.
  // Both are missing where every date has its year first.
  dateOrder?: DateOrder;
  dateOrderFrom?: "file" | "answer" | "default";
  // PayPal's file, with reader options: the rows it can't place, when there are any (./paypal-rows.ts).
  paypalRows?: PaypalRowReport;
  // With reader options: the CSV, Excel and PayPal tables the file was read from, equal ones once; in a ZIP in the order of
  // the members' names. Missing without any (CAMT, MT940) and while the file needs a layout.
  tables?: BankTable[];
};
