import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDashboard, buildDashboardSource, readBankText, sortPayments, OWN_TRANSFERS,
  type BankFile, type CsvLayout, type DashboardSourceInput, type ImportSpan,
} from "./index.js";
import { paypalInput } from "./testing/currency-cases.js";

const homes = ["GBP", "USD", "EUR"] as const;
type Home = typeof homes[number];
const today = "2028-04-04";
const bankHeader = ["Date", "Description", "Amount", "Currency"];
const bankLayout: CsvLayout = {
  version: 1, header: bankHeader, separator: ";", dateFormat: "YYYY-MM-DD", numberFormat: "en",
  columns: { date: 0, text: [1], amount: 2, currency: 3 },
};
const paypalHeader = "Date,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID,Reference Txn ID";
const paypalLine = (date: string, name: string, type: string, currency: string, net: string, id: string, reference = "") =>
  [date, name, type, "Completed", currency, net, "0.00", net, id, reference].join(",");
const descriptors: Record<Home, readonly [string, string, string]> = {
  GBP: ["PAYPAL *LANTERNFEN", "PAYPAL PAYMENT", "LANTERNFEN PAYPAL PRINTS"],
  USD: ["PAYPALINST XFER LANTERNFEN", "ORIG CO NAME:PAYPAL CO ENTRY DESCR:TRANSFER", "ORIG CO NAME:PAYPALMILL PRINTS"],
  EUR: ["PAYPAL EUROPE S.A.R.L. ET CIE S.C.A", "PayPal Europe", "LANTERNFEN PAYPAL PRINTS"],
};
const months = [
  ["01", "18", "18-21", "18.25", "12.35"],
  ["02", "26", "29", "21.30", "17.55"],
  ["03", "18", "18", "22.60", "19.45"],
] as const;

function rows(file: BankFile, account: "bank" | "paypal", homeAtImport: Home) {
  assert.equal(file.needsLayout, undefined);
  return file.transactions.map((row) => ({
    ...row, account, homeAtImport, id: row.externalId, source: account,
    date: row.bookingDate.slice(0, 10), amount: Number(row.amount),
  }));
}

function statements(home: Home) {
  const [debit, credit, shop] = descriptors[home];
  const bank = months.flatMap(([month, , days, payment, receipt]) => {
    const [dayOut, dayIn = dayOut] = days.split("-");
    return [
      `2028-${month}-${dayOut};${debit};-${payment};${home}`,
      `2028-${month}-${dayIn};${credit};${receipt};${home}`,
      `2028-${month}-${dayIn};${shop};-3.40;${home}`,
    ];
  });
  const paypal = months.flatMap(([month, day, , payment, receipt]) => {
    const date = `2028-${month}-${day}`;
    return [
      paypalLine(date, "Lanternfen Radio", "Subscription Payment", home, `-${payment}`, `PP-OUT-${month}`),
      paypalLine(date, "Fernspire Works", "General Payment", home, receipt, `PP-IN-${month}`),
      paypalLine(date, "PayPal", "General Card Deposit", home, payment, `PP-FUND-${month}`),
      paypalLine(date, "PayPal", "General Withdrawal", home, `-${receipt}`, `PP-WITHDRAW-${month}`),
    ];
  });
  const options = { defaultCurrency: home };
  return {
    bank: rows(readBankText([bankHeader.join(";"), ...bank].join("\n"), [bankLayout], options), "bank", home),
    paypal: rows(readBankText([paypalHeader, ...paypal].join("\n"), [], options), "paypal", home),
  };
}

const span = (end: string, isIncluded = true): ImportSpan =>
  ({ accountId: "paypal", source: "paypal", firstDay: "2028-01-18", lastDay: end, isIncluded });
const dashboard = (input: DashboardSourceInput) => buildDashboard(buildDashboardSource(input));

function withCoverage(input: DashboardSourceInput, importSpans: ImportSpan[], excludedPaymentIds: string[] = []) {
  assert.ok(input.phoneLedger);
  return dashboard({ ...input, phoneLedger: { ...input.phoneLedger, importSpans, excludedPaymentIds } });
}

for (const home of homes) {
  test(`${home} counts PayPal receipts and purchases once as import coverage changes`, () => {
    const { bank, paypal } = statements(home);
    const all = span("2028-03-18");
    const early = span("2028-02-26");
    const off = span("2028-03-18", false);
    const excluded = paypal.map((row) => row.id);
    const march = paypal.filter((row) => row.date.startsWith("2028-03")).map((row) => row.id);
    const render = (sortedWith: ImportSpan, shownWith: ImportSpan, excludedIds: string[], reverse = false) => {
      const both = reverse ? [...paypal, ...bank] : [...bank, ...paypal];
      const input = {
        ...paypalInput(both, today, [sortedWith], sortPayments, { accounts: [{ id: "bank" }, { id: "paypal" }] }),
        homeCurrency: home,
      };
      return withCoverage(input, [shownWith], excludedIds);
    };
    for (const [label, sortedWith, shownWith, leftOut, coveredMonths, reverse] of [
      ["on", all, all, [], 3, false],
      ["off after sorting on", all, off, excluded, 0, false],
      ["on after sorting off", off, all, [], 3, true],
      ["ends in February after sorting with March", all, early, march, 2, false],
    ] as const) {
      const d = render(sortedWith, shownWith, [...leftOut], reverse);
      assert.deepEqual(months.map(([month]) => {
        const { income, expense } = d.byMonth[`2028-${month}`];
        return [income, expense];
      }), [[12.35, 21.65], [17.55, 24.7], [19.45, 26]], label);
      const own = d.transactions.filter((row) => row.categoryName === "Own transfers").map((row) => row.id);
      const coveredBank = bank.filter((row) => row.description !== descriptors[home][2])
        .sort((a, b) => a.date.localeCompare(b.date)).slice(0, coveredMonths * 2);
      assert.deepEqual(own.filter((id) => bank.some((row) => row.id === id)).sort(),
        coveredBank.map((row) => row.id).sort(), label);
      assert.deepEqual(d.transactions.filter((row) => row.paypalTopUp).map((row) => row.id).sort(),
        coveredBank.filter((row) => row.amount < 0).map((row) => row.id).sort(), label);
    }
  });
}

test("a PayPal bank receipt pauses a payback while covered and restores it when excluded", () => {
  const home = "GBP";
  const { bank, paypal } = statements(home);
  const own = span("2028-01-18");
  const off = { ...own, isIncluded: false };
  const january = [...bank, ...paypal].filter((row) => row.date.startsWith("2028-01"));
  const input = { ...paypalInput(january, today, [off], sortPayments), homeCurrency: home };
  const receipt = input.transactions.find((row) => row.accountId === "bank" && row.amount === 12.35)!;
  const purchase = input.transactions.find((row) => row.accountId === "bank" && row.amount === -3.4)!;
  receipt.paysBack = [{ payment: purchase.id, amount: 2.50 }];
  const link = [{ payment: purchase.id, amount: 2.50 }];
  const excluded = january.filter((row) => row.source === "paypal").map((row) => row.id);
  const offDashboard = withCoverage(input, [off], excluded);
  const onDashboard = withCoverage(input, [own]);
  assert.deepEqual(onDashboard.suspendedPaybacks, [{ from: receipt.id, to: purchase.id }]);
  assert.equal(offDashboard.suspendedPaybacks?.length ?? 0, 0);
  assert.deepEqual([onDashboard.total.income, onDashboard.total.expense], [12.35, 21.65]);
  assert.deepEqual([offDashboard.total.income, offDashboard.total.expense], [9.85, 19.15]);
  assert.deepEqual(receipt.paysBack, link);
});

test("PayPal funding a USD purchase from GBP counts its home-currency leg once", () => {
  const file = readBankText([
    paypalHeader,
    paypalLine("2028-02-29", "Mothwillow Gallery", "General Payment", "USD", "-22.70", "FX-PURCHASE"),
    paypalLine("2028-02-29", "", "General Currency Conversion", "USD", "22.70", "FX-USD", "FX-PURCHASE"),
    paypalLine("2028-02-29", "", "General Currency Conversion", "GBP", "-18.25", "FX-GBP", "FX-PURCHASE"),
  ].join("\n"), [], { defaultCurrency: "GBP" });
  const input = paypalInput(rows(file, "paypal", "GBP"), today, [], sortPayments);
  const d = dashboard({ ...input, homeCurrency: "GBP" });
  assert.deepEqual([d.total.income, d.total.expense], [0, 18.25]);
  assert.deepEqual(d.transactions.filter((row) => row.uncountedCurrency).map((row) => row.id).sort(),
    ["FX-PURCHASE", "FX-USD"]);
  assert.notEqual(input.transactions.find((row) => row.id === "FX-GBP")?.category,
    input.categories.find((category) => category.id === OWN_TRANSFERS)?.name);
});
