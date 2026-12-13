// Preserve PayPal’s transaction codes and derive a counterparty from payment details.
import { parsePaypalCsv as compatPaypal } from "./compat/paypal-csv.js";
import type { ParsedFile } from "./compat/types.js";
import { pick } from "./compat/util.js";

export function parsePaypalCsv(text: string): ParsedFile {
  const file = compatPaypal(text);
  return {
    ...file,
    transactions: file.transactions.map((payment) => {
      const raw = payment.raw as Record<string, string>;
      if (pick(raw, ["Name"])) return payment;
      // No Name means PayPal's own entry: the sender email can be the person's own address.
      return { ...payment, counterparty: null, description: pick(raw, ["Type", "Typ", "Beschreibung"]) ?? payment.description };
    }),
  };
}
