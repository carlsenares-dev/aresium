import { BOOKING_TYPE, cardMerchant, payeeText, SHOP_PROCESSOR_PREFIX, type SortingPayment } from "./merchant.js";
import { PackedLocalPlaces, NO_LOCAL_CATEGORY } from "./local-places-packed.js";
import { townMatches } from "./towns.js";
import { shopWords } from "./shop-words.js";

/** Optional, separately loaded ODbL database. Never imported by the engine bundle. */
export type LocalPlacesData = {
  version: 1;
  attribution: string;
  source: string;
  dataDate: string;
  categories: readonly string[];
  towns: readonly string[];
  /** Sorted rows: name, national category (-1 requires a town), [town code, category code] pairs. */
  rows: readonly (readonly [string, number, readonly number[]])[];
};
export type LocalPlacesInput = LocalPlacesData | ArrayBuffer | Uint8Array | PackedLocalPlaces;
export type LocalPlacesIndex = LocalPlacesData | PackedLocalPlaces;
const packedIndexes = new WeakMap<object, PackedLocalPlaces>();
let installed: LocalPlacesIndex | undefined;

/** Validate once and keep only views on the supplied block. The host must not mutate or detach it. */
export function indexLocalPlaces(data: LocalPlacesInput): LocalPlacesIndex {
  if (data instanceof PackedLocalPlaces || "rows" in data) return data;
  let index = packedIndexes.get(data);
  if (!index) { index = new PackedLocalPlaces(data); packedIndexes.set(data, index); }
  return index;
}
/** Per engine/context. Passing null releases the installed index; loading does not enable matching. */
export function setLocalPlaces(data: LocalPlacesInput | null): void {
  const next = data === null ? undefined : indexLocalPlaces(data);
  installed = next; // A failed replacement leaves the previous index installed.
}
export function resolveLocalPlaces(option?: LocalPlacesInput | boolean): LocalPlacesIndex | undefined {
  return option === true ? installed : option ? indexLocalPlaces(option) : undefined;
}

export type LocalPlaceMatch = { categoryId: string; name: string; town: boolean };
export const localName = (text: string): string => shopWords(text).join(" ");

// This is a safety list, not a dictionary claim. Single words need eight letters in addition to this check.
// Shared by the builder and matcher, so a hand-supplied list cannot bypass the ordinary-word filter.
const ordinary = new Set(`adyen am an apotheke auf auszahlung baeckerei bahnhof beauty becker bei beim beleg berlin blumen cafe
  central daheim dank danke das dauerauftrag dem den der des deutschland die ein eine einkauf erde
  erstattung express familie fashion feuer filiale fischer freiheit freunde friseur fuer gehalt germany
  glueck gluecklich gutschrift hamburg heimat himmel hoffmann hotel im in international karte kartenzahlung
  klarna klein koch koeln kosmetik lastschrift leben leipzig liebe lieblingsplatz lieblingsstueck lohn luft
  markt meyer miete mit mitte mond mueller muenchen muller nexi oder ohne optik park parkplatz paypal
  pension post praxis privat raum rechnung restaurant richter royal rueckzahlung schaefer schmidt schneider
  schulz service services shopping sonne sparkasse stern stripe sumup supermarkt tankstelle terminal
  ueberweisung umbuchung und unterhalt verkauf vielen volksbank vom von wagner wasser weber wolf worldline
  zahlung zeit zentral zettle zuhause zum zur`.split(/\s+/u));
const phrases = new Set(["am bahnhof", "am markt", "am park", "vielen dank", "zum stern", "zur post", "zur sonne"]);
export function safeLocalName(name: string): boolean {
  const words = name.split(" ");
  const letters = name.replace(/[^\p{L}]/gu, "").length;
  return name === localName(name) && letters >= 8 && name.length <= 100
    && !phrases.has(name) && !(words.length === 1 && ordinary.has(name))
    && words.some((word) => word.length >= 3 && !ordinary.has(word))
    && !/\b(?:iban|eref|mref|gmbh|inhaber|doktor|dr)\b/u.test(name);
}

function rowFor(data: LocalPlacesData, name: string): LocalPlacesData["rows"][number] | undefined {
  let low = 0, high = data.rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (data.rows[middle][0] < name) low = middle + 1; else high = middle;
  }
  return data.rows[low]?.[0] === name ? data.rows[low] : undefined;
}

/** Exact whole merchants only: no substring, fuzzy, truncated-name or reference-field matches. */
export function findLocalPlace(payment: SortingPayment, input: LocalPlacesInput): LocalPlaceMatch | null {
  const data = indexLocalPlaces(input);
  // Incoming money can be wages, transfers or a seller payout. We deliberately leave refunds to learning.
  if (data.version !== 1 || !(typeof payment.amount === "number" && Number.isFinite(payment.amount) && payment.amount < 0)) return null;
  const raw = payeeText(payment);
  const card = cardMerchant(raw);
  if (card && !/^deu\b/u.test(raw.slice(card.merchant.length).trim())) return null;
  const clean = (text: string) => localName(text.toLowerCase().replace(BOOKING_TYPE, "").replace(SHOP_PROCESSOR_PREFIX, "")
    .split(/\b(?:eref|mref|cred|iban|bic|mandatsreferenz|glaeubiger-id|gläubiger-id)\s*[:+]/iu)[0]);
  const head = clean(card?.merchant ?? raw);
  const details = clean(payment.description ?? payment.bookingText ?? "");
  const explicitTown = card ? localName(card.town) : "";
  const found: LocalPlaceMatch[] = [];
  const consider = (name: string, tail: string) => {
    if (!safeLocalName(name)) return;
    const packed = data instanceof PackedLocalPlaces ? data : undefined;
    const row = packed ? undefined : rowFor(data as LocalPlacesData, name);
    const index = packed ? packed.rowFor(name) : -1;
    if (packed ? index < 0 : !row) return;
    const located = (text: string, town: string) => {
      const country = / (?:de|deu)$/u.test(text);
      return townMatches(text.replace(/ (?:de|deu)$/u, ""), town, country);
    };
    const location = (town: string) => (!tail && townMatches(explicitTown, town, true)) || located(tail, town)
      || (!tail && details.startsWith(`${name} `) && located(details.slice(name.length + 1), town));
    const categories = new Set<number>();
    if (packed) {
      for (let i = packed.matchOffsets[index]; i < packed.matchOffsets[index + 1]; i++) {
        if (location(packed.town(packed.matchTowns[i]))) categories.add(packed.matchCategories[i]);
      }
    } else {
      const json = data as LocalPlacesData;
      for (let i = 0; i < row![2].length; i += 2) if (location(json.towns[row![2][i]])) categories.add(row![2][i + 1]);
    }
    if (categories.size > 1) { found.push({ categoryId: "", name, town: true }); return; }
    const national = packed ? packed.nationalCategories[index] : row![1];
    const category = categories.size ? [...categories][0] : tail ? -1 : national;
    const categoryId = category < 0 || category === NO_LOCAL_CATEGORY ? undefined
      : packed ? packed.category(category) : (data as LocalPlacesData).categories[category];
    if (categoryId) found.push({ categoryId, name, town: categories.size === 1 });
  };
  consider(head, "");
  // Only suffixes of this merchant field can be locations. Unknown extra text blocks a shorter name.
  const words = head.split(" ");
  for (let cut = 1; cut < words.length; cut++) consider(words.slice(0, cut).join(" "), words.slice(cut).join(" "));
  const specific = found.some((match) => match.town) ? found.filter((match) => match.town) : found;
  return specific.length && new Set(specific.map((match) => match.categoryId)).size === 1 && specific[0].categoryId ? specific[0] : null;
}
