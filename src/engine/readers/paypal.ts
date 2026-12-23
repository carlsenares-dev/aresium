// Preserve PayPal’s transaction codes and derive a counterparty from payment details.
import { COLS, readPaypalRows } from "./compat/paypal-csv.js";
import type { ParsedFile } from "./compat/types.js";
import { pick, type SlashOrder } from "./compat/util.js";
import type { DateOrder } from "./currency.js";
import { hasTwoDecimals, hasWholeCurrencyUnits } from "../currencies.js";
import { BankFileError, type RefusalDetails } from "./errors.js";
import type { BankFile } from "./types.js";
import { decodeCurrencyCell, otherFormat, parseAmountStrict, provenFormat, thousandsFormat, type NumberFormat } from "./values.js";

// The amount cell as PayPal wrote it: Net, else Gross.
const amountCell = (raw: Record<string, string>) => pick(raw, COLS.net) ?? pick(raw, COLS.gross) ?? "";
const headerOf = (raw: Record<string, string>, names: string[]) => names.find((name) => raw[name] !== undefined);
const amountColumn = (raw: Record<string, string>) =>
  [...COLS.net, ...COLS.gross].find((name) => pick(raw, [name]) !== undefined) ?? headerOf(raw, [...COLS.net, ...COLS.gross]);

const formatOfHeader = (rows: Record<string, string>[]): NumberFormat => {
  const headers = Object.keys(rows[0] ?? {});
  return headers.includes("Netto") || headers.includes("Brutto") ? "de" : "en";
};

// The export's number format without reader options: German headers write 1.234,56, others 1,234.56. A file whose every
// amount reads only in the other format (an English export with decimal commas) is read in that one.
function numberFormatOf(rows: Record<string, string>[]): NumberFormat {
  const stated = formatOfHeader(rows), other = otherFormat(stated);
  const reads = (raw: Record<string, string>, format: NumberFormat) => parseAmountStrict(amountCell(raw), format) !== null;
  return !rows.every((raw) => reads(raw, stated)) && rows.every((raw) => reads(raw, other)) ? other : stated;
}

// With reader options the payments' own amount cells settle it, and no other row or cell: "-12,50" proves its format, and in
// "-1,234" the mark separates thousands, since PayPal's currencies have two decimals or none. The headers decide only where
// every payment reads alike in both. `open`: a payment that contradicts an earlier one, or a number with one group that may
// have three decimals (its currency has them, or can't be read) while no payment proves a format.
function settledFormat(rows: Record<string, string>[]): { format: NumberFormat; open?: number } {
  let shown: NumberFormat | undefined, proven = false, unsettled: number | undefined;
  for (const [i, raw] of rows.entries()) {
    const proof = provenFormat(amountCell(raw)), group = thousandsFormat(amountCell(raw));
    const currency = decodeCurrencyCell(pick(raw, COLS.currency));
    const threeDecimals = currency.kind !== "valid" || !(hasTwoDecimals(currency.code) || hasWholeCurrencyUnits(currency.code));
    if (group && !proof && threeDecimals) { unsettled ??= i; continue; }
    const shows = proof ?? group;
    if (shows && shown && shows !== shown) return { format: shown, open: i };
    shown ??= shows;
    proven ||= proof !== undefined;
  }
  return { format: shown ?? formatOfHeader(rows), ...(proven || unsettled === undefined ? {} : { open: unsettled }) };
}

const SLASH_ORDERS = { dmy: "day-first", mdy: "month-first" } as const satisfies Record<DateOrder, SlashOrder>;

/** `withoutId`: the rows left out for want of a transaction code. */
export type PaypalFile = { file: ParsedFile; withoutId: Record<string, string>[] } & Pick<BankFile, "dateOrder" | "dateOrderFrom">;

/** With reader options. `answer`: the person's, for dates that read both ways. `lines`: each row's place among the table's rows. */
export type PaypalOptions = { answer?: DateOrder; lines: readonly number[] };

/**
 * PayPal's file with real dates and amounts, or a refusal, which names the row with reader options. Those also leave
 * out holds and their release under PayPal's English names (./compat/paypal-csv.ts).
 */
export function readPaypalCsv(text: string, options?: PaypalOptions): PaypalFile {
  const answer = options?.answer;
  const { file, positions, withoutId, dates } = readPaypalRows(text, options && { answer: answer && SLASH_ORDERS[answer] });
  const raws = file.transactions.map((t) => t.raw as Record<string, string>);
  const { format, open } = options ? settledFormat(raws) : { format: numberFormatOf(raws), open: undefined };
  const refuse = (reason: RefusalDetails["reason"], column: string | undefined, position: number): never => {
    throw new BankFileError("unknown", "A PayPal row's date or amount could not be read. Download the file again.",
      options && { reason, ...(column === undefined ? {} : { column }), row: options.lines[position] });
  };
  const transactions = file.transactions.map((read, i) => {
    const raw = read.raw as Record<string, string>;
    // A row's date and amount must be real: an empty, blank or misgrouped amount or a damaged date refuses the file
    // rather than guessing a day or a sum. The amount is read from its cell, never from an earlier guess.
    if (Number.isNaN(read.bookingDate.getTime())) return refuse("paypalDate", headerOf(raw, COLS.date), dates.conflict ?? positions[i]);
    const amount = parseAmountStrict(amountCell(raw), format);
    if (amount === null || i === open) return refuse("paypalAmount", amountColumn(raw), positions[i]);
    const payment = { ...read, amount };
    if (pick(raw, ["Name"])) return payment;
    // No Name means PayPal's own entry: the sender email can be the person's own address.
    return { ...payment, counterparty: null, description: pick(raw, ["Type", "Typ", "Beschreibung"]) ?? payment.description };
  });
  return {
    file: { ...file, transactions },
    withoutId,
    // Dates with the year first have no order to tell.
    ...(dates.from ? { dateOrder: dates.order === "day-first" ? "dmy" as const : "mdy" as const, dateOrderFrom: dates.from } : {}),
  };
}

export const parsePaypalCsv = (text: string): ParsedFile => readPaypalCsv(text).file;
