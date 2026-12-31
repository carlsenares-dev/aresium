import { hasWholeCurrencyUnits, isReadableCurrency } from "../currencies.js";
import { parseAmountStrict } from "../readers/values.js";
import { CURRENCY_SIGNS, KRONE_BY_PHONE } from "./words.js";

export type Price = {
  amount: number;
  start: number;
  end: number;
  units: CurrencyToken[];
  uncertain?: boolean;
};

type CurrencyToken = { codes: string[]; start: number; end: number };

export const unitCodes = (price: Price) => new Set(price.units.flatMap((unit) => unit.codes));

const signPattern = (sign: string) => sign.replace(/[.$]/g, "\\$&");
const symbolPattern = CURRENCY_SIGNS.filter(([sign]) => !/^\p{L}/u.test(sign))
  .map(([sign]) => signPattern(sign)).join("|");
const namedPattern = CURRENCY_SIGNS.filter(([sign]) => /^\p{L}/u.test(sign))
  .map(([sign]) => signPattern(sign)).join("|");
const NAMED_UNIT = `(?:${namedPattern}|[A-Z]{3})`;
const UNIT = new RegExp(`(?<!\\p{L})(?:[A-Z]{3}(?:\\s*\\/\\s*[A-Z]{3})+|${NAMED_UNIT})(?!\\p{L})|${symbolPattern}`, "gu");
const FRANC_CODES = new Set(["CHF", "BIF", "CDF", "DJF", "GNF", "KMF", "RWF", "XAF", "XOF", "XPF"]);
export const SHARED_SIGNS: Readonly<Record<string, ReadonlySet<string>>> = {
  $: new Set(["USD", "AUD", "BBD", "BMD", "BND", "BSD", "BZD", "CAD", "FJD", "GYD", "HKD",
    "JMD", "KYD", "LRD", "NAD", "NZD", "SBD", "SGD", "SRD", "TTD", "TWD", "XCD"]),
  "C$": new Set(["CAD", "NIO"]), "¥": new Set(["JPY", "CNY"]),
  "Fr.": FRANC_CODES, Fr: FRANC_CODES, lei: new Set(["RON", "MDL"]), kr: new Set(Object.values(KRONE_BY_PHONE)),
};
const signs = new Map(CURRENCY_SIGNS);

// Two decimal places, with grouping and either sign position. Leave dates, times and percentages out.
const NUMBER = /(\d{1,3}(?:[.,']\d{3})+|\d+)([.,])(\d{2})(?![\p{N}]|[.,]\d)(\s?[-−])?/u.source;
const SPACED_NUMBER = /(\d{1,3}(?:[ .,'\u00a0\u202f]\d{3})+|\d+)([.,])(\d{2})(?![\p{N}]|[.,]\d)(\s?[-−])?/u.source;
const WHOLE = /(\d{1,3}(?:[ .,'\u00a0\u202f]\d{3})+|\d+)()()(?![\d.,'])(\s?[-−])?/u.source;
const amountPattern = (prefix: string, number = NUMBER) => new RegExp(
  `(?<![\\p{L}\\p{N}.,'])([-−–]\\s?)?(?:${prefix})?\\s?${number}`, "gu",
);
const AMOUNT = amountPattern(String.raw`(US\$|CA\$|AU\$|R\$|[€£$]|EUR|CHF|GBP|USD)`);
const PREFIX = `(${NAMED_UNIT}|${symbolPattern})(?!\\p{L})`;
const AMOUNT_WITH_UNIT = amountPattern(PREFIX, SPACED_NUMBER);
const WHOLE_WITH_UNIT = amountPattern(PREFIX, WHOLE);

/** OCR reads 0 as O inside prices. Only a piece that is a price apart from its Os changes. */
const PRICE_WITH_OS = /^([-−]?[€£$]?)([\dOo]+(?:[.,'][\dOo]{3})*[.,][\dOo]{2})([-−]?[A-Z€£$]?)$/;
const zeroes = (text: string) => text.split(/(\s+)/).map((piece) => {
  const m = PRICE_WITH_OS.exec(piece);
  return m && /\d/.test(m[2]) ? m[1] + m[2].replace(/[Oo]/g, "0") + m[3] : piece;
}).join("");

function codeOf(token: string): string | undefined {
  return SHARED_SIGNS[token] ? token : signs.get(token) ?? (isReadableCurrency(token) ? token : undefined);
}

export function currencyTokens(text: string): CurrencyToken[] {
  return [...text.matchAll(UNIT)].flatMap((m) => {
    const codes = m[0].split(/\s*\/\s*/).map(codeOf);
    return codes.every((code) => code !== undefined) ? [{ codes, start: m.index!, end: m.index! + m[0].length }] : [];
  });
}

function bindUnits(text: string, prices: Price[]): void {
  let shared: { token: CurrencyToken; left: Price; right: Price }[] = [];
  for (const token of currencyTokens(text)) {
    const { start, end } = token;
    const left = prices.find((price) => price.end <= start && /^\s*\(?\s*$/.test(text.slice(price.end, start)));
    const right = prices.find((price) => price.start >= end && /^\s*\)?\s*:?\s*[-−–]?\s*$/.test(text.slice(end, price.start)));
    if (left?.end === start && right?.start !== end) left.units.push(token);
    else if (right?.start === end && left?.end !== start) right.units.push(token);
    else if (left && right) shared.push({ token, left, right });
    else (left ?? right)?.units.push(token);
  }

  // Resolve a token between two prices when one price already has a unit. Apply each round together.
  while (shared.length) {
    const assigned = shared.filter(({ left, right }) => !!left.units.length !== !!right.units.length);
    if (!assigned.length) break;
    const owners = assigned.map(({ token, left, right }) => ({ token, price: left.units.length ? right : left }));
    for (const { token, price } of owners) price.units.push(token);
    shared = shared.filter((token) => !assigned.includes(token));
  }
  for (const { token, left, right } of shared) {
    const leftCodes = unitCodes(left), rightCodes = unitCodes(right);
    if (token.codes.every((code) => leftCodes.has(code)) || token.codes.every((code) => rightCodes.has(code))) continue;
    left.uncertain = right.uncertain = true;
  }
}

/**
 * Text recognition can leave a space behind the decimal mark of widely set print ("17, 48"). House numbers, quantities,
 * litres, times and days look the same, so only a number with its currency beside it is closed.
 */
const SPACED_DECIMAL = /(?<![\p{L}\p{N}.,']|\d[.,] )(\d{1,3}(?:[.,']\d{3})+|\d+)([.,]) (\d{2})(?!\p{N}|\s?[.,:/]\s?\d)/gu;
export function closedDecimals(text: string): string {
  const units = currencyTokens(text);
  return text.replace(SPACED_DECIMAL, (found: string, whole: string, mark: string, fraction: string, at: number) => {
    const end = at + found.length;
    return units.some((unit) => unit.end <= at ? !text.slice(unit.end, at).trim()
      : unit.start >= end && !text.slice(end, unit.start).trim()) ? `${whole}${mark}${fraction}` : found;
  });
}

export const priceText = (raw: string) => zeroes(raw).replace(/’/g, "'").replace(/(\d)\s*[xX*]\s*(\d)/g, "$1 x $2");

export function amountsIn(text: string, withCurrency = false): Price[] {
  return pricesIn(priceText(text), withCurrency ? AMOUNT_WITH_UNIT : AMOUNT, withCurrency);
}

export function wholeAmountsIn(text: string): Price[] {
  return pricesIn(priceText(text), WHOLE_WITH_UNIT, true).filter((price) =>
    [...unitCodes(price)].some(hasWholeCurrencyUnits));
}

function pricesIn(text: string, pattern: RegExp, withCurrency: boolean): Price[] {
  const prices: Price[] = [];
  for (const m of text.matchAll(pattern)) {
    const [, sign, unit, whole, separator, fraction, trailing] = m;
    const end = m.index! + m[0].length;
    if (/^\s?(?:%|uhr\b|h\b)/iu.test(text.slice(end))) continue;
    // A code may touch a price. An arbitrary word touching digits is not part of a price.
    if (withCurrency && unit && codeOf(unit) === undefined && m[0].includes(unit + whole)) continue;
    const digits = withCurrency ? whole.replace(/\s/g, "") : whole;
    const value = parseAmountStrict(`${(sign ?? "").trim()}${digits}${separator}${fraction}${(trailing ?? "").trim()}`,
      separator === "," || (!separator && whole.includes(".")) ? "de" : "en");
    if (value === null) continue;
    const start = end - (trailing?.length ?? 0) - fraction.length - separator.length - whole.length;
    prices.push({ amount: Number(value), start, end, units: [] });
  }
  if (withCurrency) bindUnits(text, prices);
  return prices;
}

/** A currency token, optionally parenthesised, filling the given field. */
export function currencyField(text: string): string | undefined {
  const token = currencyFieldToken(text);
  return token?.codes.length === 1 ? token.codes[0] : undefined;
}

export function currencyFieldToken(text: string): CurrencyToken | undefined {
  const field = text.trim().replace(/^\(\s*(.*?)\s*\)$/, "$1");
  const [unit] = currencyTokens(field);
  return unit?.start === 0 && unit.end === field.length ? unit : undefined;
}

/** True for a line consisting only of one price and its unit. */
const BARE_PRICE = new RegExp(`^\\s*[-−–]?\\s*${SPACED_NUMBER}\\s*$`, "u");
const BARE_WHOLE = new RegExp(`^\\s*[-−–]?\\s*${WHOLE}\\s*$`, "u");
function withoutUnits(text: string): string {
  return text.replace(UNIT, (token) => currencyFieldToken(token) ? "" : token)
    .replace(/’/g, "'").replace(/\(\s*\)/g, "").replace(/^\s*:/, "");
}

export function barePrice(text: string, whole = false): boolean {
  const field = zeroes(withoutUnits(text));
  return BARE_PRICE.test(field) || (whole && BARE_WHOLE.test(field));
}
