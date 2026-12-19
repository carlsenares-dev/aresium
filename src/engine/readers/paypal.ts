// Preserve PayPal’s transaction codes and derive a counterparty from payment details.
import { COLS, parsePaypalCsv as compatPaypal } from "./compat/paypal-csv.js";
import type { ParsedFile } from "./compat/types.js";
import { pick } from "./compat/util.js";
import { BankFileError } from "./errors.js";
import { parseAmountStrict, type NumberFormat } from "./values.js";

// The amount cell as PayPal wrote it: Net, else Gross.
const amountCell = (raw: Record<string, string>) => pick(raw, COLS.net) ?? pick(raw, COLS.gross) ?? "";

// The export's number format: German headers write 1.234,56, others 1,234.56. A file whose every amount reads only in
// the other format (an English export with decimal commas) is read in that one.
function numberFormatOf(rows: Record<string, string>[]): NumberFormat {
  const headers = Object.keys(rows[0] ?? {});
  const stated: NumberFormat = headers.includes("Netto") || headers.includes("Brutto") ? "de" : "en";
  const other: NumberFormat = stated === "de" ? "en" : "de";
  const readsIn = (format: NumberFormat) => rows.every((raw) => parseAmountStrict(amountCell(raw), format) !== null);
  return !readsIn(stated) && readsIn(other) ? other : stated;
}

export function parsePaypalCsv(text: string): ParsedFile {
  const file = compatPaypal(text);
  const format = numberFormatOf(file.transactions.map((t) => t.raw as Record<string, string>));
  return {
    ...file,
    transactions: file.transactions.map((read) => {
      const raw = read.raw as Record<string, string>;
      // A row's date and amount must be real: an empty, blank or misgrouped amount or a damaged date refuses the file
      // rather than guessing a day or a sum. The amount is read from its cell, never from an earlier guess.
      const amount = parseAmountStrict(amountCell(raw), format);
      if (Number.isNaN(read.bookingDate.getTime()) || amount === null) {
        throw new BankFileError("unknown", "A PayPal row's date or amount could not be read. Download the file again.");
      }
      const payment = { ...read, amount };
      if (pick(raw, ["Name"])) return payment;
      // No Name means PayPal's own entry: the sender email can be the person's own address.
      return { ...payment, counterparty: null, description: pick(raw, ["Type", "Typ", "Beschreibung"]) ?? payment.description };
    }),
  };
}
