import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORIES } from "../categories.js";
import type { SortingPayment } from "./merchant.js";
import { associationPurpose, cardVenuePurpose, paymentPurpose } from "./payment-purpose.js";
import { inEnglishScope } from "./scope.js";
import {
  compileShopList, NOT_A_SHOP, type ShopFound, type ShopListData, type ShopMatcher, type ShopMatcherOptions, type ShopReading,
} from "./shop-matcher.js";
import { businessFieldWords, shopSpellings, shopWords, withoutShopReferences } from "./shop-words.js";
import shopList from "./shops.de.json" with { type: "json" };
import englishList from "./shops.en.json" with { type: "json" };

export type { ShopFound, StarterRule } from "./shop-matcher.js";
// The built-in shop lists: rules written by hand and brands from OpenStreetMap's name-suggestion-index, generated
// by scripts/build-shop-list.ts (sources, licence and decisions there and in scripts/shop-list.de.ts and
// scripts/shop-list.en.ts). The German list sorts every payment; the English one only adds to it for payments in the
// English scope (./scope.ts). No people or ambiguous marketplaces/processors.
// JSON imports type tuples as plain arrays; the file is generated in exactly this shape (checked in the tests).
const german = shopList as unknown as ShopListData;
const english = englishList as unknown as ShopListData & { reading: ShopReading };
const matcher = compileShopList(german);
export const STARTER_RULES = matcher.rules;

/**
 * The German list followed by the English one: German rules, then English rules; German merchants, then English
 * merchants; the brands of both, where a name in both keeps its German place. The German list wins every tie.
 */
function withEnglishList(first: ShopListData, second: ShopListData): ShopListData {
  return {
    rules: [...first.rules, ...second.rules],
    merchants: [...first.merchants, ...second.merchants],
    noBranches: [...first.noBranches ?? [], ...second.noBranches ?? []],
    brands: [...first.brands, ...second.brands],
    plainVowelWords: [...first.plainVowelWords ?? [], ...second.plainVowelWords ?? []],
  };
}

/** The categories that take a payment out of the totals: Savings & investing and Own transfers. */
const LEAVES_TOTALS = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES].filter((c) => c.kind === "transfer").map((c) => c.id);

// How the scoped matcher reads UK and US lines where they differ from German ones: store numbers of up to 8 digits;
// a longer number after a merchant's name is a reference that names no store; a name of several words never joins
// who was paid to the description ("Quarz Rent", "PAYMENT FOR BICYCLE" is no "rent payment"); each field from its
// merchant on, with the words beside a shop's name (the English list's reading). It never returns a category that
// leaves the totals: only the German list's own decision does that (starterDecision).
const SCOPED_READING: ShopMatcherOptions = {
  branchDigits: 8, longNumberNamesNoStore: true, fieldsApart: true, reading: english.reading, withheld: LEAVES_TOTALS,
};

let englishMatcher: ShopMatcher | null = null;
/**
 * The matcher that sorts this payment: for a payment in the English scope (./scope.ts) the German and English lists
 * together, compiled on first use; for every other payment the German list's own matcher, the one STARTER_RULES and
 * findShop come from.
 */
export function shopMatcherFor(payment: SortingPayment): ShopMatcher {
  if (!inEnglishScope(payment)) return matcher;
  englishMatcher ??= compileShopList(withEnglishList(german, english), SCOPED_READING);
  return englishMatcher;
}

const contains = (words: readonly string[], part: readonly string[]) =>
  words.some((_, i) => part.length > 0 && part.every((word, j) => words[i + j] === word));
const personWords = english.reading.personWords.map(shopWords);
// The first word of every spelling of a German name that leaves the totals (brands also joined, as the matcher reads
// them): who was paid without one of them can name none, so the German list need not be asked.
const otherWords = new Set(german.plainVowelWords ?? []);
const leavingFirstWords = new Set([...german.rules, ...german.merchants, ...german.brands]
  .filter(([categoryId]) => LEAVES_TOTALS.includes(categoryId))
  .flatMap(([, names]) => names.flatMap((name) => shopSpellings(name, otherWords)))
  .flatMap((spelling) => [spelling.split(" ")[0], spelling.replaceAll(" ", "")]));

/**
 * Who was paid, in words: the counterparty, or the description up to its first tab (where Barclays ends the payee) when
 * the counterparty has no words.
 */
function payeeWords(payment: SortingPayment): string[] {
  const counterparty = businessFieldWords(payment.counterparty ?? "");
  return counterparty.length ? counterparty : businessFieldWords((payment.description ?? payment.bookingText ?? "").split("\t")[0]);
}

/**
 * Whether who was paid (`words`, payeeWords) names `name` (a name of the German list, as ShopFound spells it), its words
 * in a row, and is no payment to a person or a transfer.
 */
const namedAsPayee = (words: readonly string[], name: string) =>
  contains(words, name.split(" ")) && !personWords.some((person) => contains(words, person));

/**
 * A category or none, and whether later automatic shop rules must also skip the line
 * (a card bill, a payment to a person or a building society loan).
 */
export type StarterDecision = { categoryId: string | null; notAShop: boolean };

const feeWord = /(?:entgelte?|gebuehr(?:en)?)$|^kontofuehrung$/;
const mixedCash = /\b(?:cash\s*back|davon\s+bargeldauszahlung|of\s+which\s+cash\s+withdrawal)\b/i;

/** Strong cash evidence only. Short names like ATM still go through the ordinary shop list. */
export function cashText(payment: SortingPayment): "withdrawal" | "fee" | "mixed" | "unknown" {
  if (payment.amount === undefined || !Number.isFinite(payment.amount) || payment.amount >= 0) return "unknown";
  const fields = [payment.counterparty, payment.description, payment.bookingText];
  if (fields.some((s) => s && mixedCash.test(s))) return "mixed";
  const parts = fields.map((s) => shopWords(withoutShopReferences(s ?? "")));
  const text = parts.flat().join(" ");
  const withdrawal = /\b(?:bargeldauszahlung|bargeldabhebung|geldautomat(?:en)?|(?:atm|cash) withdrawal|cashpoint|ga nr\d+ blz\d{8})\b/;
  const explicit = withdrawal.test(text) || fields.some((s) => s && /^\s*lnk\b/i.test(s));
  // A machine name in the payee field cannot precede a fee in the memo.
  for (const words of parts) {
    const first = words.findIndex((w) => /^(?:atm|withdrawal|abhebung|bargeldauszahlung|bargeldabhebung|geldautomat(?:en)?|cashpoint)$/.test(w)
      || (explicit && (w === "lnk" || w === "ga")));
    const englishFee = (i: number) => ["fee", "surcharge"].includes(words[i]) && words[i + 1] !== "free";
    if (words.some((w, i) => (i < first && (feeWord.test(w) || englishFee(i))) ||
      ((w === "atm" || w === "withdrawal") && englishFee(i + 1)))) return "fee";
  }
  return explicit ? "withdrawal" : "unknown";
}

// A savings name can also appear on a payment that changes the person's wealth.
function listDecision(payment: SortingPayment, categoryId: string | null): StarterDecision {
  const ordinary = { categoryId, notAShop: false };
  if (categoryId !== "savings-investing") return ordinary;
  const words = shopWords(withoutShopReferences([payment.counterparty, payment.description, payment.bookingText].join(" ")));
  const bauspar = words.some((w) => w.startsWith("bauspar"));
  if ((payment.amount ?? 0) < 0) {
    const saving = words.some((w) => /sparplan|(?:sparbeitrag|sparrate|sparleistung|spareinlage|tilgungsbeitrag)$/.test(w));
    if (saving) return ordinary;
    if (bauspar && words.some((w) => /darlehen$|^(?:darlehens|annuitaet)|^(?:tilgung|tilgungsrate|kreditrate|baufinanzierung)$/.test(w))) {
      // No automatic fallback to a local place or card code. An exact learned choice still wins.
      return { categoryId: null, notAShop: true };
    }
    // The fee inside a purchase of shares is part of what was invested.
    if (!words.some((w) => w.endsWith("kauf") || w === "order" || w === "isin") && words.some((w, i) => feeWord.test(w)
      && !["inkl", "zzgl", "ohne"].includes(words[i - 1]))) return { categoryId: "fees", notAShop: false };
  }
  if ((payment.amount ?? 0) > 0 && !bauspar &&
    !words.some((w) => /^(?:festgeld|sparbuch)|(?:rueckzahlung|faelligkeit|auszahlung|verkauf|kuendigung|uebertrag|zuteilung|guthaben|kapitalrueckfluss|aufloesung|rueckgabe|einloesung|tilgung|rueckbuchung)$/.test(w))
    && words.some((w) => /^(?:zinsgutschrift|habenzinsen|zinsertrag|dividende|dividenden|(?:ertrags)?ausschuettung|ertragsgutschrift|wertpapierertrag)$/.test(w))) {
    return { categoryId: "interest-dividends", notAShop: false };
  }
  return ordinary;
}

export function englishSalaryWords(words: readonly string[]): boolean {
  return words.some((word, i) => ["payroll", "salary", "wages"].includes(word) || (word === "net" && words[i + 1] === "pay"));
}

function shopWages(payment: SortingPayment): boolean {
  if (!inEnglishScope(payment) || !Number.isFinite(payment.amount) || (payment.amount ?? 0) <= 0) return false;
  const fields = [payment.counterparty, payment.description, payment.bookingText].map((s) => shopWords(withoutShopReferences(s ?? "")));
  return fields.some(englishSalaryWords) && !fields.some((words) => words.some((w) => /^(?:refund|reimbursement|return|reversal)/.test(w)));
}

/** Optional towns come from the person's card lines; without them only this payment's own town is known. */
export function starterDecision(payment: SortingPayment, towns?: readonly string[]): StarterDecision {
  if (shopWages(payment)) return { categoryId: "salary", notAShop: false };
  const cash = cashText(payment);
  if (cash === "withdrawal" || cash === "fee") return { categoryId: cash === "fee" ? "fees" : "cash", notAShop: false };
  if (cash === "mixed") {
    // Match the shop without the till's cash component.
    payment = { ...payment, counterparty: payment.counterparty?.replace(mixedCash, " "),
      description: payment.description?.replace(mixedCash, " "), bookingText: payment.bookingText?.replace(mixedCash, " ") };
  }
  const purpose = paymentPurpose(payment);
  if (purpose !== null || !inEnglishScope(payment)) {
    return listDecision(payment, purpose ?? matcher.match(payment, towns) ?? cardVenuePurpose(payment) ?? associationPurpose(payment));
  }
  // Text takes a scoped payment out of the totals only where the German list alone does too, and only by the name in who
  // was paid: never by a memo alone, across the two fields, or beside a payment to a person.
  const payee = payeeWords(payment);
  const germanFound = payee.some((word) => leavingFirstWords.has(word)) ? matcher.find(payment, towns) : null;
  if (germanFound && LEAVES_TOTALS.includes(germanFound.categoryId) && namedAsPayee(payee, germanFound.name)) {
    return listDecision(payment, germanFound.categoryId);
  }
  const decision = shopMatcherFor(payment).decide(payment, towns);
  if (decision === NOT_A_SHOP) return { categoryId: null, notAShop: true };
  return { categoryId: decision?.categoryId ?? cardVenuePurpose(payment) ?? associationPurpose(payment), notAShop: false };
}

export function starterCategory(payment: SortingPayment, categories: readonly { id: string }[], towns?: readonly string[]): string | null {
  // Find the best matching rule before checking availability: a disabled specific
  // category must not fall through to a misleading broader rule (Uber Eats → Taxi).
  const { categoryId } = starterDecision(payment, towns);
  return categoryId !== null && categories.some((c) => c.id === categoryId) ? categoryId : null;
}

/**
 * The German list's decision for a payment, with the name that made it (receipts compare shops by it). The English
 * list never reaches receipts, whatever the payment's home.
 */
export const findShop = (payment: SortingPayment, towns?: readonly string[]): ShopFound | null => matcher.find(payment, towns);
