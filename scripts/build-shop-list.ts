// Builds Aresium's built-in shop lists from rules written by hand and brands from OpenStreetMap's
// name-suggestion-index (NSI), at a pinned version:
// - src/engine/sorting/shops.de.json from scripts/shop-list.de.ts, for every payment;
// - src/engine/sorting/shops.en.json from scripts/shop-list.en.ts, tried after the German list for payments imported
//   under a GBP or USD home (src/engine/sorting/starter-rules.ts).
// Both come from the same NSI file, so the one licence notice covers both. The full build checks and reads the pinned
// input in data/name-suggestion-index.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { DEFAULT_CATEGORIES, BUILT_IN_CATEGORIES } from "../src/engine/categories.js";
import { compileShopList, type ShopListData, type ShopReading } from "../src/engine/sorting/shop-matcher.js";
import { compactLength, shopWords } from "../src/engine/sorting/shop-words.js";
import * as germanDecisions from "./shop-list.de.js";
import type { Block } from "./shop-list.de.js";
import * as englishDecisions from "./shop-list.en.js";

export const NSI = {
  name: "name-suggestion-index",
  version: "8.0.20260918",
  generated: "2026-09-18T19:50:18.997Z",
  url: "https://cdn.jsdelivr.net/npm/name-suggestion-index@8.0.20260918/dist/json/nsi.min.json",
  sha256: "85752fb28977082f6e631636f1e9b8f97513947f75aaf1338c47ffa87207f513",
  homepage: "https://github.com/osmlab/name-suggestion-index",
  licence: "BSD-3-Clause",
  licenceText: [
    "Copyright 2026, name-suggestion-index contributors",
    "Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:",
    "1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.",
    "2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.",
    "3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.",
    "THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS \"AS IS\" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.",
  ],
} as const;

const root = new URL("../", import.meta.url);
const nsiFile = new URL("data/name-suggestion-index/nsi.min.json.gz", root);

export type ShopList = {
  about: string;
  nsi: { name: string; version: string; generated: string; url: string; sha256: string; homepage: string;
    licence: string; licenceText: readonly string[] };
  /** Hand-written word rules, in priority order: [category, names, direction, priorities, optional provider flag]. */
  rules: Block[];
  /** Hand-written names that count only as the whole merchant name (a merchant with a branch number and a street address are distinct). */
  merchants: Block[];
  /** Merchants without numbered branches: a number after their name is not a branch. */
  noBranches: string[];
  /** How the list's matcher reads a line (ShopReading); only in lists whose decisions have READING. */
  reading?: ShopReading;
  /** NSI brands by category; within NSI the more specific (longer) name wins. */
  brands: [string, string[]][];
  /** Plain-vowel spellings never used because they are other words. */
  plainVowelWords: string[];
};

type NsiItem = { displayName: string; locationSet: { include?: unknown[]; exclude?: unknown[] };
  matchNames?: string[]; tags: Record<string, string>; fromTemplate?: boolean };
type NsiFile = { _meta: { version: string }; nsi: Record<string, { items: NsiItem[] }> };

/** Every decision one list is built from, in the shape of scripts/shop-list.de.ts. */
export type Decisions = {
  OSM_CATEGORIES: Readonly<Record<string, string>>;
  SURNAME_TRADES: readonly string[];
  KEEP_SINGLE: readonly string[];
  SHORT_BRANDS: readonly string[];
  PLAIN_VOWEL_WORDS: readonly string[];
  MARKETPLACES: readonly string[];
  DENY: readonly string[];
  NSI_CONFLICTS: Readonly<Record<string, string | null>>;
  RULES: readonly Block[];
  MERCHANTS: readonly Block[];
  NO_BRANCHES: readonly string[];
  /** NSI paths whose matchNames are left out: facilities whose aliases name an operator or sponsor. */
  FACILITIES?: readonly string[];
  /** NSI names of a city, county or council as such, left out. */
  PUBLIC_BODY?: RegExp;
  /** How the list's matcher reads a line, written into the list as it is. */
  READING?: ShopReading;
};

/** One built-in list: where its decisions and its file are, which NSI brands are its own, and how it describes itself. */
export type Market = {
  decisions: Decisions;
  /** The decisions file, as error messages name it. */
  source: string;
  file: URL;
  about: string;
  /** The NSI tags that hold a brand's names, besides its matchNames; transit lists use their network and operator. */
  nameTags: readonly string[];
  inArea(item: NsiItem): boolean;
  /** Whether the NSI brands ship; without them the list holds only its hand-written part. */
  shipBrands: boolean;
};

const licenceNote = "Brand data © name-suggestion-index contributors, BSD-3-Clause (licence below).";

function codes(list: unknown[] | undefined): string[] {
  return (list ?? []).map((code) => String(code).toLowerCase());
}

// Germany, Europe, the European Union, Western Europe, the world, a German state, or a German brand's own area.
const GERMAN_AREAS = new Set([
  "001", "150", "155", "aldi-sued.geojson", "de", "eu", "konsum-dresden.geojson", "konsum-leipzig.geojson",
  "stadtmobil-suedbaden.geojson",
]);
function inGermany(item: NsiItem): boolean {
  if (codes(item.locationSet.exclude).includes("de")) return false;
  return codes(item.locationSet.include).some((code) => GERMAN_AREAS.has(code) || code.startsWith("de-"));
}

// The UK and the US, a sub-area of either ("gb-sct", "us-ca.geojson"), Northern America ("021") or Northern Europe
// ("154"): englishDecisions.AREAS. A code counts unless its own country is excluded.
function inUkOrUs(item: NsiItem): boolean {
  const excluded = codes(item.locationSet.exclude);
  const country = (code: string) => code === "021" ? "us" : code === "154" ? "gb" : code.slice(0, 2);
  return codes(item.locationSet.include).some((code) =>
    (englishDecisions.AREAS.includes(code) || code.startsWith("gb-") || code.startsWith("us-"))
    && !excluded.includes(country(code)));
}

export const GERMAN: Market = {
  decisions: germanDecisions,
  source: "scripts/shop-list.de.ts",
  file: new URL("src/engine/sorting/shops.de.json", root),
  about: "Aresium's built-in shop list for Germany. Generated by scripts/build-shop-list.ts from scripts/shop-list.de.ts "
    + `and the name-suggestion-index (nsi); do not edit by hand. ${licenceNote}`,
  nameTags: ["name", "brand", "name:de", "brand:de"],
  inArea: inGermany,
  shipBrands: true,
};

export const ENGLISH: Market = {
  decisions: englishDecisions,
  source: "scripts/shop-list.en.ts",
  file: new URL("src/engine/sorting/shops.en.json", root),
  about: "Aresium's built-in shop list for the UK and the US, tried after the German list for payments imported under a "
    + "GBP or USD home. Generated by scripts/build-shop-list.ts from scripts/shop-list.en.ts and the "
    + `name-suggestion-index (nsi); do not edit by hand. ${licenceNote}`,
  nameTags: ["name", "brand", "name:en", "brand:en"],
  inArea: inUkOrUs,
  shipBrands: englishDecisions.SHIP_BRANDS,
};

export const SHOP_LIST_FILE = GERMAN.file;

function handWrittenBlocks({ RULES, MERCHANTS, NO_BRANCHES, PLAIN_VOWEL_WORDS, READING }: Decisions):
  Pick<ShopList, "rules" | "merchants" | "noBranches" | "reading" | "plainVowelWords"> {
  return {
    rules: [...RULES],
    merchants: [...MERCHANTS].sort(byCategory),
    noBranches: [...NO_BRANCHES],
    ...READING ? { reading: READING } : {},
    plainVowelWords: [...PLAIN_VOWEL_WORDS],
  };
}

/** Refresh hand-written rules without fetching NSI or changing its pinned brands. */
export function refreshShopRules(before: ShopList | null, market: Market = GERMAN): ShopList {
  if (!before || before.nsi.sha256 !== NSI.sha256 || before.nsi.version !== NSI.version) {
    throw new Error("Offline refresh needs an existing shop list from the pinned NSI version");
  }
  // Turning the brands back on needs the full build: offline, a list without them stays without them. Every other part
  // comes from the decisions, so a part they no longer write leaves the list too.
  const { plainVowelWords, ...written } = handWrittenBlocks(market.decisions);
  return { about: before.about, nsi: before.nsi, ...written, brands: market.shipBrands ? before.brands : [], plainVowelWords };
}

const sha256 = (data: string) => createHash("sha256").update(data).digest("hex");
export async function loadNsi(): Promise<NsiFile> {
  const text = gunzipSync(await readFile(nsiFile)).toString("utf8");
  if (sha256(text) !== NSI.sha256) throw new Error("NSI input does not match the pinned SHA-256");
  const file = JSON.parse(text) as NsiFile;
  if (file._meta.version !== NSI.version) throw new Error(`NSI version ${file._meta.version}, expected ${NSI.version}`);
  return file;
}

function itemNames(path: string, item: NsiItem, market: Market): string[] {
  const keys = path.startsWith("transit/") ? ["network", "operator"] : market.nameTags;
  const aliases = market.decisions.FACILITIES?.includes(path) ? [] : item.matchNames ?? [];
  return [...keys.map((key) => item.tags[key]), ...aliases].filter((name): name is string => !!name);
}

const key = (name: string) => shopWords(name).join(" ");
const keySet = (names: readonly string[]) => new Set(names.map(key));
const umlautCount = (name: string) => (name.match(/[äöüß]/gu) ?? []).length;
const categoryOrder = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES].map((c) => c.id);
const byCategory = (a: readonly [string, ...unknown[]], b: readonly [string, ...unknown[]]) =>
  categoryOrder.indexOf(a[0]) - categoryOrder.indexOf(b[0]);

export type BuildReport = { list: ShopList; dropped: Record<string, string[]>; conflicts: string[] };

/**
 * Pure: one market's shop list from the NSI file and its decisions. Fails on an unknown category or an undecided
 * conflict. `germanList`, for a list tried after the German one: an NSI name the German list already sorts is left to
 * it, since its rules and merchants come first and a brand of the same name keeps its German place.
 */
export function buildShopList(nsi: NsiFile, market: Market = GERMAN, germanList?: ShopListData): BuildReport {
  const { DENY, KEEP_SINGLE, MARKETPLACES, MERCHANTS, NO_BRANCHES, NSI_CONFLICTS, OSM_CATEGORIES, PLAIN_VOWEL_WORDS,
    PUBLIC_BODY, RULES, SHORT_BRANDS, SURNAME_TRADES } = market.decisions;
  const known = new Set(categoryOrder);
  const ids = [...Object.values(OSM_CATEGORIES), ...RULES.map(([id]) => id), ...MERCHANTS.map(([id]) => id),
    ...Object.values(NSI_CONFLICTS).filter((id): id is string => id !== null)];
  for (const id of ids) if (!known.has(id)) throw new Error(`Unknown category id: ${id}`);
  for (const [id, , direction] of [...RULES, ...MERCHANTS]) {
    if (!["both", "in", "out"].includes(direction)) throw new Error(`Unknown direction for ${id}: ${direction}`);
  }
  const merchantNames = keySet(MERCHANTS.flatMap(([, names]) => names));
  for (const name of NO_BRANCHES) if (!merchantNames.has(key(name))) throw new Error(`NO_BRANCHES names no merchant: ${name}`);
  const deny = keySet(DENY), short = keySet(SHORT_BRANDS), keepSingle = keySet(KEEP_SINGLE), marketplaces = keySet(MARKETPLACES);
  // The engine's own matcher with the hand-written part only: a brand it already sorts never reaches NSI.
  // Without an amount every rule counts, whichever direction it is for.
  const handWritten = compileShopList({ rules: RULES, merchants: MERCHANTS, noBranches: NO_BRANCHES, brands: [],
    plainVowelWords: PLAIN_VOWEL_WORDS });
  const german = germanList ? compileShopList(germanList) : null;
  const dropped: Record<string, Set<string>> = {};
  const drop = (reason: string, name: string) => (dropped[reason] ??= new Set()).add(name);
  // key → { the spelling kept in the file, the categories its items point to }
  const found = new Map<string, { name: string; categories: Set<string> }>();
  for (const [path, categoryId] of Object.entries(OSM_CATEGORIES)) {
    for (const item of nsi.nsi[path]?.items ?? []) {
      if (item.fromTemplate || !market.inArea(item)) continue; // car makes copied into car repair; other countries
      for (const raw of itemNames(path, item, market)) {
        const name = raw.normalize("NFC").toLowerCase().trim();
        const k = key(name);
        const words = k.split(" ");
        const kept = german?.match({ counterparty: name }) ?? null;
        if (!/^[a-z0-9&+ ]+$/u.test(k)) drop("not in Latin letters", name);
        else if (!/[a-z]/u.test(k)) drop("no letters", name);
        else if (words.some((w) => marketplaces.has(w))) drop("marketplace or payment service", name);
        else if (kept === categoryId) drop("kept by the German list", name);
        // Reported separately, for review: the German list sorts this name into another category.
        else if (kept) drop("kept by the German list in another category", `${name} (${categoryId}; German list: ${kept})`);
        else if (deny.has(k)) drop("deny list", name);
        else if (PUBLIC_BODY?.test(k)) drop("a city, county or council", name);
        else if (compactLength(name) <= 3 && !short.has(k)) drop("three characters or fewer", name);
        else if (words.length === 1 && SURNAME_TRADES.includes(path) && !keepSingle.has(k)) drop("one word in a family-name trade", name);
        else {
          const covering = handWritten.match({ counterparty: name });
          if (covering) {
            // Reported separately: such a brand is sorted by the hand-written rule, so its category should agree.
            if (covering === categoryId) drop("covered by a hand-written rule", name);
            else drop("covered by a hand-written rule of another category", `${name} (${categoryId}; rule: ${covering})`);
            continue;
          }
          const entry = found.get(k) ?? { name, categories: new Set<string>() };
          // Keep the spelling with umlauts: it also yields the plain-vowel spelling some terminals print.
          if (umlautCount(name) > umlautCount(entry.name) || (umlautCount(name) === umlautCount(entry.name) && name < entry.name)) entry.name = name;
          entry.categories.add(categoryId);
          found.set(k, entry);
        }
      }
    }
  }
  const conflicts: string[] = [];
  const brands = new Map<string, Set<string>>();
  for (const [k, { name, categories }] of found) {
    let categoryId = categories.size === 1 ? [...categories][0] : undefined;
    if (Object.hasOwn(NSI_CONFLICTS, k)) {
      const decided = NSI_CONFLICTS[k];
      if (decided === null) { drop("in two categories, left out", name); continue; }
      categoryId = decided;
    } else if (categoryId === undefined) {
      conflicts.push(`${k}: ${[...categories].sort((a, b) => categoryOrder.indexOf(a) - categoryOrder.indexOf(b)).join(", ")}`);
      continue;
    }
    const names = brands.get(categoryId) ?? new Set<string>();
    names.add(name);
    brands.set(categoryId, names);
  }
  const { plainVowelWords, ...written } = handWrittenBlocks(market.decisions);
  const list: ShopList = {
    about: market.about,
    nsi: { ...NSI },
    ...written,
    brands: !market.shipBrands ? [] : [...brands].map(([id, names]) => [id, [...names].sort()] as [string, string[]]).sort(byCategory),
    plainVowelWords,
  };
  return { list, conflicts, dropped: Object.fromEntries(Object.entries(dropped).map(([reason, names]) => [reason, [...names].sort()])) };
}

function count(list: ShopList): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [id, names] of [...list.rules, ...list.merchants, ...list.brands]) {
    counts.set(id, (counts.get(id) ?? 0) + names.length);
  }
  return counts;
}

async function readList(file: URL): Promise<ShopList | null> {
  try { return JSON.parse(await readFile(file, "utf8")) as ShopList; } catch { return null; /* first run */ }
}

async function writeOne(market: Market, before: ShopList | null, { list, dropped }: Omit<BuildReport, "conflicts">): Promise<void> {
  await writeFile(market.file, JSON.stringify(list, null, 2) + "\n");
  for (const [reason, names] of Object.entries(dropped)) console.log(`Left out (${reason}): ${names.length}`);
  const counts = count(list);
  console.log([...counts].sort(byCategory).map(([id, n]) => `${id} ${n}`).join(", "));
  console.log(`Wrote ${market.file.pathname}: ${[...counts.values()].reduce((a, b) => a + b, 0)} names`);
  if (before) {
    // What changed, for review: every new NSI name should be a shop, not a word or a surname.
    const names = (l: ShopList) => new Set(l.brands.flatMap(([id, ns]) => ns.map((n) => `${id}: ${n}`)));
    const old = names(before), now = names(list);
    const added = [...now].filter((n) => !old.has(n)), removed = [...old].filter((n) => !now.has(n));
    if (added.length) console.log(`New NSI names:\n  ${added.join("\n  ")}`);
    if (removed.length) console.log(`Removed NSI names:\n  ${removed.join("\n  ")}`);
  }
}

/** Writes the German list, then the English one, which leaves every name the German list sorts to it. */
export async function writeShopLists(offline = false): Promise<void> {
  const germanBefore = await readList(GERMAN.file), englishBefore = await readList(ENGLISH.file);
  if (offline) {
    await writeOne(GERMAN, germanBefore, { list: refreshShopRules(germanBefore), dropped: {} });
    await writeOne(ENGLISH, englishBefore, { list: refreshShopRules(englishBefore, ENGLISH), dropped: {} });
    console.log("Refreshed hand-written rules offline; existing NSI brands unchanged");
    return;
  }
  const nsi = await loadNsi();
  const german = buildShopList(nsi);
  // Both are checked before either file is written: an undecided conflict changes neither.
  const english = buildShopList(nsi, ENGLISH, german.list);
  for (const [market, { conflicts }] of [[GERMAN, german], [ENGLISH, english]] as const) {
    if (conflicts.length) throw new Error(`Decide these brands in NSI_CONFLICTS (${market.source}):\n${conflicts.join("\n")}`);
  }
  await writeOne(GERMAN, germanBefore, german);
  await writeOne(ENGLISH, englishBefore, english);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await writeShopLists(process.argv.includes("--offline"));
