import type { SortingPayment } from "./merchant.js";

/**
 * Whether English evidence may sort this payment: the UK and US shop list (shops.en.json), the English salary words and
 * Monzo's pot transfers apply only to payments imported under a GBP or USD home, written exactly so. Any other home,
 * or none, sorts as if they did not exist: German statements hold English words too ("SQ *OPEL RENT", "Target
 * erreicht"), and a word that is proof on a UK statement is not proof there.
 */
export function inEnglishScope(payment: Pick<SortingPayment, "homeAtImport">): boolean {
  return payment.homeAtImport === "GBP" || payment.homeAtImport === "USD";
}
