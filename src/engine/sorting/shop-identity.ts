import { serviceAlternatives, SERVICE_COMPANY_WORDS, SERVICE_FULL_NAMES, SERVICE_NAMES } from "./services.js";
import { byPriority, compileShopList, type ShopListData } from "./shop-matcher.js";
import { shopWords } from "./shop-words.js";
import shopList from "./shops.de.json" with { type: "json" };

// The list separates named providers from generic category words in blocks. Generic words such as "cafe",
// "apotheke" and "miete" describe many unrelated payees, so they cannot be shop identities. Keep the named
// blocks (including the directional platforms), plus all whole merchants and NSI brands. No categories change.
const genericSavings = new Set([
  "bausparen", "bausparkasse", "bausparvertrag", "etf", "festgeld", "sparbuch", "sparkonto", "sparplan",
  "tagesgeld", "vermögenswirksame leistungen", "wertpapierabrechnung", "wertpapierkauf",
]);
const list = shopList as unknown as ShopListData;
const matcher = compileShopList({
  ...list,
  rules: list.rules.filter(([category, , direction, , identity]) =>
    (direction === "both" && category !== "own-transfers") || identity === "provider")
    .map((block) => {
      const [category, , direction] = block;
      const names = byPriority(block);
      return [category, category === "savings-investing" ? names.filter((name) => !genericSavings.has(name)) : names, direction];
    }),
});

// Billing descriptors and aliases of one company share an identity.
const aliases = new Map([
  ["apple", "apple"], ["apple com bill", "apple"], ["apple distribution international", "apple"],
  ["apple music", "apple"], ["apple services", "apple"], ["apple store", "apple"], ["apple tv", "apple"],
  ["kleiderkreisel", "vinted"],
]);

// Applied only at the end, in runs ("Pte. Ltd.", "GmbH & Co. KG"). Short forms such as AS, AB and SE are
// ordinary words elsewhere. Longest phrases come first. Punctuation has already become spaces.
const LEGAL_FORMS = "ug haftungsbeschraenkt|gmbh (?:und )?co kg|pte ltd|sp z o o|s a r l|s r l|s p a|s l|s a|b v|n v|e v|e k|uab|aps|ltd|limited|sas|sarl|ab|as|oy|inc|llc|corp|plc|pty|ohg|mbh|ug|ggmbh|kgaa|aktiengesellschaft|gmbh|ag|se|kg";
const legalSuffix = new RegExp(`(?:^| )(?:${LEGAL_FORMS})$`, "u");

function cleaned(key: string): string {
  let text = shopWords(key.replace(/['’‘`´]/gu, " ")).filter((word) => word !== "&" && word !== "+").join(" ")
    .replace(/\bsagt danke\b|\bdankt\b/gu, " ").replace(/\s+/gu, " ").trim();
  let previous: string;
  do { previous = text; text = text.replace(legalSuffix, "").trim(); } while (text !== previous);
  return text;
}

// A service's name, with only words of its company names around it. Keep the word lists so that a text splits into
// their entries in one way only ("co" beside "gmbh co kg" would give two): the pattern then stays fast on any text.
const SERVICE_COMPANY = (() => {
  const names = serviceAlternatives(SERVICE_FULL_NAMES), words = `${LEGAL_FORMS}|${serviceAlternatives(SERVICE_COMPANY_WORDS)}`;
  return new RegExp(`^(?:(?:${words}) )*(?:${names})(?: (?:${names}|${words}))*$`, "u");
})();

// A name of a payment service alone: its name, or a name of one of its companies ("Klarna Bank AB (publ) German
// Branch"), numbers left out. Takes a cleaned text.
function namesOnlyAService(text: string): boolean {
  const name = text.split(" ").filter((word) => /\p{L}/u.test(word)).join(" ");
  return SERVICE_NAMES.has(name) || SERVICE_COMPANY.test(name);
}

// A name that starts with a service's name. Some banks print a service's descriptor without a separator ("SumUp
// Baeckerei Lumkeldstern"): its first word is then the service, which says nothing about the shop.
const STARTS_WITH_SERVICE = new RegExp(`^(?:${serviceAlternatives(SERVICE_NAMES)}) `, "u");

/**
 * The text after a payment service's name and the first "*" or "_" ("payone *baeckerei fiktiv", "stripe payments
 * europe *baeckerei fiktiv" → "baeckerei fiktiv"), or null. Every service of the list counts, also those the shop list
 * does not take off a bank text (SHOP_PROCESSOR_PREFIX).
 */
function afterService(key: string): string | null {
  const text = key.trim().toLowerCase(), separator = text.search(/[*_]/u);
  return separator > 0 && namesOnlyAService(cleaned(text.slice(0, separator))) ? text.slice(separator + 1).trim() : null;
}

/**
 * Whether a merchant key names a payment service and no shop: the service's name alone or beside words of its company
 * names ("klarna bank ab (publ) german branch", "sumup payments", "stripe technology europe"), or its name with "*" or
 * "_" and then nothing that names a seller: no letter ("sumup *12", "sumup _"), only company words, or again only a
 * service's name. False for the empty key, for a seller after the separator ("sumup *baeckerei fiktiv") and for every
 * other key.
 */
export function serviceOnly(key: string): boolean {
  const text = cleaned(key);
  if (!text) return false;
  if (namesOnlyAService(text)) return true;
  const rest = afterService(key);
  if (rest === null) return false;
  const seller = cleaned(rest);
  return !/\p{L}/u.test(rest) || !seller || namesOnlyAService(seller);
}

/** For each merchant key, whether it names a payment service and no shop (see serviceOnly). */
export function serviceOnlyKeys(keys: string[]): boolean[] {
  return keys.map(serviceOnly);
}

// A card descriptor prints the shop's short name, an asterisk, then the product ("FIKTIVA* CLOUD SUB",
// "FIKTIVA *STORAGE"). `cleaned()` drops the asterisk, so this reads the merchant key itself. The head is
// everything before the first asterisk; both sides need words. Returns the cleaned head, or null.
function descriptorHead(key: string): string | null {
  const star = key.indexOf("*");
  if (star < 0) return null;
  const head = cleaned(key.slice(0, star));
  return head && cleaned(key.slice(star + 1)) ? head : null;
}

// Platforms that sell other companies' products under their own name print "PLATFORM* SELLER" (or an order
// number): the part after the asterisk is another seller, not a product of one shop. Their plain name is a common
// payee too ("Google" from a PayPal line), so their descriptors never join it; otherwise every seller on the
// platform would become one shop, and a choice learned for one would sort all the others. Matched against the whole
// cleaned head. Payment services (./services.ts) are no platforms here: shopIdentities takes their descriptors out
// first. A platform missing here joins a plain key of its bare name.
const SELLER_PLATFORM_HEAD = new RegExp(`^(?:${[
  "2co(?: com)?|2checkout(?: com)?|verifone", // 2Checkout and Verifone, the same ("2CO.COM*<seller>")
  "amzn(?: mktp)?(?: [a-z]{2})?|amazon(?: mktp| marketplace)?(?: co)?(?: [a-z]{2,3})?", // Amazon ("AMZN Mktp DE*<order>")
  "apple(?: com)?|apl|itunes(?: com)?", // App Store: other developers' apps ("APL*ITUNES.COM")
  "dri|digital ?river", // Digital River, the same ("DRI*<seller>")
  "ebay(?: o)?", // eBay: other sellers' goods ("EBAY O*<order>")
  "fs|fsprg|fastspring", // FastSpring, the same ("FS *<seller>", "FSPRG*<seller>")
  "google", // Google Play: other developers' apps and games ("GOOGLE *<app>")
  "microsoft|msft", // Microsoft Store and Xbox: other makers' apps and games ("MICROSOFT*STORE")
  "paddle(?: net| com)?", // Paddle, merchant of record for software makers ("PADDLE.NET* <seller>")
  "xsolla", // Xsolla: other publishers' games ("XSOLLA *<game>")
].join("|")})$`, "u");

function knownShop(key: string, text: string): string | null {
  const alias = aliases.get(text);
  if (alias) return alias;
  const found = matcher.find({ counterparty: key }) ?? matcher.find({ counterparty: text });
  return found ? aliases.get(found.name) ?? found.name : null;
}

// Longest wins, with a code-point lexical tie break (independent of the host locale and input order).
function longer(a: string, b: string): string {
  return a.length > b.length || (a.length === b.length && a < b) ? a : b;
}
type PrefixNode = { children: Map<string, PrefixNode>; best: string; lastWord: string };
const node = (): PrefixNode => ({ children: new Map(), best: "", lastWord: "" });

/**
 * One identity per merchant key, in input order. Only distinct keys are processed. Known shops win; unknowns
 * join by 2–4 digit-free words (permutations, or equal first/last words unless the name starts with a payment
 * service's name: "sumup baeckerei lumkeldstern" and "sumup zahnarzt lumkeldstern" are two shops), then by a >=12-character prefix ending
 * at a word boundary or inside the longer name's last word. Prefix ties choose the lexical first longest name.
 * Name groups use their fewest-word, lexical first member, unless a prefix leads to a longer name's identity.
 * Last, a card descriptor "SHOP* PRODUCT" takes the identity of its plain shop "SHOP" when that key is supplied
 * too (see joinDescriptors).
 * Payment services keep to their own shop. A key that names only a service (serviceOnly) is its own identity and
 * joins nothing. A service descriptor ("SUMUP *BAECKEREI FIKTIV") never changes a plain key's identity: plain keys
 * are grouped first, without them. Then a descriptor takes a plain group's identity when the same rules would put
 * its seller (the cleaned text after the prefix) into that one group; otherwise descriptors group among
 * themselves by their sellers alone, across services (see serviceDescriptors).
 * Identities of unknown names depend on the supplied set; callers must pass all keys they want to compare.
 */
export function shopIdentities(keys: string[]): string[] {
  const identities = new Map<string, string>();
  const forms = new Map<string, string>(), known = new Map<string, string>();
  // Cleaned names of keys that are not descriptors, and each card descriptor's cleaned name with its cleaned head.
  const plain = new Set<string>(), descriptors: [name: string, head: string][] = [];
  const services: ServiceDescriptor[] = [];
  for (const key of new Set(keys)) {
    const text = cleaned(key);
    if (!text) { identities.set(key, ""); continue; }
    if (serviceOnly(key)) { identities.set(key, text); continue; }
    const rest = afterService(key);
    if (rest !== null) {
      const seller = cleaned(rest);
      services.push({ key, name: text, seller, shop: knownShop(rest, seller) });
      continue;
    }
    forms.set(key, text);
    remember(known, text, knownShop(key, text));
    const head = descriptorHead(key);
    if (head === null) plain.add(text);
    // A seller platform's descriptor names another company.
    else if (head !== text && !SELLER_PLATFORM_HEAD.test(head)) descriptors.push([text, head]);
  }
  const names = [...new Set(forms.values())].sort();
  const plainIdentities = joinDescriptors(nameIdentities(names, known), descriptors, plain);
  for (const [key, text] of forms) identities.set(key, plainIdentities.get(text)!);
  for (const [key, identity] of serviceDescriptors(services, names, known, plainIdentities)) identities.set(key, identity);
  return keys.map((key) => identities.get(key)!);
}

/** A known shop for a name; with two, the lexical first. */
function remember(known: Map<string, string>, name: string, shop: string | null) {
  if (shop && (!known.has(name) || shop < known.get(name)!)) known.set(name, shop);
}

/** A payment service's descriptor: its key, its cleaned name, its seller (the cleaned text after the service) and the seller's known shop. */
type ServiceDescriptor = { key: string; name: string; seller: string; shop: string | null };

/**
 * The identities of service descriptors, given the plain names, their known shops and their identities. A seller
 * that is a known shop keeps that shop, also beside an unknown plain name spelled like it once cleaned ("disney+",
 * "disney"). Any other seller spelled like a plain name takes that name's identity, whatever else is supplied. For
 * the rest the plain rules run once more with every seller added. A seller that lands in a group holding plain
 * names of exactly one plain identity takes that identity; plain names keep theirs either way. A seller grouped
 * with no plain name, or with plain names of two identities (it would bridge two shops), stays with the
 * descriptors: they group by their sellers alone, and a group is named like any other, by a known shop or its
 * fewest-word, lexical first member.
 * serviceOnly already keeps apart a seller with no letter or only a service's name.
 */
function serviceDescriptors(services: ServiceDescriptor[], plainNames: string[], plainKnown: Map<string, string>,
  plainIdentities: Map<string, string>): Map<string, string> {
  const result = new Map<string, string>();
  if (!services.length) return result;
  const sellerShops = new Map<string, string>();
  for (const { seller, shop } of services) remember(sellerShops, seller, shop);
  const known = new Map(plainKnown);
  for (const [seller, shop] of sellerShops) remember(known, seller, shop);
  const combined = nameIdentities([...new Set([...plainNames, ...sellerShops.keys(), ...services.map((s) => s.seller)])].sort(), known);
  const plainOf = new Map<string, Set<string>>();
  for (const name of plainNames) {
    const group = combined.get(name)!.identity;
    plainOf.set(group, (plainOf.get(group) ?? new Set()).add(plainIdentities.get(name)!));
  }
  const apart: ServiceDescriptor[] = [];
  for (const service of services) {
    if (sellerShops.has(service.seller)) { apart.push(service); continue; }
    const exact = plainIdentities.get(service.seller), found = plainOf.get(combined.get(service.seller)!.identity);
    if (exact !== undefined) result.set(service.key, exact);
    else if (found?.size === 1) result.set(service.key, [...found][0]);
    else apart.push(service);
  }
  const sellers = nameIdentities([...new Set(apart.map((s) => s.seller))].sort(), sellerShops);
  const groups = new Map<string, ServiceDescriptor[]>();
  for (const service of apart) {
    const group = sellers.get(service.seller)!.identity;
    groups.set(group, [...groups.get(group) ?? [], service]);
  }
  for (const [group, members] of groups) {
    const identity = sellers.get(members[0].seller)!.shop ? group : members.map((m) => m.name).reduce(fewerWords);
    for (const { key } of members) result.set(key, identity);
  }
  return result;
}

/** The name with fewer words, then the lexical first. */
function fewerWords(a: string, b: string): string {
  const aWords = a.split(" ").length, bWords = b.split(" ").length;
  return aWords < bWords || (aWords === bWords && a < b) ? a : b;
}

type NameIdentity = { identity: string; shop: boolean };

/** Every cleaned name's identity from the list and the word and prefix rules; `shop` marks a known shop. */
function nameIdentities(names: string[], known: Map<string, string>): Map<string, NameIdentity> {
  const parent = new Map(names.map((name) => [name, name]));
  const anchors = new Map(known);
  const root = (name: string): string => {
    let current = name;
    while (parent.get(current) !== current) current = parent.get(current)!;
    while (name !== current) { const next = parent.get(name)!; parent.set(name, current); name = next; }
    return current;
  };
  const join = (a: string, b: string) => {
    const left = root(a), right = root(b);
    if (left === right) return;
    const leftShop = anchors.get(left), rightShop = anchors.get(right);
    if (leftShop && rightShop && leftShop !== rightShop) return;
    parent.set(right, left);
    anchors.delete(right);
    if (rightShop) anchors.set(left, rightShop);
  };
  const permutations = new Map<string, string>(), endpoints = new Map<string, string>();
  for (const name of names) {
    const words = name.split(" ");
    if (words.length < 2 || words.length > 4 || /\p{N}/u.test(name)) continue;
    for (const [index, signature] of [
      [permutations, [...words].sort().join(" ")], [endpoints, `${words[0]} ${words.at(-1)}`],
    ] as const) {
      if (index === endpoints && STARTS_WITH_SERVICE.test(name)) continue;
      const previous = index.get(signature);
      if (previous) join(name, previous); else index.set(signature, name);
    }
  }

  // A trie makes prefix lookup linear in the text size rather than comparing every pair of names. `lastWord`
  // holds only descendants reached without crossing another space; `best` holds every descendant.
  const trie = node(), ends = new Map<string, PrefixNode>();
  for (const name of names) {
    let current = trie, position = 0;
    const lastSpace = name.lastIndexOf(" ");
    for (const letter of name) {
      let child = current.children.get(letter);
      if (!child) { child = node(); current.children.set(letter, child); }
      current = child;
      position += letter.length;
      current.best = longer(current.best, name);
      if (position > lastSpace) current.lastWord = longer(current.lastWord, name);
    }
    ends.set(name, current);
  }
  const representatives = new Map<string, string>(), extensions = new Map<string, string>();
  for (const name of names) {
    const group = root(name), previous = representatives.get(group);
    if (!previous || name.split(" ").length < previous.split(" ").length
      || (name.split(" ").length === previous.split(" ").length && name < previous)) representatives.set(group, name);
    if (anchors.has(group) || name.length < 12) continue;
    const end = ends.get(name)!;
    const target = longer(end.children.get(" ")?.best ?? "", end.lastWord);
    if (target.length <= name.length || root(target) === group) continue;
    extensions.set(group, longer(extensions.get(group) ?? "", target));
  }

  // Prefixes are directional: a short ambiguous prefix chooses one longest completion, and never joins two
  // different completions. Resolve groups once. A cycle introduced by reordered words uses a stable member.
  const identities = new Map<string, NameIdentity>();
  for (const name of names) {
    let group = root(name);
    const path: string[] = [], positions = new Map<string, number>();
    let identity: NameIdentity;
    while (true) {
      const saved = identities.get(group);
      if (saved !== undefined) { identity = saved; break; }
      const repeated = positions.get(group);
      if (repeated !== undefined) {
        identity = { identity: path.slice(repeated).map((item) => representatives.get(item)!).sort()[0], shop: false };
        break;
      }
      positions.set(group, path.length);
      path.push(group);
      const representative = representatives.get(group)!;
      const shop = anchors.get(group);
      if (shop) { identity = { identity: shop, shop: true }; break; }
      const target = extensions.get(group);
      if (!target) { identity = { identity: representative, shop: false }; break; }
      group = root(target);
    }
    for (const item of path) identities.set(item, identity);
  }
  return new Map(names.map((name) => [name, identities.get(root(name))!]));
}

/**
 * A card descriptor takes its plain shop's identity, after every other rule. Running last means a join moves
 * only the descriptor's name (with keys spelled the same once cleaned): the plain shop keeps the identity it has
 * on its own, so no later rule can carry it anywhere through the descriptor, and every other name keeps its
 * identity. Joins need the plain head among the supplied keys: a descriptor alone never makes a shop.
 * A descriptor that already is a known shop (the list matched it, or a word or prefix rule tied it to one) stays:
 * it never pulls an unknown plain head in, and never joins a different known shop. When one name has several
 * supplied heads ("fiktiva* zed foo", "fiktiva zed* foo"), the longest, lexical first, wins, so those heads stay
 * apart. A plain key spelled like a descriptor once cleaned ("fiktiva zed", "fiktiva* zed") is the same name and
 * moves with it. Names are visited in sorted order, so input order cannot matter.
 */
function joinDescriptors(base: Map<string, NameIdentity>, descriptors: [name: string, head: string][],
  plain: Set<string>): Map<string, string> {
  const heads = new Map<string, string>();
  for (const [name, head] of descriptors) {
    if (plain.has(head) && !base.get(name)!.shop) heads.set(name, longer(heads.get(name) ?? "", head));
  }
  const identities = new Map<string, string>();
  // A head can itself be a moved descriptor's name ("fiktiva box" of "fiktiva* box" and "fiktiva box* mini"):
  // follow it to the end. A cycle (only odd spellings could make one) stops where it repeats.
  const follow = (name: string): string => {
    const path = new Set<string>();
    let current = name;
    while (!identities.has(current) && heads.has(current) && !path.has(current)) {
      path.add(current);
      current = heads.get(current)!;
    }
    const identity = identities.get(current) ?? base.get(current)!.identity;
    for (const item of path) identities.set(item, identity);
    return identity;
  };
  for (const [name, { identity }] of base) identities.set(name, heads.has(name) ? follow(name) : identity);
  return identities;
}
