import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORIES, learn, readBankFile, sortPayments, type Learned } from "./index.js";
import type { LocalPlacesData } from "./sorting/local-places.js";
import { isPotTransfer, type TransferPayment } from "./sorting/transfers.js";
import {
  BILL_PHRASES, CARD_BANKS, CARD_DETAILS, CARD_SHOPS, CARD_WORDS, FUEL_CHAINS, FUEL_WORDS, GERMAN_PROBE_ROWS, MATRIX_ROWS,
  MEMO_SHOPS, NUMBER_NAMES, NUMBERS, PERSON_LINES, PERSON_PAYEES, PHARMACY_WORDS, PREFIXED_NAMES, PROBE_ROWS,
  PURCHASE_PREFIXES, UK_ROWS, US_ROWS,
} from "./testing/uk-us-rows.js";

// How the scoped matcher reads a UK or US line (src/engine/sorting/shop-matcher.ts → ShopReading): the merchant starts
// after the bank's purchase prefix, numbers and dates; card bills, payments to people and fuel or pharmacy words beside a
// shop's name change what it is. The lines are made up (./testing/uk-us-rows.ts); each test says under which home.
const all = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES];
const HOMES = ["GBP", "USD"] as const;
const OWN = "own-transfers";
const transferKinds = new Set(all.filter((c) => c.kind === "transfer").map((c) => c.id));
const under = (payment: TransferPayment, homeAtImport?: string): TransferPayment =>
  homeAtImport === undefined ? payment : { ...payment, homeAtImport };
const sorted = (payment: TransferPayment, learned?: Learned) => sortPayments([payment], { categories: all, learned })[0];
const categoryOf = (payment: TransferPayment) => sorted(payment).categoryId;
const rows = (kind: string) => MATRIX_ROWS.filter((row) => row.cell[0] === kind);
const probe = new Map(PROBE_ROWS.map((row) => [row.cell[1], row.payment]));

type Line = [name: string, payment: TransferPayment, expected: string | null];
/** Each line that sorts otherwise than expected, under each of both homes, to list them all in one failure. */
function unexpected(lines: Iterable<Line>): string[] {
  const wrong: string[] = [];
  for (const [name, payment, expected] of lines) for (const home of HOMES) {
    const found = categoryOf(under(payment, home));
    if (found !== expected) wrong.push(`${name} under ${home}: ${found}, expected ${expected}`);
  }
  return wrong;
}

/** Every generated row of one kind sorts as `expected` says from its pieces, under both homes. */
function eachRow(kind: string, expected: (cell: readonly string[]) => string | null) {
  const matrix = rows(kind);
  assert.ok(matrix.length > 0, kind);
  assert.deepEqual(unexpected(matrix.map(({ id, cell, payment }): Line => [id, payment, expected(cell)])), []);
}

// What each prefixed name sorts as without a prefix: one-word brands of both lists (PetSmart, Petco, Hannaford,
// Accessorize, Tesco), whole merchants (Target, Boots, Iceland, Chevron), brands of several words (Pret a Manger,
// Dollar General) and rules (Kroger, Five Guys, Costco, Whole Foods).
const PREFIXED: Readonly<Record<string, string>> = {
  "PETSMART 0123 LUMENVILLE OH": "pets", "PETCO 0123": "pets", "HANNAFORD 0123 LUMENVILLE ME": "groceries",
  "ACCESSORIZE": "clothes", "TESCO STORES 3297": "groceries", "TARGET 00012345 LUMENVILLE CA": "shopping",
  "BOOTS 1234": "drugstore", "ICELAND 0123": "groceries", "CHEVRON 0123456 LUMENVILLE CA": "car-fuel",
  "PRET A MANGER": "eating-out", "DOLLAR GENERAL #1234": "shopping", "KROGER #123 LUMENVILLE OH": "groceries",
  "FIVE GUYS 0123": "eating-out", "COSTCO WHSE #0123": "groceries", "WHOLEFDS MKT #10234": "groceries",
};

test("a bank's purchase prefix, a number, a date or a processor before the merchant changes nothing", () => {
  assert.deepEqual(Object.keys(PREFIXED).sort(), [...PREFIXED_NAMES].sort());
  assert.equal(rows("prefix").length, PURCHASE_PREFIXES.length * PREFIXED_NAMES.length);
  eachRow("prefix", ([, , name]) => PREFIXED[name]);
});

test("a prefix the reading does not know leaves one-word brands and whole merchants unsorted", () => {
  const prefixes = ["POS DEBIT VISA CHECK CARD PURCHASE ", "RECURRING PAYMENT AUTHORIZED ON 11/05 ", "DBT CRD 1105 ",
    "POINT OF SALE WITHDRAWAL "];
  const names = ["PETCO 0123", "ACCESSORIZE", "TARGET 00012345 LUMENVILLE CA", "BOOTS 1234"];
  assert.deepEqual(unexpected(prefixes.flatMap((prefix) => names.map((name): Line =>
    [prefix + name, { description: prefix + name, amount: -20 }, null]))), []);
});

test("a payment to a person or a transfer that names a shop in its memo stays unsorted, in one field or two", () => {
  assert.equal(rows("person").length, PERSON_LINES.length * MEMO_SHOPS.length);
  eachRow("person", () => null);
  assert.equal(rows("person-payee").length, PERSON_PAYEES.length * MEMO_SHOPS.length);
  eachRow("person-payee", () => null);
  eachRow("check", () => null);
});

// A card bank's name beside pay, an investment, a shop or a card bill. Pay and investments sort as without it; a shop in
// the same field as the card's name is a card bill; a shop in the other field is still the shop.
const BANK: Readonly<Record<string, [withBank: string | null, without: string | null]>> = {
  "payroll|in": ["salary", "salary"], "payroll|out": [null, null], "payroll-apart|in": ["salary", "salary"],
  "salary|in": ["salary", "salary"], "salary|out": [null, null],
  "coinbase|out": ["savings-investing", "savings-investing"], "coinbase|in": ["savings-investing", "savings-investing"],
  "coinbase-apart|out": ["savings-investing", "savings-investing"],
  "shop|out": [null, "groceries"], "shop|in": [null, "groceries"],
  "shop-apart|out": ["groceries", "groceries"], "shop-apart|in": ["groceries", "groceries"],
  "one-word-shop|out": [null, "pets"], "one-word-shop-apart|out": ["pets", "pets"],
  "credit-card-payment|out": [null, null], "credit-card-payment|in": [null, null],
};

test("a card bank's name beside pay, an investment, a shop or a card bill, in the same field or the other", () => {
  assert.equal(rows("bank").length, CARD_BANKS.length * Object.keys(BANK).length * 2);
  eachRow("bank", ([, , word, way, form]) => BANK[`${word}|${way}`][form === "with" ? 0 : 1]);
});

const CARD_SHOP: Readonly<Record<string, string>> = {
  "TESCO": "groceries", "KROGER": "groceries", "COSTCO": "groceries", "WALMART": "groceries", "SAINSBURYS": "groceries",
  "PETCO": "pets", "MACYS": "shopping", "SAMS CLUB": "groceries",
};

test("a shop's name with words of a card bill, before or after it, stays unsorted; card details beside it do not", () => {
  assert.deepEqual(Object.keys(CARD_SHOP).sort(), [...CARD_SHOPS].sort());
  assert.equal(rows("card").length, CARD_SHOPS.length * (1 + 2 * CARD_WORDS.length + CARD_DETAILS.length));
  eachRow("card", ([, shop, , form]) => form === "alone" || form === "detail" ? CARD_SHOP[shop] : null);
});

test("a card bill's phrase leaves a shop unsorted anywhere in its field, a purchase prefix before it too", () => {
  assert.equal(rows("bill").length, 6 * BILL_PHRASES.length * 3 * 2);
  eachRow("bill", () => null);
});

test("a grocery chain with a fuel word is car fuel, with a pharmacy word health; spaced, joined or with an apostrophe", () => {
  assert.equal(rows("fuel").length, FUEL_CHAINS.length * (2 + 3 * (FUEL_WORDS.length + PHARMACY_WORDS.length)));
  eachRow("fuel", ([, , word]) => FUEL_WORDS.includes(word) ? "car-fuel" : PHARMACY_WORDS.includes(word) ? "health" : "groceries");
});

test("the same shop's qualifiers count in the description or memo with or without a clean counterparty", () => {
  type Descriptor = [shop: string, text: string, category: string | null];
  const descriptors: Descriptor[] = [
    ...FUEL_CHAINS.flatMap((shop) => [
      [shop, `${shop} FUEL 1234`, "car-fuel"],
      [shop, `${shop} PHARMACY #1234`, "health"],
    ] satisfies Descriptor[]),
    ...CARD_SHOPS.flatMap((shop) => [
      [shop, `${shop} CREDIT CARD PAYMENT`, null],
      [shop, `${shop} BANK`, null],
    ] satisfies Descriptor[]),
    ["TESCO", "TESCO PFS 3297", "car-fuel"],
    ["TESCO", "TESCO BANK CREDIT CARD PAYMENT", null],
    ["WALMART", "CAPITAL ONE WALMART CARD PMT", null],
    ["WALMART", "WAL-MART FUEL 1234", "car-fuel"],
    ["WALMART", "WM SUPERCENTER FUEL 1234", "car-fuel"],
    ["KROGER", "KROGER PHARMACY VISA PAYMENT", null],
    ["TARGET", "TARGET 0123 PHARMACY", "health"],
  ];
  const lines = descriptors.flatMap(([shop, text, category]) =>
    [undefined, shop].flatMap((counterparty) => (["description", "bookingText"] as const).map((field): Line =>
      [`${counterparty ?? "(no counterparty)"} | ${field}: ${text}`, { counterparty, [field]: text, amount: -30 }, category])));
  assert.deepEqual(unexpected(lines), []);
});

test("a memo that repeats the shop can qualify it even when the description is present", () => {
  assert.deepEqual(unexpected([
    ["card bill in memo", { counterparty: "TESCO", description: "TESCO STORES 3297",
      bookingText: "TESCO BANK CREDIT CARD PAYMENT", amount: -30 }, null],
    ["pharmacy in memo", { description: "KROGER #1234", bookingText: "KROGER PHARMACY #1234", amount: -30 }, "health"],
  ]), []);
});

test("Monzo's clean Name and raw Description are both read for the shop's qualifiers", () => {
  const { payment } = UK_ROWS.find(({ id }) => id === "uk-monzo-tesco")!;
  assert.ok(payment.raw && typeof payment.raw === "object");
  const description = "TESCO PFS 3297      QUARZFORD     GBR";
  assert.deepEqual(unexpected([["Monzo Tesco fuel",
    { ...payment, description, raw: { ...payment.raw, Description: description } }, "car-fuel"]]), []);
});

test("different shops in the counterparty and the description keep their match order", () => {
  assert.deepEqual(unexpected([
    ["counterparty wins", { counterparty: "KROGER", description: "WALMART FUEL 1234", amount: -30 }, "groceries"],
    ["description wins", { counterparty: "WALMART", description: "KROGER PHARMACY #1234", amount: -30 }, "health"],
    ["different shop's card bill", { counterparty: "TESCO", description: "COSTCO VISA PAYMENT", amount: -30 }, "groceries"],
  ]), []);
});

test("a person-to-person payment with a transport or travel memo stays unsorted", () => {
  const lines = ["FIRST BUS fare", "LYFT FARE", "AMERICAN AIRLINES tickets"].flatMap((memo): Line[] => [
    [memo + " in memo", { counterparty: "ZELLE TO ALEX", description: memo, amount: -20 }, null],
    [memo + " in one field", { description: `ZELLE TO ALEX ${memo}`, amount: -20 }, null],
  ]);
  assert.deepEqual(unexpected(lines), []);
});

test("grouped labelled card masks beside a merchant or after a purchase prefix are card details", () => {
  const lines = ["****-****-****-1234", "**** **** **** 1234", "XXXX-XXXX-XXXX-1234"].flatMap((mask): Line[] => [
    [`Boots ${mask}`, { description: `BOOTS CARD NUMBER ${mask}`, amount: -20 }, "drugstore"],
    [`Petco ${mask}`, { description: `CHECKCARD 1105 CARD NUMBER ${mask} PETCO`, amount: -20 }, "pets"],
  ]);
  assert.deepEqual(unexpected(lines), []);
});

// Whole merchants (Target, Boots, Chevron, Iceland) need a store number of eight digits or fewer after them; a longer
// number is a reference. A rule (Kroger) and a one-word brand (Petco) are read by name alone.
const NUMBER_NAME: Readonly<Record<string, [string, "merchant" | "name"]>> = {
  "TARGET": ["shopping", "merchant"], "BOOTS": ["drugstore", "merchant"], "CHEVRON": ["car-fuel", "merchant"],
  "ICELAND": ["groceries", "merchant"], "KROGER": ["groceries", "name"], "PETCO": ["pets", "name"],
};
const REFERENCES = new Set(["000123456", "0001234567890", "11/05/2026 000123456", "2026-11-05 000123456"]);

test("a labelled card number, a date or a time beside a merchant is no store number; a reference of nine digits is", () => {
  assert.deepEqual(Object.keys(NUMBER_NAME).sort(), [...NUMBER_NAMES].sort());
  assert.ok([...REFERENCES].every((number) => NUMBERS.includes(number)));
  eachRow("number", ([, name, number]) => {
    const [category, kind] = NUMBER_NAME[name];
    return kind === "merchant" && REFERENCES.has(number) ? null : category;
  });
});

// The probe lines, each on its own. null where the line is a card bill, a payment to a person, or a line the reading
// leaves to the person (a reference after a merchant-only name); a few known limits sort as written here.
const PROBES: Readonly<Record<string, string | null>> = {
  "coinbase-capital-one": "savings-investing", "coinbase-memo-capital-one": "savings-investing",
  "capital-one-payroll": "salary", "tesco-bank-salary": "salary", "capital-one-cafe": null,
  "walmart-paid-with-capital-one": "groceries",
  "checkcard-petsmart": "pets", "pos-purchase-petco": "pets", "sq-petco": "pets", "paypal-petco": "pets",
  "debit-card-purchase-petsmart": "pets", "checkcard-hannaford": "groceries", "wordless-counterparty-petco": "pets",
  "pos-debit-visa-check-card-costco": null, "card-payment-to-tesco-stores": "groceries", "visa-purchase-costco": "groceries",
  "tst-five-guys": "eating-out", "check-petco": null,
  "citi-autopay-costco": null, "citicards-cc-costco": null, "citicard-costco": null, "kroger-rewards-mastercard-pmt": null,
  "kroger-rewards-mastercard-payment": null, "kroger-mastercard": null, "tesco-credit-card": null,
  "tesco-credit-card-payment": null, "tesco-bank-credit-card": null, "tesco-cc": "groceries", "marks-spencer-bank": null,
  "comenity-macys": null, "sams-club-mc-payment": null, "synchrony-sams-club": null, "wal-mart-card-pmt": null,
  "costco-visa-payment": null, "costco-payment": "groceries", "credit-card-payment-to-tesco": null,
  "credit-card-payment-costco": null, "mastercard-payment-kroger": null, "visa-payment-costco": null,
  "target-card-srvc": null, "macys-credit-card-pymt": null, "sq-costco-visa-bar": null, "west-bank-cafe": null,
  "card-factory": "gifts", "walmart-card-digits": "groceries",
  "samsclub-fuel": "car-fuel", "samsclub-number-fuel": "car-fuel", "walmart-number-fuel": "car-fuel",
  "wal-mart-number-fuel": "car-fuel", "bjs-wholesale-gas": "car-fuel", "bjs-wholesale-club-fuel": "car-fuel",
  "bjs-wholesale-club-gas": "car-fuel", "bjs-wholesale-fuel": "car-fuel", "bjs-fuel": "car-fuel",
  "bjs-restaurant": "eating-out", "walmart-gasoline": "car-fuel", "sams-club-gasoline": "car-fuel",
  "sams-club-pharmacy": "health", "kroger-fuel-ctr": "car-fuel", "walmart-gas-city": "car-fuel", "british-gas": "utilities",
  "target-date-reference": null, "target-iso-date-reference": null, "boots-card-number": "drugstore",
  "card-number-first-petco": "pets",
  "paypal-boots-reference": null, "spectrum-reference": null,
  "att-mobile-auto-pay": "internet-phone", "firstbus": "bus-train",
  "zelle-gas-station": null, "venmo-gas-station": null, "zelle-subway-fare": null, "zelle-five-guys": null,
  "zelle-tesco-run": null,
  "totals-trade-republic-split": null, "totals-trade-republic": "savings-investing", "totals-trade-date-republic": null,
  "totals-bank-deposit-split": null, "totals-umbuchung-flug": null, "totals-erasmus-etf": null,
  "totals-etsy-coinbase": null, "totals-coinbase": "savings-investing", "totals-coinbase-kantine": "eating-out",
  "totals-zelle-etf": null, "totals-zelle-etf-one-field": null, "totals-venmo-umbuchung": null,
  "totals-zelle-gas-station": null, "totals-zelle-gas-station-one-field": null, "totals-barclays-etf": null,
  "spread-tesco-cc": "groceries", "spread-tesco-stores": "groceries", "spread-tesco-bank-savings": null,
  "spread-ikea-family-credit": "household", "spread-ikea-store": "household",
};

test("the probed lines sort as written, under both homes", () => {
  assert.deepEqual([...probe.keys()].sort(), Object.keys(PROBES).sort());
  assert.deepEqual(unexpected([...probe].map(([name, payment]): Line => [name, payment, PROBES[name]])), []);
});

// Leaving the totals by text: a scoped line is taken out (Savings & investing, Own transfers) only where the German list
// alone takes it out too, and only by the name in who was paid. Pot transfers are structural and scoped.
test("under a GBP or USD home, text takes a line out of the totals only where the German list alone takes it out too", () => {
  const scoped: readonly { id: string; payment: TransferPayment }[] = [...UK_ROWS, ...US_ROWS, ...GERMAN_PROBE_ROWS,
    ...PROBE_ROWS, ...MATRIX_ROWS];
  let out = 0;
  for (const { id, payment } of scoped) {
    const german = categoryOf(under(payment));
    for (const home of HOMES) {
      const english = categoryOf(under(payment, home));
      if (english === null || !transferKinds.has(english) || isPotTransfer(under(payment, home))) continue;
      out++;
      assert.ok(german !== null && transferKinds.has(german), `${id} under ${home}: ${english}, German ${german}`);
      assert.equal(categoryOf(under(payment, "EUR")), german, id);
    }
  }
  assert.ok(out > 0);
});

test("who was paid decides: a name in the memo, across the two fields, or beside a payment to a person counts", () => {
  const lines: [string, string | null][] = [
    ["totals-trade-republic-split", "savings-investing"], ["totals-trade-republic", "savings-investing"],
    ["totals-bank-deposit-split", "own-transfers"], ["totals-etsy-coinbase", "savings-investing"],
    ["totals-zelle-etf", "savings-investing"], ["totals-venmo-umbuchung", "own-transfers"],
    ["totals-barclays-etf", "savings-investing"], ["totals-coinbase-kantine", "eating-out"],
  ];
  // Without a GBP or USD home the German list reads both fields as one text, as it always has.
  for (const [name, german] of lines) for (const home of [undefined, "EUR"]) {
    assert.equal(categoryOf(under(probe.get(name)!, home)), german, `${name} under ${home}`);
  }
  // Under one, only the name in who was paid takes a line out.
  for (const [name] of lines) for (const home of HOMES) {
    assert.equal(categoryOf(under(probe.get(name)!, home)), PROBES[name], `${name} under ${home}`);
  }
});

test("a learned Savings or Own transfers choice reaches another line of the same shop only without a GBP or USD home", () => {
  const card = probe.get("spread-tesco-cc")!, store = probe.get("spread-tesco-stores")!;
  const savings = probe.get("spread-tesco-bank-savings")!, credit = probe.get("spread-ikea-family-credit")!;
  const ikea = probe.get("spread-ikea-store")!;
  const cases: [TransferPayment, string, TransferPayment, string][] = [
    [card, OWN, store, "groceries"], [savings, "savings-investing", store, "groceries"],
    [credit, "savings-investing", ikea, "household"],
  ];
  for (const [learnedFrom, choice, other, starter] of cases) {
    const learned = learn({}, learnedFrom, choice);
    // One batch with lines of every home: the choice reaches the other line under no home and EUR, as it always has.
    const batch = [under(learnedFrom, "GBP"), under(other, "GBP"), under(other, "USD"), under(other), under(other, "EUR")];
    assert.deepEqual(sortPayments(batch, { categories: all, learned }), [
      { categoryId: choice, source: "learned" }, { categoryId: starter, source: "starter" },
      { categoryId: starter, source: "starter" }, { categoryId: choice, source: "learned" },
      { categoryId: choice, source: "learned" },
    ], `${choice} → ${other.description}`);
  }
  // A choice that counts still reaches it, also beside an earlier Own transfers choice of the same shop.
  const learned = learn(learn({}, card, OWN), { description: "TESCO 0123 QUARZFORD" }, "shopping");
  assert.deepEqual(sortPayments([under(store, "GBP"), under(store)], { categories: all, learned }), [
    { categoryId: "shopping", source: "learned" }, { categoryId: OWN, source: "learned" },
  ]);
});

test("a card bill to a shop's card stays unsorted through every later step; only its own learned choice sorts it", async () => {
  const bar = probe.get("sq-costco-visa-bar")!;
  const bill = probe.get("tesco-credit-card-payment")!;
  const store = probe.get("spread-tesco-stores")!;
  for (const home of HOMES) {
    // A bar's name after a card's (the venue fallback), a choice learned for the shop's other lines.
    assert.deepEqual(sorted(under(bar, home)), { categoryId: null, source: null }, home);
    assert.deepEqual(sorted(under(bill, home), learn({}, store, "groceries")), { categoryId: null, source: null }, home);
    // Its own learned choice still wins.
    assert.deepEqual(sorted(under(bill, home), learn({}, bill, "fees")), { categoryId: "fees", source: "learned" }, home);
    assert.deepEqual(sorted(under(bar, home), learn({}, bar, "going-out")), { categoryId: "going-out", source: "learned" }, home);
  }
  // Without the scope, as before: the venue fallback names the bar, the shop's choice reaches the bill.
  assert.deepEqual(sorted(bar), { categoryId: "going-out", source: "starter" });
  assert.deepEqual(sorted(bill, learn({}, store, "groceries")), { categoryId: "groceries", source: "learned" });

  // A local place in who was paid, a card bill in the memo.
  const localPlaces: LocalPlacesData = { version: 1, attribution: "test", source: "fictional", dataDate: "2025-01-01",
    categories: ["eating-out"], towns: [], rows: [["quarzfunken", 0, []]] };
  const local = { counterparty: "Quarzfunken", description: "KROGER CREDIT CARD PAYMENT", amount: -12 };
  assert.deepEqual(sortPayments([local], { categories: all, localPlaces }), [{ categoryId: "eating-out", source: "starter" }]);
  for (const home of HOMES) {
    assert.deepEqual(sortPayments([{ ...local, homeAtImport: home }], { categories: all, localPlaces }),
      [{ categoryId: null, source: null }], home);
  }

  // A card's merchant code (Trade Republic's card lines) is no later step for a card bill either.
  const file = readBankFile(await readFile(new URL("fixtures/banks/trade-republic.csv", import.meta.url)));
  const grocery = file.transactions.find((row) => row.externalId === "fictional-tr-grocery")!;
  const tradeRepublic = { ...grocery, account: "trade-republic", source: "bank" as const, amount: Number(grocery.amount),
    date: grocery.bookingDate, counterparty: "TESCO CREDIT CARD PAYMENT", description: "TESCO CREDIT CARD PAYMENT" };
  assert.deepEqual(sortPayments([tradeRepublic], { categories: all }), [{ categoryId: "groceries", source: "starter" }]);
  for (const home of HOMES) {
    assert.deepEqual(sortPayments([{ ...tradeRepublic, homeAtImport: home }], { categories: all }),
      [{ categoryId: null, source: null }], home);
  }
});
