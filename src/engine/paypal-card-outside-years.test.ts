// Whole made-up years: purchases at PayPal by card, by direct debit and from the balance, one or two cards paid from the
// account that the answer names, refunds, deposits tried twice, monthly files. A receipt book says what was spent; it never
// looks at the engine (./testing/card-bill-years.ts). With a true answer the sum over all months is never below the book.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays, bankFile, bill, both, categoryName, cents, HOMES, keyOf, line, look, paypalFile, paypalRow, phoneInput, purchase, random, wordsOf,
  type Booking, type Home, type Import, type Result,
} from "./testing/card-bill-files.js";
import { makeYear, readBook, type Kind, type Year } from "./testing/card-bill-years.js";
import {
  buildDashboard, buildDashboardSource, buildLedgerDashboard, emptyLedgerSettings, fixedCostEntries, type DashboardSourceInput, type FixedCostMark,
} from "./index.js";

const LATER = "2027-12-31";
const FILES = ["one", "monthly", "overlapping"] as const;

/** What is taken off per purchase, over all bills. */
function takenOff({ bills }: Result) {
  const taken = new Map<string, number>();
  for (const { parts } of Object.values(bills)) for (const [key, part] of Object.entries(parts)) taken.set(key, (taken.get(key) ?? 0) + part);
  return taken;
}

// ---- Ordinary years ----

for (const home of HOMES) for (const doubts of [false, true]) {
  test(`Ordinary years count every receipt once${doubts ? ", apart from refunds and deposits tried twice" : ""} (${home})`, () => {
    for (let seed = 1; seed <= 14; seed++) {
      const mix = random(seed * 31 + home.charCodeAt(0));
      // Bills are paid soon enough and late enough that each purchase's own bill is in its days, and every bill has room.
      const kind: Kind = { home, cards: mix.pick([1, 2] as const), pays: home === "EUR" ? [14, 28] : [21, 28], secondBank: mix.chance(0.5), bankLines: mix.chance(0.5),
        doubts, files: FILES[seed % 3] };
      const year = makeYear(seed, kind), book = readBook(year, { imports: year.imports, today: LATER });
      const { today, answered } = both(year.imports, { home, today: LATER }), name = `seed ${seed} ${JSON.stringify(kind)}`;
      assert.ok(book.twice > 0, name + ": something stands twice");
      assert.equal(today.net, book.spent + book.twice, name + ": without an answer");
      // A purchase in doubt stays on its bill, less what the refund took off the bill again.
      assert.equal(answered.net, book.spent + book.doubtful, name + ": with the answer");
      if (doubts) assert.ok(answered.net >= book.spent, name + ": below the book");
      // Purchases keep their month: only months with a bill of this account may change.
      const months = new Set(year.bills.filter((b) => b.account === "giro").map((b) => b.day.slice(0, 7)));
      for (const month of Object.keys(today.out)) if (!months.has(month)) assert.equal(answered.out[month], today.out[month], `${name}: ${month}`);
      // The other bank's bills are its own.
      if (kind.secondBank) for (const key of Object.keys(answered.bills)) assert.ok(key.startsWith("giro/"), name);
    }
  });
}

test("Ordinary years up to any day: too little by no more than the purchases whose own bill isn't booked yet", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const mix = random(seed * 77), home = mix.pick(HOMES);
    const year = makeYear(seed + 500, { home, cards: mix.pick([1, 2] as const), pays: home === "EUR" ? [14, 28] : [21, 28], files: mix.pick(FILES) });
    for (let i = 0; i < 6; i++) {
      const today = addDays("2026-01-10", mix.whole(0, 400)), book = readBook(year, { imports: year.imports, today });
      const { answered } = both(year.imports, { home, today });
      assert.ok(answered.net >= book.spent - book.open, `seed ${seed} on ${today}: ${answered.net} is below ${book.spent} less ${book.open}`);
      for (const [key, part] of takenOff(answered)) assert.ok(part <= book.own.get(key)!, `seed ${seed} on ${today}: ${key}`);
    }
  }
});

// ---- Years in which the person moved bills, left files out or doesn't have them ----

const CHANGES = ["nothing", "bills moved out", "purchases moved out", "bills paid back in part", "files left out", "a file missing", "an earlier day", "all of it"] as const;
type Changed = { year: Year; imports: Import[]; today: string; subtractPaybacks?: boolean };

function change(year: Year, what: typeof CHANGES[number], mix: ReturnType<typeof random>): Changed {
  const is = (one: typeof CHANGES[number]) => what === one || what === "all of it";
  const imports: Import[] = year.imports.map((file) => ({ bookings: file.bookings.map((b) => ({ ...b })) })), receipts = [...year.receipts];
  const move = (key: string, chosen: string, chosenBy: string) => imports.forEach((file) => file.bookings.forEach((b) => { if (keyOf(b) === key) Object.assign(b, { chosen, chosenBy }); }));
  const own = year.bills.filter((b) => b.account === "giro"), times = mix.whole(1, 3);
  let today = LATER;
  if (is("bills moved out")) for (let i = 0; i < times; i++) {
    move(keyOf(mix.pick(own)), mix.pick(["own-transfers", "savings-investing", "own-pots"]), mix.pick(["manual", "single", "learned"]));
  }
  if (is("purchases moved out")) for (let i = 0; i < times; i++) {
    move(keyOf(mix.pick(imports.flatMap((file) => file.bookings.filter((b) => b.source && b.cents < 0 && b.code.startsWith("P"))))), "own-transfers", "manual");
  }
  if (is("bills paid back in part")) for (let i = 0; i < times; i++) {
    const back = mix.pick(own), amount = mix.whole(1, -back.cents);
    const friend = line("giro", "F" + i, addDays(back.day, mix.whole(1, 20)), amount, "Robin Quarz", { paysBack: [{ payment: keyOf(back), cents: amount }] });
    imports.push({ bookings: [friend] });
    receipts.push({ cents: -amount, lines: [{ key: keyOf(friend), cents: -amount }] });
  }
  if (is("files left out")) for (let i = 0; i < times; i++) mix.pick(imports).off = true;
  if (is("a file missing")) {
    const banks = imports.filter((file) => !file.bookings[0].source);
    imports.splice(imports.indexOf(mix.pick(banks)), 1);
  }
  if (is("an earlier day")) today = addDays("2026-01-20", mix.whole(0, 420));
  return { year: { ...year, receipts }, imports, today, ...(is("bills paid back in part") && mix.chance(0.5) ? { subtractPaybacks: false } : {}) };
}

for (const what of CHANGES) test(`Never more is taken off than what stands on a bill as well: ${what}`, () => {
  let withBills = 0;
  for (let seed = 1; seed <= 28; seed++) {
    const mix = random(seed * 1009 + CHANGES.indexOf(what)), home = mix.pick(HOMES);
    // Also cards whose bills are paid within days, bills too small for what is taken off, and every kind of doubt.
    const kind: Kind = { home, cards: mix.pick([1, 2] as const), pays: mix.pick([[14, 28], [3, 28], [0, 25]] as const) as [number, number], secondBank: mix.chance(0.4),
      bankLines: mix.chance(0.4), doubts: mix.chance(0.5), small: mix.chance(0.5), files: mix.pick(FILES) };
    const { year, imports, today, subtractPaybacks } = change(makeYear(seed + 2000, kind), what, mix);
    const book = readBook(year, { imports, today }), name = `seed ${seed} ${JSON.stringify(kind)} on ${today}`;
    const result = both(imports, { home, today, subtractPaybacks });
    if (Object.keys(result.answered.bills).length) withBills++;
    for (const [key, part] of takenOff(result.answered)) {
      assert.ok(part <= (book.own.get(key) ?? 0), `${name}: ${part} is taken off for ${key}, and its own bill has ${book.own.get(key) ?? 0} of it`);
    }
    // So the whole difference to the count without an answer is made of parts that stood twice.
    assert.equal(result.today.net - result.answered.net, [...takenOff(result.answered).values()].reduce((a, b) => a + b, 0), name);
  }
  assert.ok(withBills >= 5, `only ${withBills} years take part`);
});

test("Years count the same in every order of imports, with other ids, and after leaving out and letting in again", () => {
  for (let seed = 1; seed <= 9; seed++) {
    const mix = random(seed * 5), home = HOMES[seed % 3];
    const year = makeYear(seed + 900, { home, cards: 2, pays: [3, 28], doubts: true, bankLines: true, small: seed % 2 === 0, files: FILES[1 + seed % 2] });
    const view = { home, today: LATER, answer: "giro" }, said = ({ out, in: income, bills, offer }: Result) => ({ out, income, bills, offer });
    const expected = said(look(year.imports, view));
    for (let i = 0; i < 3; i++) {
      const names = new Map<string, string>(), ids = (key: string) => names.get(key) ?? names.set(key, mix.whole(1e9, 9e9) + "-" + names.size).get(key)!;
      const order = mix.shuffled(year.imports).map((file) => ({ bookings: mix.shuffled(file.bookings) }));
      assert.deepEqual(said(look(order, { ...view, ids })), expected, `seed ${seed}`);
      const out = mix.whole(0, order.length - 1);
      const without = (n: number) => order.map((file, j) => j === n ? { ...file, off: true } : file);
      // Left out: the same as an import that is out from the start, whatever the order. Then it is let in again.
      assert.deepEqual(said(look(without(out), { ...view, ids })), said(look([...without(out)].reverse(), view)), `seed ${seed}, left out`);
      assert.deepEqual(said(look(order, { ...view, ids })), expected, `seed ${seed}, let in again`);
    }
  }
});

// ---- Small households, each with its truth. With a true answer the sum is never below it ----

const DAY = "2026-10-03";
const ten = (home: Home) => purchase(home, { code: "P10", day: DAY, cents: 1000 });
const giro = (...more: Booking[]): Import => bankFile("giro", "2026-09-20", "2027-03-31", ...more);
const inPaypal = (home: Home, code: string, day: string, amount: number, type: string, reference?: string) => [paypalRow(home, { code, day, cents: amount, type, reference, name: "Lanternfen" })];
const spending = (imports: Import[], home: Home) => {
  const earned = imports.flatMap((file) => file.off ? [] : file.bookings).filter((b) => b.code.startsWith("wages-")).reduce((sum, b) => sum + b.cents, 0);
  const { today, answered } = both(imports, { home });
  return { today: today.net + earned, answered: answered.net + earned };
};
type Small = { name: string; homes?: readonly Home[]; imports: (home: Home) => Import[]; truth: number; /** With the answer, when it isn't the truth. */ counted?: number };
function households(list: Small[]) {
  for (const one of list) for (const home of one.homes ?? HOMES) test(`${one.name} (${home})`, () => {
    const { answered } = spending(one.imports(home), home);
    assert.ok(answered >= one.truth, `${answered} is below the truth, ${one.truth}`);
    assert.equal(answered, one.counted ?? one.truth);
  });
}

// The purchase of 10.00 is on the bill of 500.00 from 5 November. It comes back to the card, so the bill of 5 December is
// 400.00 less these 10.00. PayPal's file has both, too. Truth: 490.00 and 400.00 of other purchases, 890.00.
const cameBack = (home: Home, refund: Booking[]) => [paypalFile(ten(home), refund), giro(bill(home, "B1", "2026-11-05", 50_000), bill(home, "B2", "2026-12-05", 39_000))];
households([
  ...["Payment Refund", "Payment Reversal", "Reversal", "Rückzahlung", "Rückerstattung", "Rückbuchung", "Stornierung"].map((type): Small => ({
    name: `A purchase that came back as ${type}`, truth: 89_000, imports: (home) => cameBack(home, inPaypal(home, "R", "2026-10-20", 1000, type, "P10")) })),
  // PayPal's other names for money that comes back: https://developer.paypal.com/docs/transaction-search/transaction-event-codes/
  ...["General Reversal", "Chargeback", "Chained Payment or Refund"].map((type): Small => ({
    name: `A purchase that came back as ${type}`, truth: 89_000, imports: (home) => cameBack(home, inPaypal(home, "R", "2026-10-20", 1000, type, "P10")) })),
  { name: "A refund that names no purchase", truth: 89_000,
    imports: (home) => cameBack(home, inPaypal(home, "R", "2026-10-20", 1000, wordsOf(home === "EUR" ? "de" : "en").refund)) },
  { name: "A refund that names the purchase's deposit", truth: 89_000,
    imports: (home) => cameBack(home, inPaypal(home, "R", "2026-10-20", 1000, wordsOf(home === "EUR" ? "de" : "en").refund, "P10-card")) },
  { name: "A refund in another currency with its conversion", truth: 89_000,
    imports: (home) => {
      const words = wordsOf(home === "EUR" ? "de" : "en"), currency = home === "USD" ? "EUR" : "USD";
      return [paypalFile(purchase(home, { code: "P10", day: DAY, cents: 1000, foreign: 1200 }), [
        paypalRow(home, { code: "R", day: "2026-10-20", cents: 1200, currency, type: words.refund, reference: "P10" }),
        paypalRow(home, { code: "R-in", day: "2026-10-20", cents: 1000, type: words.conversion, reference: "R" }),
        paypalRow(home, { code: "R-out", day: "2026-10-20", cents: -1200, currency, type: words.conversion, reference: "R" })]),
      giro(bill(home, "B1", "2026-11-05", 50_000), bill(home, "B2", "2026-12-05", 39_000))];
    } },
  { name: "The bank gives the bill back and collects it again", truth: 50_000,
    imports: (home) => [paypalFile(ten(home)), giro(bill(home, "B1", "2026-11-05", 50_000), line("giro", "X", "2026-11-07", 50_000, "Rücklastschrift"), bill(home, "B2", "2026-11-12", 50_000))] },
  { name: "A shop's refund to the card makes the bill smaller than the purchase", truth: 1000 + 2000,
    // 10.00 at PayPal and 28.00 in shops less 30.00 from a shop: 8.00 to pay. A month later 22.00 in shops.
    imports: (home) => [paypalFile(ten(home)), giro(bill(home, "B1", "2026-11-05", 800), bill(home, "B2", "2026-12-01", 2200))] },
  { name: "Two people's PayPal files with the same codes", truth: 50_000,
    imports: (home) => [paypalFile(ten(home)), paypalFile(purchase(home, { code: "P10", day: "2026-10-05", cents: 700, account: "pp2" })), giro(bill(home, "B1", "2026-11-05", 50_000))] },
  { name: "The bill is in a category that is no longer on the list", truth: 50_000,
    imports: (home) => [paypalFile(ten(home)), giro(bill(home, "B1", "2026-11-05", 50_000, { chosen: "gone" }))] },
  { name: "The card's own file is left out again, after its credit was paired with the bill", truth: 50_000,
    imports: (home) => [paypalFile(ten(home)), giro(bill(home, "B1", "2026-11-05", 50_000)), { off: true, bookings: [line("card", "C1", DAY, -1000, "PAYPAL *LANTERNFEN"),
      line("card", "C2", "2026-10-09", -49_000, "Mothwillow Gallery"), line("card", "C3", "2026-11-05", 50_000, "PAYMENT RECEIVED THANK YOU")] }] },
  { name: "A debit card's line for two purchases that names PayPal only as PAYPAL", truth: 51_501,
    // 10.00 and 5.00 with the debit card, one line of 15.00 in the bank's file, and another card's bill. PayPal's file covers that day.
    imports: (home) => [paypalFile(ten(home), purchase(home, { code: "P5", day: DAY, cents: 500 }), purchase(home, { code: "BAL", day: "2026-12-14", cents: 1, card: 0 })),
      giro(line("giro", "D1", "2026-10-06", -1500, "PAYPAL"), bill(home, "B1", "2026-11-05", 50_000))] },
  { name: "A debit card's line for two purchases that the person moved out", truth: 51_500,
    imports: (home) => [paypalFile(ten(home), purchase(home, { code: "P5", day: DAY, cents: 500 })),
      giro(line("giro", "D1", "2026-10-06", -1500, "PAYPAL *COMBINED", { chosen: "own-transfers" }), bill(home, "B1", "2026-11-05", 50_000))] },
  { name: "PayPal's own card, billed in German words", homes: ["EUR"], truth: 51_001,
    imports: (home) => [paypalFile(ten(home), purchase(home, { code: "BAL", day: "2026-12-14", cents: 1, card: 0 })),
      giro(bill(home, "PC", "2026-11-05", 5000, { name: "PayPal" }), bill(home, "B1", "2026-11-08", 50_000))] },
]);

for (const home of HOMES) test(`The own bill is left out by itself, while its file's days count as imported (${home})`, () => {
  const input = phoneInput([paypalFile(ten(home)), giro(bill(home, "B1", "2026-11-05", 50_000), bill(home, "B2", "2026-11-12", 45_000))], { home, answer: "giro" });
  const alone: DashboardSourceInput = { ...input, transactions: input.transactions.filter((t) => t.id !== "giro/B1"), phoneLedger: { ...input.phoneLedger!, excludedPaymentIds: ["giro/B1"] } };
  assert.equal(cents(buildDashboard(buildDashboardSource(alone)).total.expense), 46_000);
});

// ---- Other shapes of the same rows ----

test("Days with a time count the same, also over the end of February in a leap year", () => {
  for (const [deposit, day, takes] of [["2028-01-31", "2028-02-13", false], ["2028-01-31", "2028-02-14", true], ["2028-01-31", "2028-04-02", true], ["2028-01-31", "2028-04-03", false]] as const) {
    const imports = [paypalFile(purchase("EUR", { code: "P10", day: deposit, cents: 1000 })), bankFile("giro", "2028-01-02", "2028-05-31", bill("EUR", "B1", day, 50_000))];
    const view = { home: "EUR" as const, answer: "giro", today: "2028-12-31" }, input = phoneInput(imports, view);
    const timed = { ...input, transactions: input.transactions.map((t) => ({ ...t, date: t.date + "T00:00:00.000Z" })) };
    const plain = look(imports, view);
    assert.deepEqual(plain.bills["giro/B1"], takes ? { counted: 49_000, parts: { "pp/P10": 1000 } } : undefined, day);
    assert.deepEqual(buildDashboard(buildDashboardSource(timed)).total, plain.board.total, day);
  }
});

test("A bill under several categories counts smaller in each of them, and once in the month", () => {
  for (const home of HOMES) {
    const input = phoneInput([paypalFile(ten(home)), giro(bill(home, "B1", "2026-11-05", 50_000, { chosen: "own-cards" }))], { home, answer: "giro" });
    const tagged = { ...input, transactions: input.transactions.map((t) => t.id === "giro/B1" ? { ...t, tags: [categoryName("travel")!] } : t) };
    const month = buildDashboard(buildDashboardSource(tagged)).byMonth["2026-11"];
    assert.equal(cents(month.expense), 49_000);
    assert.deepEqual(Object.fromEntries(month.categories.map((c) => [c.name, cents(c.total)])), { "My cards": 49_000, Travel: 49_000 });
  }
});

test("Fixed costs treat the bill as one that a repayment made smaller by the same amount", () => {
  for (const home of HOMES) {
    const days = ["2026-07-05", "2026-08-05", "2026-09-05", "2026-10-05", "2026-11-05"];
    const bills = days.map((day, i) => bill(home, "B" + i, day, 50_000, { name: "Fernspire Card", chosen: "own-cards", text: { EUR: "Kreditkartenabrechnung", GBP: "CREDIT CARD PAYMENT", USD: "CREDIT CARD PAYMENT" }[home] }));
    const paidAtPaypal = [paypalFile(...days.map((day, i) => purchase(home, { code: "P" + i, day: addDays(day, -30), cents: 1000 + i }))), bankFile("giro", "2026-06-01", "2026-11-30", ...bills)];
    const paidBack = [bankFile("giro", "2026-06-01", "2026-11-30", ...bills,
      ...days.map((day, i) => line("giro", "F" + i, addDays(day, 1), 1000 + i, "Robin Quarz", { paysBack: [{ payment: "giro/B" + i, cents: 1000 + i }] })))];
    const list = (imports: Import[], answer?: string) => {
      const input = phoneInput(imports, { home, today: "2026-11-30", answer });
      const payments = input.phoneLedger!.transferContext.map((p) => ({ ...p, currency: p.currency ?? home })), settings = { ...emptyLedgerSettings(), homeCurrency: home };
      const plain = buildLedgerDashboard(buildDashboardSource(input), payments, settings, "2026-11-30");
      const newest = plain.transactions.find((t) => t.id === "giro/B4")!;
      const mark: FixedCostMark = { key: newest.fixedCostKey!, side: "expenses", cadence: "monthly", anchor: newest.id };
      const [entry] = fixedCostEntries(plain, [mark]);
      assert.ok(entry, "the bill is a fixed cost");
      return { counted: plain.transactions.filter((t) => t.id.startsWith("giro/B")).map((t) => cents(t.counted ?? t.amount)),
        entry: { ...entry, newest: entry.newest.id }, board: buildLedgerDashboard(buildDashboardSource(input), payments, { ...settings, fixedCostMarks: [mark] }, "2026-11-30").fixedCosts.expenses.monthlyCents };
    };
    const card = list(paidAtPaypal, "giro"), back = list(paidBack);
    assert.deepEqual(card.counted, [-49_000, -48_999, -48_998, -48_997, -48_996]);
    assert.deepEqual(card, back);
  }
});
