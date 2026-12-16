import { BOOKING_TYPE, cardMerchant, merchantKey, payeeText, SHOP_PROCESSOR_PREFIX, sortingPayee, type SortingPayment } from "./merchant.js";
import { SHOP_TOWNS, townMatches } from "./towns.js";
import { businessFieldWords, businessWord, shopSpellings, shopWords, withoutShopReferences } from "./shop-words.js";

/**
 * Which way the money moves for a name to count: "out" only for money going out (spending words such as "Miete":
 * a deposit refund can also mention "Miete"), "in" only for money coming in (income words such as
 * "Gehalt"), "both" for shop names (money back from Zalando is a clothes refund) and transfers. A payment without an
 * amount, or with 0, has no known direction: every name counts.
 */
export type Direction = "out" | "in" | "both";
type WordBlock = readonly [category: string, names: readonly string[], direction?: Direction,
  priorities?: readonly number[], identity?: "provider"];

// Payment descriptions may mention multiple shops. Keep tie-breaking independent of spelling order.
export function byPriority([, names, , priorities]: WordBlock): readonly string[] {
  if (!priorities) return names;
  return names.map((name, i) => ({ name, rank: priorities[i] })).sort((a, b) => a.rank - b.rank).map(({ name }) => name);
}

/** A shop list as stored in shops.de.json and shops.en.json. */
export type ShopListData = {
  /** Hand-written word rules, in priority order. Without a direction, a block counts both ways. */
  rules: readonly WordBlock[];
  /** Hand-written names that count as the whole merchant name, or before a branch number or a proven town. */
  merchants: readonly WordBlock[];
  /** Merchants that have no numbered branches: a number after their name is something else ("CAMBIO 123 MADRID"). */
  noBranches?: readonly string[];
  /** Brands from the name-suggestion-index. */
  brands: readonly (readonly [string, readonly string[]])[];
  /** Plain-vowel spellings never used because they are other words (Küchen → "kuchen"). */
  plainVowelWords?: readonly string[];
};
export type StarterRule = { pattern: string; categoryId: string; source: "rule" | "merchant" | "brand"; direction: Direction };
/** Which name of the list decided a payment's category. */
export type ShopFound = {
  categoryId: string;
  /** The name as the list spells it, in shopWords form ("rewe", "aldi sued", "baeckerei"). */
  name: string;
  source: StarterRule["source"];
  direction: Direction;
  /**
   * Where the name stands among the words of `${counterparty} ${description}` (shopWords, reference fields left
   * out), as [first, end); null for a whole-merchant match, which is read from who was paid as a whole.
   */
  at: readonly [number, number] | null;
};
/** The reading set aside every name it found: a card bill, a payment to a person, or a category it never returns. */
export const NOT_A_SHOP = "not a shop";
export type ShopDecision = ShopFound | typeof NOT_A_SHOP | null;
export type ShopMatcher = {
  /** Every name, highest priority first. */
  rules: readonly StarterRule[];
  /** The category the list gives this payment, whatever the person's categories are; null if none. */
  match(payment: SortingPayment, towns?: readonly string[]): string | null;
  /** The same decision as `match`, with the name that made it. */
  find(payment: SortingPayment, towns?: readonly string[]): ShopFound | null;
  /** The same decision, telling NOT_A_SHOP apart from no name at all; only a matcher with a reading or withheld categories returns it. */
  decide(payment: SortingPayment, towns?: readonly string[]): ShopDecision;
};

/**
 * How a matcher reads UK and US bank lines (ShopMatcherOptions.reading), and the words beside a shop's name that say the
 * payment is no purchase there or a more specific one. Stored in shops.en.json, written in scripts/shop-list.en.ts;
 * every phrase as shopWords spells it.
 */
export type ShopReading = {
  /** A card bill ("credit card payment", "autopay"): anywhere in the field of a shop's name, the bank's prefix included. */
  billPhrases: readonly string[];
  /** A card or the bank behind it ("bank", "mastercard", "capital one"): in the field of a shop's name, from the merchant on. */
  cardWords: readonly string[];
  /** Words that make a shop of `movesFrom` a more specific one, by category: "car-fuel" for "fuel", "petrol". */
  moves: Readonly<Record<string, readonly string[]>>;
  /** The categories `moves` changes: shops that also sell fuel or medicine. */
  movesFrom: readonly string[];
  /**
   * A payment to a person or a transfer ("zelle", "transfer"): as `cardWords`, and in who was paid also against a shop
   * named in the other field.
   */
  personWords: readonly string[];
  /** Categories read only with `personWords`, not with bill or card words: fares and trips a person can be paid for. */
  personCategories?: readonly string[];
  /** Card processors besides those of SHOP_PROCESSOR_PREFIX, printed with "*" or "_" before the merchant ("tst"). */
  processors: readonly string[];
  /** What banks print before the merchant of a card purchase ("checkcard", "pos", "card payment to"). */
  purchasePrefixes: readonly string[];
  /**
   * The categories of shops: a name in one of them is read with all these words (`personCategories` only with the
   * person words); pay, rent, taxes and transfers never are.
   */
  shopCategories: readonly string[];
  /** Different names the bank can print for the same shop, for reading qualifiers across fields. */
  qualifierAliases?: Readonly<Record<string, string>>;
};

type Entry = { words: string[]; categoryId: string; rank: number; direction: Direction; source: StarterRule["source"] };
type Index = Map<string, Entry[]>;
type Merchant = { categoryId: string; direction: Direction; name: string };
type Money = "out" | "in" | null;

const moneyOf = (amount: number | undefined): Money =>
  typeof amount !== "number" || !Number.isFinite(amount) || amount === 0 ? null : amount < 0 ? "out" : "in";
const applies = (direction: Direction, money: Money) => money === null || direction === "both" || direction === money;

// The text before the first number, and that number when it is a branch number: 2 to 6 digits (or up to
// `branchDigits`) standing alone, not part of a word ("8888A"), a price ("23,50") or a time ("12:34").
// "QUARZMARKT 8888 FUNKENDORF" → "quarzmarkt ", "8888".
const branchNumberOf = (most: number) => new RegExp(String.raw`^(.+?[^\p{L}\p{N}])\d{2,${most}}(?![\p{L}\p{N}]|[.,:]\d)`, "u");
const branchNumber = branchNumberOf(6);
// The first number standing alone, of any length, where branchNumber looks for one.
const firstNumber = /^.+?[^\p{L}\p{N}](\d+)(?![\p{L}\p{N}]|[.,:]\d)/u;

// A processor's explicit merchant separator, never a mere mention of a payment service. Keep merchantKey itself
// unchanged so stored learned keys still work. PayPal's bank prose/seller extraction remains merchantKey's job.
function shopPayment(payment: SortingPayment): SortingPayment {
  const clean = (text: string) => text.toLowerCase().trim().replace(BOOKING_TYPE, "").replace(SHOP_PROCESSOR_PREFIX, "");
  const recipient = sortingPayee(payment);
  return { ...payment, counterparty: recipient ? clean(recipient) : payment.counterparty,
    description: payment.description ? clean(payment.description) : payment.description,
    bookingText: payment.bookingText ? clean(payment.bookingText) : payment.bookingText };
}

/** How a matcher reads payments; without options, as the German list always has. */
export type ShopMatcherOptions = {
  /** The longest branch number, in digits; 6 when not given. US card lines print store numbers of up to 8. */
  branchDigits?: number;
  /**
   * A longer number right after a merchant's name is a reference, not a store: the payment then matches no merchant
   * name ("TARGET 000123456"), as when a town follows such a number. Without this, the number is left out with the
   * other references and the name alone decides.
   */
  longNumberNamesNoStore?: boolean;
  /** A name of several words counts only inside one field, who was paid or the description, never across the two. */
  fieldsApart?: boolean;
  /**
   * Read each field from its merchant on, and a shop's name with the words beside it (ShopReading). The merchant starts
   * after the booking run (the bank's purchase prefixes, numbers and dates) and one processor prefix ("CHECKCARD 1105
   * SQ *PETCO"); labelled card numbers, dates and times are no number and no word beside a name. Whole merchants, the
   * branch and long-number tests and every brand of one word read from that start of who was paid; the other names
   * count anywhere in a field. A shop's name with a card bill's words, a card's or a person's beside it is set aside;
   * with a fuel or pharmacy word, a grocery or general shop becomes that.
   */
  reading?: ShopReading;
  /** Categories the matcher never returns: a name of one is set aside like a name with a card's words beside it. */
  withheld?: readonly string[];
};

// Labelled card numbers (continuous or grouped masks), dates ("11/05/2026", "2026-11-05", "11/05") and times.
const METADATA = /\b(?:cd|card(?: number)?|karte)\s*[:#-]?\s*(?:(?:[*x]{4}[-\t ]+){3}\d{4}|[\d*x]{4,})\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/gu;
// A number or a date such as "02nov26" in the booking run, as a word of its own.
const RUN_NUMBER = String.raw`\d+|\d{1,2}[a-z]{3}\d{0,4}`;
const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const hasWords = (text: string | null | undefined) => shopWords(withoutShopReferences(text ?? "")).length > 0;

/** Where each phrase of a list starts, for finding the phrases among a field's words. */
type Phrases = Map<string, string[][]>;
function phrases(names: readonly string[]): Phrases {
  const index: Phrases = new Map();
  for (const name of names) {
    const words = shopWords(name);
    if (words.length) index.set(words[0], [...index.get(words[0]) ?? [], words]);
  }
  return index;
}
/** Every place [first, end) where a phrase stands among `words`, from `from` on. */
function phrasesIn(index: Phrases, words: readonly string[], from = 0): [number, number][] {
  const found: [number, number][] = [];
  for (let i = from; i < words.length; i++) for (const phrase of index.get(words[i]) ?? []) {
    if (phrase.every((word, j) => words[i + j] === word)) found.push([i, i + phrase.length]);
  }
  return found;
}

/** A field as a matcher reads it: its words, the same positions for rules and brands, and where its merchant starts. */
type Field = { words: string[]; brandWords: string[]; start: number };
type NameInField = { field: Field; span: readonly [number, number] };

/**
 * Precompiles the list once: an index from a name's first word to the names starting with it, so a payment costs
 * one lookup per word of its text, not one test per name. Order of decision:
 * 1. hand-written word rules: a match inside a longer match gives way to it ("quarz" inside "quarz strom"), also when
 *    the longer one does not count for this direction of the money ("umbuchung flug" on money in is not an own
 *    transfer); otherwise the rule listed first wins;
 * 2. hand-written whole merchant names ("QUARZMARKT 1234 Lichtquell" identifies "quarzmarkt"), or such a name at the start of
 *    who was paid, followed by a branch number ("QUARZMARKT 8888 FUNKENDORF"; "Quarzmarkt Straße 3" names an address);
 * 3. brands: a match inside a longer match gives way to it; otherwise the name with more words, then more letters. With
 *    a reading, a brand of one word counts only at the merchant's start in who was paid.
 * A name counts only in its direction (see Direction); the brands count both ways. With a reading or withheld
 * categories, a name they set aside gives way to the next one of its step and then to the next step; when every name
 * found was set aside, the decision is NOT_A_SHOP.
 */
export function compileShopList(list: ShopListData, options: ShopMatcherOptions = {}): ShopMatcher {
  const branchPattern = options.branchDigits === undefined ? branchNumber : branchNumberOf(options.branchDigits);
  const branchDigits = options.branchDigits ?? 6;
  const rules: StarterRule[] = [];
  const handWritten: Index = new Map(), brands: Index = new Map();
  const merchants = new Map<string, Merchant>();
  const seen = new Set<string>();
  const otherWords = new Set(list.plainVowelWords ?? []);
  const noBranches = new Set((list.noBranches ?? []).flatMap((name) => shopSpellings(name, otherWords)));
  // Joining spaces must not shadow an independently listed name in another category.
  const compactOwners = new Map<string, Set<string>>();
  for (const [categoryId, names] of [...list.rules, ...list.merchants, ...list.brands]) for (const name of names) {
    for (const spelling of shopSpellings(name, otherWords)) {
      const compact = spelling.replaceAll(" ", "");
      const owners = compactOwners.get(compact) ?? new Set<string>();
      owners.add(categoryId);
      compactOwners.set(compact, owners);
    }
  }
  // A spelling listed twice keeps its first (higher-priority) place.
  const add = (index: Index, name: string, categoryId: string, rank: number, direction: Direction, source: StarterRule["source"]) => {
    const spellings = shopSpellings(name, otherWords);
    // NSI multiword brands also occur as one terminal word. Keep full word boundaries on both sides;
    // this never searches for a brand inside an unrelated word or joins generic business-word rules.
    if (source === "brand") for (const spelling of [...spellings]) {
      const compact = spelling.replaceAll(" ", "");
      if (/^[a-z]+(?: [a-z]+)+$/u.test(spelling) && compact.length >= 6 && compactOwners.get(compact)?.size === 1) {
        spellings.push(compact);
      }
    }
    for (const spelling of spellings) {
      if (seen.has(spelling)) continue;
      seen.add(spelling);
      const words = spelling.split(" ");
      const bucket = index.get(words[0]) ?? [];
      bucket.push({ words, categoryId, rank, direction, source });
      index.set(words[0], bucket);
    }
  };
  for (const block of list.rules) for (const name of byPriority(block)) {
    const [categoryId, , direction = "both"] = block;
    add(handWritten, name, categoryId, rules.length, direction, "rule");
    rules.push({ pattern: name, categoryId, source: "rule", direction });
  }
  for (const block of list.merchants) for (const name of byPriority(block)) {
    const [categoryId, , direction = "both"] = block;
    for (const spelling of shopSpellings(name, otherWords)) {
      if (!merchants.has(spelling)) merchants.set(spelling, { categoryId, direction, name: spelling });
    }
    rules.push({ pattern: name, categoryId, source: "merchant", direction });
  }
  const specificity = (name: string) => [shopWords(name).length, shopWords(name).join("").length] as const;
  // Both lists' brands in one order; a spelling in both keeps the place of the one listed first (the German list's).
  const ranked = list.brands.flatMap(([categoryId, names]) => names.map((name) => ({ name, categoryId, size: specificity(name) })))
    .sort((a, b) => b.size[0] - a.size[0] || b.size[1] - a.size[1] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const { name, categoryId } of ranked) {
    add(brands, name, categoryId, rules.length, "both", "brand");
    rules.push({ pattern: name, categoryId, source: "brand", direction: "both" });
  }

  // The reading's tables, compiled once.
  const reading = options.reading;
  const withheld = new Set(options.withheld ?? []);
  const bills = phrases(reading?.billPhrases ?? []), cards = phrases(reading?.cardWords ?? []);
  const people = phrases(reading?.personWords ?? []);
  const moves = Object.entries(reading?.moves ?? {}).map(([categoryId, words]) => ({ categoryId, words: phrases(words) }));
  const movesFrom = new Set(reading?.movesFrom ?? []), shops = new Set(reading?.shopCategories ?? []);
  const personCategories = new Set(reading?.personCategories ?? []);
  const qualifierStarts = new Set([bills, cards, people, ...moves.map((move) => move.words)].flatMap((index) => [...index.keys()]));
  const qualifierAliases = new Map(Object.entries(reading?.qualifierAliases ?? {}));
  const qualifierIdentity = (name: string) => {
    const alias = qualifierAliases.get(name) ?? name;
    const compact = alias.replaceAll(" ", "");
    return compactOwners.get(compact)?.size === 1 ? compact : alias;
  };
  // One step of the booking run, with the separators after it: a purchase prefix (the longest first), a number, a date.
  const prefixes = (reading?.purchasePrefixes ?? []).map((phrase) => shopWords(phrase).map(escaped).join("[^\\p{L}\\p{N}]+"))
    .sort((a, b) => b.length - a.length);
  const runStep = new RegExp(String.raw`^(?:${[...prefixes, RUN_NUMBER].join("|")})(?![\p{L}\p{N}])[^\p{L}\p{N}*_&+]*`, "u");
  const processors = reading?.processors.length
    ? new RegExp(String.raw`^(?:${reading.processors.map(escaped).join("|")})\s*[*_]\s*`, "u") : null;

  /** The text from its merchant on: the booking type and run, then one processor prefix, left out. */
  function fromMerchant(text: string): string {
    let rest = text.toLowerCase().normalize("NFC").trim().replace(BOOKING_TYPE, "");
    for (let step = rest.match(runStep); step; step = rest.match(runStep)) rest = rest.slice(step[0].length);
    const processor = rest.match(SHOP_PROCESSOR_PREFIX) ?? (processors && rest.match(processors));
    return processor ? rest.slice(processor[0].length) : rest;
  }

  /** Where the merchant starts among the words of `text`: after its booking run, or at its first word. */
  function merchantStart(words: readonly string[], text: string): number {
    const rest = shopWords(withoutShopReferences(fromMerchant(text)));
    const start = words.length - rest.length;
    return start >= 0 && rest.every((word, i) => words[start + i] === word) ? start : 0;
  }

  /**
   * One field as the matcher reads it. With a reading, every word of a labelled card number, a date or a time becomes
   * "0": still a word in its place, so names never join across it, but never a name, a word beside one or a number.
   * The merchant starts after the booking run of the text as written ("CHECK CARD 1105" is a prefix, no card number) or
   * of the text without those words ("CD 1234 TESCO"), whichever ends later.
   */
  function readField(text: string): Field {
    if (!reading) return { words: businessFieldWords(text), brandWords: shopWords(withoutShopReferences(text)), start: 0 };
    const lower = text.toLowerCase().normalize("NFC");
    // Star groups have no words on their own, and would otherwise stop the booking run.
    const plain = lower.replace(METADATA, (found) => found.replace(/\*{4}(?=[-\t ])/gu, "").replace(/[\p{L}\p{N}]+/gu, "0"));
    const brandWords = shopWords(withoutShopReferences(plain)), start = merchantStart(brandWords, plain);
    if (plain === lower) return { words: businessFieldWords(plain), brandWords, start };
    const written = shopWords(withoutShopReferences(lower));
    const asWritten = written.length === brandWords.length ? merchantStart(written, lower) : 0;
    return { words: businessFieldWords(plain), brandWords, start: Math.max(asWritten, start) };
  }

  /**
   * The payment with who was paid and the description from their merchants on, without labelled card numbers, dates and
   * times (options.reading); a card statement's line keeps its tail, where its town is. A counterparty without words
   * names nobody: the description says who was paid.
   */
  function readPayment(payment: SortingPayment): SortingPayment {
    const read = (text: string) => {
      const lower = text.toLowerCase().normalize("NFC").trim();
      const card = cardMerchant(lower);
      // As readField: after the booking run of the text as written or of the text without card numbers, dates and
      // times, whichever ends later.
      const head = card?.merchant ?? lower, bare = head.replace(METADATA, " ");
      const withoutDetails = fromMerchant(bare), asWritten = bare === head ? null : fromMerchant(head).replace(METADATA, " ");
      const merchant = asWritten === null || shopWords(withoutDetails).length <= shopWords(asWritten).length
        ? withoutDetails : asWritten;
      return card ? `${merchant}${lower.slice(card.merchant.length)}` : merchant;
    };
    const recipient = sortingPayee({ ...payment, counterparty: hasWords(payment.counterparty) ? payment.counterparty : undefined });
    return { ...payment, counterparty: recipient ? read(recipient) : undefined,
      description: payment.description ? read(payment.description) : payment.description,
      bookingText: payment.bookingText ? read(payment.bookingText) : payment.bookingText };
  }

  type Found = { start: number; end: number; entry: Entry };
  function find(index: Index, words: readonly string[]): Found[] {
    const found: Found[] = [];
    for (let start = 0; start < words.length; start++) {
      const compound = index === handWritten ? businessWord(words[start]) : null;
      const entries = [...(index.get(words[start]) ?? []), ...(compound ? index.get(compound) ?? [] : [])];
      for (const entry of entries) {
        const end = start + entry.words.length;
        if (end > words.length) continue;
        let same = true;
        for (let j = 1; j < entry.words.length && same; j++) same = words[start + j] === entry.words[j];
        if (same) found.push({ start, end, entry });
      }
    }
    return found;
  }
  /** `find` over two fields' words, read as one text unless options.fieldsApart; places count over both. */
  function findIn(index: Index, first: readonly string[], second: readonly string[]): Found[] {
    if (!options.fieldsApart) return find(index, [...first, ...second]);
    const shift = first.length;
    return [...find(index, first), ...find(index, second).map((m) => ({ ...m, start: m.start + shift, end: m.end + shift }))];
  }
  /**
   * The names of `found` that may win, best first: those for this direction of the money, without a match inside a
   * longer one of `covering` (which gives way to it also when it is for the other direction); the one listed first wins.
   */
  function contenders(found: readonly Found[], covering: readonly Found[], money: Money): Found[] {
    return found.filter((m) => applies(m.entry.direction, money)
      && !covering.some((o) => o.start <= m.start && o.end >= m.end && o.end - o.start > m.end - m.start))
      .sort((a, b) => a.entry.rank - b.entry.rank);
  }
  const shopFound = ({ entry: { categoryId, words, source, direction }, start, end }: Found): ShopFound =>
    ({ categoryId, name: words.join(" "), source, direction, at: [start, end] });

  /** A long-number guard, a whole merchant, a branch merchant or a town merchant of who was paid (step 2). */
  function merchantOf(shop: SortingPayment, towns: readonly string[]): Merchant | null {
    if (options.longNumberNamesNoStore && longNumberFirst(shop)) return null;
    return merchants.get(shopWords(merchantKey(shop)).join(" ")) ?? branchMerchant(shop) ?? townMerchant(shop, towns);
  }

  /** A merchant name that starts who was paid, followed by a branch number: "PENNY 8888 BEISPIELSTADT", "NORMA 12". */
  function branchMerchant(payment: SortingPayment): Merchant | null {
    const payee = payeeText(payment);
    const head = (cardMerchant(payee)?.merchant ?? payee).replace(BOOKING_TYPE, "").match(branchPattern)?.[1];
    const name = head === undefined ? "" : shopWords(head).join(" ");
    return name && !noBranches.has(name) ? merchants.get(name) ?? null : null;
  }

  /** A number longer than a branch number right after the start of who was paid (options.longNumberNamesNoStore). */
  function longNumberFirst(payment: SortingPayment): boolean {
    const payee = payeeText(payment);
    const digits = (cardMerchant(payee)?.merchant ?? payee).replace(BOOKING_TYPE, "").match(firstNumber)?.[1];
    return digits !== undefined && digits.length > branchDigits;
  }

  /** Only a known location suffix may follow an otherwise whole merchant, including damaged umlauts. */
  function townMerchant(payment: SortingPayment, towns: readonly string[]): Merchant | null {
    const card = cardMerchant(payeeText(payment)) ?? cardMerchant(payment.description ?? payment.bookingText ?? "");
    const name = shopWords(merchantKey(payment));
    const country = ["de", "deu", "deutschland"].includes(name.at(-1) ?? "");
    if (country) name.pop();
    const knownTowns = [...SHOP_TOWNS, ...towns, ...(card ? [card.town] : [])];
    const found: Merchant[] = [];
    for (let cut = 1; cut < name.length; cut++) {
      const merchant = merchants.get(name.slice(0, cut).join(" "));
      if (!merchant) continue;
      const tail = name.slice(cut).join(" ");
      if (!knownTowns.some((town) => townMatches(tail, town, country || !!card))) continue;
      found.push(merchant);
    }
    return found.length && new Set(found.map((m) => m.categoryId)).size === 1 ? found[0] : null;
  }

  /**
   * A shop's name read with the words beside it in every field that names it (options.reading). The span marks words
   * of the shop's own name ("card factory"). A payment to a person in who was paid (`payee`) also sets aside a shop
   * named in the details.
   */
  function qualified(found: ShopFound, name: NameInField, payee: Field | null,
    repeatedNames: () => readonly NameInField[]): ShopFound | null {
    if (withheld.has(found.categoryId)) return null;
    const shop = shops.has(found.categoryId);
    if (!reading || (!shop && !personCategories.has(found.categoryId))) return found;
    if (payee && phrasesIn(people, payee.words, payee.start).length) return null;
    const names = [name, ...repeatedNames()];
    const beside = (index: Phrases, includePrefix = false) =>
      names.some(({ field, span }) =>
        phrasesIn(index, field.words, includePrefix ? 0 : field.start).some(([first, end]) => first < span[0] || end > span[1]));
    if (beside(people)) return null;
    if (!shop) return found;
    if (beside(bills, true) || beside(cards)) return null;
    if (movesFrom.has(found.categoryId)) for (const move of moves) {
      if (beside(move.words)) return { ...found, categoryId: move.categoryId };
    }
    return found;
  }

  function decide(payment: SortingPayment, towns: readonly string[] = []): ShopDecision {
    const money = moneyOf(payment.amount);
    const details = payment.description ?? payment.bookingText ?? "";
    const payeeField = cardMerchant(payment.counterparty ?? "")?.merchant ?? payment.counterparty ?? "";
    const detailField = cardMerchant(details)?.merchant ?? details;
    const payee = readField(payeeField), detail = readField(detailField);
    // Who was paid: the counterparty, or the description when the counterparty has no words.
    const named = payee.words.length > 0;
    const otherText = reading && payment.description != null && payment.bookingText !== details ? payment.bookingText : undefined;
    const memoField = otherText ? cardMerchant(otherText)?.merchant ?? otherText : "";
    const memo = memoField ? readField(memoField) : null;
    let namesByField: Map<Field, Map<string, NameInField[]>> | undefined;
    // Names in the other fields can qualify a contender without entering the order of contenders.
    const repeatedNames = (found: ShopFound, field: Field): NameInField[] => {
      const identity = qualifierIdentity(found.name);
      const repeats: NameInField[] = [];
      for (const [other, text] of [[payee, payeeField], [detail, detailField], [memo, memoField]] as const) {
        if (!other || other === field || !other.words.some((word) => qualifierStarts.has(word))) continue;
        namesByField ??= new Map();
        let names = namesByField.get(other);
        if (!names) {
          const matchesByName = new Map<string, NameInField[]>();
          names = matchesByName;
          namesByField.set(other, matchesByName);
          const add = (name: string, span: readonly [number, number]) => {
            const key = qualifierIdentity(name);
            const matches = matchesByName.get(key) ?? [];
            matches.push({ field: other, span });
            matchesByName.set(key, matches);
          };
          const rules = find(handWritten, other.words);
          const matches = find(brands, other.brandWords).filter((m) => m.entry.words.length > 1 || m.start === other.start);
          for (const m of [...contenders(rules, rules, money), ...contenders(matches, [...rules, ...matches], money)]) {
            add(m.entry.words.join(" "), [m.start, m.end]);
          }
          const merchant = merchantOf(readPayment({ description: text }), towns);
          if (merchant && applies(merchant.direction, money)) {
            add(merchant.name, [other.start, other.start + merchant.name.split(" ").length]);
          }
        }
        repeats.push(...names.get(identity) ?? []);
      }
      return repeats;
    };
    const qualify = (found: ShopFound, field: Field, span: readonly [number, number], personPayee: Field | null) => {
      if (!reading) return withheld.has(found.categoryId) ? null : found;
      return qualified(found, { field, span }, personPayee, () => repeatedNames(found, field));
    };
    let setAside = false;
    /** The first of `found` (places over both fields) that the reading keeps, as qualified. */
    const firstKept = (found: readonly Found[]): ShopFound | null => {
      for (const m of found) {
        const inPayee = m.start < payee.words.length;
        const field = inPayee ? payee : detail, shift = inPayee ? 0 : payee.words.length;
        const kept = qualify(shopFound(m), field, [m.start - shift, m.end - shift], !inPayee && named ? payee : null);
        if (kept) return kept;
        setAside = true;
      }
      return null;
    };
    const written = findIn(handWritten, payee.words, detail.words);
    const rule = firstKept(contenders(written, written, money));
    if (rule) return rule;
    // A merchant found for the other direction decides too: Uber's money in is a driver's payout, not a ride.
    const merchant = merchantOf(reading ? readPayment(payment) : shopPayment(payment), towns);
    if (merchant) {
      const { categoryId, direction, name } = merchant;
      if (!applies(direction, money)) return setAside ? NOT_A_SHOP : null;
      const who = named ? payee : detail, size = name.split(" ").length;
      const kept = qualify({ categoryId, name, source: "merchant", direction, at: null }, who, [who.start, who.start + size], null);
      if (kept) return kept;
      setAside = true;
    }
    // A hand-written name for the other direction also hides the brands inside it.
    const head = named ? payee.start : payee.words.length + detail.start;
    const branded = (options.fieldsApart
      ? findIn(brands, payee.brandWords, detail.brandWords)
      : find(brands, shopWords(withoutShopReferences(`${payeeField} ${detailField}`))))
      .filter((m) => !reading || m.entry.words.length > 1 || m.start === head);
    return firstKept(contenders(branded, [...written, ...branded], money)) ?? (setAside ? NOT_A_SHOP : null);
  }

  const shopOnly = (decision: ShopDecision) => decision === NOT_A_SHOP ? null : decision;
  return {
    rules,
    match: (payment, towns) => shopOnly(decide(payment, towns))?.categoryId ?? null,
    find: (payment, towns) => shopOnly(decide(payment, towns)),
    decide,
  };
}
