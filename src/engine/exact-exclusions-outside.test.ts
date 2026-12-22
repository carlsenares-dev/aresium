import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILT_IN_CATEGORIES, DEFAULT_CATEGORIES, learn, merchantKey, shopIdentities, sortPayments,
  type Learned, type SortResult, type TransferPayment,
} from "./index.js";

const savings = "savings-investing";
const own = "own-transfers";
const unavailable = "removed-category";
const custom = "weekly-shop";
const categories = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES, { id: custom }];
const homes = [undefined, "EUR", "CHF", "GBP", "USD"] as const;
type Home = typeof homes[number];

const under = (payment: TransferPayment, home: Home): TransferPayment =>
  home === undefined ? { ...payment } : { ...payment, homeAtImport: home };
const homeName = (home: string | undefined) => home ?? "no home";
const scoped = (home: Home) => home === "GBP" || home === "USD";
const learnedResult = (categoryId: string): SortResult => ({ categoryId, source: "learned" });
const unsorted: SortResult = { categoryId: null, source: null };
const groceries: SortResult = { categoryId: "groceries", source: "starter" };
const structural: SortResult = { categoryId: own, source: "structural" };

// The card bill and both purchase spellings have different keys in alphabetical order.
const tesco = [
  { description: "TESCO", amount: -12 },
  { description: "TESCO CC", amount: -120 },
  { description: "TESCO STORES 3297 QUARZFORD", amount: -20 },
] satisfies TransferPayment[];
const tescoKeys = ["tesco", "tesco cc", "tesco stores quarzford"];
const counted = ["shopping", "parents-family", custom];
const choices = [undefined, "counted", savings, own, unavailable] as const;
type Choice = typeof choices[number];

test("the card bill and the purchases have distinct keys and one shop identity", () => {
  for (const home of homes) {
    const keys = tesco.map((payment) => merchantKey(under(payment, home)));
    assert.deepEqual(keys, tescoKeys, homeName(home));
    assert.deepEqual(shopIdentities(keys), ["tesco", "tesco", "tesco"], homeName(home));
  }
});

function checkChoices(selected: readonly Choice[]) {
  const entries = tescoKeys.flatMap((key, index): [string, string][] => {
    const choice = selected[index];
    if (choice === undefined) return [];
    return [[key, choice === "counted" ? counted[index] : choice]];
  });
  const firstCounted = selected.findIndex((choice) => choice === "counted");
  const batches = homes.map((home) => tesco.map((payment) => under(payment, home)));
  const differences = new Map<string, { first: string; occurrences: number }>();

  for (const batch of [...batches, batches.flat()]) {
    const label = batch.length === tesco.length ? homeName(batch[0].homeAtImport) : "mixed homes";
    const normal = sortPayments(batch, { categories });
    const expected = batch.map((_, index) => {
      const spelling = index % tesco.length;
      const choice = selected[spelling];
      if (choice === unavailable) return normal[index];
      if (choice === "counted") return learnedResult(counted[spelling]);
      if (choice !== undefined) return learnedResult(choice);
      return firstCounted < 0 ? normal[index] : learnedResult(counted[firstCounted]);
    });

    for (const rules of [entries, [...entries].reverse()]) {
      const learned = Object.fromEntries(rules);
      for (const reversed of [false, true]) {
        const payments = reversed ? [...batch].reverse() : batch;
        const actual = sortPayments(payments, { categories, learned });
        if (reversed) actual.reverse();
        assert.equal(actual.length, expected.length, label);
        for (const [index, want] of expected.entries()) {
          const got = actual[index];
          if (got.categoryId === want.categoryId && got.source === want.source) continue;
          const { description, homeAtImport } = batch[index];
          const mismatch = `${description}: expected ${want.categoryId}/${want.source}, got ${got.categoryId}/${got.source}`;
          const entry = differences.get(mismatch);
          if (entry) {
            entry.occurrences++;
          } else {
            differences.set(mismatch, {
              first: `${label} batch, ${homeName(homeAtImport)} payment, ` +
                `rules in order [${rules.map(([key]) => key).join(", ")}], payments ${reversed ? "reversed" : "forward"}`,
              occurrences: 1,
            });
          }
        }
      }
    }
  }
  assert.equal(differences.size, 0, [...differences].map(([mismatch, { first, occurrences }]) =>
    `${mismatch} (${occurrences} occurrences, first in ${first})`).join("\n"));
}

for (const store of choices) for (const bill of choices) for (const branch of choices) {
  const selected = [store, bill, branch];
  const rules = selected.map((choice, index) =>
    `${tescoKeys[index]}=${choice === "counted" ? counted[index] : choice ?? "none"}`);
  test(`learned choices for ${rules.join(", ")}`, () => checkChoices(selected));
}

test("a card bill's exact exclusion leaves a purchase on the starter category", () => {
  const bill = tesco[1], purchase = tesco[2];
  for (const categoryId of [savings, own]) {
    const learned = learn({}, { ...bill, description: "tesco cc", amount: -90 }, categoryId);
    for (const home of homes) {
      const options = { categories, learned };
      assert.deepEqual(sortPayments([under(bill, home), under(purchase, home)], options),
        [learnedResult(categoryId), groceries], `${categoryId} / ${homeName(home)}`);
      assert.deepEqual(sortPayments([under(purchase, home)], options), [groceries],
        `${categoryId} with the bill absent / ${homeName(home)}`);
    }
  }
});

test("both excluded choices keep an unlisted shop's other spellings unsorted", () => {
  const bill = { counterparty: "Zelvorn Druck UAB", amount: -120 };
  const purchase = { counterparty: "Zelvorn Druck LLC", amount: -20 };
  const otherPurchase = { counterparty: "Zelvorn Druck", amount: -10 };
  const payments = [bill, purchase, otherPurchase];
  assert.deepEqual(shopIdentities(payments.map((payment) => merchantKey(payment))), Array(3).fill("zelvorn druck"));
  const batch = homes.flatMap((home) => payments.map((payment) => under(payment, home)));
  for (const categoryId of [savings, own]) {
    assert.deepEqual(sortPayments(batch, { categories, learned: learn({}, bill, categoryId) }),
      homes.flatMap(() => [learnedResult(categoryId), unsorted, unsorted]), categoryId);
  }
});

test("an exact built-in choice absent from the offered categories blocks a sibling choice", () => {
  const [store, bill, branch] = tesco;
  for (const categoryId of [savings, own]) {
    const offered = categories.filter(({ id }) => id !== categoryId);
    const learned = learn(learn({}, store, custom), bill, categoryId);
    const batch = homes.flatMap((home) => tesco.map((payment) => under(payment, home)));
    assert.deepEqual(sortPayments(batch, { categories: offered, learned }),
      homes.flatMap(() => [learnedResult(custom), groceries, learnedResult(custom)]), categoryId);
    assert.deepEqual(sortPayments([branch], { categories: offered, learned: learn({}, bill, categoryId) }),
      [groceries], `${categoryId} with the bill absent`);
  }
});

const personPayment = { counterparty: "Zelle to Example Sam", amount: -17 };

test("the shop in a person payment's memo is set aside under GBP and USD", () => {
  const payment = { ...personPayment, description: "TESCO" };
  assert.deepEqual(sortPayments(homes.map((home) => under(payment, home)), { categories }),
    homes.map((home) => scoped(home) ? unsorted : groceries));
});

test("a payment to a person inherits a counted choice under every home, never one that leaves the totals", () => {
  const first = { ...personPayment, counterparty: "Zelle to Sam Example", description: "share of the trip" };
  const second = { ...personPayment, description: "share of the trip" };
  const keys = [first, second].map((payment) => merchantKey(payment));
  assert.ok(keys.every(Boolean));
  assert.notEqual(keys[0], keys[1]);
  const identities = shopIdentities(keys);
  assert.equal(identities[0], identities[1]);

  const batch = homes.flatMap((home) => [under(first, home), under(second, home)]);
  const learned = learn({}, first, custom);
  assert.deepEqual(sortPayments(batch, { categories, learned: learn(learned, second, own) }),
    homes.flatMap(() => [learnedResult(custom), learnedResult(own)]));
  assert.deepEqual(sortPayments(batch, { categories, learned }), batch.map(() => learnedResult(custom)));
  for (const categoryId of [savings, own]) {
    assert.deepEqual(sortPayments(batch, { categories, learned: learn({}, first, categoryId) }),
      homes.flatMap(() => [learnedResult(categoryId), unsorted]), categoryId);
  }
});

test("both sides of a paired own transfer sort before their learned choices", () => {
  const debit: TransferPayment = {
    source: "bank", account: "giro", date: "2025-03-06", amount: -500, currency: "EUR",
    counterparty: "Quarzfaden Reserve", description: "Umbuchung",
  };
  const credit: TransferPayment = {
    ...debit, account: "reserve", amount: 500, counterparty: "Quarzfaden Giro", description: "Übertrag",
  };
  const learned = learn(learn({}, debit, savings), credit, custom);
  assert.deepEqual(learned, { "quarzfaden reserve": savings, "quarzfaden giro": custom });
  for (const home of homes) {
    assert.deepEqual(sortPayments([under(debit, home), under(credit, home)], { categories, learned }),
      [structural, structural], homeName(home));
  }
});

test("PayPal funding sorts before learning on the purchase key", () => {
  const purchase: TransferPayment = {
    source: "paypal", account: "paypal", date: "2025-03-06", amount: -18.9, currency: "EUR",
    counterparty: "Märchenladen",
  };
  const bank: TransferPayment = {
    ...purchase, source: "bank", account: "giro", counterparty: "PayPal Europe",
    description: "PP.4711.PP . Ihr Einkauf bei Märchenladen",
  };
  const funding = { ...purchase, amount: 18.9, description: "Bank Deposit to PP Account" };
  const learned = learn({}, purchase, custom);
  assert.deepEqual(learned, { [merchantKey(bank)]: custom });
  assert.equal(merchantKey(funding), merchantKey(purchase));
  for (const home of homes) {
    const batch = [bank, purchase, funding].map((payment) => under(payment, home));
    assert.deepEqual(sortPayments(batch, { categories, learned }),
      [structural, learnedResult(custom), structural], homeName(home));
  }
});

test("pot transfers sort before learning under GBP and USD", () => {
  const pot: TransferPayment = {
    source: "bank", account: "monzo", date: "2025-03-06", amount: -100, currency: "GBP",
    counterparty: "Quarz Reserve", description: "pot_0000FictReserve01", externalId: "tx_0000FictReserve01",
    raw: {
      "Transaction ID": "tx_0000FictReserve01", Date: "06/03/2025", Time: "12:30:00", Type: "Pot transfer",
      Name: "Quarz Reserve", Emoji: "", Category: "Savings", Amount: "-100.00", Currency: "GBP", "Local amount": "-100.00",
      "Local currency": "GBP", "Notes and #tags": "", Address: "", Receipt: "", Description: "pot_0000FictReserve01",
      "Category split": "", "Money Out": "-100.00", "Money In": "",
    },
  };
  const learned = learn({}, pot, savings);
  assert.deepEqual(learned, { "quarz reserve": savings });
  assert.deepEqual(sortPayments(homes.map((home) => under(pot, home)), { categories, learned }),
    homes.map((home) => scoped(home) ? structural : learnedResult(savings)));
});

test("learned Salary reaches credits and leaves debits to normal sorting", () => {
  const [store, , branch] = tesco;
  const learned = learn({}, { ...store, amount: 12 }, "salary");
  const batch = homes.flatMap((home) => [
    under(store, home), under(branch, home),
    under({ ...store, amount: 12 }, home), under({ ...branch, amount: 20 }, home),
  ]);
  assert.deepEqual(sortPayments(batch, { categories, learned }),
    homes.flatMap(() => [groceries, groceries, learnedResult("salary"), learnedResult("salary")]));
});

test("learning stores each exact key, replaces only that key and ignores an empty key", () => {
  const [store, bill, branch] = tesco;
  const original = learn(learn(learn({}, bill, savings), store, own), branch, custom);
  assert.deepEqual(original, { "tesco cc": savings, tesco: own, "tesco stores quarzford": custom });
  assert.deepEqual(learn(learn(learn({}, branch, custom), store, own), bill, savings), original);
  const updated = learn(original, under({ ...bill, description: "tesco cc", amount: -90 }, "CHF"), own);
  assert.deepEqual(updated, { "tesco cc": own, tesco: own, "tesco stores quarzford": custom });
  assert.equal(original["tesco cc"], savings);
  assert.equal(merchantKey({ counterparty: "PayPal" }), "");
  assert.deepEqual(learn(updated, { counterparty: "PayPal" }, savings), updated);
});
