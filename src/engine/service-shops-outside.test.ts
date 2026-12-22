import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CATEGORIES, learn, merchantKey, serviceOnlyKeys, shopIdentities, sortPayments } from "./index.js";

const keysFor = (...names: string[]) => names.map((counterparty) => merchantKey({ counterparty }));
const identitiesByKey = (keys: string[]) => {
  const identities = shopIdentities(keys);
  assert.equal(identities.length, keys.length);
  return new Map(keys.map((key, index) => [key, identities[index]]));
};

test("bare service names and company names are service-only keys", () => {
  for (const key of ["klarna", "klarna bank ab (publ)", "sumup", "sumup payments", "stripe",
    "stripe payments europe", "paypal", "paypal europe s.a.r.l. et cie s.c.a"]) {
    assert.deepEqual(serviceOnlyKeys([key]), [true], key);
  }
});

test("service references without letters are service-only merchant keys", () => {
  for (const name of ["SUMUP *12345", "SUMUP _12345", "SUMUP *12", "SUMUP*12-34", "SumUp _ 12345",
    "SUMUP 12", "PAYONE *12345"]) {
    const [key] = keysFor(name);
    assert.deepEqual(serviceOnlyKeys([key]), [true], `${name} became "${key}"`);
  }
});

test("empty keys, seller descriptors and plain shop names are not service-only keys", () => {
  for (const key of ["", "sumup *baeckerei fiktiv", "sumup *12a", "sumup *ö", "quarzkorb",
    "quarzkorb sumup", "quarzkorb stripe atelier", "sumuphalle", "klarnahof"]) {
    assert.deepEqual(serviceOnlyKeys([key]), [false], key);
  }
});

test("service-only flags preserve order and duplicates and are independent of neighboring keys", () => {
  const keys = ["quarzkorb", "sumup", "sumup *quarzkorb", "", "stripe payments europe", "sumup"];
  const flags = [false, true, false, false, true, true];
  assert.deepEqual(serviceOnlyKeys([]), []);
  assert.deepEqual(serviceOnlyKeys(keys), flags);
  assert.deepEqual(serviceOnlyKeys([...keys].reverse()), [...flags].reverse());
  assert.deepEqual(keys.flatMap((key) => serviceOnlyKeys([key])), flags);
});

// A seller that fits two different plain shops names neither for certain, so it joins neither.
test("a service seller that matches two plain groups preserves both groups and joins neither", () => {
  const plain = ["quarz zeder", "zeder kiesel quarz"];
  const seller = "zeder quarz";
  const descriptor = `sumup *${seller}`;
  const [first, second] = shopIdentities(plain);
  assert.notEqual(first, second, plain.join(" / "));
  for (const key of plain) {
    const [plainIdentity, sellerIdentity] = shopIdentities([key, seller]);
    assert.equal(sellerIdentity, plainIdentity, `${key} / ${seller}`);
  }
  const [firstWithDescriptor, secondWithDescriptor, sellerIdentity] = shopIdentities([...plain, descriptor]);
  assert.deepEqual([firstWithDescriptor, secondWithDescriptor], [first, second]);
  assert.ok(![first, second].includes(sellerIdentity), `${descriptor} took "${sellerIdentity}"`);
});

test("a longer seller spelling takes the existing plain identity", () => {
  const plain = "quarzbirke lagerver";
  const descriptor = "stripe *quarzbirke lagerverzeichnis";
  const [identity] = shopIdentities([plain]);
  assert.deepEqual(shopIdentities([plain, descriptor]), [identity, identity]);
});

for (const [plain, descriptor] of [
  ["penny 42 quarzstadt", "sumup *penny gmbh"],
  // The plain rules join this pair (the same words in another order), so the descriptor joins too.
  ["baeckerei fiktiv quarzstadt", "sumup *quarzstadt fiktiv baeckerei"],
  ["baeckerei fiktiv", "sumup *fiktiv baeckerei"],
  ["quarzkorb atelier", "klarna *quarzkorb kieselwerth atelier"],
  ["quarzbirke lagerverzeichnis", "stripe *quarzbirke lagerver"],
  ["kieselkrug", "sumup *kieselkrug gmbh"],
  ["quarzkorb", "payone *quarzkorb"],
]) {
  test(`service seller "${descriptor}" joins plain shop "${plain}"`, () => {
    const [identity] = shopIdentities([plain]);
    const seller = descriptor.slice(descriptor.indexOf("*") + 1);
    const plainPair = shopIdentities([plain, seller]);
    assert.deepEqual(shopIdentities([plain, descriptor]), [identity, identity],
      `Plain pair identities: ${JSON.stringify(plainPair)}`);
  });
}

// A known limit: a seller that has a "*" itself is not read as a shop and its product, so it stays apart.
test("a service seller with a product after its own star stays apart from its plain shop", () => {
  assert.deepEqual(shopIdentities(["zunderkrug", "stripe *zunderkrug* keramik"]), ["zunderkrug", "stripe zunderkrug keramik"]);
});

test("service descriptors group by seller across services", () => {
  const keys = keysFor("SUMUP *Quarzkorb", "Klarna*QUARZKORB", "STRIPE _ Quarzkorb GmbH", "SumUp _Kieselkrug");
  const [sumup, klarna, stripe, otherShop] = shopIdentities(keys);
  assert.equal(sumup, klarna, keys.join(" / "));
  assert.equal(sumup, stripe, keys.join(" / "));
  assert.notEqual(sumup, otherShop, keys.join(" / "));
});

test("seller prefixes follow the plain cutoff rule", () => {
  const [short, longer, cutOff, completed] = shopIdentities([
    "sumup *quarzkorb", "sumup *quarzkorbhalle",
    "sumup *quarzbirke lagerver", "klarna *quarzbirke lagerverzeichnis",
  ]);
  assert.notEqual(short, longer, "quarzkorb / quarzkorbhalle");
  assert.equal(cutOff, completed, "quarzbirke lagerver / quarzbirke lagerverzeichnis");
});

test("service names inside plain shop names remain part of the seller name", () => {
  const plain = ["quarzkorb sumup", "quarzkorb stripe atelier", "sumuphalle"];
  const descriptors = ["stripe *quarzkorb sumup", "klarna *quarzkorb stripe atelier", "sumup *sumuphalle"];
  const expected = shopIdentities(plain);
  assert.equal(new Set(expected).size, plain.length);
  assert.deepEqual(shopIdentities([...plain, ...descriptors]), [...expected, ...expected]);
});

test("each service-only key keeps its identity and joins no other key", () => {
  const serviceKeys = ["sumup", "sumup payments", "sumup *12345", "sumup *12", "stripe *12345", "klarna bank ab (publ)"];
  const keys = [...serviceKeys, "sumup *quarzkorb", "stripe *quarzkorb", "quarzkorb"];
  const identities = identitiesByKey(keys);
  for (const key of serviceKeys) {
    const identity = identities.get(key);
    assert.equal(identity, shopIdentities([key])[0], key);
    for (const other of keys.filter((candidate) => candidate !== key)) {
      assert.notEqual(identity, identities.get(other), `${key} / ${other}`);
    }
  }
});

// Both keys name the service alone, so nothing is lost when they share an identity.
test("a service-only reference without a number shares the bare service's identity", () => {
  assert.deepEqual(shopIdentities(["sumup", "sumup _"]), ["sumup", "sumup"]);
});

test("a descriptor whose seller is a bare service stays apart", () => {
  const keys = ["klarna", "sumup *klarna", "stripe *klarna", "klarna *quarzkorb", "sumup *quarzkorb"];
  const identities = identitiesByKey(keys);
  for (const key of ["sumup *klarna", "stripe *klarna"]) {
    for (const other of keys.filter((candidate) => candidate !== key)) {
      assert.notEqual(identities.get(key), identities.get(other), `${key} / ${other}`);
    }
  }
});

function shuffled(keys: string[], seed: number): string[] {
  const order = [...keys];
  for (let index = order.length - 1; index > 0; index--) {
    seed = seed * 48271 % 2147483647;
    const other = seed % (index + 1);
    [order[index], order[other]] = [order[other], order[index]];
  }
  return order;
}

test("shuffled service descriptors preserve plain identities and keep distinct sellers apart", () => {
  const plain = [
    "baeckerei fiktiv", "fiktiv baeckerei", "kieselkrug", "kieselkrug gmbh",
    "quarzbirke lagerver", "quarzbirke lagerverzeichnis", "bernstein rinne", "rinne bernstein",
    "zunderkrug", "zunderkrug* keramik", "opal feder", "opal kieselwerth feder",
    "mooslaterne", "tintenweide", "kupferdistel", "wolkenzarge",
  ];
  const sellers = [
    ["sumup *baeckerei fiktiv", "stripe *fiktiv baeckerei", "klarna *baeckerei fiktiv ag"],
    ["sumup *kieselkrug", "stripe _kieselkrug gmbh"],
    ["sumup *quarzbirke lagerver", "klarna *quarzbirke lagerverzeichnis"],
    ["sumup *bernstein rinne", "stripe *rinne bernstein", "klarna *bernstein rinne"],
    ["sumup *zunderkrug", "stripe *zunderkrug* keramik"],
    ["klarna *opal feder", "stripe *opal kieselwerth feder"],
    ["sumup *mooslaterne", "klarna *mooslaterne"],
    ["sumup *tintenweide", "stripe *tintenweide"],
    ["sumup *kupferdistel", "klarna *kupferdistel"],
    ["sumup *wolkenzarge", "stripe *wolkenzarge"],
    ["sumup *elfenharz", "klarna *elfenharz"],
    ["sumup *granatfaden", "stripe *granatfaden"],
  ];
  const plainIdentities = identitiesByKey(plain);
  const keys = [...plain, ...sellers.flat()];
  const expected = identitiesByKey(keys);
  for (const seed of [17, 91, 157, 241, 487, 809, 1021, 2029]) {
    const actual = identitiesByKey(shuffled(keys, seed));
    for (const key of plain) {
      assert.equal(actual.get(key), plainIdentities.get(key), `seed ${seed}, plain key "${key}"`);
    }
    for (const key of keys) {
      assert.equal(actual.get(key), expected.get(key), `seed ${seed}, key "${key}"`);
    }
    for (const [index, shop] of sellers.entries()) {
      for (const key of shop) {
        for (const other of sellers.slice(index + 1).flat()) {
          assert.notEqual(actual.get(key), actual.get(other), `seed ${seed}, "${key}" / "${other}"`);
        }
      }
    }
  }
});

const paymentsFor = (...names: string[]) => names.map((counterparty) => ({ counterparty, amount: -12 }));
const groceryRule = { categoryId: "groceries", source: "learned" };

test("a descriptor rule leaves another seller and the bare service unsorted by learning", () => {
  const [learnedPayment, ...otherPayments] = paymentsFor(
    "SUMUP *Quarzkorb", "SumUp *Quarzkorbhalle", "SUMUP*Kieselkrug", "SUMUP", "SUMUP *12345",
  );
  const learned = learn({}, learnedPayment, "groceries");
  const results = sortPayments(otherPayments, { categories: DEFAULT_CATEGORIES, learned });
  assert.deepEqual(results.map(({ source }) => source === "learned"), [false, false, false, false]);
});

test("a descriptor rule follows the same seller across services and plain spellings", () => {
  const [learnedPayment, ...sameShop] = paymentsFor(
    "SUMUP *Bäckerei Fiktiv", "kLaRnA* BÄCKEREI FIKTIV", "STRIPE _Bäckerei Fiktiv GmbH", "Fiktiv Bäckerei",
  );
  const learned = learn({}, learnedPayment, "groceries");
  const options = { categories: DEFAULT_CATEGORIES, learned };
  for (const payment of sameShop) {
    assert.deepEqual(sortPayments([payment], options), [groceryRule], payment.counterparty);
  }
});

test("a payment with its own learned key keeps its own category", () => {
  const payments = paymentsFor("SUMUP*Quarzkorb", "STRIPE *Quarzkorb");
  const [firstKey, secondKey] = payments.map(merchantKey);
  assert.notEqual(firstKey, secondKey);
  const otherCategory = DEFAULT_CATEGORIES.find(({ id }) => id !== "groceries" && id !== "own-transfers");
  assert.ok(otherCategory);
  const learned = { [firstKey]: "groceries", [secondKey]: otherCategory.id };
  assert.deepEqual(sortPayments(payments, { categories: DEFAULT_CATEGORIES, learned }), [
    groceryRule, { categoryId: otherCategory.id, source: "learned" },
  ]);
});

// "SUMUP _12345" has the key "sumup _", which names the service alone like "sumup" and shares its identity.
test("a bare service rule applies only to payments that name the service alone", () => {
  const payments = paymentsFor("SUMUP", "SuMuP", "SUMUP PAYMENTS", "SUMUP _12345", "SUMUP *Quarzkorb", "Quarzkorb SumUp");
  const learned = learn({}, payments[0], "groceries");
  const results = sortPayments(payments, { categories: DEFAULT_CATEGORIES, learned });
  assert.deepEqual([results[0], results[1], results[3]], [groceryRule, groceryRule, groceryRule]);
  assert.deepEqual([results[2], results[4], results[5]].map(({ source }) => source === "learned"), [false, false, false],
    `merchant keys: ${JSON.stringify(payments.map(merchantKey))}; results: ${JSON.stringify(results)}`);
});

// The bank prints one shop behind one service with and without the star, so a choice for one also sorts the other.
test("a learned category reaches the same shop behind the same service with and without the star", () => {
  const payments = paymentsFor("SumUp Quarzkorb", "SUMUP *Quarzkorb");
  const keys = payments.map(merchantKey);
  assert.notEqual(keys[0], keys[1]);
  const results = payments.map((payment, index) => {
    const learned = learn({}, payment, "groceries");
    const [other] = sortPayments([payments[1 - index]], { categories: DEFAULT_CATEGORIES, learned });
    return other;
  });
  assert.deepEqual(results, [groceryRule, groceryRule],
    `merchant keys: ${JSON.stringify(keys)}; identities: ${JSON.stringify(shopIdentities(keys))}; results: ${JSON.stringify(results)}`);
});
