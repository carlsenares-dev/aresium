// Preserve PayPal’s transaction codes and derive a counterparty from payment details.
import { parsePaypalCsv as compatPaypal } from "./compat/paypal-csv.js";
import type { ParsedFile } from "./compat/types.js";
import { pick } from "./compat/util.js";
import { BankFileError } from "./errors.js";
import { parseAmountStrict } from "./values.js";

export function parsePaypalCsv(text: string): ParsedFile {
  const file = compatPaypal(text);
  return {
    ...file,
    transactions: file.transactions.map((read) => {
      // A row's date and amount must be real: a damaged row refuses the file rather than guessing a day or a sum.
      const amount = parseAmountStrict(read.amount, "en");
      if (Number.isNaN(read.bookingDate.getTime()) || amount === null) {
        throw new BankFileError("unknown", "A PayPal row's date or amount could not be read. Download the file again.");
      }
      const payment = { ...read, amount };
      const raw = payment.raw as Record<string, string>;
      if (pick(raw, ["Name"])) return payment;
      // No Name means PayPal's own entry: the sender email can be the person's own address.
      return { ...payment, counterparty: null, description: pick(raw, ["Type", "Typ", "Beschreibung"]) ?? payment.description };
    }),
  };
}
