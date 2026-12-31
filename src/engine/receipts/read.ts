// A receipt's text, as the iPhone's Vision read it, → shop, date, total, currency and card or cash. The register's
// signed QR code wins where it speaks (./register-code.ts); otherwise the printed lines are read with the words of
// ./words.ts. The reading carries the evidence for its currency and the certainty of its amount.
import { sameCurrency } from "../readers/compat/util.js";
import { readerCurrency } from "../readers/currency.js";
import { parseDate } from "../readers/values.js";
import { displayName, numberProblem } from "../readers/finish.js";
import { shopWords } from "../sorting/shop-words.js";
import { findShop, type ShopFound } from "../sorting/starter-rules.js";
import { amountsIn, barePrice, closedDecimals, currencyField, currencyFieldToken, currencyTokens, unitCodes, priceText, wholeAmountsIn, SHARED_SIGNS, type Price } from "./prices.js";
import { readRegisterCode } from "./register-code.js";
import { receiptRows, type Observation } from "./rows.js";
import {
  CURRENCY_SIGNS, FUZZY_KINDS, FUZZY_MIN_LENGTH, ISO_CURRENCIES, KRONE_BY_PHONE, RECEIPT_WORDS, SHARED_WORDS, STREET_ENDINGS,
  type Language, type WordKind, type WordTable,
} from "./words.js";

export type { Observation } from "./rows.js";
export type { Language } from "./words.js";

/**
 * What the app sends: Vision's text pieces and the payloads of any QR codes or barcodes on the receipt, and optionally
 * the currency a receipt that names none is read as (`assumedCurrency`, a readable code; without it EUR).
 */
export type ReceiptInput = { observations: readonly Observation[]; codes?: readonly string[]; assumedCurrency?: string };

export type ReceiptReading = {
  /** The shop's name as printed (a chain's name as the list knows it, e.g. "REWE"), or null. */
  shop: string | null;
  /** The shop list's category id for the shop ("groceries"), or null when the shop is not on the list. */
  categoryId: string | null;
  /** `YYYY-MM-DD` and `HH:MM` (24 hours), or null. */
  date: string | null;
  time: string | null;
  /** The amount paid, in `currency`; null when no amount could be found. */
  total: number | null;
  /**
   * Currency code; when the receipt names no currency, the input's `assumedCurrency` or else "EUR". Null when the
   * currency is open. A register code's total is always EUR.
   */
  currency: string | null;
  /** Evidence for the currency of the total, included when the input supplies an assumed currency. */
  currencySource?: "stated" | "symbol" | "inferred" | "assumed" | "ambiguous";
  method: "card" | "cash" | null;
  /** The language whose receipt words matched, for the app's check window; null when none did. */
  language: Language | null;
  /** "code" when the register's QR code was read (its total, payment and time win over the printed text). */
  from: "code" | "text";
  /** The receipt's lines, top to bottom: what the app keeps instead of a photo (Cyrillic/Greek look-alikes made Latin). */
  rows: string[];
  /** True when the value came from the code or a clear line; false for a fallback (the app asks those first). */
  sure: { shop: boolean; date: boolean; total: boolean; method: boolean };
};

// ── The words ─────────────────────────────────────────────────────────────────────────────────────────────

type Phrase = { words: string[]; kind: WordKind; language: Language | null };
const phrasesOf = (table: WordTable, language: Language | null): Phrase[] =>
  Object.entries(table).flatMap(([kind, list]) => (list ?? []).map((text) => ({ words: shopWords(text), kind: kind as WordKind, language })));
const PHRASES: Phrase[] = [
  ...Object.entries(RECEIPT_WORDS).flatMap(([language, table]) => phrasesOf(table, language as Language)),
  ...phrasesOf(SHARED_WORDS, null),
].filter((p) => p.words.length > 0);
const BY_FIRST_WORD = new Map<string, Phrase[]>();
for (const p of PHRASES) BY_FIRST_WORD.set(p.words[0], [...(BY_FIRST_WORD.get(p.words[0]) ?? []), p]);
const FUZZY = PHRASES.filter((p) => p.words.length === 1 && FUZZY_KINDS.includes(p.kind) && p.words[0].length >= FUZZY_MIN_LENGTH);
const LANGUAGES = Object.keys(RECEIPT_WORDS) as Language[];

/** True when a and b differ by at most one letter added, dropped or changed. */
function nearlySame(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

type Hit = { start: number; end: number; kind: WordKind; language: Language | null; fuzzy: boolean; phrase: string };

/** The receipt words in a line; a match inside a longer one gives way to it. */
function hitsIn(words: readonly string[]): Hit[] {
  const hits: Hit[] = [];
  for (let start = 0; start < words.length; start++) {
    for (const p of BY_FIRST_WORD.get(words[start]) ?? []) {
      const end = start + p.words.length;
      if (end <= words.length && p.words.every((w, k) => words[start + k] === w)) {
        hits.push({ start, end, kind: p.kind, language: p.language, fuzzy: false, phrase: p.words.join(" ") });
      }
    }
  }
  words.forEach((word, i) => {
    if (word.length < FUZZY_MIN_LENGTH - 1 || !/\p{L}/u.test(word) || hits.some((h) => h.start <= i && i < h.end)) return;
    for (const p of FUZZY) {
      if (nearlySame(word, p.words[0])) hits.push({ start: i, end: i + 1, kind: p.kind, language: p.language, fuzzy: true, phrase: p.words[0] });
    }
  });
  return hits.filter((h) => !hits.some((o) => o.start <= h.start && o.end >= h.end && o.end - o.start > h.end - h.start));
}

// ── Amounts, dates and times in a line ────────────────────────────────────────────────────────────────────

type DateHit = { day: string; ambiguous: boolean; utc: boolean };

// Month names in the seven languages (shopWords spelling: "März" → "maerz", "août" → "aout"); a word counts when it
// is a name or the start of one, at least three letters ("Okt", "févr.", "sept"). "mrt" is Dutch for maart.
const MONTH_NAMES: readonly (readonly string[])[] = [
  ["january", "januar", "janvier", "gennaio", "enero", "januari", "janeiro", "jaenner"],
  ["february", "februar", "fevrier", "febbraio", "febrero", "februari", "fevereiro"],
  ["march", "maerz", "mars", "marzo", "maart", "marco", "mrt"],
  ["april", "avril", "aprile", "abril"],
  ["may", "mai", "maggio", "mayo", "mei", "maio"],
  ["june", "juni", "juin", "giugno", "junio", "junho"],
  ["july", "juli", "juillet", "luglio", "julio", "julho"],
  ["august", "aout", "agosto", "augustus"],
  ["september", "septembre", "settembre", "septiembre", "setembro"],
  ["october", "oktober", "octobre", "ottobre", "octubre", "outubro"],
  ["november", "novembre", "noviembre", "novembro"],
  ["december", "dezember", "decembre", "dicembre", "diciembre", "dezembro"],
];
const monthOf = (word: string): number | null => {
  const w = shopWords(word)[0] ?? "";
  if (w.length < 3) return null;
  const index = MONTH_NAMES.findIndex((names) => names.some((name) => name.startsWith(w)));
  return index < 0 ? null : index + 1;
};
const fullYear = (y: string) => (y.length === 2 ? `20${y}` : y);

/**
 * Dates in a line. Dots are always day first (27.10.2026); slashes and dashes day first, or month first on a dollar
 * receipt, each falling back to the other order when it is impossible; ISO dates (2025-01-15) as they are. The
 * reading itself is values.ts's parseDate.
 */
function datesIn(text: string, monthFirst: boolean): DateHit[] {
  const found: DateHit[] = [];
  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(T\d)?(?!\d)/g)) {
    const day = parseDate(`${m[1]}-${m[2]}-${m[3]}`, "YYYY-MM-DD");
    if (day) found.push({ day, ambiguous: false, utc: !!m[4] });
  }
  for (const m of text.matchAll(/(?<![\d./-])(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?![\d.]\d|\d)/g)) {
    const year = fullYear(m[4]);
    const dayFirst = parseDate(`${m[1]}.${m[3]}.${year}`, "DD.MM.YYYY");
    if (m[2] === ".") { if (dayFirst) found.push({ day: dayFirst, ambiguous: false, utc: false }); continue; }
    const monthFirstDay = parseDate(`${m[1]}/${m[3]}/${year}`, "MM/DD/YYYY");
    const day = monthFirst ? monthFirstDay ?? dayFirst : dayFirst ?? monthFirstDay;
    if (day) found.push({ day, ambiguous: !!dayFirst && !!monthFirstDay && dayFirst !== monthFirstDay, utc: false });
  }
  const named = [
    { re: /(?<!\d)(\d{1,2})\.?\s*(?:de\s+)?(\p{L}{3,})\.?,?\s*(?:de\s+)?(\d{4})(?!\d)/gu, d: 1, mo: 2, y: 3 },
    { re: /(?<!\p{L})(\p{L}{3,})\.?\s+(\d{1,2}),?\s+(\d{4})(?!\d)/gu, d: 2, mo: 1, y: 3 },
  ];
  for (const { re, d, mo, y } of named) {
    for (const m of text.matchAll(re)) {
      const month = monthOf(m[mo]);
      const day = month && parseDate(`${m[d]}.${month}.${m[y]}`, "DD.MM.YYYY");
      if (day) found.push({ day, ambiguous: false, utc: false });
    }
  }
  return found;
}

// Text recognition can leave spaces behind the dots of a widely set date ("28. 11.2025"). Only for a row that holds nothing
// but the day and a time, as anything else could make it a voucher's last day or the shop's name. Always to be checked.
const SPACED_DATE = /^\s*(\d{1,2})\. ?(\d{1,2})\. ?(\d{4})((?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)\s*$/;
const spacedDates = (text: string): DateHit[] => SPACED_DATE.test(text)
  ? datesIn(text.replace(SPACED_DATE, "$1.$2.$3$4"), false).map((hit) => ({ ...hit, ambiguous: true })) : [];

const pad = (n: number) => String(n).padStart(2, "0");
function timesIn(text: string): string[] {
  const times: string[] = [];
  for (const m of text.matchAll(/(?<![\d:.])(\d{1,2})(?::|h)(\d{2})(?::\d{2})?(?![\d])(?:\s*([ap])\.?\s?m\b\.?)?/giu)) {
    let hour = Number(m[1]);
    const minute = Number(m[2]);
    if (minute > 59) continue;
    if (m[3]) {
      if (hour < 1 || hour > 12) continue;
      hour = (hour % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
    } else if (hour > 23) continue;
    times.push(`${pad(hour)}:${pad(minute)}`);
  }
  return times;
}

// ── One line, read ────────────────────────────────────────────────────────────────────────────────────────

type Line = {
  index: number; text: string; words: string[]; hits: Hit[]; kinds: Set<WordKind>;
  amounts: Price[]; dates: DateHit[]; times: string[]; rate: boolean;
};
const has = (line: Line, ...kinds: WordKind[]) => kinds.some((k) => line.kinds.has(k));
const last = (line: Line) => line.amounts.at(-1)?.amount ?? null;
const cents = (n: number) => Math.round(n * 100);
const RATE_LABEL = /^\s*(?:rate|kurs)\b|\b(?:(?:exchange|conversion|exch\.?|fx)\s+rate|wechselkurs|umrechnungskurs|taux de change|tipo de cambio|tasso di cambio|taxa de câmbio|wisselkoers)\b/i;
const CHARGED = /^(?:cardholder charged|amount charged)\b/i;
const TRANSACTION_AMOUNT = /^transaction amount\b/i;
const PAYMENT = /^(?:cardholder charged|amount charged|transaction amount|billing amount|you pay|(?:card|payment|purchase|sale) amount|amount paid|payment|charged|charge|paid|visa|mastercard|amex)\b\s*:?\s*/i;

function isRate(text: string): boolean {
  if (RATE_LABEL.test(text)) return true;
  const [left, right] = text.split("=", 2);
  if (!right) return false;
  const [unit] = currencyTokens(left);
  if (!unit) return false;
  const number = (left.slice(0, unit.start) + left.slice(unit.end)).trim();
  return /^\d+(?:[ .,'’]\d+)*$/.test(number) && /\d/.test(right) && currencyTokens(right).length > 0;
}

function readLine(text: string, index: number, monthFirst: boolean, withCurrency = false): Line {
  if (withCurrency) text = priceText(text);
  const words = shopWords(text);
  const hits = hitsIn(words);
  const dates = datesIn(text, monthFirst);
  const times = timesIn(text);
  // A date line's numbers are not prices ("Fr 27.10. 14.32").
  const rate = withCurrency && isRate(text);
  const amounts = dates.length || rate ? [] : amountsIn(text, withCurrency);
  return { index, text, words, hits, kinds: new Set(hits.map((h) => h.kind)), amounts, dates, times, rate };
}

// ── Currency and language ─────────────────────────────────────────────────────────────────────────────────

// Signs only count next to prices; longer signs first ("US$" before "$"), each place in a line counted once.
const SIGNS = CURRENCY_SIGNS.map(([sign, code]) => {
  const escaped = sign.replace(/[.$]/g, "\\$&");
  return { code, re: new RegExp(/^\p{L}/u.test(sign) ? `(?<![\\p{L}])${escaped}(?![\\p{L}])` : escaped, "gu") };
});

// The currency the receipt names; undefined when it names none, null for an undecided "kr".
function currencyWithoutOptions(lines: Line[], totalLine: Line | null): string | null | undefined {
  const votes = new Map<string, number>();
  const vote = (code: string, weight: number) => votes.set(code, (votes.get(code) ?? 0) + weight);
  for (const line of lines) {
    const weight = line === totalLine ? 3 : 1;
    for (const code of line.text.match(/(?<![\p{L}])[A-Z]{3}(?![\p{L}])/gu) ?? []) if (ISO_CURRENCIES.includes(code)) vote(code, weight);
    if (!line.amounts.length) continue;
    let rest = line.text;
    for (const { code, re } of SIGNS) {
      const without = rest.replace(re, " ");
      if (without !== rest) { vote(code, weight); rest = without; }
    }
  }
  if (votes.size === 0) return undefined;
  const [best] = [...votes].sort((a, b) => b[1] - a[1]);
  if (best[0] !== "kr") return best[0];
  // "kr": the ISO code or the country's phone prefix decides; otherwise it stays open.
  const iso = ["SEK", "NOK", "DKK", "ISK"].find((code) => votes.has(code));
  if (iso) return iso;
  const all = lines.map((l) => l.text).join(" ");
  const phone = Object.keys(KRONE_BY_PHONE).find((prefix) => all.includes(prefix));
  return phone ? KRONE_BY_PHONE[phone] : null;
}

function languageOf(lines: Line[], currency: string | null): Language | null {
  const score = new Map<Language, Set<string>>();
  for (const line of lines) for (const h of line.hits) {
    if (h.language) score.set(h.language, (score.get(h.language) ?? new Set()).add(h.phrase));
  }
  let best: Language | null = null, bestScore = 0;
  const englishCurrency = sameCurrency(currency, "GBP") || sameCurrency(currency, "USD");
  for (const language of LANGUAGES) {
    // Pounds and dollars lean English when the words alone do not decide.
    const s = (score.get(language)?.size ?? 0) + (language === "en" && englishCurrency ? 0.5 : 0);
    if (s > bestScore) { best = language; bestScore = s; }
  }
  return score.size ? best : null;
}

// ── The total ─────────────────────────────────────────────────────────────────────────────────────────────

const STRENGTH: Partial<Record<WordKind, number>> = { due: 3, total: 2, amount: 1 };
const TOTAL_KINDS: WordKind[] = ["due", "total", "amount"];
const NEVER_TOTAL: WordKind[] = ["subtotal", "tax", "deposit", "tip", "other", "given", "change"];
type Candidate = { line: Line; price: Price; strength: number; fuzzy: boolean };
type Total = { price: Price | null; sure: boolean; line: Line | null; first: Line | null };

function totalWithoutOptions(lines: Line[]): Total {
  const candidates: Candidate[] = [];
  for (const line of lines) {
    const price = line.amounts.at(-1);
    if (!price || price.amount <= 0 || has(line, ...NEVER_TOTAL)) continue;
    const totalHits = line.hits.filter((h) => STRENGTH[h.kind]);
    if (!totalHits.length) continue;
    const strength = Math.max(...totalHits.map((h) => STRENGTH[h.kind]!));
    candidates.push({ line, price, strength, fuzzy: totalHits.every((h) => h.fuzzy) });
  }
  // The change maths: given − change = total, from the payment lines (the first total line and below).
  const paying = candidates.length ? lines.slice(candidates[0].line.index) : lines;
  const given = paying.find((l) => has(l, "given") && !has(l, "change", "card") && (last(l) ?? 0) > 0)
    ?? paying.find((l) => has(l, "cash") && !has(l, "card", "change", ...TOTAL_KINDS) && (last(l) ?? 0) > 0);
  const change = paying.find((l) => has(l, "change") && !has(l, "deposit") && last(l) !== null && last(l)! >= 0);
  const tender = given?.amounts.at(-1), returned = change?.amounts.at(-1);
  const byChange = tender && returned
    ? (cents(tender.amount) - cents(returned.amount)) / 100 : null;
  const tips = lines.filter((l) => has(l, "tip") && (last(l) ?? 0) > 0).map((l) => last(l)!);

  if (candidates.length) {
    const top = Math.max(...candidates.map((c) => c.strength));
    const best = candidates.filter((c) => c.strength === top);
    const amounts = [...new Set(best.map((c) => cents(c.price.amount)))];
    const confirmed = (c: Candidate) => byChange !== null && cents(c.price.amount) === cents(byChange);
    let pick: Candidate, sure: boolean;
    if (amounts.length === 1) {
      pick = best.find((c) => !c.fuzzy) ?? best[0];
      sure = !pick.fuzzy || confirmed(pick);
    } else {
      // Two totals that differ: a tip line explains the larger one (the amount paid), or the change maths picks one.
      const byTip = best.find((b) => best.some((a) => tips.some((t) => cents(a.price.amount) + cents(t) === cents(b.price.amount))));
      const explained = byTip ?? best.find(confirmed);
      pick = explained ?? best.at(-1)!;
      sure = !!explained && (!pick.fuzzy || confirmed(pick));
    }
    if (byChange !== null && !confirmed(pick)) sure = false;
    return { price: pick.price, sure, line: pick.line, first: candidates[0].line };
  }
  // No total line: the change maths when a printed amount confirms it, else the largest plain amount.
  const plain = lines.filter((l) => !has(l, "given", "change", "tax", "other", "deposit", "tip") && (last(l) ?? 0) > 0);
  if (byChange !== null && byChange > 0) {
    const settled = cents(byChange);
    for (const line of plain) {
      const price = line.amounts.find((p) => cents(p.amount) === settled);
      if (price) return { price: { ...price, amount: byChange }, sure: false, line, first: null };
    }
  }
  let largest: Line | null = null;
  for (const l of plain) if (!largest || last(l)! > last(largest)!) largest = l;
  return { price: largest?.amounts.at(-1) ?? null, sure: false, line: largest, first: null };
}

const CURRENCY_LABEL = /^(?:currency(?: code)?|ccy|währung|waehrung|devise|moneda|valuta)(?:\s*:\s*|\s+)/iu;
const KRONE_CODES = SHARED_SIGNS.kr;
const TOTAL_FOR_ALL = /^total for all items\b/i;

// A code and its symbol can describe the same price. Conflicting units are kept separate from missing units.
function singleUnit(units: Iterable<string>): string | undefined | null {
  const all = [...new Set(units)];
  return all.length < 2 ? all[0] : all.find((code) => all.every((unit) => unit === code ||
    SHARED_SIGNS[unit]?.has(code) || !!SHARED_SIGNS[unit] && SHARED_SIGNS[unit] === SHARED_SIGNS[code])) ?? null;
}

function differentUnit(a: string | null | undefined, b: string): boolean {
  return !!a && singleUnit([a, b]) === null;
}

// For date order, an ISO code needs a price or a currency label. "ALL SALES FINAL" is ordinary text.
function foreignToDollar(line: Line): boolean {
  const foreign = (code: string) => differentUnit("USD", code);
  if (line.amounts.some((price) => [...unitCodes(price)].some(foreign))) return true;
  if (CURRENCY_LABEL.test(line.text) && currencyFieldToken(line.text.replace(CURRENCY_LABEL, ""))?.codes.some(foreign)) return true;
  return currencyTokens(line.text).some(({ start, end, codes }) => {
    const token = line.text.slice(start, end);
    return CURRENCY_SIGNS.some(([sign]) => sign === token) && codes.some(foreign);
  });
}

function oneCurrency(prices: Price[], label?: string): boolean {
  return prices.every((price) => !price.uncertain) &&
    singleUnit([...prices.flatMap((price) => [...unitCodes(price)]), ...(label ? [label] : [])]) !== null;
}

function totalWords(text: string): Hit[] {
  return hitsIn(shopWords(text)).filter((hit) => TOTAL_KINDS.includes(hit.kind));
}

// Only complete total words and tax annotations may follow a total's price and its adjacent units.
function totalTrailer(text: string): boolean {
  if (/[^\p{L}\p{M}\s.,():]/u.test(text)) return false;
  const words = shopWords(text.replace(/(?:^|\s)[A-Z][\s.,():]*$/, ""));
  const hits = hitsIn(words).filter((hit) => !hit.fuzzy && [...TOTAL_KINDS, "tax"].includes(hit.kind));
  return words.every((word, i) => hits.some((hit) => i >= hit.start && i < hit.end)
    || ["incl", "inkl", "excl"].includes(word) && hits.some((hit) => hit.kind === "tax" && hit.start === i + 1));
}

function lastFieldEnd(price: Price): number {
  return Math.max(price.end, ...price.units.map((unit) => unit.end));
}

function hasSeparateDigits(line: Line, price: Price): boolean {
  const start = Math.min(price.start, ...price.units.map((unit) => unit.start));
  const separate = /(?:^|[^\p{L}\p{N}.,'])\d{1,3}\s+$/u;
  return separate.test(line.text.slice(0, start)) || separate.test(line.text.slice(0, price.start));
}

function amountWithSeparateDigits(line: Line, price: Price): { amount: number | null } | undefined {
  if (!hasSeparateDigits(line, price) && !/\d[ \u00a0\u202f]\d/u.test(line.text.slice(price.start, price.end))) return undefined;
  const decimal = amountsIn(line.text).filter((other) => other.start >= price.start && other.end <= price.end).at(-1);
  return { amount: decimal?.amount ?? null };
}

function totalBeforeComponent(candidate: Candidate | undefined): Price | undefined {
  if (!candidate || candidate.line.amounts.length < 2) return undefined;
  const { line, price } = candidate;
  const first = line.amounts.find((amount) => totalWords(line.text.slice(0, amount.start)).length);
  if (!first || first === price) return undefined;
  const between = hitsIn(shopWords(line.text.slice(first.end, price.start)));
  if (between.some(({ kind }) => NEVER_TOTAL.includes(kind))) return first;
}

// A row that ends in its amounts, with no words between or after them.
const onlyAmounts = (line: Line) => line.amounts.every((price, i) => {
  const next = line.amounts[i + 1];
  return !/\p{L}/u.test(line.text.slice(lastFieldEnd(price), next && Math.min(next.start, ...next.units.map((unit) => unit.start))));
});

// Net and tax make the gross, whatever the order of a tax table's columns: the one of three amounts, with no words
// between them, that the other two add up to.
function grossOf(line: Line): Price | undefined {
  if (line.amounts.length !== 3 || line.amounts.some(({ amount }) => amount < 0) || !onlyAmounts(line)) return undefined;
  const sum = line.amounts.reduce((all, { amount }) => all + cents(amount), 0);
  return line.amounts.find(({ amount }) => amount > 0 && 2 * cents(amount) === sum);
}

// A tax table's total row that lost its gross: net and tax add up to a total that another row names at least as clearly.
const isNetAndTax = ({ line, strength }: Candidate, totals: Candidate[]) => line.amounts.length === 2 && onlyAmounts(line)
  && totals.some((other) => other.line !== line && other.strength >= strength
    && cents(other.price.amount) === cents(line.amounts[0].amount) + cents(line.amounts[1].amount));

function priceByLastTotalWord(line: Line, taxTable: boolean): Price | undefined {
  if (line.amounts.length < 2) return undefined;
  const gross = taxTable ? grossOf(line) : undefined;
  if (gross) return gross;
  const lastTotal = Math.max(0, ...line.hits.filter(({ kind }) => TOTAL_KINDS.includes(kind)).map(({ end }) => end));
  if (!lastTotal) return undefined;
  const wordEnd = printedWords(line.text)?.[lastTotal - 1]?.end;
  const after = wordEnd === undefined ? undefined : line.amounts.find(({ start }) =>
    line.text.slice(0, start).normalize("NFC").length >= wordEnd);
  return after ?? line.amounts.at(-1);
}

function totalUnitPrefix(line: Line, price: Price): boolean {
  const prefix = price.units.find((unit) => unit.end <= price.start);
  if (!prefix) return true;
  const previous = line.amounts.filter((other) => other.end <= prefix.start).at(-1);
  if (previous) return totalTrailer(line.text.slice(lastFieldEnd(previous), prefix.start));
  const text = line.text.slice(0, prefix.start);
  if (TOTAL_FOR_ALL.test(text) && shopWords(text).length === 4) return true;
  const words = printedWords(text);
  const end = Math.max(0, ...totalWords(text).map((hit) => words?.[hit.end - 1]?.end ?? 0));
  return totalTrailer(text.slice(end));
}

function totalCandidate(line: Line): Candidate | undefined {
  const price = line.amounts.at(-1);
  if (!price || price.amount <= 0) return undefined;
  const prefix = line.text.slice(0, Math.min(price.start, ...price.units.map((unit) => unit.start)));
  const firstPrice = line.amounts[0];
  const heading = line.text.slice(0, Math.min(firstPrice.start, ...firstPrice.units.map((unit) => unit.start)));
  const headingHits = hitsIn(shopWords(heading));
  if (headingHits.some((hit) => NEVER_TOTAL.includes(hit.kind) && hit.kind !== "tax")) return undefined;
  const hits = [...totalWords(prefix), ...totalWords(line.text.slice(lastFieldEnd(price)))];
  if (!hits.length || headingHits.some((hit) => hit.kind === "tax" && hit.phrase !== "net")) return undefined;
  const strength = Math.max(...hits.map((hit) => STRENGTH[hit.kind]!));
  return { line, price, strength, fuzzy: hits.every((hit) => hit.fuzzy) };
}

function withWholePrice(line: Line): Line {
  if (line.amounts.length || line.dates.length || line.rate) return line;
  const amounts = wholeAmountsIn(line.text);
  return amounts.length ? { ...line, amounts } : line;
}

// OCR may put a total or payment heading on the row above its price.
function splitFields(lines: Line[]): Map<number, Line> {
  const fields = new Map<number, Line>();
  for (const [index, heading] of lines.entries()) {
    const next = lines[index + 1];
    if (!next || heading.amounts.length || next.dates.length || heading.rate || next.rate || fields.has(index - 1)) continue;
    const text = heading.text.replace(/:\s*$/, "");
    const payment = PAYMENT.exec(text);
    const unit = currencyTokens(text).at(-1);
    const unitStart = unit ? text.slice(0, unit.start).replace(/[\s(:]+$/, "").length : text.length;
    const label = text.slice(0, unitStart);
    const field = text.slice(unitStart).replace(/^\s*:\s*/, "").trim();
    const labelLength = shopWords(label).length;
    const isHeading = payment
      ? !text.slice(payment[0].length).trim() || !!currencyFieldToken(text.slice(payment[0].length))
      : (!field || !!currencyFieldToken(field)) &&
        totalWords(label).some((hit) => !hit.fuzzy && hit.start === 0 && hit.end === labelLength);
    if (!isHeading) continue;
    const joined = withWholePrice(readLine(`${text} ${next.text}`, next.index, false, true));
    const [price] = joined.amounts;
    if (joined.amounts.length !== 1) continue;
    const start = Math.min(price.start, ...price.units.filter((unit) => unit.start >= text.length).map((unit) => unit.start));
    if (/^[\s():]*$/.test(joined.text.slice(text.length, start))) fields.set(index, joined);
  }
  return fields;
}

type CurrencySource = NonNullable<ReceiptReading["currencySource"]>;
type ReceiptTotal = { amount: number | null; sure: boolean; line: Line | null; first: Line | null };
type ReceiptDecision = ReceiptTotal & { currency: string | null; source: CurrencySource; monthFirst: boolean };

/**
 * `again`: the second look at a receipt whose total wasn't clear. Only then may a tax table's columns speak; before, they
 * could outvote a total that is read well.
 */
function decideReceiptTotal(
  lines: Line[], assumed: string, code: ReturnType<typeof registerCode>, again = false,
): ReceiptDecision {
  const taxTable = again && lines.some((line) => has(line, "tax"));
  const split = splitFields(lines);
  const rates = lines.some((line) => line.rate);
  const fields = lines.flatMap((line, i) => split.has(i - 1) || line.rate ? [] : [split.get(i) ?? withWholePrice(line)]);
  const standaloneUnits = fields.flatMap((line) => currencyField(line.text) ?? []);
  const labelledUnit = singleUnit(fields.flatMap((line) => CURRENCY_LABEL.test(line.text)
    ? currencyFieldToken(line.text.replace(CURRENCY_LABEL, ""))?.codes ?? [] : []));
  const label = labelledUnit ?? undefined;

  const tokensOn = new Map(fields.map((line) => [line, currencyTokens(line.text.replace(TOTAL_FOR_ALL, "total"))
    .flatMap((token) => token.codes)]));
  const lineUnits = (line: Line) => tokensOn.get(line) ?? [];
  const payments = fields.flatMap((line, index) => {
    const match = PAYMENT.exec(line.text);
    const card = line.hits.some((hit) => hit.kind === "card" && hit.start === 0) && !has(line, ...TOTAL_KINDS);
    if (!match && !card) return [];
    const field = match ? line.text.slice(match[0].length) : line.text;
    const price = line.amounts.at(-1);
    const charged = CHARGED.test(line.text);
    const next = fields[index + 1];
    const trailingUnit = price && next?.index === line.index + 1 && currencyFieldToken(next.text);
    if (!price && !charged && !lineUnits(line).length) return [];
    const printed = lineUnits(line);
    const units = [...printed, ...(trailingUnit ? trailingUnit.codes : [])];
    const unit = singleUnit(units);
    return [{ line, price, units, unit, charged,
      complete: charged && !split.has(line.index - 1) && !!price && line.amounts.length === 1
        && barePrice(field, true) && price.amount > 0 && !price.uncertain && !!unit
        && singleUnit(printed) === unit && !SHARED_SIGNS[unit] }];
  });
  const paymentRows = new Set(payments.map(({ line }) => line));

  const totals = fields.flatMap((line) => {
    if (paymentRows.has(line)) return [];
    const candidate = totalCandidate(line);
    return candidate ? [candidate] : [];
  });
  const merchantCandidates = taxTable ? totals.filter((candidate) => !isNetAndTax(candidate, totals)) : totals;
  const candidates = merchantCandidates.length ? merchantCandidates : payments.flatMap(({ line }) => {
    if (rates || !TRANSACTION_AMOUNT.test(line.text)) return [];
    const candidate = totalCandidate(line);
    return candidate ? [candidate] : [];
  });
  const first = candidates[0]?.line ?? null;
  const top = Math.max(...candidates.map((candidate) => candidate.strength));
  const best = candidates.filter((candidate) => candidate.strength === top);
  const tips = fields.filter((line) => has(line, "tip") && !paymentRows.has(line)).flatMap((line) => line.amounts.slice(-1)).filter((price) => price.amount > 0);
  const hasTip = (base: Price, paid: Price) => tips.some((tip) => oneCurrency([base, tip, paid], label)
    && cents(base.amount) + cents(tip.amount) === cents(paid.amount));
  const paying = fields.filter((line) => (!first || line.index >= first.index) && !paymentRows.has(line));
  const tender = (paying.find((line) => has(line, "given") && !has(line, "change", "card") && (last(line) ?? 0) > 0)
    ?? paying.find((line) => has(line, "cash") && !has(line, "card", "change", ...TOTAL_KINDS) && (last(line) ?? 0) > 0))
    ?.amounts.at(-1);
  const returned = paying.find((line) => has(line, "change") && !has(line, "deposit") && (last(line) ?? -1) >= 0)?.amounts.at(-1);
  const changeApplies = (price: Price) => !!tender && !!returned && oneCurrency([tender, returned, price], label);
  const confirmsByChange = (price: Price) => changeApplies(price)
    && cents(tender!.amount) - cents(returned!.amount) === cents(price.amount);
  const oneTotal = best.length > 0 && best.every(({ price }) => cents(price.amount) === cents(best[0].price.amount))
    && (best.length === 1 || oneCurrency(best.map(({ price }) => price)));
  const explained = oneTotal ? undefined : best.find((paid) => best.some((base) => hasTip(base.price, paid.price)))
    ?? best.find(({ price }) => confirmsByChange(price));
  const selected = oneTotal ? best.find((candidate) => !candidate.fuzzy) ?? best[0] : explained ?? best.at(-1);
  const plain = fields.filter((line) => !has(line, "given", "change", "tax", "other", "deposit", "tip") && (last(line) ?? 0) > 0);
  const fallback = plain.find((line) => line.amounts.some(confirmsByChange))
    ?? plain.reduce<Line | null>((largest, line) => !largest || last(line)! > last(largest)! ? line : largest, null);
  const totalLine = selected?.line ?? fallback;
  if (code) return { amount: code.total, currency: "EUR", source: "stated", sure: true, line: totalLine, first, monthFirst: false };

  const namedUnit = (candidate: Candidate | undefined) => {
    if (!candidate) return undefined;
    const { line, price } = candidate;
    const attached = singleUnit(unitCodes(price));
    const trailer = line.text.slice(lastFieldEnd(price));
    // A parenthesised symbol can repeat an adjacent full code, as in "120,00 SEK (kr)".
    const repeated = /^\s*\(\s*([^()]+)\s*\)/.exec(trailer);
    const symbol = repeated && currencyField(repeated[1]);
    const tail = attached && symbol && SHARED_SIGNS[symbol]?.has(attached) ? trailer.slice(repeated![0].length) : trailer;
    return totalUnitPrefix(line, price) && totalTrailer(tail) ? attached : undefined;
  };
  const totalLineUnit = (line: Line, price: Price) => {
    // When the line prints one amount, an unbound code can still contradict its price or the currency label.
    return singleUnit(line.amounts.length === 1 ? lineUnits(line) : unitCodes(price));
  };
  const firstPrice = first?.amounts[0];
  const merchantUnit = first && firstPrice ? totalLineUnit(first, firstPrice) : undefined;
  const merchantCode = merchantUnit && label ? singleUnit([merchantUnit, label]) ?? merchantUnit : merchantUnit ?? label;
  const laterRows = first ? fields.filter((line) => line.index > first.index && !CURRENCY_LABEL.test(line.text)) : [];
  const otherOnTotal = !!firstPrice && first!.amounts.length > 1 && lineUnits(first!).some((unit) =>
    merchantCode ? differentUnit(merchantCode, unit) : !unitCodes(firstPrice).has(unit));
  const foreignRows = laterRows.filter((line) => lineUnits(line).some((unit) => differentUnit(merchantCode ?? assumed, unit)));
  const foreignPayment = first && payments.some(({ units, line }) => line.index < first.index &&
    units.some((unit) => differentUnit(merchantCode, unit)));
  const conversion = rates || otherOnTotal || foreignRows.length > 0 || foreignPayment;
  const candidate = conversion ? candidates[0] : selected;
  const price = (conversion ? firstPrice : selected?.price) ?? fallback?.amounts.find(confirmsByChange) ?? fallback?.amounts.at(-1);
  const ownUnit = candidate && price ? totalLineUnit(candidate.line, price) : undefined;
  const attached = conversion ? ownUnit : namedUnit(selected);
  const conflict = ownUnit === null || labelledUnit === null || !!label && differentUnit(ownUnit, label);
  const unit = conflict ? null : singleUnit([attached, label].filter((value): value is string => !!value));
  let amount = price?.amount ?? null;
  let currency: string | null = assumed;
  let source: CurrencySource = "assumed";
  let sure = !!selected && !selected.price.uncertain && !hasSeparateDigits(selected.line, selected.price)
    && (oneTotal || !!explained)
    && (!selected.fuzzy || confirmsByChange(selected.price))
    && (!changeApplies(selected.price) || confirmsByChange(selected.price));

  const symbolProposal = (symbol: string) => {
    if (SHARED_SIGNS[symbol].has(assumed)) return assumed;
    if (symbol !== "kr") return SHARED_SIGNS[symbol].values().next().value ?? null;
    const printed = new Set([...standaloneUnits, ...fields.flatMap((line) => line.amounts.flatMap((price) => [...unitCodes(price)]))]
      .filter((code) => KRONE_CODES.has(code)));
    if (printed.size) return printed.size === 1 ? [...printed][0] : null;
    const phones = fields.flatMap((line) => line.text.match(has(line, "phone") ? /\+\d+/g : /\+\d[\d ()-]{5,}/g) ?? []);
    const prefixes = Object.keys(KRONE_BY_PHONE).filter((prefix) => phones.some((phone) => phone.startsWith(prefix)));
    return prefixes.length === 1 ? KRONE_BY_PHONE[prefixes[0]] : null;
  };

  if ((!otherOnTotal && price?.uncertain) || unit === null) {
    currency = null;
    source = "ambiguous";
  } else if (unit) {
    currency = SHARED_SIGNS[unit] ? symbolProposal(unit) : unit;
    source = currency === null ? "ambiguous" : SHARED_SIGNS[unit] ? "symbol" : "stated";
  } else {
    const evidence = fields.flatMap((line) => conversion && (paymentRows.has(line) || first && line.index >= first.index)
      ? [] : line.amounts);
    const inferred = evidence.some((other) => other.uncertain) ? null : singleUnit(evidence.flatMap((other) => [...unitCodes(other)]));
    if (inferred !== undefined) {
      currency = inferred && SHARED_SIGNS[inferred] ? symbolProposal(inferred) : inferred;
      source = currency === null ? "ambiguous" : "inferred";
    }
  }

  const conflictingPayment = payments.some(({ unit, price }) => unit === null || price?.uncertain);
  // Decide before a possible conversion warning. A footer word can raise that warning even on a domestic slip.
  const domestic = assumed === "USD" && currency === "USD" && (source === "assumed" || source === "inferred")
    && !rates && !conflictingPayment && !fields.some(foreignToDollar);
  const monthFirst = currency === "USD" && source === "stated" || source === "symbol" && attached === "$" || domestic;
  const equivalent = laterRows.filter((line) => line.amounts.length === 1 && barePrice(line.text, true) && line.amounts[0].units.length);
  if (conversion) {
    const beforeComponent = totalBeforeComponent(candidate);
    const multiPriceTotal = !!candidate && candidate.line.amounts.length > 1;
    const charged = payments.filter((payment) => payment.charged);
    const [paid] = charged;
    const agrees = (base: Price, other: Price, unit?: string) => oneCurrency([base, other], unit)
      && (cents(base.amount) === cents(other.amount) || hasTip(base, other));
    if (!beforeComponent && !conflict && !conflictingPayment && charged.length === 1 && paid.complete && paid.price && paid.unit) {
      const paidPrice = paid.price, paidCode = paid.unit;
      const agreesWithMerchant = (other: Price) => !!firstPrice && (merchantCode || !unitCodes(other).has(paidCode))
        && agrees(firstPrice, other, merchantCode);
      const agreesWithPair = (other: Price) => agrees(paidPrice, other, paidCode) || agreesWithMerchant(other);
      const contradicts = (line: Line) => line !== paid.line && (
        lineUnits(line).some((unit) => differentUnit(paidCode, unit) && differentUnit(merchantCode, unit)) ||
        line.amounts.some((other) => other !== firstPrice && !has(line, "tip", "given", "change", "subtotal") && !agreesWithPair(other))
      );
      const otherPayments = merchantCode ? foreignRows : laterRows.filter((line) => lineUnits(line).length);
      if ((!firstPrice || !merchantCode || differentUnit(merchantCode, paidCode) || agreesWithMerchant(paidPrice))
        && (!first || !otherOnTotal || !contradicts(first))
        && !otherPayments.some(contradicts)
        && payments.every((other) => other === paid || !!other.price && agreesWithPair(other.price))
        && candidates.every(({ price }) => price === firstPrice || agreesWithPair(price))) {
        const check = amountWithSeparateDigits(paid.line, paidPrice);
        return { amount: check ? check.amount : paidPrice.amount, currency: paidCode,
          source: check ? "ambiguous" : "stated", sure: !check && !multiPriceTotal, line: paid.line, first, monthFirst };
      }
    }
    // A repeated total or a charge with conflicting units can leave just the currency open.
    const equalNamedTotals = candidates.length > 1 && foreignRows.every((line) => candidates.some((total) => total.line === line))
      && !payments.length && candidates.every((total) => total.line.amounts.length === 1 && !total.fuzzy
        && !hasSeparateDigits(total.line, total.price) && total.price.amount === amount);
    const conflictingUnitsOnly = payments.length === 1 && conflictingPayment && payments[0].unit === null
      && payments[0].line.amounts.length === 1 && payments[0].price?.amount === amount
      && candidates.length === 1 && first?.amounts.length === 1
      && !candidates[0].fuzzy && !hasSeparateDigits(first, firstPrice!)
      && !hasSeparateDigits(payments[0].line, payments[0].price!) && foreignRows.every((line) => line === payments[0].line);
    // Keep the merchant price when another currency is printed on the same row.
    const proposal = beforeComponent ?? (otherOnTotal ? firstPrice : candidate?.price) ?? price;
    const proposalLine = first ?? totalLine;
    const check = proposal && proposalLine && amountWithSeparateDigits(proposalLine, proposal);
    return { amount: check ? check.amount : proposal?.amount ?? null, currency, source: "ambiguous",
      sure: !multiPriceTotal && !check && !rates && (equalNamedTotals || conflictingUnitsOnly),
      line: first ?? totalLine, first, monthFirst };
  }

  if (conflictingPayment) source = "ambiguous";
  const totalRows = selected ? [selected.line] : fields.filter((line) => !paymentRows.has(line));
  for (const line of totalRows) {
    const proposal = priceByLastTotalWord(line, taxTable);
    if (!proposal) continue;
    const check = amountWithSeparateDigits(line, proposal);
    return { amount: check ? check.amount : proposal.amount, currency, source, sure: false, line, first, monthFirst };
  }

  let check = price && totalLine ? amountWithSeparateDigits(totalLine, price) : undefined;
  if (price) {
    const different = payments.filter((payment) => payment.line !== totalLine && payment.price
      && cents(payment.price.amount) !== cents(price.amount));
    const unexplained = different.some((payment) => !hasTip(price, payment.price!)
      && !(TRANSACTION_AMOUNT.test(payment.line.text) && hasTip(payment.price!, price)));
    if (unexplained || payments.some((payment) => payment.charged && !payment.price)) sure = false;
    else if (different.length) {
      amount = Math.max(price.amount, ...different.map((payment) => payment.price!.amount));
      const higher = amount > price.amount && different.find((payment) => payment.price!.amount === amount);
      if (higher) check ??= amountWithSeparateDigits(higher.line, higher.price!);
    }
    if (equivalent.length === 1 && hasTip(price, equivalent[0].amounts[0])) {
      const other = equivalent[0].amounts[0];
      if (other.amount > (amount ?? price.amount)) check ??= amountWithSeparateDigits(equivalent[0], other);
      amount = Math.max(amount ?? price.amount, other.amount);
    }
  }
  if (check) {
    amount = check.amount;
    sure = false;
  }
  return { amount, currency, source, sure, line: totalLine, first, monthFirst };
}

// ── Card or cash ──────────────────────────────────────────────────────────────────────────────────────────

/** From the payment lines (the total line and below): card words, or cash paid, given or changed. Both: null. */
function methodOf(lines: Line[]): "card" | "cash" | null {
  const card = lines.some((l) => has(l, "card") && !has(l, "other", "deposit"));
  const cash = lines.some((l) => !has(l, "card", "deposit") && (last(l) ?? 0) > 0 && has(l, "cash", "given", "change"));
  return card === cash ? null : card ? "card" : "cash";
}

// ── The date ──────────────────────────────────────────────────────────────────────────────────────────────

function dateOf(lines: Line[]): { date: string | null; time: string | null; sure: boolean } {
  let best: { line: Line; hit: DateHit; score: number } | null = null;
  const all: { hit: DateHit; score: number; utc: boolean }[] = [];
  for (const line of lines) for (const hit of line.dates) {
    // The purchase date stands with a time or a date word; coupon and best-before dates have validity words; the
    // register's TSE lines are in UTC, a day off near midnight.
    const utc = hit.utc || line.words.includes("tse");
    const score = (line.times.length ? 2 : 0) + (has(line, "date") ? 1 : 0) - (has(line, "validity") ? 3 : 0) - (utc ? 1 : 0);
    all.push({ hit, score, utc });
    if (!best || score > best.score) best = { line, hit, score };
  }
  if (!best) return { date: null, time: null, sure: false };
  const { line, hit } = best;
  const near = [line, lines[line.index + 1], lines[line.index - 1]].filter(Boolean);
  const time = near.find((l) => l.times.length)?.times[0] ?? null;
  const others = all.filter((d) => d.score >= 0 && !d.utc && d.hit.day !== hit.day);
  return { date: hit.day, time, sure: !hit.ambiguous && others.length === 0 };
}

// ── The shop ──────────────────────────────────────────────────────────────────────────────────────────────

const WEB = /https?:|www\.|@|\.(?:de|com|fr|it|es|nl|pt|ch|at|be|uk)\b/i;
function isAddress(line: Line): boolean {
  const t = line.text;
  if (/\d/.test(t) && (has(line, "street") || line.words.some((w) => STREET_ENDINGS.some((e) => w.length > e.length + 2 && w.endsWith(e))))) return true;
  return /\b\d{4,5}\s+\p{L}{2,}/u.test(t) // postcode and town
    || /\b\d{4}-\d{3}\b/.test(t) // Portugal
    || /\b\d{4}\s?[A-Z]{2}\b/.test(t) // the Netherlands
    || /\b[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}\b/.test(t) // the UK
    || /\b[A-Z]{2}\s\d{5}(?:-\d{4})?\b/.test(t); // the US
}
/** A line that can be a shop's name: not an address, phone number, tax id, date, register, payment or greeting line. */
function isNameLine(line: Line): boolean {
  const letters = (line.text.match(/\p{L}/gu) ?? []).length;
  const digits = (line.text.match(/\p{N}/gu) ?? []).length;
  if (letters < 2 || digits > letters || line.amounts.length || line.dates.length || line.times.length) return false;
  if (has(line, "due", "total", "amount", "subtotal", "tax", "card", "cash", "given", "change", "register", "greeting", "phone", "date", "validity")) return false;
  return !isAddress(line) && !WEB.test(line.text) && !/\b[A-Z]{2}\s?\d{8,12}\b/.test(line.text) && !/\d[\d\s/-]{5,}\d/.test(line.text);
}

/** The words of a line as printed, in step with shopWords (null when they do not line up). */
function printedWords(text: string): { index: number; end: number }[] | null {
  const tokens = [...text.normalize("NFC").matchAll(/[\p{L}\p{M}\p{N}'’‘`´]+|[&+]/gu)].filter((m) => shopWords(m[0]).length === 1);
  return tokens.length === shopWords(text).length ? tokens.map((m) => ({ index: m.index!, end: m.index! + m[0].length })) : null;
}
const chainLike = (found: ShopFound) => found.source !== "rule" || found.direction === "both";
const clean = (text: string) => text.replace(/\s+/g, " ").replace(/^[\s*#.,:;|-]+|[\s*#,:;|-]+$/g, "");

function shopIn(text: string, found: ShopFound, whole: boolean): string {
  if (whole && !chainLike(found)) return clean(text);
  const spans = found.at && printedWords(text);
  if (!spans || !found.at) return clean(text);
  return clean(text.slice(spans[found.at[0]].index, spans[found.at[1] - 1].end));
}

function shopOf(lines: Line[], itemsFrom: number, itemsTo: number): { shop: string | null; categoryId: string | null; sure: boolean } {
  const find = (text: string) => findShop({ counterparty: text, amount: -1 });
  // 1. The top lines (above the first price): a chain the list knows, as the list knows it ("REWE Markt GmbH" →
  //    "REWE"; also on a line with a receipt word: "Netto Marken-Discount", "Willkommen bei ALDI"), or another name
  //    the list sorts, as printed ("Bäckerei Schmidt"). The first name line may also start with a chain ("PENNY Markt").
  const top = lines.slice(0, Math.min(itemsFrom, 10))
    .filter((l) => !l.amounts.length && !l.dates.length && !l.times.length && !isAddress(l) && !WEB.test(l.text));
  for (const line of top) {
    const found = find(line.text);
    if (found && (chainLike(found) || isNameLine(line))) return { shop: shopIn(line.text, found, true), categoryId: found.categoryId, sure: true };
  }
  const header = top.filter(isNameLine);
  if (header.length) {
    const first = header[0].text.split(/\s+/)[0];
    const found = first ? find(first) : null;
    if (found && chainLike(found)) return { shop: clean(first), categoryId: found.categoryId, sure: true };
  }
  // 2. A chain's name anywhere outside the items (a logo printed as an image, the company line at the bottom); not
  //    on total and payment lines ("TOTAL" is also a chain of petrol stations).
  for (const line of lines) {
    if ((line.index >= itemsFrom && line.index < itemsTo) || has(line, "due", "total", "amount", "card", "cash", "given", "change")) continue;
    const found = find(line.text);
    if (found && chainLike(found)) return { shop: shopIn(line.text, found, false), categoryId: found.categoryId, sure: true };
  }
  // 3. The first line that is a name, without a category.
  return header.length ? { shop: clean(header[0].text), categoryId: null, sure: false } : { shop: null, categoryId: null, sure: false };
}

// ── The receipt ───────────────────────────────────────────────────────────────────────────────────────────

export function readReceipt(input: ReceiptInput): ReceiptReading {
  const assumed = readerCurrency(input?.assumedCurrency, "assumedCurrency");
  if (assumed === undefined) return readWithoutOptions(input);

  const rows = receiptRows(input?.observations ?? []);
  const code = registerCode(input);
  let lines = rows.map((text, i) => readLine(text, i, false, true));
  let total = decideReceiptTotal(lines, assumed, code);
  if (!total.sure) {
    const second = secondLook(rows, assumed, total);
    if (second) ({ lines, total } = second);
  }
  if (total.monthFirst) {
    for (const line of lines) line.dates = datesIn(line.text, true);
  }
  if (!lines.some((line) => line.dates.length)) {
    for (const line of lines) if (!line.amounts.length) line.dates = spacedDates(line.text);
  }
  const languageCurrency = total.source === "assumed" ? "EUR" : total.currency;
  return presentReceipt(rows, lines, total, total.currency, languageCurrency, code, total.source);
}

/**
 * A receipt whose total wasn't clear, read again with spaced decimals closed and its tax table understood. That is a better
 * guess, never a sure one: the person checks it. Nothing when the second look finds nothing new.
 */
function secondLook(rows: string[], assumed: string, before: ReceiptDecision): { lines: Line[]; total: ReceiptDecision } | undefined {
  const closed = rows.map(closedDecimals);
  const lines = closed.map((text, i) => readLine(text, i, false, true));
  const total = decideReceiptTotal(lines, assumed, undefined, true);
  if (total.amount === null || total.amount === before.amount && closed.every((text, i) => text === rows[i])) return undefined;
  return { lines, total: { ...total, sure: false } };
}

function readWithoutOptions(input: ReceiptInput): ReceiptReading {
  const rows = receiptRows(input?.observations ?? []);
  const firstPass = rows.map((text, i) => readLine(text, i, false));
  const dollars = sameCurrency(currencyWithoutOptions(firstPass, null), "USD");
  const lines = dollars ? rows.map((text, i) => readLine(text, i, true)) : firstPass;
  const total = totalWithoutOptions(lines);
  const named = currencyWithoutOptions(lines, total.line);
  const code = registerCode(input);
  return presentReceipt(rows, lines, { ...total, amount: code?.total ?? total.price?.amount ?? null, sure: !!code || total.sure },
    code ? "EUR" : named === undefined ? "EUR" : named, named ?? "EUR", code);
}

const registerCode = (input: ReceiptInput) => (input?.codes ?? []).map(readRegisterCode).find((c) => c !== null);

// Check the selected amount after any tip or conversion. A missing change amount on a torn slip is inconclusive.
function cashDisagrees(payment: Line[], total: ReceiptTotal, currency: string | null): boolean {
  if (total.amount === null || !currency || payment.some((line) => has(line, "change"))) return false;
  const amount = cents(total.amount);
  return payment.some((line, index) => {
    if (!has(line, "cash", "given") || has(line, "card", ...TOTAL_KINDS)) return false;
    const tender = withWholePrice(line).amounts.at(-1);
    if (!tender || cents(tender.amount) === amount) return false;
    // Change by its amount, whatever the slip calls it ("Rückgabe 0,80" below 5,00 for 4,20).
    const change = cents(tender.amount) - amount;
    if (change > 0 && payment.slice(index + 1).some((later) => !has(later, "other", "tax")
      && withWholePrice(later).amounts.some((price) => cents(price.amount) === change))) return false;
    // The reader without options does not attach units to its prices.
    return !currencyTokens(line.text).some(({ codes }) => codes.some((unit) => differentUnit(currency, unit)));
  });
}

function presentReceipt(
  rows: string[], lines: Line[], total: ReceiptTotal, currency: string | null, languageCurrency: string | null,
  code: ReturnType<typeof registerCode>, currencySource?: ReceiptReading["currencySource"],
): ReceiptReading {
  const firstAmount = lines.findIndex((l) => l.amounts.length > 0);
  const itemsFrom = firstAmount < 0 ? lines.length : firstAmount;
  const itemsTo = total.first?.index ?? total.line?.index ?? lines.length;
  const payment = lines.slice(total.first?.index ?? 0);
  const method = methodOf(payment);
  const date = dateOf(lines);
  const shop = shopOf(lines, itemsFrom, itemsTo);
  const reading: ReceiptReading = {
    shop: shop.shop, categoryId: shop.categoryId, date: date.date, time: date.time, total: total.amount, currency, method,
    language: languageOf(lines, languageCurrency), from: "text", rows,
    sure: { shop: shop.sure, date: date.sure, total: total.sure && !cashDisagrees(payment, total, currency), method: method !== null },
  };

  if (currencySource !== undefined) reading.currencySource = currencySource;
  if (!code) return reading;
  return {
    ...reading,
    from: "code",
    // A return or a zero sale is not a purchase. Keep the code's date even beside positive printed prices.
    total: code.total > 0 ? code.total : null,
    method: code.method ?? reading.method,
    date: code.date ?? reading.date,
    time: code.date ? code.time : reading.time,
    sure: { shop: shop.sure, date: code.date ? true : date.sure, total: code.total > 0, method: code.method !== null },
  };
}

/**
 * The reading as the app gets it (docs/odd-input.md): a total the engine cannot count (AMOUNT_LIMIT or more, or finer
 * than three decimals) is not found, and the shop's name and the rows are text a screen can show.
 */
export function finishedReceipt(reading: ReceiptReading): ReceiptReading {
  const countable = reading.total === null || numberProblem(reading.total) === null;
  return {
    ...reading,
    shop: displayName(reading.shop) || null,
    rows: reading.rows.map(displayName),
    ...(countable ? {} : { total: null, sure: { ...reading.sure, total: false } }),
  };
}
