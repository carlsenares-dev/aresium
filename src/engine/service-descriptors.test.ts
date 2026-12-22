import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CATEGORIES, merchantKey, shopIdentities, sortPayments } from "./index.js";
import { SERVICE_NAMES } from "./sorting/services.js";

// Made-up shops behind real payment services. Keys as merchantKey writes them.
const byKey = (keys: readonly string[]) => {
  const identities = shopIdentities([...keys]);
  return Object.fromEntries(keys.map((key, index) => [key, identities[index]]));
};

const cases: [label: string, keys: string[], expected: string[]][] = [
  ["two shops behind one service stay apart", ["sumup *baeckerei fiktiv", "sumup *konditorei fiktiv"],
    ["sumup baeckerei fiktiv", "sumup konditorei fiktiv"]],
  ["a descriptor and the bare service key stay apart", ["sumup *fiktiv payments", "sumup payments"],
    ["sumup fiktiv payments", "sumup payments"]],
  ["a descriptor and the service's company name stay apart", ["klarna *zahnarztpraxis lumkeld", "klarna bank ab (publ)", "klarna"],
    ["klarna zahnarztpraxis lumkeld", "klarna bank ab publ", "klarna"]],
  ["service keys stay apart from each other", ["sumup", "sumup payments", "sumup *12", "stripe payments europe"],
    ["sumup", "sumup payments", "sumup 12", "stripe payments europe"]],
  ["a descriptor joins its own shop's plain key of the same name", ["sumup *baeckerei fiktiv", "baeckerei fiktiv"],
    ["baeckerei fiktiv", "baeckerei fiktiv"]],
  ["a descriptor joins its own shop's plain key by the word rules", ["stripe *fitnessstudio tavrix", "tavrix fitnessstudio"],
    ["tavrix fitnessstudio", "tavrix fitnessstudio"]],
  ["a descriptor joins its own shop's plain key by a prefix", ["adyen *elektromarkt wemkivtal", "elektromarkt wemkivtal funkelbogen"],
    ["elektromarkt wemkivtal funkelbogen", "elektromarkt wemkivtal funkelbogen"]],
  ["a descriptor of a known shop joins that shop's plain key", ["klarna *rewe", "rewe markt"], ["rewe", "rewe"]],
  ["two spellings of one shop behind one service stay together", ["sumup *baeckerei fiktiv", "sumup *fiktiv baeckerei"],
    ["sumup baeckerei fiktiv", "sumup baeckerei fiktiv"]],
  ["the same shop behind two services stays together", ["sumup *baeckerei fiktiv", "nexi *baeckerei fiktiv", "zettle_baeckerei fiktiv"],
    ["nexi baeckerei fiktiv", "nexi baeckerei fiktiv", "nexi baeckerei fiktiv"]],
  ["two shops behind a service's company name stay apart", ["stripe payments europe *baeckerei lumkeldstern", "stripe payments europe *zahnarzt lumkeldstern"],
    ["stripe payments europe baeckerei lumkeldstern", "stripe payments europe zahnarzt lumkeldstern"]],
  ["names of a service's companies stay apart from its shops", ["klarna bank ab german branch", "klarna baumarkt branch", "ccv deutschland"],
    ["klarna bank ab german branch", "klarna baumarkt branch", "ccv deutschland"]],
  // Its seller matches one plain shop by its words and another by its first and last words: it joins neither.
  ["a descriptor that would join two plain shops stays apart", ["sumup *werkstatt lumkeld", "lumkeld werkstatt", "werkstatt nord lumkeld"],
    ["sumup werkstatt lumkeld", "lumkeld werkstatt", "werkstatt nord lumkeld"]],
  // The other descriptor fits both plain shops and so ties their groups together.
  ["a descriptor spelled like its plain shop stays with it beside one that fits two shops",
    ["sumup *lumkeld werkstatt", "klarna *werkstatt lumkeld", "lumkeld werkstatt", "werkstatt nord lumkeld"],
    ["lumkeld werkstatt", "klarna werkstatt lumkeld", "lumkeld werkstatt", "werkstatt nord lumkeld"]],
  ["descriptors of a known shop never take an unknown shop's identity",
    ["cafe sonne lumkeld", "sumup *cafe rewe lumkeld", "klarna *rewe"], ["cafe sonne lumkeld", "rewe", "rewe"]],
  ["a descriptor never joins a plain key that only shares the service's name", ["sumup *baeckerei fiktiv", "sumup baeckerei"],
    ["sumup baeckerei fiktiv", "sumup baeckerei"]],
];

test("a payment service's descriptor keeps to its own shop", async (t) => {
  for (const [label, keys, expected] of cases) await t.test(label, () => assert.deepEqual(shopIdentities(keys), expected));
});

test("every service's descriptors keep to their own shop", () => {
  for (const name of SERVICE_NAMES) for (const separator of [" *", "*", "_"]) {
    const [baeckerei, zahnarzt, bare, plain, known, knownPlain] = shopIdentities([`${name}${separator}baeckerei lumkeldstern`,
      `${name}${separator}zahnarzt lumkeldstern`, name, "lumkeldstern baeckerei", `${name}${separator}rewe`, "rewe markt"]);
    const label = `${name}${separator}`;
    assert.equal(baeckerei, plain, label);
    assert.equal(zahnarzt, `${name} zahnarzt lumkeldstern`, label);
    assert.equal(bare, name, label);
    assert.equal(known, knownPlain, label);
  }
});

test("service descriptor identities do not depend on the order of the keys", () => {
  for (const [label, keys, expected] of cases) {
    const wanted = Object.fromEntries(keys.map((key, index) => [key, expected[index]]));
    for (const order of [[...keys].reverse(), ...keys.map((_, shift) => [...keys.slice(shift), ...keys.slice(0, shift)])]) {
      assert.deepEqual(byKey(order), wanted, `${label}: ${order.join(" | ")}`);
    }
  }
});

test("plain keys get the same identities with and without service descriptors", () => {
  const plain = ["lumkeld werkstatt", "werkstatt nord lumkeld", "baeckerei fiktiv", "elektromarkt wemkivtal funkelbogen", "rewe markt",
    "fiktivwerk lumkeldstern", "fiktiva", "fiktiva* cloud sub", "tavrix fitnessstudio", "sumup baeckerei", "kivdorn handel"];
  const services = ["sumup *werkstatt lumkeld", "sumup *baeckerei fiktiv", "adyen *elektromarkt wemkivtal", "klarna *rewe",
    "stripe *fiktivwerk lumkeldstern nord", "sumup *fiktiva", "nexi *kivdorn handel fiktivwerk", "sumup *fiktivwerk",
    "zettle_lumkeld fiktivwerk werkstatt", "sumup", "sumup payments", "klarna bank ab (publ)", "sumup *12", "sumup _"];
  const alone = byKey(plain), mixed = byKey([...services, ...plain]);
  for (const key of plain) assert.equal(mixed[key], alone[key], key);
  // The descriptors did find their shops where one plain shop matched.
  assert.equal(mixed["sumup *baeckerei fiktiv"], alone["baeckerei fiktiv"]);
  assert.equal(mixed["stripe *fiktivwerk lumkeldstern nord"], alone["fiktivwerk lumkeldstern"]);
  assert.equal(mixed["sumup *fiktiva"], "fiktiva");
});

// Payments as a bank prints them. A rule is learned on one merchant key; the others inherit it through identities.
const pay = (counterparty: string) => ({ counterparty, amount: -12, date: "2025-03-03" });
const sortWith = (payments: ReturnType<typeof pay>[], learned: Record<string, string>) =>
  sortPayments(payments, { categories: DEFAULT_CATEGORIES, learned }).map((result) => result.categoryId);

test("a rule learned on one service descriptor does not sort another shop behind the same service", () => {
  const baeckerei = pay("SUMUP *BAECKEREI FIKTIV"), sibling = pay("SUMUP *ZELVORN DAXLORN"), bare = pay("SUMUP");
  const again = pay("SUMUP *BAECKEREI FIKTIV 12"), otherService = pay("NEXI *BAECKEREI FIKTIV"), plain = pay("Baeckerei Fiktiv");
  assert.deepEqual([baeckerei, again, otherService, plain].map(merchantKey),
    ["sumup *baeckerei fiktiv", "sumup *baeckerei fiktiv 12", "nexi *baeckerei fiktiv", "baeckerei fiktiv"]);
  const learned = { [merchantKey(baeckerei)]: "travel" };
  // Its sibling and the bare service stay unsorted; the same shop's other payments follow the rule.
  assert.deepEqual(sortWith([baeckerei, sibling, bare, again, otherService, plain], learned),
    ["travel", null, null, "travel", "travel", "travel"]);
  // A rule on the bare service key sorts only that key.
  assert.deepEqual(sortWith([baeckerei, sibling, bare], { sumup: "travel" }), [...sortWith([baeckerei, sibling], {}), "travel"]);
});

test("a rule learned on one shop's descriptor leaves another shop alone behind services the shop list does not know", () => {
  const shop = pay("PAYONE *DAXLORN LUMKELDSTERN"), sibling = pay("PAYONE *ZELVORN LUMKELDSTERN");
  const otherService = pay("MOLLIE *DAXLORN LUMKELDSTERN"), plain = pay("Daxlorn Lumkeldstern");
  assert.deepEqual(sortWith([shop, sibling, otherService, plain], { [merchantKey(shop)]: "travel" }),
    ["travel", null, "travel", "travel"]);
});

test("a rule on an unknown shop does not sort a known shop's descriptors, nor the other way round", () => {
  const rows = [pay("Cafe Sonne Lumkeld"), pay("SUMUP *CAFE REWE LUMKELD"), pay("KLARNA *REWE")];
  const [cafe, ...known] = sortWith(rows, {});
  assert.deepEqual(sortWith(rows, { [merchantKey(rows[0])]: "travel" }), ["travel", ...known]);
  assert.deepEqual(sortWith(rows, { [merchantKey(rows[2])]: "travel" }), [cafe, "travel", "travel"]);
});

test("a descriptor of a known shop follows that shop's rule, not one of an unknown name spelled almost like it", () => {
  const shop = pay("Disney+ Abo"), other = pay("Disney"), descriptor = pay("STRIPE *DISNEY+");
  assert.deepEqual(sortWith([shop, other, descriptor], { [merchantKey(shop)]: "travel", [merchantKey(other)]: "gifts" }),
    ["travel", "gifts", "travel"]);
  // The unknown name's own descriptor stays with it beside a known shop's.
  const otherDescriptor = pay("SUMUP *DISNEY");
  assert.deepEqual(sortWith([other, descriptor, otherDescriptor], { [merchantKey(other)]: "gifts", [merchantKey(descriptor)]: "travel" }),
    ["gifts", "travel", "gifts"]);
});

test("shops after a service's name without a separator do not join by their first and last words", () => {
  for (const name of SERVICE_NAMES) {
    const keys = [`${name} baeckerei lumkeldstern`, `${name} zahnarzt lumkeldstern`];
    assert.deepEqual(shopIdentities(keys), keys, name);
  }
  // The other rules still join them: the same words in another order, a name cut off, a known shop.
  assert.deepEqual(shopIdentities(["sumup lumkeldstern baeckerei", "sumup baeckerei lumkeldstern"]),
    ["sumup baeckerei lumkeldstern", "sumup baeckerei lumkeldstern"]);
  assert.deepEqual(shopIdentities(["sumup baeckerei lumkeld", "sumup baeckerei lumkeldstern"]),
    ["sumup baeckerei lumkeldstern", "sumup baeckerei lumkeldstern"]);
  assert.deepEqual(shopIdentities(["sumup rewe", "rewe markt"]), ["rewe", "rewe"]);
  // Names that only begin with the same letters, or hold the service's name later, keep the rule.
  for (const first of ["sumuphalle", "stripes"]) {
    const [a, b] = shopIdentities([`${first} nord lumkeldstern`, `${first} lumkeldstern`]);
    assert.equal(a, b, first);
  }
  const [a, b] = shopIdentities(["fiktiv sumup lumkeldstern", "fiktiv lumkeldstern"]);
  assert.equal(a, b);
});

test("a rule learned on a shop after a service's name without a separator leaves another shop there alone", () => {
  const shop = pay("SumUp Daxlorn Lumkeldstern"), sibling = pay("SumUp Zelvorn Lumkeldstern");
  assert.deepEqual(sortWith([shop, sibling], { [merchantKey(shop)]: "travel" }), ["travel", null]);
});

test("a rule inherits between a descriptor and its shop's plain key in both directions", () => {
  const descriptor = pay("STRIPE *FITNESSSTUDIO TAVRIX"), plain = pay("Tavrix Fitnessstudio"), sibling = pay("STRIPE *QUARZWERK TAVRIX");
  assert.deepEqual(sortWith([descriptor, plain, sibling], { [merchantKey(descriptor)]: "travel" }), ["travel", "travel", null]);
  assert.deepEqual(sortWith([descriptor, plain, sibling], { [merchantKey(plain)]: "travel" }), ["travel", "travel", null]);
  // Rules learned on payments no longer in the list still reach their shop's payments.
  assert.deepEqual(sortWith([plain], { "stripe *fitnessstudio tavrix": "travel" }), ["travel"]);
  assert.deepEqual(sortWith([descriptor, sibling], { "tavrix fitnessstudio": "travel" }), ["travel", null]);
});
