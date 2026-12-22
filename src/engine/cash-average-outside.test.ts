import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDashboard, buildDashboardSource, monthlyAverage,
  type DashboardSourceInput, type ImportSpan, type SourcePayment, type SourceReceipt,
} from "./index.js";

const payment = (id: string, date: string, amount: number, fields: Partial<SourcePayment> = {}): SourcePayment => ({
  id, externalId: id, date, amount, currency: "EUR", category: null,
  description: "Kitebell Books", ...fields,
});

const cashReceipt = (id: string, date: string, total: number, paidFrom: string | null): SourceReceipt => ({
  id, date, total, paidFrom, currency: "EUR", method: "cash",
  category: null, paymentId: null, shop: "Mothglade Cafe",
});

const cashInputs: DashboardSourceInput = {
  today: "2026-04-04",
  categories: [],
  transactions: [
    payment("jan-atm", "2026-01-30", -10.37, { description: "Geldautomat" }),
    payment("feb-atm", "2026-02-25", -20.24, { description: "Geldautomat" }),
    payment("mar-atm", "2026-03-04", -30.62, { description: "Geldautomat" }),
  ],
  receipts: [
    cashReceipt("jan-cash", "2026-02-03", 10.27, "jan-atm"),
    cashReceipt("feb-cash", "2026-03-01", 20.04, "feb-atm"),
    cashReceipt("mar-cash", "2026-03-09", 30.62, "mar-atm"),
    { ...cashReceipt("gift", "2026-03-03", 50.01, null), direction: "in", kind: "manual" },
  ],
};

test("the cash total adds what remains from each withdrawal month in cents", () => {
  const source = buildDashboardSource(cashInputs);
  assert.ok(source.cash);
  const months = Object.fromEntries(Object.entries(source.cash.months).map(([key, month]) => [key, month.unaccounted]));
  assert.deepEqual(months, { "2026-01": 0.10, "2026-02": 0.20, "2026-03": 0 });
  assert.equal(source.cash.unaccounted, 0.30);
  assert.equal(buildDashboard(source).cash?.unaccounted, 0.30);
});

test("a caller can supply a cash view with monthly amounts and movements only", () => {
  const source = buildDashboardSource(cashInputs);
  assert.ok(source.cash);
  const { months, movements } = source.cash;
  const cash = buildDashboard({ ...source, cash: { months, movements } }).cash;
  assert.deepEqual(cash, { months, movements, unaccounted: 0.30 });
});

test("a supplied empty receipt list yields zero cash and an omitted list yields no cash view", () => {
  const input = { today: "2026-04-04", categories: [], transactions: [] };
  const withoutReceipts = buildDashboard(buildDashboardSource(input));
  const withReceipts = buildDashboard(buildDashboardSource({ ...input, receipts: [] }));
  assert.equal("cash" in withoutReceipts, false);
  assert.deepEqual(withReceipts.cash, { months: {}, movements: [], unaccounted: 0 });
});

const averagePayments = [
  payment("funding", "2026-01-08", 12, { accountId: "wallet", description: "General Card Deposit" }),
  payment("books", "2026-02-10", -30, { accountId: "wallet" }),
  payment("cafe", "2026-04-02", -60, { accountId: "wallet", description: "Mothglade Cafe" }),
];

const coverage = (firstDay: string, lastDay: string): ImportSpan => ({
  source: "paypal", accountId: "wallet", firstDay, lastDay, isIncluded: true,
});

const expenseDashboard = (importSpans: ImportSpan[]) => buildDashboard(buildDashboardSource({
  today: "2026-05-04", categories: [], transactions: averagePayments,
  phoneLedger: { accounts: [], transferContext: [], excludedPaymentIds: [], importSpans },
}));

test("the expense average includes covered zero months and skips the late first spending month", () => {
  const dashboard = expenseDashboard([coverage("2026-01-01", "2026-04-30")]);
  assert.deepEqual(dashboard.transactions.map(({ id }) => id), ["books", "cafe"]);
  assert.deepEqual(dashboard.overview.barMonthKeys, ["2026-01", "2026-02", "2026-03", "2026-04"]);
  assert.deepEqual(monthlyAverage(dashboard, "expenses"), {
    months: ["2026-01", "2026-03", "2026-04"],
    count: 3, first: "2026-01", last: "2026-04", cents: 2000, amount: 20,
  });
});

test("the expense average omits the gap between disjoint import spans", () => {
  const dashboard = expenseDashboard([coverage("2026-01-01", "2026-02-28"), coverage("2026-04-01", "2026-04-30")]);
  assert.deepEqual(dashboard.overview.barMonthKeys, ["2026-01", "2026-02", "2026-04"]);
  assert.deepEqual(monthlyAverage(dashboard, "expenses"), {
    months: ["2026-01", "2026-04"],
    count: 2, first: "2026-01", last: "2026-04", cents: 3000, amount: 30,
  });
});

test("without coverage inputs an empty month between income payments counts as zero", () => {
  const dashboard = buildDashboard(buildDashboardSource({
    today: "2026-05-04", categories: [],
    transactions: [
      payment("apr", "2026-04-02", 20.02, { description: "Fablemill Wages" }),
      payment("feb", "2026-02-02", 10, { description: "Fablemill Wages" }),
    ],
  }));
  assert.deepEqual(monthlyAverage(dashboard, "income"), {
    months: ["2026-02", "2026-03", "2026-04"],
    count: 3, first: "2026-02", last: "2026-04", cents: 1001, amount: 10.01,
  });
});
