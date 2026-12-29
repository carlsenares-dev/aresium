import { readFileSync } from "node:fs";
import { fixtureDigest } from "./testing/digest.js";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { buildSampleSource } from "./testing/sample-source.js";
import { withoutDashboardBalances, withoutSourceBalances } from "./testing/balance-parity.js";
import { buildDashboard, buildDashboardSource, buildLedgerDashboard, OWN_TRANSFERS, type DashboardSourceInput,
  type PhoneLedger, type SourcePayment } from "./index.js";
import { isEuro } from "./readers/compat/util.js";

const ledgerFor = (rows: readonly SourcePayment[]): PhoneLedger => ({
  accounts: [], transferContext: [], excludedPaymentIds: [],
  importSpans: [...new Set(rows.map((p) => p.accountId!))].map((accountId) => {
  const dates = rows.filter((p) => p.accountId === accountId).map((p) => p.date.slice(0, 10)).sort();
  return { accountId, firstDay: dates[0], lastDay: dates.at(-1)!, isIncluded: true,
    source: accountId === "paypal" ? "paypal" : "bank" };
  }),
  balanceObservations: rows.flatMap((p) => p.balance == null || !isEuro(p.currency) ? [] : [{
  accountId: p.accountId!, paymentId: p.id, day: p.date.slice(0, 10), cents: Math.round(p.balance * 100),
  }]),
});
const category = { id: "food", name: "Fictional category", icon: "Tag", color: "#123456", excludeFromTotals: false };

type Expected = string | { digest: string; fields: string[] };
const answers = new Map<string, Expected>(Object.entries(
  JSON.parse(readFileSync(new URL("./testing/accounts.json", import.meta.url), "utf8")),
));
// The digests are of dashboards without the counted months of an average and the Cash page's sum: both must follow from
// the rest, and nothing else may differ.
function withoutDerivedFields(value: unknown) {
  const { monthlyAverage, cash, ...rest } = value as Partial<ReturnType<typeof buildLedgerDashboard>>;
  const sides = monthlyAverage && Object.fromEntries(Object.entries(monthlyAverage).map(([side, average]) => {
    if (!average) return [side, average];
    const { months, ...others } = average;
    assert.deepEqual([months.length, months[0], months.at(-1)], [others.count, others.first, others.last]);
    return [side, others];
  }));
  const { unaccounted, ...page } = cash ?? {};
  if (cash) assert.equal(unaccounted, Object.values(cash.months).reduce((n, m) => n + Math.round(m.unaccounted * 100), 0) / 100);
  return { ...rest, ...(sides ? { monthlyAverage: sides } : {}), ...(cash ? { cash: page } : {}) };
}
function check(label: string, full: unknown) {
  const value = withoutDerivedFields(full);
  const answer = answers.get(label);
  assert.ok(answer, label);
  if (typeof answer === "string") {
    assert.equal(fixtureDigest(value), answer, label);
  } else {
    const record = value as Record<string, unknown>;
    const comparable = Object.fromEntries(answer.fields.map((field) => [field, record[field]]));
    assert.equal(fixtureDigest(comparable), answer.digest, label);
  }
  answers.delete(label);
}

test("all-included phone and reference dashboards match fixed fictional cases", async () => {
  check("static sample", buildDashboard(buildSampleSource()));
  function compare(name: string, input: DashboardSourceInput, changedIds: string[] = []) {
    const reference = buildDashboardSource(input);
    const baselineDashboard = buildLedgerDashboard(reference, [...input.transactions], undefined, input.today);
    check(`${name}: reference source`, reference);
    check(`${name}: reference dashboard`, baselineDashboard);

    const { accounts, categoryChangedPaymentIds, suspendedPaybacks, pairs, ...phoneSource } = buildDashboardSource({
      ...input, phoneLedger: input.phoneLedger ?? ledgerFor(input.transactions),
    });
    const { accounts: projected, categoryChangedPaymentIds: changed, suspendedPaybacks: suspended, ...phone } =
      buildLedgerDashboard({ ...phoneSource, accounts, categoryChangedPaymentIds, suspendedPaybacks },
        [...input.transactions], undefined, input.today);
    assert.ok(projected);
    const accountMonths = Object.keys(projected.months);
    assert.equal(accountMonths.at(-1), input.today.slice(0, 7), name);
    assert.deepEqual(changed, changedIds, name);
    assert.deepEqual(suspended, [], name);
    const cleanMonths = phone.months.map(({ coverage, ...month }) => {
      assert.equal(coverage, "normal", name);
      return month;
    });
    assert.deepEqual(phone.overview.barMonthKeys, cleanMonths.map((m) => m.key));
    const { barMonthKeys, ...overview } = phone.overview;
    const cleanDashboard = {
      ...phone, overview, months: cleanMonths,
      transactions: phone.transactions.map(({ paypalTopUp, paypalMatched, ...row }) =>
        changed?.includes(row.id) ? { ...row, paybackEligible: false } : row),
    };
    const cleanSource = { ...phoneSource, months: cleanMonths,
      transactions: phoneSource.transactions.map(({ paypalTopUp, paypalMatched, ...p }) => p) };
    const comparableSource = withoutSourceBalances(cleanSource);
    check(`${name}: phone source`, comparableSource);
    check(`${name}: phone dashboard`, withoutDashboardBalances(cleanDashboard));
    for (const [month, data] of Object.entries(cleanDashboard.byMonth)) {
      const cents: number | null = projected.months[month].totalCents;
      assert.equal(data.endBalance, cents === null ? null : cents / 100);
    }
    return { changed, phone, suspended };
  }

  const directory = new URL("fixtures/", import.meta.url);
  const files = (await readdir(directory, { recursive: true })).filter((name) => name.endsWith(".expected.json")).sort();
  for (const name of files) {
    const fixture = JSON.parse(await readFile(new URL(name, directory), "utf8"));
    const input: DashboardSourceInput = {
      today: "2026-12-10", categories: [category],
      transactions: fixture.transactions.map((p: Record<string, unknown>, i: number) => ({
        ...p, id: `fictional-${i}`, accountId: name === "paypal.csv.expected.json" ? "paypal" : "bank",
        date: p.bookingDate, amount: Number(p.amount), balance: p.balance == null ? null : Number(p.balance), category: category.name,
      })),
    };
    compare(name, input);
  }
  const sample = buildSampleSource();
  compare("static sample", {
    today: "2025-10-20",
    categories: sample.categories.map((c) => ({ ...c, excludeFromTotals: false, side: c.kind === "income" ? "income" : "spend" })),
    transactions: sample.transactions.map((p) => ({
      ...p, accountId: "bank", externalId: p.id, currency: "EUR", description: p.place, counterparty: p.place, category: p.categoryName,
    })),
  });

  const pay = (id: string, date: string, amount: number, extra: Partial<SourcePayment> = {}): SourcePayment => ({
    id, externalId: id, date, amount, description: "Fictional shop", accountId: "bank",
    currency: "EUR", category: category.name, ...extra,
  });
  const data: DashboardSourceInput = {
    today: "2026-04-04",
    categories: [category, { ...category, id: OWN_TRANSFERS, name: "Transfers", excludeFromTotals: true }],
    transactions: [
      pay("uncovered", "2026-02-02", -62, { counterparty: "PayPal", category: "Transfers", categorySource: "structural" }),
      pay("today", "2026-04-04", 5.01, { balance: 505.01 }),
      pay("tomorrow", "2026-04-05", 81, { balance: 586.01 }),
    ],
  };
  const delta = compare("uncovered debit and tomorrow", data, ["uncovered"]);
  assert.deepEqual(delta.changed, ["uncovered"]);
  assert.equal(delta.phone.total.expense, 62);
  assert.equal(delta.phone.total.income, 5.01);
  assert.equal(delta.phone.transactions.find((p) => p.id === "uncovered")!.paybackEligible, false);
  const uncertain = compare("uncertain same-day closing", {
    today: "2026-02-05", categories: [category], transactions: [
      pay("debit", "2026-02-03", -20, { balance: 80 }),
      pay("credit", "2026-02-03", 20, { balance: 100 }),
      pay("closing", "2026-02-05", -5, { balance: 95 }),
    ],
  });
  assert.deepEqual(uncertain.phone.byMonth["2026-02"].dayBalance, [null, null, null, 100, 95]);
  const joined: DashboardSourceInput = {
    today: "2026-04-30", categories: [category],
    transactions: [pay("booking", "2026-05-01", -30)],
    receipts: [{ id: "receipt", date: "2026-04-30", method: "card", total: 30, currency: "EUR", category: category.name,
      shop: "Fictional shop", paymentId: "booking" }],
  };
  const receipt = compare("receipt joined to tomorrow", joined);
  assert.equal(receipt.phone.transactions[0].provisional, true);
  assert.equal(receipt.phone.total.expense, 30);


  assert.equal(answers.size, 0, "every fixed case is checked");
});
