import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORIES, learn, merchantKey, OWN_TRANSFERS, shopIdentities, sortPayments, type Learned } from "./index.js";
import type { TransferPayment } from "./sorting/transfers.js";

// Which learned choices reach a shop's other merchant keys: one that counts does, one that takes payments out of the
// totals (Savings & investing, Own transfers) stays on its own key. The rule is the same under every home.
const all = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES, { id: "custom" }];
const without = (...ids: string[]) => all.filter((category) => !ids.includes(category.id));
const HOMES = [undefined, "EUR", "CHF", "GBP", "USD"] as const;
const LEAVING = ["savings-investing", OWN_TRANSFERS] as const;
const pay = (counterparty: string, amount = -12): TransferPayment => ({ counterparty, amount, date: "2025-03-03" });
const byLearning = (categoryId: string) => ({ categoryId, source: "learned" });
const byList = (categoryId: string) => ({ categoryId, source: "starter" });
const unsorted = { categoryId: null, source: null };

/** Sorts the payments under each home, then under all homes in one call, and expects the same results every time. */
function everyHome(payments: TransferPayment[], learned: Learned, expected: unknown[], categories: readonly { id: string }[] = all) {
  const under = (home: string | undefined) => payments.map((payment) => home === undefined ? payment : { ...payment, homeAtImport: home });
  for (const home of HOMES) assert.deepEqual(sortPayments(under(home), { categories, learned }), expected, `home ${home}`);
  assert.deepEqual(sortPayments(HOMES.flatMap(under), { categories, learned }), HOMES.flatMap(() => expected), "all homes in one call");
}

// Three keys of one unknown shop, in lexical order, and two of a shop on the built-in list.
const [llc, oy, uab] = ["Zelvorn Druck LLC", "Zelvorn Druck Oy", "Zelvorn Druck UAB"].map((name) => pay(name));
const [city, market] = [pay("REWE City"), pay("REWE Markt")];

test("the made-up spellings are different merchant keys of one shop", () => {
  const keys = [llc, oy, uab].map(merchantKey), listed = [city, market].map(merchantKey);
  assert.deepEqual(keys, ["zelvorn druck llc", "zelvorn druck oy", "zelvorn druck uab"]);
  assert.equal(new Set(shopIdentities(keys)).size, 1);
  assert.equal(new Set(listed).size, 2);
  assert.equal(new Set(shopIdentities(listed)).size, 1);
});

for (const choice of LEAVING) {
  test(`a learned ${choice} choice sorts its own merchant key only`, () => {
    everyHome([llc, oy], learn({}, llc, choice), [byLearning(choice), unsorted]);
    everyHome([city, market], learn({}, city, choice), [byLearning(choice), byList("groceries")]);
    // Its key need not be among the payments.
    everyHome([market], learn({}, city, choice), [byList("groceries")]);
  });

  test(`a choice that counts reaches the shop's other keys beside a ${choice} choice, whichever key sorts first`, () => {
    for (const counted of ["travel", "salary", "custom"]) {
      const incoming = [llc, oy, uab].map((payment) => ({ ...payment, amount: 12 }));
      everyHome(incoming, learn(learn({}, llc, choice), uab, counted), [byLearning(choice), byLearning(counted), byLearning(counted)]);
      everyHome(incoming, learn(learn({}, uab, choice), llc, counted), [byLearning(counted), byLearning(counted), byLearning(choice)]);
    }
  });

  test(`a ${choice} choice of a removed category blocks its own key only`, () => {
    const learned = learn(learn({}, city, choice), uab, "travel");
    everyHome([city, market], learned, [byList("groceries"), byList("groceries")], without(choice));
    everyHome([llc, oy, uab], learn(learned, llc, choice), [unsorted, byLearning("travel"), byLearning("travel")], without(choice));
  });
}

test("the lexical first choice that counts wins, after choices that leave the totals and removed categories", () => {
  const plain = pay("Zelvorn Druck");
  everyHome([plain], { "zelvorn druck llc": OWN_TRANSFERS, "zelvorn druck oy": "travel", "zelvorn druck uab": "gifts" }, [byLearning("travel")]);
  everyHome([plain], { "zelvorn druck llc": OWN_TRANSFERS, "zelvorn druck oy": "custom", "zelvorn druck uab": "gifts" },
    [byLearning("gifts")], without("custom"));
  // The key's own choice of a removed category blocks the shop's; the built-in list still sorts the payment.
  everyHome([llc, market], { "zelvorn druck llc": "custom", "zelvorn druck uab": "gifts",
    [merchantKey(market)]: "custom", [merchantKey(city)]: "gifts" }, [unsorted, byList("groceries")], without("custom"));
});

test("interest stays interest beside a choice that leaves the totals on the payer's other name", () => {
  const interest = { ...llc, amount: 5, description: "Zinsgutschrift" };
  for (const choice of LEAVING) everyHome([interest, oy], learn({}, oy, choice), [byList("interest-dividends"), byLearning(choice)]);
});

test("a Salary choice on money going out tries no other key of the shop", () => {
  const learned = { "zelvorn druck llc": OWN_TRANSFERS, "zelvorn druck oy": "salary", "zelvorn druck uab": "gifts" };
  everyHome([pay("Zelvorn Druck", 12), pay("Zelvorn Druck")], learned, [byLearning("salary"), unsorted]);
});

test("a line that names no shop takes only its own choice under a GBP or USD home, and the shop's under any other", () => {
  const bill = { description: "TESCO CREDIT CARD PAYMENT", amount: -120 }, store = { description: "TESCO STORES 3297", amount: -20 };
  const under = (payment: TransferPayment) => HOMES.map((homeAtImport) => ({ ...payment, homeAtImport }));
  const sort = (learned: Learned) => sortPayments(under(bill), { categories: all, learned });
  const shops = byLearning("travel");
  assert.deepEqual(sort(learn({}, store, "travel")), [shops, shops, shops, unsorted, unsorted]);
  for (const choice of LEAVING) {
    assert.ok(sort(learn({}, store, choice)).every((result) => result.source !== "learned"));
    assert.deepEqual(sort(learn(learn({}, store, "travel"), bill, choice)), HOMES.map(() => byLearning(choice)));
  }
});
