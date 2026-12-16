import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { CURRENCY_FIXTURES, fixtureInput } from "../../scripts/currency-fixtures.js";
import {
  buildDashboard, buildDashboardSource, buildLedgerDashboard, emptyLedgerSettings, readBankFile, readReceipt, sortPayments,
  validatePaybackLinks, version, type DashboardSourceInput, type SourcePayment, type SourceReceipt,
} from "./index.js";
import { unmatchedPaypalConversions } from "./source.js";
import { buildSampleSource } from "./testing/sample-source.js";
import { receiptConversionCases, receiptCurrencyCases, receiptInput } from "./testing/receipt-cases.js";
import {
  bankToPaypal, CASE_CATEGORIES, eurFromGbp, fallbackBalanceCases, gbpFromEur, paypalInput, paypalSpan, usdFromEur, usdFromGbp,
  type CaseRow,
} from "./testing/currency-cases.js";

const categories = ["Food", "Pay", "Transfer", "Cash"].map((name) => ({
  name, icon: "Tag", color: "#123456", excludeFromTotals: name === "Transfer",
}));
const pay = (id: string, date: string, amount: number, currency: string, fields: Partial<SourcePayment> = {}): SourcePayment => ({
  id, externalId: id, accountId: "bank", date, amount, currency, category: amount < 0 ? "Food" : "Pay",
  description: "Quarzmarkt", ...fields,
});
const dashboard = (input: DashboardSourceInput) => buildDashboard(buildDashboardSource(input));
const row = <T extends { id: string }>(d: { transactions: readonly T[] }, id: string) => d.transactions.find((t) => t.id === id)!;

test("the engine's version is 0.2.0", () => {
  assert.equal(version, "0.2.0");
});

test("a GBP home counts GBP payments; EUR and USD ones carry uncountedCurrency, read with currency options", async () => {
  const transactions: SourcePayment[] = [];
  for (const name of ["uk-bank.csv", "usd-column.csv", "pound-header.csv"]) {
    const fixture = CURRENCY_FIXTURES.find((f) => f.file === name)!;
    const { bytes, layouts } = await fixtureInput(fixture);
    readBankFile(bytes, layouts, { defaultCurrency: "GBP" }).transactions.forEach((t, i) => transactions.push({
      ...t, id: `${name}#${i}`, accountId: name, date: t.bookingDate, amount: Number(t.amount),
      balance: t.balance == null ? null : Number(t.balance), category: Number(t.amount) < 0 ? "Food" : "Pay",
    }));
  }
  const input = { today: "2026-03-31", categories, transactions };
  const gbp = dashboard({ ...input, homeCurrency: "GBP" });
  // UK bank (the saved layout's GBP): -12.50, +1500, -900, -24; the £ header: -12.50, +1000, -30.
  assert.equal(gbp.total.expense, 979);
  assert.equal(gbp.total.income, 2500);
  const foreign = gbp.transactions.filter((t) => t.uncountedCurrency).map((t) => [t.id, t.uncountedCurrency]);
  assert.deepEqual(foreign.map(([, code]) => code).sort(), ["EUR", "EUR", "USD", "USD", "USD", "USD"]);
  const eur = dashboard(input);
  assert.equal(eur.total.expense, 90);
  assert.ok(eur.transactions.filter((t) => t.uncountedCurrency).every((t) => t.uncountedCurrency !== "EUR"));
});

test("the sample household counts the same with homeCurrency \"EUR\" as without one", () => {
  const sample = buildSampleSource();
  const payments = sample.transactions.map((t) => ({ id: t.id, counterparty: t.place, description: t.place, amount: t.amount }));
  const plain = buildLedgerDashboard(sample, payments.slice(), emptyLedgerSettings(), "2025-10-20");
  const euro = buildLedgerDashboard(sample, payments.slice(), { ...emptyLedgerSettings(), homeCurrency: "EUR" }, "2025-10-20");
  assert.deepEqual(JSON.parse(JSON.stringify(euro)), JSON.parse(JSON.stringify(plain)));
  assert.ok(plain.transactions.some((t) => t.paybackEligible));

  // Only payments in the home currency can be paid back: EUR ones under a GBP home cannot, ones without a code can.
  const input = fallbackBalanceCases.separate;
  const gbpSource = buildDashboardSource({ ...input, homeCurrency: "GBP" });
  const gbp = (rows: Parameters<typeof buildLedgerDashboard>[1]) => buildLedgerDashboard(
    gbpSource, rows, { ...emptyLedgerSettings(), homeCurrency: "GBP" }, input.today);
  const bankPayment = input.transactions.find((t) => t.id === "gbp")!;
  const { id, description, amount } = bankPayment;
  assert.equal(row(gbp([{ ...bankPayment, currency: "EUR" }]), "gbp").paybackEligible, false);
  assert.equal(row(gbp([{ id, description, amount }]), "gbp").paybackEligible, true);
});

test("a code outside the home currencies is refused by every counting input; \" gbp \" is GBP", () => {
  const input = { today: "2026-03-31", categories, transactions: [pay("a", "2026-03-02", -10, "GBP")] };
  for (const homeCurrency of ["XYZ", "BHD", "RSD", "", "pounds"]) {
    assert.throws(() => buildDashboardSource({ ...input, homeCurrency }), /not one of the home currencies/);
    assert.throws(() => validatePaybackLinks({ ...input, homeCurrency }), /not one of the home currencies/);
    const source = buildDashboardSource(input);
    assert.throws(() => buildLedgerDashboard(source, input.transactions.slice(), { ...emptyLedgerSettings(), homeCurrency }),
      /not one of the home currencies/);
  }
  assert.equal(dashboard({ ...input, homeCurrency: " gbp " }).total.expense, 10);
});

test("a payment without a currency counts in the home currency", () => {
  const input = { today: "2026-03-31", categories, transactions: [pay("a", "2026-03-02", -10, undefined as unknown as string)] };
  assert.equal(dashboard({ ...input, homeCurrency: "GBP" }).total.expense, 10);
  assert.equal(dashboard({ ...input, homeCurrency: "JPY" }).total.expense, 10);
  assert.equal(dashboard(input).total.expense, 10);
});

test("a GBP payback link applies under a GBP home; a EUR one is ignored with its reason", () => {
  const transactions = [
    pay("meal", "2026-03-02", -80, "GBP"), pay("back", "2026-03-03", 30, "GBP", { paysBack: [{ payment: "meal", amount: 30 }] }),
    pay("trip", "2026-03-04", -50, "EUR"), pay("back-eur", "2026-03-05", 20, "EUR", { paysBack: [{ payment: "trip", amount: 20 }] }),
    pay("mixed", "2026-03-06", 10, "GBP", { paysBack: [{ payment: "trip", amount: 10 }] }),
  ];
  const input = { today: "2026-03-31", categories, transactions, homeCurrency: "GBP" };
  const d = dashboard(input);
  assert.equal(d.total.expense, 50); // 80 less 30
  assert.equal(row(d, "meal").uncountedCurrency, undefined);
  assert.equal(row(d, "trip").uncountedCurrency, "EUR");
  assert.deepEqual(validatePaybackLinks(input), [
    { from: "back-eur", to: "trip", reason: "payer-not-euros" },
    { from: "mixed", to: "trip", reason: "target-not-euros" },
  ]);
  // The same links under a EUR home: the EUR link applies, the GBP ones are ignored.
  const eur = { ...input, homeCurrency: "EUR" };
  assert.equal(dashboard(eur).total.expense, 30);
  assert.deepEqual(validatePaybackLinks(eur).map((x) => [x.from, x.reason]), [["back", "payer-not-euros"], ["mixed", "payer-not-euros"]]);
});

test("a GBP typed balance applies under a GBP home; a EUR one does not", () => {
  const transactions = [pay("a", "2026-03-02", -10, "GBP"), pay("b", "2026-03-03", -5, "EUR")];
  const ledger = (currency: string) => ({
    importSpans: [], excludedPaymentIds: [], transferContext: [],
    accounts: [{ id: "bank", typedBalance: { day: "2026-03-31", cents: 50000, currency } }],
  });
  const gbp = dashboard({ today: "2026-03-31", categories, transactions, homeCurrency: "GBP", phoneLedger: ledger("GBP") });
  assert.equal(gbp.accounts!.latest.totalCents, 50000);
  assert.equal(gbp.accounts!.latest.rows[0].source, "typed");
  assert.equal(gbp.accounts!.months["2026-03"].bookedChangeCents, -1000, "only the GBP payment moves the GBP balance");
  const eurTyped = dashboard({ today: "2026-03-31", categories, transactions, homeCurrency: "GBP", phoneLedger: ledger("EUR") });
  assert.equal(eurTyped.accounts!.latest.totalCents, null);
  // Under a EUR home the EUR typed balance applies and the GBP one does not.
  assert.equal(dashboard({ today: "2026-03-31", categories, transactions, phoneLedger: ledger("EUR") }).accounts!.latest.totalCents, 50000);
  assert.equal(dashboard({ today: "2026-03-31", categories, transactions, phoneLedger: ledger("GBP") }).accounts!.latest.totalCents, null);
});

test("receipts and cash count in the home currency only", () => {
  const receipt = (id: string, currency: string, fields: Partial<SourceReceipt> = {}): SourceReceipt => ({
    id, date: "2026-03-04", total: 12, currency, method: "cash", category: "Food", shop: "Tavrix Hofladen", paymentId: null, ...fields,
  });
  const transactions = [pay("atm", "2026-03-02", -100, "GBP", { category: "Cash", counterparty: "Geldautomat", description: "Bargeldauszahlung" })];
  const receipts = [receipt("gbp", "GBP"), receipt("eur", "EUR"), receipt("card", "gbp", { method: "card", total: 7 })];
  const gbp = dashboard({ today: "2026-03-31", categories, transactions, receipts, homeCurrency: "GBP" });
  assert.equal(gbp.total.expense, 107); // the withdrawal (12 of it by the GBP receipt) and the card receipt
  assert.deepEqual(gbp.cash!.movements.map((m) => [m.id, m.amount, m.paidFrom]), [["atm", 100, null], ["gbp", -12, ["atm"]]]);
  assert.ok(!gbp.transactions.some((t) => t.id === "eur"));
  // Under a EUR home the GBP withdrawal and receipts count nowhere; the EUR cash receipt counts on its own.
  const eur = dashboard({ today: "2026-03-31", categories, transactions, receipts });
  assert.equal(eur.total.expense, 12);
  assert.deepEqual(eur.cash!.movements.map((m) => [m.id, m.amount, m.paidFrom]), [["eur", -12, []]]);
});

test("a JPY home counts whole yen: no figure has hundredths", () => {
  const transactions = [
    pay("a", "2026-01-05", -1200, "JPY"), pay("b", "2026-01-25", 300000, "JPY"), pay("c", "2026-02-05", -3000, "JPY"),
    pay("d", "2026-03-05", -900, "JPY"), pay("e", "2026-03-06", -12.5, "EUR"),
  ];
  const d = dashboard({
    today: "2026-03-31", categories, transactions, homeCurrency: "JPY",
    phoneLedger: { importSpans: [], excludedPaymentIds: [], transferContext: [],
      accounts: [{ id: "bank", typedBalance: { day: "2026-03-31", cents: 50000000, currency: "JPY" } }] },
  });
  assert.equal(d.total.expense, 5100);
  assert.equal(d.total.income, 300000);
  const fractions: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value === "number") {
      if (/Cents$/.test(path) ? value % 100 !== 0 : !Number.isInteger(value)) fractions.push(`${path}=${value}`);
    } else if (value && typeof value === "object") for (const [key, v] of Object.entries(value)) walk(v, `${path}/${key}`);
  };
  walk({ ...d, transactions: d.transactions.filter((t) => !t.uncountedCurrency) }, "");
  assert.deepEqual(fractions, []);
  assert.equal(row(d, "e").uncountedCurrency, "EUR");
});

// ---- PayPal: matching and sorting depend on the rows' own codes only -------------------------------------------

const span = [paypalSpan("2026-03-01", "2026-03-10")];
const paypalDashboards = (rows: CaseRow[], today = "2026-04-05", extra?: Parameters<typeof paypalInput>[4]) => {
  const input = paypalInput(rows, today, span, sortPayments, extra);
  return { eur: dashboard(input), gbp: dashboard({ ...input, homeCurrency: "GBP" }), input };
};
const counted = (d: ReturnType<typeof dashboard>) =>
  d.transactions.filter((t) => !t.uncountedCurrency && t.categoryName !== "Own transfers").map((t) => [t.id, t.amount]);

test("sorting takes no home currency: the same rows sort the same whatever home the dashboard counts in", () => {
  const rows = [...usdFromGbp(), ...eurFromGbp("2026-03-11"), bankToPaypal("debit", "2026-03-12", -90, "GBP")]
    .map((r, i) => ({ ...r, id: `${r.id}-${i}` }));
  const sorted = sortPayments(rows, { categories: CASE_CATEGORIES.map((c) => ({ id: c.id! })) });
  const input = paypalInput(rows, "2026-04-05", span, sortPayments);
  for (const homeCurrency of [undefined, "GBP", "USD", "JPY"]) {
    const d = dashboard({ ...input, homeCurrency });
    assert.deepEqual(d.transactions.map((t) => t.categoryName).sort(), dashboard(input).transactions.map((t) => t.categoryName).sort());
  }
  assert.equal(sortPayments.length, 2);
  assert.deepEqual(sortPayments(rows, { categories: CASE_CATEGORIES.map((c) => ({ id: c.id! })) }), sorted);
});

test("a $120.00 purchase paid from a GBP balance stays unmatched; a GBP home spends £90.00 once, a EUR home nothing", () => {
  const { eur, gbp, input } = paypalDashboards(usdFromGbp());
  assert.deepEqual(unmatchedPaypalConversions(input.transactions), ["usd-purchase"]);
  assert.ok(input.transactions.every((t) => t.categorySource !== "structural"), "no conversion row is an own transfer");
  assert.equal(gbp.total.expense, 90);
  assert.deepEqual(counted(gbp), [["gbp-out", -90]]);
  assert.equal(row(gbp, "gbp-out").categoryName, "Uncategorised");
  assert.deepEqual([row(gbp, "usd-purchase").uncountedCurrency, row(gbp, "usd-in").uncountedCurrency], ["USD", "USD"]);
  assert.equal(eur.total.expense, 0);
  assert.deepEqual(eur.transactions.map((t) => t.uncountedCurrency), ["USD", "USD", "GBP"]);
});

test("a €100.00 purchase paid from a GBP balance stays unmatched; a GBP home spends £85.00, a EUR home today's €100.00", () => {
  const { eur, gbp } = paypalDashboards(eurFromGbp());
  assert.equal(gbp.total.expense, 85);
  assert.deepEqual(counted(gbp), [["gbp-out", -85]]);
  assert.deepEqual([row(gbp, "eur-purchase").uncountedCurrency, row(gbp, "eur-in").uncountedCurrency], ["EUR", "EUR"]);
  assert.deepEqual([eur.total.expense, eur.total.income], [100, 100]);
  assert.equal(row(eur, "gbp-out").uncountedCurrency, "GBP");
});

test("a set paid from a EUR balance under a GBP home: conversion rows left out, the purchase a foreign EUR row, no timing", () => {
  for (const rows of [usdFromEur(), usdFromEur("2026-03-10", "2026-04-02")]) {
    const { eur, gbp } = paypalDashboards(rows);
    assert.deepEqual(gbp.transactions.map((t) => [t.id, t.amount, t.uncountedCurrency]), [["usd-purchase", -20.01, "EUR"]]);
    assert.equal(gbp.total.expense, 0);
    assert.ok(Object.values(gbp.accounts!.months).every((m) => m.paypalFoldingTimingCents === 0));
    assert.equal(eur.total.expense, 20.01);
  }
  const later = paypalDashboards(usdFromEur("2026-03-10", "2026-04-02")).eur;
  assert.equal(later.accounts!.months["2026-04"].paypalFoldingTimingCents, -2001, "the EUR home keeps today's timing");
});

test("a bank debit to PayPal beside the $120.00 purchase: a top-up within the margin, counted as well outside it", () => {
  const within = paypalDashboards([...usdFromGbp(), bankToPaypal("debit", "2026-03-12", -90, "GBP")]);
  assert.equal(row(within.gbp, "debit").paypalTopUp, true);
  assert.equal(within.gbp.total.expense, 90);
  assert.deepEqual(counted(within.gbp), [["gbp-out", -90]]);
  assert.equal(within.eur.total.expense, 0);
  const outside = paypalDashboards([...usdFromGbp(), bankToPaypal("debit", "2026-03-20", -90, "GBP")]);
  assert.equal(row(outside.gbp, "debit").paypalTopUp, undefined);
  assert.equal(outside.gbp.total.expense, 180);
  assert.deepEqual(counted(outside.gbp), [["gbp-out", -90], ["debit", -90]]);
  assert.equal(outside.eur.total.expense, 0);
});

// Known limit, kept on purpose: under a home other than EUR, a purchase in the home currency paid from a EUR balance
// counts while its set is split (its EUR row not admitted), and leaves the totals once the fold replaces it by its EUR
// row. While split, the PayPal account's reconciliation shows the GBP conversion row as a gap.
test("known limit: a £50.00 purchase paid from EUR counts while its set is split and leaves the totals once folded", () => {
  const accounts = [{ id: "paypal" }];
  const split = paypalDashboards(gbpFromEur(), "2026-04-05", { accounts, excludedPaymentIds: ["eur-out"] });
  assert.equal(split.gbp.total.expense, 50);
  const transactions = [...split.input.transactions, {
    id: "payback", externalId: "payback", accountId: "bank", date: "2026-03-11", amount: 20, currency: "GBP",
    category: categories[0].name, description: "Rückzahlung", paysBack: [{ payment: "gbp-purchase", amount: 20 }],
  }];
  const source = buildDashboardSource({ ...split.input, transactions, homeCurrency: "GBP" });
  const ledger = buildLedgerDashboard(source, transactions, { ...emptyLedgerSettings(), homeCurrency: "GBP" });
  assert.deepEqual(ledger.suspendedPaybacks, [{ from: "payback", to: "gbp-purchase" }]);
  assert.equal(ledger.transactions.find((t) => t.id === "gbp-purchase")?.paybackEligible, false);
  assert.deepEqual(counted(split.gbp), [["gbp-purchase", -50]]);
  assert.deepEqual(split.gbp.accounts!.error, { code: "reconciliationMismatch", monthKey: "2026-03" });
  assert.equal(split.eur.total.expense, 0);
  assert.equal(split.eur.accounts!.error, undefined);

  const folded = paypalDashboards(gbpFromEur(), "2026-04-05", { accounts });
  assert.equal(folded.gbp.total.expense, 0);
  assert.deepEqual(folded.gbp.transactions.map((t) => [t.id, t.amount, t.uncountedCurrency]), [["gbp-purchase", -58, "EUR"]]);
  assert.equal(folded.gbp.accounts!.error, undefined);
  assert.equal(folded.eur.total.expense, 58);

  // Conversion rows booked in a later month than the purchase: the GBP home has no timing to bridge the months.
  const later = paypalDashboards(gbpFromEur("2026-03-10", "2026-04-02"), "2026-04-05", { accounts });
  assert.equal(later.gbp.total.expense, 0);
  assert.deepEqual(later.gbp.accounts!.error, { code: "reconciliationMismatch", monthKey: "2026-03" });
  assert.equal(later.eur.accounts!.error, undefined);
});

// ---- Receipts ----------------------------------------------------------------------------------------------------

const receiptFixture = async (name: string) =>
  JSON.parse(await readFile(new URL(`fixtures/receipts/${name}`, import.meta.url), "utf8"));

for (const example of [...receiptCurrencyCases, ...receiptConversionCases]) {
  test(example.name, () => {
    const reading = readReceipt({ ...receiptInput(...example.lines), assumedCurrency: "assumed" in example ? example.assumed : "GBP" });
    assert.deepEqual([reading.total, reading.currency, reading.sure.total], example.expected);
    if ("date" in example) assert.equal(reading.date, example.date);
    assert.equal(reading.currencySource, example.source);
  });
}

for (const [name, total, currency, date, source = "stated"] of [
  ["ch-francs.json", 25, "CHF", "2025-10-27"],
  ["es.json", 35, "EUR", "2025-10-27"],
  ["en-uk.json", 12.5, "GBP", "2025-10-27"],
  ["en-us.json", 25, "USD", "2025-10-27", "symbol"],
] as const) {
  test(`${name} keeps its printed total and date`, async () => {
    const reading = readReceipt({ ...(await receiptFixture(name)), assumedCurrency: "GBP" });
    assert.deepEqual([reading.total, reading.currency, reading.date, reading.sure.total], [total, currency, date, true]);
    assert.equal(reading.currencySource, source);
  });
}

test("a register code states EUR over a conflicting printed currency", async () => {
  const { codes } = await receiptFixture("de-register-code.json");
  const reading = readReceipt({ ...receiptInput("TOTAL £41.50"), codes, assumedCurrency: "GBP" });
  assert.deepEqual([reading.total, reading.currency, reading.from, reading.sure.total], [40.5, "EUR", "code", true]);
  assert.equal(reading.currencySource, "stated");
});

test("the receipt's assumed currency must be a readable code", () => {
  const input = receiptInput("TOTAL 12.50");
  assert.throws(() => readReceipt({ ...input, assumedCurrency: "POS" }), {
    message: 'assumedCurrency "POS" is not a currency code (three letters)',
  });
  assert.equal(readReceipt({ ...input, assumedCurrency: " bgn " }).currency, "BGN");
});

test("a receipt that names no currency reads as the assumed one; one that names a currency keeps it", async () => {
  const bakery = await receiptFixture("de-bakery-cash.json");
  assert.equal(readReceipt(bakery).currency, "EUR");
  assert.equal(readReceipt({ ...bakery, assumedCurrency: "GBP" }).currency, "GBP");
  assert.equal(readReceipt({ ...bakery, assumedCurrency: " gbp " }).currency, "GBP");
  const { currencySource, ...assumed } = readReceipt({ ...bakery, assumedCurrency: "GBP" });
  assert.equal(currencySource, "assumed");
  assert.deepEqual({ ...assumed, currency: "EUR" }, readReceipt(bakery));
  assert.equal(readReceipt({ ...(await receiptFixture("ch-francs.json")), assumedCurrency: "GBP" }).currency, "CHF");
  assert.equal(readReceipt({ ...(await receiptFixture("en-us.json")), assumedCurrency: "GBP" }).currency, "USD");
  assert.throws(() => readReceipt({ ...bakery, assumedCurrency: "pounds" }), /not a currency code/);
});

test("a register code's total stays EUR whatever currency is assumed", async () => {
  for (const name of ["de-register-code.json", "vision-capture.json"]) {
    const reading = readReceipt({ ...(await receiptFixture(name)), assumedCurrency: "GBP" });
    assert.equal(reading.from, "code", name);
    assert.equal(reading.currency, "EUR", name);
  }
});

function assertFallbackBalances(input: DashboardSourceInput, expected: number | null) {
  const source = buildDashboardSource(input);
  const counted = buildDashboard(source);
  assert.deepEqual(source.balanceByDay, { "2026-03-01": expected, "2026-03-02": expected }, input.homeCurrency);
  assert.deepEqual(counted.byMonth["2026-03"].dayBalance, [expected, expected], input.homeCurrency);
  assert.deepEqual(counted.overview.balance, [expected], input.homeCurrency);
}

test("the fallback balance filters separate accounts by an explicit home", () => {
  for (const [homeCurrency, expected] of [[undefined, 1000], ["GBP", 100], ["EUR", 900], [" eur ", 900]] as const) {
    assertFallbackBalances({ ...fallbackBalanceCases.separate, homeCurrency }, expected);
  }
});

test("the fallback balance excludes a mixed account under either home", () => {
  assertFallbackBalances({ ...fallbackBalanceCases.mixed, homeCurrency: "GBP" }, null);
  assertFallbackBalances({ ...fallbackBalanceCases.mixed, homeCurrency: "EUR" }, 900);
});

test("the fallback balance is null when no balance is eligible", () => {
  for (const homeCurrency of ["GBP", "EUR"]) {
    assertFallbackBalances({ ...fallbackBalanceCases.noEligibleBalance, homeCurrency }, null);
  }
});

test("an EUR source keeps EUR payback eligibility and refuses GBP ledger settings after JSON round-trip", () => {
  const input = fallbackBalanceCases.separate;
  const source = JSON.parse(JSON.stringify(buildDashboardSource({ ...input, homeCurrency: "EUR" })));
  const transactions = input.transactions.slice();
  const ledger = buildLedgerDashboard(source, transactions);
  assert.equal(row(ledger, "eur").paybackEligible, true);
  assert.equal(row(ledger, "gbp").paybackEligible, false);
  assert.throws(() => buildLedgerDashboard(source, transactions, { ...emptyLedgerSettings(), homeCurrency: "GBP" }), /home currency/i);
});

test("a GBP source keeps GBP payback eligibility and refuses EUR ledger settings", () => {
  const input = fallbackBalanceCases.separate;
  const source = JSON.parse(JSON.stringify(buildDashboardSource({ ...input, homeCurrency: "GBP" })));
  const transactions = input.transactions.slice();
  const ledger = buildLedgerDashboard(source, transactions);
  assert.equal(row(ledger, "gbp").paybackEligible, true);
  assert.equal(row(ledger, "eur").paybackEligible, false);
  assert.throws(() => buildLedgerDashboard(source, transactions, { ...emptyLedgerSettings(), homeCurrency: "EUR" }), /home currency/i);
});

test("receipts keep printed ISO codes when a currency is assumed", () => {
  for (const currency of ["INR", "AED"]) {
    const observations = [{ text: `TOTAL 100.00 ${currency}`, x: 0.1, y: 0.1, width: 0.8, height: 0.08 }];
    assert.equal(readReceipt({ observations }).currency, "EUR");
    assert.equal(readReceipt({ observations, assumedCurrency: "GBP" }).currency, currency);
  }
});
