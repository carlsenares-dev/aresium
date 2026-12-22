import { SHOP_TOWNS } from "./towns.js";
import { serviceAlternatives, SERVICE_PREFIXES } from "./services.js";
import { shopWords } from "./shop-words.js";

export type SortingPayment = {
  counterparty?: string | null; description?: string; bookingText?: string;
  /** Negative = money out. The shop list reads it for the direction of the money; without it every rule applies. */
  amount?: number;
  /**
   * The home currency of the import the payment came from, as the app stored it with that import. "GBP" and "USD" let
   * English evidence sort it (./scope.ts); any other code, or none, sorts it exactly as without the field.
   */
  homeAtImport?: string;
};

// A finite suffix list avoids stripping arbitrary words from independent shop names.
// Unknown towns stay in the key; adding more suffixes is deliberately conservative.
const townSpellings = new Set(SHOP_TOWNS.flatMap((town) => [town, shopWords(town).join(" ")]));
const citySuffix = new RegExp(String.raw`[\s,/*-]+(?:${[...townSpellings].join("|")})(?:\s+(?:de|deu|deutschland))?\s*$`, "u");

/** Who was paid or who paid, as the bank prints it: the counterparty, or the text when there is none; lower case. */
export function payeeText(payment: SortingPayment): string {
  return (payment.counterparty?.trim() || payment.description || payment.bookingText || "").toLowerCase().normalize("NFC");
}

/** Card statements with a country/town and an amount/date tail, independent of the bank or card name. */
export function cardMerchant(text: string): { merchant: string; town: string } | null {
  const head = text.toLowerCase().normalize("NFC").trim().match(
    /^(.+?)\s+[a-z]{3}\s+(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}\s+(?:(?:kurs\s*:?\s*\d|\d{1,3},\d{2}\s*%\s*auslandsums)[^\r\n]*?)?umsatz vom\s+\d{2}\.\d{2}\.\d{4}(?:\s+.*)?$/u,
  )?.[1];
  if (!head) return null;
  // Printed columns keep multiword towns unambiguous; collapsed spaces still allow a single town word.
  const parts = head.match(/^(.+?)\s{2,}[a-z]{3}\s+(.+)$/u) ?? head.match(/^(.+)\s+[a-z]{3}\s+(\S+)$/u);
  return parts ? { merchant: parts[1].trim(), town: parts[2].trim() } : null;
}

/** The kind of booking some banks print before the merchant ("Kartenzahlung Quarzmarkt …", "SEPA-Lastschrift …"). */
export const BOOKING_TYPE = /^(?:(?:sepa[ -])?(?:basis[ -]?)?lastschrift|kartenzahlung|debitkartenzahlung|kaufumsatz|sepa überweisung)\s*[:/-]?\s*/u;

// Explicit card descriptor separators only; the spellings are the payment services' prefixes (./services.ts).
// Processor prefixes affect matching only. Stored corrections use the merchant key.
export const SHOP_PROCESSOR_PREFIX = new RegExp(String.raw`^(?:${serviceAlternatives(SERVICE_PREFIXES)})\s*[*_]\s*`, "iu");

/** Extract a recipient for sorting only. Stored corrections use the complete bank text. */
export function sortingPayee(payment: SortingPayment): string {
  // Require the full labelled bank envelope, not a shop mentioned in prose. A separate counterparty wins.
  return payment.counterparty?.trim() || (payment.description || payment.bookingText || "").match(
    /^\s*empfänger:\s*(\S[^\r\n]*?)\s+kto\/iban:\s*[a-z]{2}\d{2}[a-z0-9]+\s+buchungstext:/iu,
  )?.[1] || payeeText(payment);
}

/** A correction groups merchant identities, not individual bookings. Empty keys are never learned. */
export function merchantKey(payment: SortingPayment): string {
  let text = payeeText(payment);
  text = cardMerchant(text)?.merchant ?? text;
  const processor = /^paypal(?:\s|$|\()/u;
  if (processor.test(text)) {
    const details = (payment.description ?? payment.bookingText ?? "").toLowerCase().normalize("NFC");
    const seller = text.match(/ihr einkauf bei\s+(.+?)(?:\.\s|$)/u)?.[1]
      ?? details.match(/ihr einkauf bei\s+(.+?)(?:\.\s|$)/u)?.[1]
      ?? text.match(/^paypal\s*\*\s*(.+)/u)?.[1]
      ?? details.match(/^paypal\s*\*\s*(.+)/u)?.[1];
    // A processor alone is not a merchant identity. Do not merge unrelated sellers.
    if (!seller) return "";
    text = seller;
  }
  // Prefer a PayPal seller when one is present; a bare processor remains a processor.
  text = text.replace(/^paypal\s*\*\s*/u, "");
  text = text.replace(BOOKING_TYPE, "");
  // Booking metadata starts here, including creditor/mandate ids in debit descriptions.
  text = text.split(/\b(?:eref|mref|cred|iban|bic|mandatsreferenz|gläubiger-id|glaeubiger-id|kundenreferenz)\s*[:+]/u)[0];
  text = text.replace(/\b(?:karte(?:nnr|nnummer)?|karten-nr|card(?: number)?|terminal|beleg|trace|folge-nr)\.?\s*[:#-]?\s*[\d*x.-]+/gu, " ");
  text = text.replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/gu, " ");
  text = text.replace(/\b(?:filiale|fil\.?|markt-nr\.?|branch)\s*[:#-]?\s*\d+\b/gu, " ");
  text = text.replace(/\d{5,}|\b\d{3,}\b|\bx{2,}\d*\b|\*{2,}\d*/gu, " ");
  // Branch numbers of up to two digits follow these descriptors directly.
  text = text.replace(/^((?:rewe(?:\s+markt)?|dm(?:-drogerie\s*markt)?))\s+\d+\b/u, "$1 ");
  text = text.replace(/\bsagt\s+danke\b|\bdankt\b/gu, " ");
  text = text.replace(/\bgmbh\s*(?:&|\+|und)\s*co\.?\s*kg\b/gu, " ");
  text = text.replace(/\b(?:gmbh|aktiengesellschaft|ag|se|kg|ohg)\b|\be\s*\.\s*k\b\s*\.?/gu, " ");
  text = text.replace(/\b(?:und\s+)?co\b/gu, " ").replace(/&/gu, " ");
  text = text.replace(/[\/;,|]+/gu, " ").replace(/\s+/gu, " ").replace(/[\s.*#-]+$/gu, "").trim();
  // A city can be followed by another suffix (country, whitespace left by metadata).
  text = text.replace(citySuffix, "").replace(/[\s.*#-]+$/gu, "").trim();
  return text;
}
