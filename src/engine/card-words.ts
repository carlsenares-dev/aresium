import { headerKey } from "./readers/header-words.cjs";
import { cashText } from "./sorting/starter-rules.js";
import { cardBillSide, namesEnglishCard, type TransferPayment } from "./sorting/transfers.js";

// Only booking types can add evidence to the bank's own payment texts. A bank may
// also supply categories, notes and other columns that say nothing about a bill.
const kinds = new Set(["buchungstext", "umsatzart", "vorgang", "type", "transactiontype", "art", "buchungsart",
  "umsatztyp", "typ", "transaktionstyp", "bookingtype", "paymenttype"]);
const words = (s: string) => s.normalize("NFC").toLowerCase().replace(/ü/g, "ue").replace(/ß/g, "ss")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const veto = /gutschrift|erstatt|entgelt|jahrespreis|gebuehr(?!enfrei)|zins|storno|\b(?:zu)?rueck|bargeld|abhebung|darlehen|ratenkredit|teilzahlung|ratenzahlung|kreditrate|kreditkartenzahlung|zahlung per kreditkarte|\b(?:atm|cash|withdrawal|rate|raten|kredit|loans?|mortgage|fees?|interest|refund|reversal)\b/;
const bill = /\b(?:(?:kredit)?karten ?(?:abrechnung|abr)|kk ?(?:abrechnung|abr)|kreditkartenausgleich|ausgleich kreditkarte|(?:umsatz|monats)?abrechnung kreditkarte|(?:visa|mastercard|amex)(?: card)? (?:abrechnung|abr)|abrechnung (?:ihrer )?(?:mastercard|visa|amex))\b/;
const monthly = /\bmonatsabrechnung\b/;
const monthlyCard = /\b(?:kreditkarte|visa)\b/;
const numbered = /\b(?:ausgleich (?:visa|mastercard|karte)|abrechnung karte) (?:nr |nummer )?x*\d+\b/;
const issuer = /\b(?:american express|barclaycard|advanzia)\b/;
const bank = /\b(?:barclays|hanseatic bank)\b/;
const card = /\b(?:kreditkarte|karte|card|visa|mastercard|amex)\b/;
const collection = /\b(?:(?:basis|folge|erst|firmen|einmal)?lastschrift|direct debit|dd|rddt|abrechnung|abr|bill)\b/;

function bookingTypes(raw: unknown) {
  if (!raw || typeof raw !== "object") return [];
  return Object.entries(raw).flatMap(([key, value]) => {
    if (typeof value !== "string") return [];
    if (key === ":86:") return value.replace(/\r?\n/g, "").match(/^\d{3}\?00([^?]*)/)?.slice(1) ?? [];
    return key === "AddtlNtryInf" || kinds.has(headerKey(key)) ? [value] : [];
  });
}

const paymentFields = (row: TransferPayment) =>
  [row.counterparty ?? "", row.description ?? "", row.bookingText ?? "", ...bookingTypes(row.raw)];
const paymentWords = (row: TransferPayment) => paymentFields(row).map(words).filter(Boolean).join(" ");

const provider = (text: string) => namesEnglishCard(text) || issuer.test(text) || bank.test(text);
const network = /\b(?:visa|master ?card)\b/;
const explicitBill = (text: string) => bill.test(text) || numbered.test(text) || (monthly.test(text) && monthlyCard.test(text));
const billWords = (text: string) => explicitBill(text)
  || /\b(?:kreditkarte\w*|credit (?:card|crd)|crcardpmt|card bill|(?:ausgleich|abrechnung) (?:karte|visa|master ?card))\b/.test(text);
// A savings account can have the same provider as the card. Only bill wording overrides it.
const savings = (text: string) => /\b(?:savings|saver|isa|tagesgeld|festgeld|sparkonto|sparen)\b/.test(text) && !billWords(text);
// Only Visa and Mastercard can be explained away by debit card wording. Read fields
// separately so that a type of "Debit" cannot turn a payee called Visa into "Visa Debit".
const debitCard = (fields: string[]) => fields.some((field) =>
  /\b(?:debitkarte\w*|debitcard|debit (?:card|visa|master ?card)|(?:visa|master ?card|card) debit)\b/.test(field.replace(/\bdirect debit\b/g, " ")));

/** The line itself says that it is a card's bill. */
export const saysCardBill = (row: TransferPayment) => billWords(paymentWords(row));

/** For a debit outside the totals that the person didn't put there: whether it can be a card bill, in any currency.
 *  Whatever could be reduced as a bill is one here too, also when it was paid with a debit card. */
export function namesCardBill(row: TransferPayment): boolean {
  const fields = paymentFields(row).map(words).filter(Boolean);
  const text = fields.join(" ");
  if (savings(text)) return false;
  return billWords(text) || provider(text) || (network.test(text) && !debitCard(fields));
}

const cardUse = /\b(?:girocard|kartenumsatz|sepa elv lastschrift)\b/;
/** An unpaired PayPal collection can also identify the use of a debit card. */
export function namesCard(row: TransferPayment): boolean {
  if (paymentFields(row).some((field) => /(?:^|[^\p{L}\p{N}])paypal\s*\*/iu.test(field))) return true;
  const text = paymentWords(row);
  return billWords(text) || provider(text) || network.test(text) || card.test(text)
    || cardUse.test(text) || /\b(?:debitkarte\w*|kartenzahlung)\b/.test(text);
}

/** German wording for PayPal purchases paid by card. Never used to sort or pair transfers. */
export function euroCardBill(row: TransferPayment): boolean {
  const text = paymentWords(row);
  const readsLikeBill = explicitBill(text)
    || (!savings(text) && collection.test(text) && (issuer.test(text) || (bank.test(text) && card.test(text))));
  return readsLikeBill && !veto.test(text) && cashText(row) !== "withdrawal";
}

export function englishCardBill(row: TransferPayment): boolean {
  return cardBillSide(row) && !savings(paymentWords(row));
}
