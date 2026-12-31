// A purchase at PayPal paid by card, when the bank's file has only the card's whole bill: with the account that pays the
// cards given, the bill counts smaller by the purchase. Every total here is added up by hand from the made-up amounts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLedgerDashboard, buildDashboardSource, emptyLedgerSettings, selectionSummary } from "./index.js";
import {
  addDays, bankFile, bill, both, categoryName, cents, countedRow, HOMES, keyOf, line, look, paypalFile, paypalRow, phoneInput, purchase, random,
  wages, wordsOf, type Booking, type Home, type Import, type Purchase, type Result, type View,
} from "./testing/card-bill-files.js";

const POUNDS_AND_DOLLARS = ["GBP", "USD"] as const;
type Months = Record<string, number>;

/** The purchase of 10 on 3 October that most cases start from. */
const TEN = { code: "P10", day: "2026-10-03", cents: 1000 };
const ten = (home: Home, more: Partial<Purchase> = {}) => purchase(home, { ...TEN, ...more });

type Case = { name: string; homes?: readonly Home[]; imports: (home: Home) => Import[]; today: Months;
  /** Spending with the answer; the same as without it when left out. */
  answered?: Months; answer?: string; view?: Partial<View>;
  /** Income without the wages. */
  income?: number;
  /** What each bill counts and holds. */
  bills?: (home: Home) => Record<string, { counted: number; parts: Record<string, number> }> };

/** Every order of a few imports, or some orders of many. */
function orders<T>(list: readonly T[]): T[][] {
  if (list.length > 4) { const mix = random(list.length); return [[...list], [...list].reverse(), ...Array.from({ length: 6 }, () => mix.shuffled(list))]; }
  if (list.length < 2) return [[...list]];
  return list.flatMap((one, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [one, ...rest]));
}
const said = ({ out, in: income, bills, offer }: Result) => ({ out, income, bills, offer });

/** The case in every order of its imports, with other ids, and after each import was left out and let in again. */
function check(one: Case, home: Home) {
  const { name, today, answered = today, answer = "giro", view } = one, imports = one.imports(home);
  const first = both(imports, { home, ...view }, answer);
  assert.deepEqual(first.today.out, today, `${name}: without an answer`);
  assert.deepEqual(first.answered.out, answered, `${name}: with the answer`);
  const paid = imports.flatMap((file) => file.off ? [] : file.bookings).filter((b) => b.code.startsWith("wages-"));
  const wagesIn = new Map(paid.map((b) => [keyOf(b), b.cents]));
  const income = Object.values(first.answered.in).reduce((a, b) => a + b, 0) - [...wagesIn.values()].reduce((a, b) => a + b, 0);
  assert.equal(income, one.income ?? 0, `${name}: income`);
  if (one.bills) assert.deepEqual(first.answered.bills, one.bills(home), `${name}: the bills`);
  if (answered === today) assert.deepEqual(first.answered.bills, {}, `${name}: no bill gets smaller`);

  const expected = said(first.answered), full = { home, answer, ...view };
  const mix = random(name.length);
  for (const order of orders(imports)) {
    assert.deepEqual(said(look(order, full)), expected, `${name}: imports in another order`);
    const back = order.map((file) => ({ ...file, bookings: mix.shuffled(file.bookings) }));
    const names = new Map<string, string>();
    const ids = (key: string) => names.get(key) ?? names.set(key, mix.whole(1e9, 9e9) + "-" + names.size).get(key)!;
    assert.deepEqual(said(look(back, { ...full, ids })), expected, `${name}: other ids and rows in another order`);
  }
  assert.deepEqual(said(look(imports, { ...full, sortedWithAll: true, omittedToo: true })), expected, `${name}: sorted with every import on`);
  imports.forEach((file, i) => {
    // Without this import, then with it: the second is the first again, and leaving out never takes off more than there is.
    both(imports.map((other, j) => j === i ? { ...other, off: true } : other), { home, ...view }, answer);
    assert.deepEqual(said(look(imports, full)), expected, `${name}: after leaving out import ${i} and letting it in`);
  });
}
function cases(list: Case[]) {
  for (const one of list) for (const home of one.homes ?? HOMES) test(`${one.name} (${home})`, () => check(one, home));
}

// ---- The known totals ----

cases([
  { name: "Purchase 10, bill 500",
    imports: (home) => [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1000, "2026-11": 50_000 }, answered: { "2026-10": 1000, "2026-11": 49_000 },
    bills: () => ({ "giro/B1": { counted: 49_000, parts: { "pp/P10": 1000 } } }) },
  { name: "Purchase 25: 15 by card and 10 from the balance",
    imports: (home) => [paypalFile(purchase(home, { code: "P25", day: "2026-10-03", cents: 2500, card: 1500 })),
      bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 2500, "2026-11": 50_000 }, answered: { "2026-10": 2500, "2026-11": 48_500 } },
  { name: "Purchase in another currency, 12.00 there and 10.40 on the card",
    imports: (home) => [paypalFile(purchase(home, { code: "FX", day: "2026-10-03", cents: 1040, foreign: 1200 })),
      bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1040, "2026-11": 50_000 }, answered: { "2026-10": 1040, "2026-11": 48_960 },
    bills: (home) => ({ "giro/B1": { counted: 48_960, parts: { [countedRow({ code: "FX", foreign: 1200 }, home)]: 1040 } } }) },
  { name: "Purchases 6 and 10, bills 10 and 6: the second purchase is split", homes: ["EUR"],
    imports: (home) => [paypalFile(purchase(home, { code: "P6", day: "2026-10-01", cents: 600 }), purchase(home, { code: "P10", day: "2026-10-02", cents: 1000 })),
      bankFile("giro", "2026-09-28", "2026-11-30", bill(home, "B1", "2026-10-20", 1000), bill(home, "B2", "2026-11-20", 600))],
    today: { "2026-10": 2600, "2026-11": 600 }, answered: { "2026-10": 1600 },
    bills: () => ({ "giro/B1": { counted: 0, parts: { "pp/P6": 600, "pp/P10": 400 } }, "giro/B2": { counted: 0, parts: { "pp/P10": 600 } } }) },
  { name: "Purchase 10, bill only 6",
    imports: (home) => [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 600))],
    today: { "2026-10": 1000, "2026-11": 600 }, answered: { "2026-10": 1000 },
    bills: () => ({ "giro/B1": { counted: 0, parts: { "pp/P10": 600 } } }) },
  { name: "The bill moved to own transfers by hand, another bill a week later",
    imports: (home) => [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-11-30",
      bill(home, "B1", "2026-11-05", 50_000, { chosen: "own-transfers" }), bill(home, "B2", "2026-11-12", 45_000))],
    today: { "2026-10": 1000, "2026-11": 45_000 } },
  { name: "The bill moved out by hand, and a later purchase whose days have only bills that count",
    imports: (home) => [paypalFile(ten(home), purchase(home, { code: "P20", day: "2026-11-10", cents: 2000 })), bankFile("giro", "2026-10-01", "2026-12-31",
      bill(home, "B1", "2026-11-05", 50_000, { chosen: "own-transfers" }), bill(home, "B2", "2026-11-12", 45_000), bill(home, "B3", "2026-12-05", 48_000))],
    today: { "2026-10": 1000, "2026-11": 47_000, "2026-12": 48_000 }, answered: { "2026-10": 1000, "2026-11": 47_000, "2026-12": 46_000 } },
  { name: "The card's own file with its purchases and the credit of the bill", homes: POUNDS_AND_DOLLARS,
    imports: (home) => [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000)),
      { bookings: [line("card", "C1", "2026-10-03", -1000, "PAYPAL *LANTERNFEN"), line("card", "C2", "2026-10-09", -49_000, "Mothwillow Gallery"),
        line("card", "C3", "2026-11-05", 50_000, "PAYMENT RECEIVED THANK YOU")] }],
    today: { "2026-10": 50_000 } },
  { name: "A debit card's own line for the purchase, and another card's bill",
    imports: (home) => [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-11-30",
      line("giro", "D1", "2026-10-05", -1000, "PAYPAL *LANTERNFEN"), bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1000, "2026-11": 50_000 } },
  { name: "A refund of the purchase",
    imports: (home) => [paypalFile(ten(home), [paypalRow(home, { code: "R1", day: "2026-10-20", cents: 1000,
      type: wordsOf(home === "EUR" ? "de" : "en").refund, reference: "P10", name: "Lanternfen" })]),
      bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1000, "2026-11": 50_000 }, income: 1000 },
  { name: "A pending deposit",
    imports: (home) => [paypalFile(ten(home, { cardStatus: wordsOf(home === "EUR" ? "de" : "en").waiting })),
      bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1000, "2026-11": 50_000 } },
  { name: "A deposit with an empty status",
    imports: (home) => [paypalFile(ten(home, { cardStatus: "" })), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1000, "2026-11": 50_000 } },
  { name: "A deposit without a reference",
    imports: (home) => [paypalFile(ten(home, { reference: null })), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1000, "2026-11": 50_000 } },
  { name: "Money in whose note has the words of a deposit from a card",
    imports: (home) => {
      const words = wordsOf(home === "EUR" ? "de" : "en");
      const sale = paypalRow(home, { code: "S1", day: "2026-10-03", cents: 1000, type: home === "EUR" ? "Allgemeine Zahlung" : "General Payment",
        name: "Robin Quarz", reference: "P10", note: words.card });
      return [paypalFile(ten(home, { card: 0 }), [sale]), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))];
    },
    today: { "2026-10": 1000, "2026-11": 50_000 },
    // Today's reading of PayPal's English words takes that row for a deposit in any cell, the German one only in the type.
    view: {}, homes: ["EUR"], income: 1000 },
  { name: "Money in whose note has the English words of a deposit from a card", homes: POUNDS_AND_DOLLARS,
    imports: (home) => [paypalFile(ten(home, { card: 0 }), [paypalRow(home, { code: "S1", day: "2026-10-03", cents: 1000, type: "General Payment",
      name: "Robin Quarz", reference: "P10", note: "General Card Deposit" })]),
      bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-10": 1000, "2026-11": 50_000 } },
  { name: "Monthly files whose first and last bookings are on days 2 and 27",
    imports: (home) => [paypalFile(ten(home), purchase(home, { code: "P20", day: "2026-10-30", cents: 2000 }), purchase(home, { code: "P30", day: "2026-11-29", cents: 3000 })),
      bankFile("giro", "2026-10-02", "2026-10-27"), bankFile("giro", "2026-11-02", "2026-11-27", bill(home, "B1", "2026-11-05", 50_000)),
      bankFile("giro", "2026-12-02", "2026-12-27", bill(home, "B2", "2026-12-07", 51_000)), bankFile("giro", "2027-01-02", "2027-01-27", bill(home, "B3", "2027-01-05", 52_000))],
    today: { "2026-10": 3000, "2026-11": 53_000, "2026-12": 51_000, "2027-01": 52_000 },
    answered: { "2026-10": 3000, "2026-11": 52_000, "2026-12": 49_000, "2027-01": 49_000 } },
  { name: "A month is missing in the bank's imports between purchase and bill",
    imports: (home) => [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-10-31"), bankFile("giro", "2026-12-01", "2026-12-31", bill(home, "B1", "2026-12-03", 50_000))],
    today: { "2026-10": 1000, "2026-12": 50_000 } },
  { name: "Every month a direct debit to PayPal without a deposit beside the purchases by card",
    imports: (home) => {
      // The purchases it pays aren't in PayPal's file: the person sorted these lines, so they count.
      const text = { EUR: "PayPal Europe S.a.r.l. et Cie S.C.A", GBP: "PAYPAL PAYMENT 4REF0001 DDR", USD: "PAYPAL INST XFER" }[home];
      const debit = (code: string, day: string) => line("giro", code, day, -777, text, { chosen: "shopping" });
      return [paypalFile(ten(home), purchase(home, { code: "P20", day: "2026-11-03", cents: 2000 })), bankFile("giro", "2026-10-01", "2026-12-31",
        debit("D1", "2026-10-15"), debit("D2", "2026-11-16"), debit("D3", "2026-12-15"), bill(home, "B1", "2026-11-05", 50_000), bill(home, "B2", "2026-12-05", 51_000))];
    },
    today: { "2026-10": 1777, "2026-11": 52_777, "2026-12": 51_777 }, answered: { "2026-10": 1777, "2026-11": 51_777, "2026-12": 49_777 } },
  { name: "PayPal's import is left out",
    imports: (home) => [{ ...paypalFile(ten(home)), off: true }, bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))],
    today: { "2026-11": 50_000 } },
  { name: "The bank's import is left out",
    imports: (home) => [paypalFile(ten(home)), { ...bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000)), off: true }],
    today: { "2026-10": 1000 } },
]);

for (const home of HOMES) for (const [state, more, name] of [
  ["under a category of the person's", { chosen: "own-cards" }, "My cards"],
  ["under a built-in category", { chosen: "travel" }, "Travel"],
  ["for this payment only", { chosen: "own-cards", chosenBy: "single" }, "My cards"],
  ["by a learned name", { chosen: "own-cards", chosenBy: "learned" }, "My cards"],
  ["not sorted", {}, "Uncategorised"],
] as const) test(`The bill counts smaller where it is: ${state} (${home})`, () => {
  const { today, answered } = both([paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000, more))], { home });
  const november = (result: Result) => result.board.byMonth["2026-11"].categories.map((c) => [c.name, cents(c.total)]);
  assert.deepEqual([november(today), november(answered)], [[[name, 50_000]], [[name, 49_000]]]);
  assert.deepEqual([today.out, answered.out], [{ "2026-10": 1000, "2026-11": 50_000 }, { "2026-10": 1000, "2026-11": 49_000 }]);
});

for (const home of HOMES) {
  const first = home === "EUR" ? 14 : 21;
  for (const [days, takes] of [[1, false], [first - 1, false], [first, true], [40, true], [62, true], [63, false], [90, false]] as const) {
    test(`Bill ${days} days after the deposit: ${takes ? "gets smaller" : "stays"} (${home})`, () => {
      const day = addDays(TEN.day, days);
      const { answered } = both([paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2027-01-31", bill(home, "B1", day, 50_000))], { home });
      assert.deepEqual(answered.bills, takes ? { "giro/B1": { counted: 49_000, parts: { "pp/P10": 1000 } } } : {});
    });
  }
  test(`The days count from the deposit, not from the purchase (${home})`, () => {
    const imports = (days: number) => [paypalFile(ten(home, { cardDay: "2026-10-20" })), bankFile("giro", "2026-10-01", "2027-01-31",
      bill(home, "B1", addDays("2026-10-20", days), 50_000))];
    const counted = (days: number) => both(imports(days), { home }).answered.bills["giro/B1"]?.counted;
    assert.deepEqual([first - 1, first, 62, 63].map(counted), [undefined, 49_000, 49_000, undefined]);
  });
}

// ---- Two banks and several cards, in pounds ----

const DECEMBER = purchase("GBP", { code: "P10", day: "2026-12-01", cents: 1000 });
const bankA = (...more: Booking[]) => bankFile("a", "2026-11-28", "2027-03-31", ...more);
const bankB = (...more: Booking[]) => bankFile("b", "2026-11-28", "2027-03-31", ...more);
const own = (code: string, account: string, day: string, cents: number, more: Partial<Booking> = {}) => bill("GBP", code, day, cents, { account, ...more });
cases([
  { name: "Bank A pays the card used at PayPal, bank B another one", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), bankA(own("A1", "a", "2027-01-05", 50_000)), bankB(own("B1", "b", "2026-12-22", 10_000))],
    today: { "2026-12": 11_000, "2027-01": 50_000 }, answered: { "2026-12": 11_000, "2027-01": 49_000 } },
  { name: "Bank A is the answer and its import is left out", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), { ...bankA(own("A1", "a", "2027-01-05", 50_000)), off: true }, bankB(own("B1", "b", "2026-12-22", 10_000))],
    today: { "2026-12": 11_000 } },
  { name: "Bank A is the answer and its file ends before the bill", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), bankFile("a", "2026-11-28", "2026-12-23"), bankB(own("B1", "b", "2026-12-22", 10_000))],
    today: { "2026-12": 11_000 } },
  { name: "Both cards are paid from bank A: the sum is right, the month isn't", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), bankA(own("A1", "a", "2027-01-05", 50_000), own("A2", "a", "2026-12-22", 10_000))],
    today: { "2026-12": 11_000, "2027-01": 50_000 }, answered: { "2026-12": 10_000, "2027-01": 50_000 } },
  { name: "The own bill moved out by hand on day 13, the next one on day 33", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), bankA(own("A1", "a", "2026-12-14", 50_000, { chosen: "own-transfers" }), own("A2", "a", "2027-01-03", 60_000))],
    today: { "2026-12": 1000, "2027-01": 60_000 } },
  { name: "The own bill in a left-out import on day 50, another one on day 33", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), bankFile("a", "2026-11-28", "2027-01-10", own("A2", "a", "2027-01-03", 60_000)),
      { ...bankFile("a", "2027-01-11", "2027-02-10", own("A1", "a", "2027-01-20", 50_000)), off: true }],
    today: { "2026-12": 1000, "2027-01": 60_000 } },
  { name: "A left-out import without any bill in the hundred days", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), bankFile("a", "2026-11-28", "2027-01-10", own("A2", "a", "2027-01-03", 60_000)),
      { ...bankFile("a", "2027-02-11", "2027-02-20"), off: true }],
    today: { "2026-12": 1000, "2027-01": 60_000 } },
  { name: "PayPal's own card, whose bill the engine leaves out, beside another card's bill", homes: ["GBP"], answer: "a",
    // PayPal's file covers the day of its bill, so that the engine takes it for a transfer to PayPal.
    imports: () => [paypalFile(DECEMBER, purchase("GBP", { code: "BAL", day: "2027-01-20", cents: 300, card: 0 })),
      bankA(own("PC", "a", "2027-01-05", 5000, { text: "PAYPAL CREDIT CARD PAYMENT" }), own("A2", "a", "2027-01-08", 60_000))],
    today: { "2026-12": 1000, "2027-01": 60_300 } },
  { name: "The own bill, moved out by hand, was paid between purchase and deposit", homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(purchase("GBP", { code: "P10", day: "2026-12-01", cents: 1000, cardDay: "2026-12-06" })),
      bankA(own("A1", "a", "2026-12-03", 50_000, { chosen: "own-transfers" }), own("A2", "a", "2027-01-08", 60_000))],
    today: { "2026-12": 1000, "2027-01": 60_000 } },
  ...[13, 20, 27, 63, 99].map((days): Case => ({
    // The card's file begins after the purchase, so it has 490 of other purchases and the whole bill's credit.
    name: `The card's own file begins late, its bill is paid on day ${days}, and another card's bill is near`, homes: ["GBP"], answer: "a",
    imports: () => [paypalFile(DECEMBER), bankA(own("A1", "a", addDays("2026-12-01", days), 50_000), own("A2", "a", "2027-01-02", 10_000)),
      { bookings: [line("card", "C1", "2026-12-03", -49_000, "Mothwillow Gallery"),
        line("card", "C2", addDays("2026-12-01", days), 50_000, "PAYMENT RECEIVED THANK YOU")] }],
    today: { "2026-12": 50_000, "2027-01": 10_000 } })),
  ...[0, 11].map((days): Case => ({
    name: `The card's own file shows two purchases as one line ${days} days later`, homes: ["GBP"], answer: "a",
    // PayPal's file covers that day, so the line counts nowhere.
    imports: () => [paypalFile(DECEMBER, purchase("GBP", { code: "P5", day: "2026-12-01", cents: 500 }), purchase("GBP", { code: "BAL", day: "2026-12-14", cents: 1, card: 0 })),
      bankA(own("A1", "a", "2027-01-05", 50_000), own("A2", "a", "2026-12-29", 10_000)),
      { bookings: [line("card", "C1", addDays("2026-12-01", days), -1500, "PAYPAL *COMBINED"), line("card", "C2", "2026-12-15", -48_500, "Mothwillow Gallery"),
        line("card", "C3", "2027-01-05", 50_000, "PAYMENT RECEIVED THANK YOU")] }],
    today: { "2026-12": 60_001 } })),
]);

// ---- Deposits that do nothing, and why ----

/** Purchase 10 on 3 October and bill 500 on 5 November, with something that speaks against it. */
type Doubt = { name: string; homes?: readonly Home[]; paypal?: (home: Home) => Booking[][]; more?: (home: Home) => Booking[]; imports?: (home: Home) => Import[];
  bill?: Partial<Booking>; view?: Partial<View> };
const arrangement = (doubt: Doubt, home: Home): Import[] => [paypalFile(...(doubt.paypal?.(home) ?? [ten(home)])),
  bankFile("giro", "2026-09-20", "2027-01-31", bill(home, "B1", "2026-11-05", 50_000, doubt.bill), ...(doubt.more?.(home) ?? [])), ...(doubt.imports?.(home) ?? [])];
function takesNothing(list: Doubt[]) {
  for (const doubt of list) for (const home of doubt.homes ?? HOMES) test(`Nothing is taken off: ${doubt.name} (${home})`, () => {
    const imports = arrangement(doubt, home);
    for (const order of orders(imports)) {
      const { today, answered } = both(order, { home, ...doubt.view });
      assert.deepEqual([answered.bills, today.offer], [{}, {}]);
      assert.deepEqual(said(answered), said(today));
    }
  });
}
const lang = (home: Home) => home === "EUR" ? "de" as const : "en" as const;
const row = (home: Home, code: string, day: string, cents: number, type: string, more: { reference?: string; status?: string; account?: string } = {}) =>
  [paypalRow(home, { code, day, cents, type, ...more }, lang(home))];
takesNothing([
  { name: "the deposit names a purchase that isn't in the file", paypal: (home) => [ten(home, { reference: "P99" })] },
  { name: "two deposits of 10 for a purchase of 10", paypal: (home) => [ten(home, { card: [1000, 1000] })] },
  { name: "one deposit of 12 for a purchase of 10", paypal: (home) => [ten(home, { card: 1200 })] },
  { name: "a deposit from the bank and one from a card, each for the whole purchase", paypal: (home) => [ten(home, { card: 1000, bank: 1000 })] },
  { name: "the purchase was moved to own transfers", paypal: (home) => [ten(home).map((b, i) => i ? b : { ...b, chosen: "own-transfers" })] },
  { name: "the purchase was moved to savings", paypal: (home) => [ten(home).map((b, i) => i ? b : { ...b, chosen: "savings-investing" })] },
  { name: "the deposit was denied", paypal: (home) => [ten(home, { cardStatus: home === "EUR" ? "Abgelehnt" : "Denied" })] },
  { name: "a deposit from the bank", paypal: (home) => [ten(home, { card: 0, bank: 1000 })] },
  { name: "a purchase from the balance", paypal: (home) => [ten(home, { card: 0 })] },
  { name: "the conversion of the purchase has only its row in the home currency", paypal: (home) =>
    [purchase(home, { ...TEN, foreign: 1200 }).filter((b) => !b.code.endsWith("-in"))] },
  { name: "the conversion of the purchase has two rows in the home currency", paypal: (home) =>
    [purchase(home, { ...TEN, foreign: 1200 }), row(home, "P10-out2", TEN.day, -1000, wordsOf(lang(home)).conversion, { reference: "P10" })] },
  { name: "part of the purchase comes back", paypal: (home) => [ten(home), row(home, "R", "2026-10-25", 300, wordsOf(lang(home)).refund, { reference: "P10" })] },
  { name: "a refund that is still pending", paypal: (home) => [ten(home), row(home, "R", "2026-10-25", 1000, wordsOf(lang(home)).refund,
    { reference: "P10", status: wordsOf(lang(home)).waiting })] },
  { name: "a refund months later", paypal: (home) => [ten(home), row(home, "R", "2027-05-25", 1000, wordsOf(lang(home)).refund, { reference: "P10" })] },
  { name: "a refund in a PayPal import that is left out", imports: (home) => [{ bookings: row(home, "R", "2026-12-25", 1000, wordsOf(lang(home)).refund, { reference: "P10" }), off: true }] },
  { name: "a refund after today", paypal: (home) => [ten(home), row(home, "R", "2026-12-25", 1000, wordsOf(lang(home)).refund, { reference: "P10" })], view: { today: "2026-12-10" } },
  { name: "a payment reversal", paypal: (home) => [ten(home), row(home, "R", "2026-10-25", 1000, home === "EUR" ? "Rückbuchung" : "Payment Reversal", { reference: "P10" })] },
  { name: "a repayment of the purchase", more: () => [line("giro", "F1", "2026-10-20", 500, "Robin Quarz", { paysBack: [{ payment: "pp/P10", cents: 500 }] })] },
  { name: "a repayment of the purchase, with repayments switched off", view: { subtractPaybacks: false },
    more: () => [line("giro", "F1", "2026-10-20", 500, "Robin Quarz", { paysBack: [{ payment: "pp/P10", cents: 500 }] })] },
  { name: "a repayment of the purchase in an import that is left out", imports: () => [{ off: true, bookings:
    [line("savings", "F1", "2026-10-20", 500, "Robin Quarz", { paysBack: [{ payment: "pp/P10", cents: 500 }] })] }] },
  { name: "a repayment of the row that carries the purchase's cost", homes: POUNDS_AND_DOLLARS, paypal: (home) => [purchase(home, { ...TEN, foreign: 1200 })],
    more: () => [line("giro", "F1", "2026-10-20", 500, "Robin Quarz", { paysBack: [{ payment: "pp/P10-out", cents: 500 }] })] },
  { name: "the deposit pays something back", paypal: (home) => [ten(home).map((b, i) => i ? { ...b, paysBack: [{ payment: "giro/X1", cents: 100 }] } : b)],
    more: () => [line("giro", "X1", "2026-10-02", -300, "Quarzmarkt")] },
  { name: "a line of a card at PayPal for another amount on the same account", more: () => [line("giro", "D1", "2026-10-15", -1777, "PAYPAL *COMBINED")] },
  { name: "a line of a card at PayPal 3 days before", more: () => [line("giro", "D1", "2026-09-30", -1777, "PAYPAL *COMBINED")] },
  { name: "a line of a card at PayPal 45 days later", more: () => [line("giro", "D1", "2026-11-17", -1777, "PAYPAL *COMBINED")] },
  { name: "a line of a card at PayPal on another account", imports: () => [bankFile("savings", "2026-09-20", "2027-01-31", line("savings", "D1", "2026-10-15", -1777, "PAYPAL *COMBINED"))] },
  { name: "a line of a card at PayPal that the person sorted", more: () => [line("giro", "D1", "2026-10-15", -1777, "PAYPAL *COMBINED", { chosen: "shopping" })] },
  { name: "the bill is in own transfers", bill: { chosen: "own-transfers" } },
  { name: "the bill is in savings", bill: { chosen: "savings-investing" } },
  { name: "the bill is in a category of the person's that leaves the totals", bill: { chosen: "own-pots" } },
  { name: "the bill is under Cash", bill: { chosen: "cash" } },
  { name: "a cash entry was paid from the bill", view: { receipts: [{ id: "cash-1", date: "2026-11-06", total: 20, currency: "EUR", method: "cash",
    category: null, shop: "Quarzmarkt", paymentId: null, kind: "manual", paidFrom: "giro/B1" }] } },
  { name: "somebody pays back a part of the bill", more: () => [line("giro", "F1", "2026-11-20", 20_000, "Robin Quarz", { paysBack: [{ payment: "giro/B1", cents: 20_000 }] })] },
  { name: "somebody pays back a part of the bill, with repayments switched off", view: { subtractPaybacks: false },
    more: () => [line("giro", "F1", "2026-11-20", 20_000, "Robin Quarz", { paysBack: [{ payment: "giro/B1", cents: 20_000 }] })] },
  { name: "the bill comes after today", view: { today: "2026-11-04" } },
  { name: "the bill was in another currency", bill: { currency: "CHF" } },
  { name: "money in with the words of a bill", bill: { cents: 50_000 } },
]);

for (const home of HOMES) test(`A line of a card at PayPal 4 days before or 46 days after the deposit is no doubt (${home})`, () => {
  for (const day of ["2026-09-29", "2026-11-18"]) {
    const { answered } = both(arrangement({ name: "", more: () => [line("giro", "D1", day, -1777, "PAYPAL *COMBINED")] }, home), { home });
    assert.deepEqual(answered.bills, { "giro/B1": { counted: 49_000, parts: { "pp/P10": 1000 } } }, day);
  }
});

for (const home of HOMES) test(`What is no doubt: a refund of another purchase, and two deposits that together cost the purchase (${home})`, () => {
  const refund = row(home, "R", "2026-10-25", 300, wordsOf(lang(home)).refund, { reference: "P3" });
  const first = both(arrangement({ name: "", paypal: () => [ten(home), purchase(home, { code: "P3", day: "2026-10-04", cents: 300 }), refund] }, home), { home });
  assert.deepEqual(first.answered.bills, { "giro/B1": { counted: 49_000, parts: { "pp/P10": 1000 } } });
  const second = both(arrangement({ name: "", paypal: () => [ten(home, { card: [600, 400] })] }, home), { home });
  assert.deepEqual(second.answered.bills, { "giro/B1": { counted: 49_000, parts: { "pp/P10": 1000 } } }, "one entry per purchase");
  assert.equal(second.today.offer.giro.purchases, 1);
});

for (const home of HOMES) test(`A purchase paid by a debit card and a credit card: only the credit card's part comes off its bill (${home})`, () => {
  // 25 = 15 with the debit card, whose line stands in the bank's file, and 10 with the credit card.
  const { today, answered } = both(arrangement({ name: "", paypal: () => [purchase(home, { code: "P25", day: "2026-10-03", cents: 2500, card: [1500, 1000] })],
    more: () => [line("giro", "D1", "2026-10-05", -1500, "PAYPAL *LANTERNFEN")] }, home), { home });
  assert.deepEqual(today.out, { "2026-10": 2500, "2026-11": 50_000 });
  assert.deepEqual(answered.out, { "2026-10": 2500, "2026-11": 49_000 });
});

// ---- What forbids: bills that don't count, and left-out imports, over a hundred days ----

for (const home of HOMES) {
  const neighbour = bill(home, "B2", "2026-11-07", 45_000);
  const taken = (more: Booking[], view: Partial<View> = {}, imports: Import[] = []) => both([paypalFile(ten(home, { cardDay: "2026-10-06" })),
    bankFile("giro", "2026-09-01", "2027-03-31", neighbour, ...more), ...imports], { home, ...view }).answered.bills["giro/B2"]?.counted ?? 45_000;
  const moved = (day: string, more: Partial<Booking> = {}) => bill(home, "B1", day, 50_000, { chosen: "own-transfers", ...more });
  test(`A bill moved out by hand forbids from the purchase's day to 100 days after the deposit (${home})`, () => {
    assert.deepEqual(["2026-10-02", "2026-10-03", "2026-10-06", "2026-10-15", "2026-11-07", "2026-12-08", "2027-01-14", "2027-01-15"].map((day) => taken([moved(day)])),
      [44_000, 45_000, 45_000, 45_000, 45_000, 45_000, 45_000, 44_000]);
  });
  test(`A bill that doesn't count forbids, whatever the reason (${home})`, () => {
    const day = "2026-12-05";
    const link = [{ payment: "giro/B1", cents: 1000 }];
    const reasons: [string, Booking[], Partial<View>?, Import[]?][] = [
      ["savings", [moved(day, { chosen: "savings-investing" })]], ["a category of the person's", [moved(day, { chosen: "own-pots" })]],
      ["by a learned name", [moved(day, { chosenBy: "learned" })]], ["by sorting", [moved(day, { chosenBy: "structural", text: home === "EUR" ? "Umbuchung Kreditkartenabrechnung" : "Umbuchung credit card payment" }),
        line("giro", "X", "2026-12-06", -1, "Quarzmarkt")], {}, [bankFile("savings", "2026-12-01", "2026-12-31", line("savings", "S1", day, 50_000, "Umbuchung"))]],
    ];
    for (const [reason, more, view, imports] of reasons) assert.equal(taken(more, view, imports), 45_000, reason);
    // Somebody paid a part of a bill back. It is never reduced, but it counts with the purchase in it, so it stops nothing.
    const back = line("giro", "F", "2026-12-20", 1000, "Robin Quarz", { paysBack: link });
    const linked: typeof reasons = [["a repayment", [bill(home, "B1", day, 50_000), back]],
      ["a repayment, repayments switched off", [bill(home, "B1", day, 50_000), back], { subtractPaybacks: false }]];
    for (const [reason, more, view, imports] of linked) assert.equal(taken(more, view, imports), 44_000, reason);
  });
  // The bill's words are known and it counts nowhere, as the person counts in another currency.
  for (const currency of ["EUR", "GBP", "USD", "CHF"].filter((code) => code !== home)) {
    test(`A bill in ${currency} on the account doesn't count and forbids (${home})`, () => {
      assert.equal(taken([bill(home, "B1", "2026-11-05", 50_000, { currency })]), 45_000);
    });
  }
  test(`A left-out import forbids when its days touch the hundred days (${home})`, () => {
    const out = (from: string, to: string): Import[] => [{ ...bankFile("giro", from, to), off: true, bookings: [line("giro", "L1", from, -100, "Quarzmarkt"), line("giro", "L2", to, -100, "Quarzmarkt")] }];
    assert.deepEqual([["2026-09-10", "2026-10-02"], ["2026-09-10", "2026-10-03"], ["2027-01-14", "2027-01-20"], ["2027-01-15", "2027-01-20"], ["2026-09-02", "2027-03-01"]]
      .map(([from, to]) => taken([], {}, out(from, to))), [44_000, 45_000, 45_000, 44_000, 45_000]);
  });
  test(`On another account neither a bill that was moved out nor a left-out import forbids (${home})`, () => {
    assert.equal(taken([], {}, [bankFile("savings", "2026-09-01", "2027-03-31", moved("2026-11-20", { account: "savings" }))]), 44_000);
    assert.equal(taken([], {}, [{ ...bankFile("savings", "2026-09-01", "2027-03-31", bill(home, "S1", "2026-11-20", 7000, { account: "savings" })), off: true }]), 44_000);
  });
  test(`A left-out import whose bookings an included one has too still forbids by its days (${home})`, () => {
    assert.equal(taken([], {}, [{ off: true, bookings: [neighbour] }]), 45_000);
  });
}

// ---- The days the imports cover ----

for (const home of HOMES) {
  const files = (...spans: [string, string][]) => spans.map(([from, to]) => bankFile("giro", from, to, ...(from <= "2026-11-05" && to >= "2026-11-05" ? [bill(home, "B1", "2026-11-05", 50_000)] : [])));
  const takes = (imports: Import[], view: Partial<View> = {}) => !!both([paypalFile(ten(home)), ...imports], { home, ...view }).answered.bills["giro/B1"];
  test(`Files with up to 7 days between them are joined, 8 days are a gap (${home})`, () => {
    // Between 20 and 28 October lie the 7 days from the 21st to the 27th.
    assert.deepEqual([takes(files(["2026-10-01", "2026-10-20"], ["2026-10-21", "2026-11-30"])), takes(files(["2026-10-01", "2026-10-20"], ["2026-10-28", "2026-11-30"])),
      takes(files(["2026-10-01", "2026-10-20"], ["2026-10-29", "2026-11-30"]))], [true, true, false]);
  });
  test(`Overlapping files and files in any order cover the days together (${home})`, () => {
    assert.ok(takes(files(["2026-10-25", "2026-11-30"], ["2026-10-01", "2026-10-26"])));
    assert.ok(takes(files(["2026-10-01", "2026-12-30"], ["2026-10-04", "2026-10-06"])));
  });
  test(`The bank's file begins after the deposit (${home})`, () => {
    assert.equal(takes(files(["2026-10-20", "2026-11-30"])), false);
    assert.equal(takes(files(["2026-10-03", "2026-11-30"])), true, "it begins on the day");
  });
  test(`The bill on its file's last day (${home})`, () => assert.ok(takes(files(["2026-10-01", "2026-11-05"]))));
  test(`Another account's files don't cover the days (${home})`, () => {
    const other = { bookings: wages("savings", "2026-10-01", "2026-11-30") };
    assert.equal(takes([...files(["2026-10-01", "2026-10-10"], ["2026-11-01", "2026-11-30"]), other]), false);
  });
  test(`A deleted booking between deposit and bill is a gap, a break of the balances alone is none (${home})`, () => {
    const whole = files(["2026-10-01", "2026-11-30"]), deleted = (firstDay: string, lastDay = firstDay) => ({ deleted: [{ account: "giro", firstDay, lastDay }] });
    // Two files that count as joined, and a third with a booking between them was deleted: that day is really missing.
    const apart = files(["2026-10-01", "2026-10-18"], ["2026-10-24", "2026-11-30"]);
    assert.equal(takes(apart), true, "joined");
    assert.equal(takes(apart, deleted("2026-10-20")), false, "a day no file has");
    assert.equal(takes(apart, deleted("2026-10-18", "2026-10-20")), false, "a file has only a part of the days");
    assert.equal(takes(whole, deleted("2026-10-20")), true, "one file has all the days, so nothing is missing");
    assert.equal(takes(whole, deleted("2026-09-20", "2026-10-02")), true, "before the deposit");
    assert.equal(takes(whole, { deleted: [{ account: "savings", firstDay: "2026-10-20", lastDay: "2026-10-20" }] }), true, "another account");
    for (const reason of ["leftOutBalance", "unreliableStatement"] as const) {
      assert.equal(takes(whole, { breaks: [{ accountId: "giro", firstDay: "2026-10-10", lastDay: "2026-10-20", reason }] }), true, reason);
    }
  });
}

for (const home of HOMES) test(`A file deleted and imported again counts as before, though the phone still remembers the deleted days (${home})`, () => {
  const imports = [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-10-31"), bankFile("giro", "2026-11-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000))];
  assert.deepEqual(both(imports, { home }).answered.out, { "2026-10": 1000, "2026-11": 49_000 });
  // The remembered days go from the first deleted booking to the last one. Both days have their bookings again.
  assert.deepEqual(both(imports, { home, deleted: [{ account: "giro", firstDay: "2026-10-01", lastDay: "2026-10-31" }] }).answered.out, { "2026-10": 1000, "2026-11": 49_000 });
});

// ---- Which bill, and in which order ----

test("Bills of one day go by their file's own id, whatever the app calls them", () => {
  const imports = [paypalFile(ten("EUR")), bankFile("giro", "2026-10-01", "2026-11-30", bill("EUR", "B-2", "2026-11-05", 600), bill("EUR", "B-1", "2026-11-05", 700))];
  for (const ids of [(key: string) => key, (key: string) => (key.endsWith("B-2") ? "0" : "9") + key, (key: string) => (key.endsWith("B-1") ? "0" : "9") + key]) {
    assert.deepEqual(look(imports, { home: "EUR", answer: "giro", ids }).bills,
      { "giro/B-1": { counted: 0, parts: { "pp/P10": 700 } }, "giro/B-2": { counted: 300, parts: { "pp/P10": 300 } } });
  }
});
test("Deposits of one day go by their file's own id, whatever the app calls them", () => {
  const imports = [paypalFile(ten("EUR", { code: "Z" }), ten("EUR", { code: "Y", cents: 900 })), bankFile("giro", "2026-10-01", "2026-11-30", bill("EUR", "B1", "2026-11-05", 1500))];
  for (const ids of [(key: string) => key, (key: string) => (key.includes("Z") ? "0" : "9") + key]) {
    assert.deepEqual(look(imports, { home: "EUR", answer: "giro", ids }).bills, { "giro/B1": { counted: 0, parts: { "pp/Y": 900, "pp/Z": 600 } } });
  }
});
test("A purchase fills the earliest bill first, and the last cents find no room", () => {
  // 30 on 1 October: 5 off the first bill, 7 off the second, 9 off the third; 9 stay on top, as without an answer.
  const { answered } = both([paypalFile(purchase("GBP", { code: "P30", day: "2026-10-01", cents: 3000 })), bankFile("giro", "2026-10-01", "2026-12-31",
    bill("GBP", "B1", "2026-10-22", 500), bill("GBP", "B2", "2026-11-10", 700), bill("GBP", "B3", "2026-12-02", 900), bill("GBP", "B4", "2026-12-03", 1100))], { home: "GBP" });
  assert.deepEqual(answered.out, { "2026-10": 3000, "2026-12": 1100 });
  assert.deepEqual(Object.values(answered.bills).map((b) => [b.counted, b.parts["pp/P30"]]), [[0, 500], [0, 700], [0, 900]]);
});
test("Many purchases with odd cents come off exactly", () => {
  // 0.01, 19.99, 0.10, 0.20 and 33.33 are 53.63; the bill of 100.10 counts 46.47.
  const prices = [1, 1999, 10, 20, 3333];
  const { answered } = both([paypalFile(...prices.map((cents, i) => purchase("EUR", { code: "P" + i, day: "2026-10-0" + (i + 1), cents }))),
    bankFile("giro", "2026-10-01", "2026-11-30", bill("EUR", "B1", "2026-11-05", 10_010))], { home: "EUR" });
  assert.equal(answered.bills["giro/B1"].counted, 4647);
  assert.equal(answered.board.transactions.find((t) => t.id === "giro/B1")!.counted, -46.47);
});
test("A bill that counts nothing has 0 as its counted amount and stays in the list", () => {
  const { answered } = both([paypalFile(ten("USD")), bankFile("giro", "2026-10-01", "2026-11-30", bill("USD", "B1", "2026-11-05", 1000))], { home: "USD" });
  const t = answered.board.transactions.find((one) => one.id === "giro/B1")!;
  assert.deepEqual([t.amount, JSON.stringify(t.counted), t.cardPurchases], [-10, "0", [{ payment: "pp/P10", cents: 1000 }]]);
  assert.ok(t.categoriesIn.length, "it is still a payment of its category");
});

// ---- Without an answer, and with one that names no account ----

test("Without an answer nothing changes but the offer; an unknown account, PayPal's own and an empty one are no answer", () => {
  for (const home of HOMES) {
    const imports = [paypalFile(ten(home)), bankFile("giro", "2026-10-01", "2026-11-30", bill(home, "B1", "2026-11-05", 50_000)),
      bankFile("other", "2026-10-01", "2026-11-30", bill(home, "O1", "2026-11-08", 7000, { account: "other" }))];
    const plain = JSON.stringify(look(imports, { home }).board);
    for (const answer of ["nobody", "pp", ""]) assert.equal(JSON.stringify(look(imports, { home, answer }).board), plain, answer);
    const { offer } = look(imports, { home, answer: "giro" });
    assert.deepEqual(offer, { giro: { purchases: 1, cents: 1000, bill: "giro/B1", day: "2026-11-05", booked: 50_000 },
      other: { purchases: 1, cents: 1000, bill: "other/O1", day: "2026-11-08", booked: 7000 } });
    // Without PayPal's purchases there is nothing to offer, and the field isn't there.
    assert.ok(!("paypalCard" in look(imports.slice(1), { home }).board));
  }
});
test("The answer changes no repayment, and the switch for repayments changes no bill", () => {
  const imports = [paypalFile(ten("GBP")), bankFile("giro", "2026-10-01", "2026-11-30", bill("GBP", "B1", "2026-11-05", 50_000),
    line("giro", "X1", "2026-10-10", -4000, "Quarzmarkt"), line("giro", "F1", "2026-10-12", 1500, "Robin Quarz", { paysBack: [{ payment: "giro/X1", cents: 1500 }] }))];
  assert.deepEqual(both(imports, { home: "GBP" }).answered.out, { "2026-10": 3500, "2026-11": 49_000 });
  assert.deepEqual(both(imports, { home: "GBP", subtractPaybacks: false }).answered.out, { "2026-10": 5000, "2026-11": 49_000 });
});

// ---- Month, year, category, average, a name's page, a selection and the accounts agree ----

test("Every total uses what the bill counts", () => {
  for (const home of HOMES) {
    const days = ["07", "08", "09", "10", "11", "12"].map((month) => `2026-${month}-05`);
    const buys = days.slice(0, 5).map((day, i) => purchase(home, { code: "P" + i, day: addDays(day, -2), cents: 1000 + i }));
    const imports = [paypalFile(...buys), bankFile("giro", "2026-06-30", "2026-12-31", ...days.map((day, i) => bill(home, "B" + i, day, 50_000, { chosen: "own-cards" })))];
    const view = { home, today: "2026-12-31", answer: "giro" };
    const { board, bills } = look(imports, view), input = phoneInput(imports, view);
    // The five purchases are 50.10 and come off the bills of August to December; July's bill has none.
    const smaller = [50_000, 49_000, 48_999, 48_998, 48_997, 48_996];
    assert.deepEqual(days.map((_, i) => bills["giro/B" + i]?.counted ?? 50_000), smaller);
    const payments = input.phoneLedger!.transferContext.map((p) => ({ ...p, currency: p.currency ?? home }));
    const ledger = buildLedgerDashboard(buildDashboardSource(input), payments, { ...emptyLedgerSettings(), homeCurrency: home }, "2026-12-31");
    const total = smaller.reduce((a, b) => a + b, 0);
    assert.equal(total, 294_990);
    const own = ledger.transactions.filter((t) => t.id.startsWith("giro/B")), page = ledger.nameGroups[own[0].nameKey!];
    assert.deepEqual([cents(page.moneyOut), page.count], [total, 6], "the name's page");
    assert.deepEqual(days.map((day) => cents(page.months[day.slice(0, 7)].moneyOut)), smaller, "the name's months");
    assert.equal(cents(selectionSummary(ledger.transactions, own.map((t) => t.id)).total), total, "a selection");
    assert.deepEqual(days.map((day) => cents(-ledger.summedLists[JSON.stringify([categoryName("own-cards"), day.slice(0, 7), "spend"])][0].amount)), smaller, "the category's list");
    assert.deepEqual(days.map((day) => cents(board.byMonth[day.slice(0, 7)].categories.find((c) => c.name === "My cards")!.total)), smaller, "the category per month");
    assert.deepEqual(days.map((day) => cents(board.spend["My cards"].months[board.months.findIndex((m) => m.key === day.slice(0, 7))])), smaller, "the category's series");
    assert.equal(cents(board.total.expense), total + 5010, "the year");
    assert.deepEqual(days.map((day) => board.accounts!.months[day.slice(0, 7)].paypalCardAdjustmentCents ?? 0), smaller.map((counted) => counted - 50_000), "the accounts' month");
    assert.ok(Object.values(board.accounts!.months).every((month) => month.paybackAdjustmentCents === 0), "it is no repayment");
    // The average is over the whole months from July to November: 510.00 and four times 500.01, so 2,510.04 in five months.
    const average = ledger.monthlyAverage.expenses!;
    assert.deepEqual([average.count, average.cents], [5, 50_201]);
  }
});

// ---- Which words are a card's bill, in German ----

type Words = Pick<Booking, "text"> & Partial<Booking>;
const directDebit = (name: string, text: string, bookingText = "FOLGELASTSCHRIFT"): Words => ({ name, text, bookingText, raw: { Buchungstext: bookingText } });
const isBill = (words: Words, home: Home = "EUR") => !!both([paypalFile(ten(home)),
  bankFile("giro", "2026-10-01", "2026-11-30", { ...bill(home, "B1", "2026-11-05", 50_000), ...words })], { home }).today.offer.giro;
const readings = (list: (string | Words)[], home?: Home) => list.map((one) => typeof one === "string" ? { text: one } : one)
  .map((words) => [[words.name, words.text, words.bookingText].filter(Boolean).join(" | "), isBill(words, home)]);
const all = (list: (string | Words)[], expected: boolean, home?: Home) => {
  const wrong = readings(list, home).filter(([, is]) => is !== expected).map(([text]) => text);
  assert.deepEqual(wrong, [], expected ? "read as no bill" : "read as a bill");
};
const BILLS = ["Kreditkartenabrechnung", "Kreditkartenabrechnung vom 03.11.2026", "KREDITKARTENABRECHNUNG 11/2026", "Kreditkarten-Abrechnung", "Kartenabrechnung",
  "Kartenabr.", "KK-Abrechnung", "KK Abr", "KK-Abr. 11/26", "KKABR", "Kreditkartenausgleich", "Ausgleich Kreditkarte", "AUSGLEICH KREDITKARTE 4711", "Ausgleich Visa 4711",
  "Ausgleich Mastercard 4711", "Ausgleich Karte 4711", "Visa Abrechnung", "Visa Card Abrechnung", "Mastercard Abrechnung", "Mastercard Abr.", "Amex Abrechnung", "Amex Card Abr.",
  "Abrechnung Kreditkarte", "Abrechnung Ihrer Mastercard", "Abrechnung Karte 4711", "Umsatzabrechnung Kreditkarte", "Monatsabrechnung Kreditkarte", "Monatsabrechnung Visa"];
test("The German wordings of a bill", () => all(BILLS, true));
test("The German wordings of a bill in capitals, as the payee, and as the bank's type", () => {
  all(BILLS.map((text) => text.toUpperCase()), true);
  all(BILLS.map((name) => ({ name, text: "Referenz 100200" })), true);
});
test("A direct debit by a card company is a bill", () => all([
  directDebit("AMERICAN EXPRESS EUROPE S.A.", "Referenz 100200"), directDebit("Barclaycard", "Referenz 100200", "SEPA-Lastschrift"),
  directDebit("ADVANZIA BANK S.A.", "Referenz 100200", "Basislastschrift"), directDebit("Barclays Bank Ireland PLC", "Kreditkarte 4711"),
  directDebit("Hanseatic Bank GmbH & Co KG", "Kreditkarte 4711")], true));
test("What only looks like a bill in German", () => all(["Ausgleich", "Rechnungsausgleich", "Rechnungsausgleich 2026-1187", "Ausgleichszahlung", "Ausgleich Nebenkosten 2025",
  "Nebenkostenausgleich", "Kreditkartenzahlung Quarzmarkt", "Zahlung per Kreditkarte Quarzmarkt", "Umsatz Kreditkarte", "Umsatz Visa Card 4711", "Gutschrift Kreditkartenabrechnung",
  "Erstattung Kreditkartenabrechnung", "Entgelt Kreditkarte", "Entgelt Kreditkartenabrechnung", "Jahrespreis Kreditkarte", "Jahresgebühr Visa Card", "Zinsen Kreditkarte",
  "Zinsen Kreditkartenabrechnung", "Visa 4711", "Mastercard 4711", "Visa Card 4711", "Lastschrift Kartenkonto", "Sammelabrechnung Karte", "Umsatzabrechnung", "Umsatzabrechnung 11/2026",
  "Abrechnung", "Nebenkostenabrechnung", "Stromabrechnung", "Monatsabrechnung Fitness", "Bargeldauszahlung Kreditkarte", "Kreditrate Kreditkarte", "Darlehen Rate 3 Abrechnung Kreditkarte",
  "Ratenkredit Abrechnung", "Kartenspiel Abrechnung", "Fahrkartenabrechnung", "Speisekartenabrechnung"], false));
test("A card company's name alone, without a direct debit, is no bill", () => all([
  { name: "American Express Reisebüro", text: "Flug", bookingText: "Überweisung" }, { name: "Barclays Bank Ireland PLC", text: "Tagesgeld", bookingText: "Überweisung" },
  directDebit("Barclays Bank Ireland PLC", "Vertrag 100200"), directDebit("Hanseatic Bank GmbH & Co KG", "Vertrag 100200"),
  directDebit("Hanseatic Bank GmbH & Co KG", "Ratenkredit Rate 3"), directDebit("Stadtwerke Fernspire", "Abschlag November")], false));
test("The bank's own category column is no evidence", () => all([
  { text: "Quarzmarkt", raw: { Verwendungszweck: "Quarzmarkt", Kategorie: "Kreditkartenabrechnung" } },
  { text: "Quarzmarkt", raw: { Verwendungszweck: "Quarzmarkt", Category: "Credit card payment", Unterkategorie: "Kreditkarte" } }], false));
test("The words of a bill in pounds and dollars", () => {
  for (const home of POUNDS_AND_DOLLARS) {
    all(["Barclaycard payment", "CREDIT CARD PAYMENT", "AMEX EPAYMENT ACH PMT", "CHASE CREDIT CRD AUTOPAY", "CAPITAL ONE CRCARDPMT", "AMERICAN EXPRESS", "PAYMENT TO CHASE CARD ENDING IN 4711"], true, home);
    all(["Quarzmarkt", "MORTGAGE PAYMENT", "CREDIT CARD ANNUAL FEE", "CREDIT CARD INTEREST", "LOAN PAYMENT", "GIFT CARD", "Kreditkartenabrechnung"], false, home);
  }
});
test("The English words are none under a home in euros", () => all(["CREDIT CARD PAYMENT", "PAYMENT TO CHASE CARD"], false));
