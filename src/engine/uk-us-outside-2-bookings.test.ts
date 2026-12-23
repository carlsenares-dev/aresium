import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDashboard, buildDashboardSource, readBankFile, readBankText, sortPayments, type BankFile, type CsvLayout,
} from "./index.js";
import { sheetsWorkbook } from "./testing/archive-cases.js";
import { paypalInput, zipOf } from "./testing/currency-cases.js";

const gbp = { defaultCurrency: "GBP" } as const;
const bankHeader = ["Date", "Description", "Amount", "Account IBAN", "Status", "Currency"];
const layout: CsvLayout = {
  version: 1, header: bankHeader, separator: ";", dateFormat: "DD/MM/YYYY", numberFormat: "en",
  skipStatus: ["Pending"], columns: { date: 0, text: [1], amount: 2, accountIban: 3, status: 4, currency: 5 },
};
const ib = "GB68TEST00000000000127";
const bankRow = (day: string, text: string, amount: string, status = "Booked") => [day, text, amount, ib, status, "GBP"];
const bankCsv = (...rows: string[][]) => [bankHeader, ...rows].map((row) => row.join(";")).join("\n");
const duplicate = bankRow("28/02/2027", "Driftthimble Bakery", "-4.50");
const unreadRows = [
  bankRow("27/02/2027", "Tealbirch Market", ""),
  bankRow("29/02/2027", "Wingwillow Deli", "-18.25"),
  bankRow("03/03/2027", "Rookmere Books", "12.50.00"),
];
const nonBookings = [
  bankRow("26/02/2027", "Beginning balance as of 26/02/2027", ""),
  bankRow("01/03/2027", "Stillwater Fabric", "19.40", "Pending"),
  bankRow("02/03/2027", "Foxlight Paper", "0.00"),
  bankRow("", "Last statement", ""),
  [],
];

for (const kind of ["CSV", "Excel"] as const) {
  test(`${kind} counts bad bookings separately from notices and keeps both identical purchases`, () => {
    const rows = [
      duplicate, duplicate, ...unreadRows, ...nonBookings, bankRow("04/03/2027", "Brindlewake Wages", "60.00"),
      bankRow("05/03/2027", "Fernlatch Florist", "-10.00"), bankRow("06/03/2027", "Marshstitch Shoes", "-19.00"),
    ];
    const file = kind === "CSV" ? readBankText(bankCsv(...rows), [layout], gbp)
      : readBankFile(sheetsWorkbook([["Statement notes"]], [bankHeader, ...rows]), [layout], gbp);
    assert.deepEqual(file.transactions.map((row) => [row.bookingDate.slice(0, 10), Number(row.amount)]), [
      ["2027-02-28", -4.5], ["2027-02-28", -4.5], ["2027-03-04", 60], ["2027-03-05", -10], ["2027-03-06", -19],
    ]);
    assert.equal(file.skippedBookedCount, 3);
    const ids = file.transactions.map((row) => row.externalId);
    assert.equal(new Set(ids).size, 5);
    if (kind === "CSV") {
      assert.deepEqual(readBankText(bankCsv(...rows), [layout], gbp).transactions.map((row) => row.externalId), ids);
    }
  });
}

test("a same-account ZIP keeps both purchases but drops their copies in the other member", () => {
  const first = bankCsv(duplicate, duplicate, unreadRows[0], bankRow("01/03/2027", "Mothwillow Pantry", "-20.00"));
  const second = bankCsv(duplicate, duplicate, unreadRows[2], bankRow("04/03/2027", "Brindlewake Wages", "60.00"));
  const file = readBankFile(zipOf({ "z.csv": second, "a.csv": first }), [layout], gbp);
  assert.deepEqual(file.transactions.map((row) => Number(row.amount)), [-4.5, -4.5, -20, 60]);
  assert.equal(new Set(file.transactions.map((row) => row.externalId)).size, 4);
  assert.equal(file.skippedBookedCount, 2);
  assert.deepEqual(file.tables, [{ header: bankHeader, separator: ";" }]);
});

const paypalHeader = ["Date", "Name", "Type", "Status", "Currency", "Gross", "Fee", "Net", "Transaction ID", "Balance Impact"];
const pp = (date: string, id: string, net: string, type = "General Payment", status = "Completed", impact = "Debit",
  currency = "GBP") => [date, "Spindlebrook Studio", type, status, currency, net, "0.00", net, id, impact];
const pending = pp("03/02/2028", "FICTION-PENDING", "-2.25", "General Payment", "Pending");
const unclassified = pp("03/02/2028", "FICTION-NOVEL", "-1.50", "Fablefinch Adjustment");
const purchase = pp("13/02/2028", "FICTION-ORDER", "-12.50");
const funding = pp("13/02/2028", "FICTION-DEPOSIT", "12.50", "Bank Deposit to PP Account (Obselete)", "Pending", "Credit");
const withdraw = pp("14/02/2028", "FICTION-WITHDRAW", "-17.00", "General withdrawal: bank account", "Pending");
const hold = pp("14/02/2028", "FICTION-HOLD", "-4.50", "Account Hold for Open Authorization", "Pending");
const release = pp("15/02/2028", "FICTION-RELEASE", "4.50", "Reversal of General Account Hold", "Pending", "Credit");
const noId = pp("16/02/2028", "", "-8.50");
const memo = pp("16/02/2028", "FICTION-MEMO", "-6.00", "Fablefinch Adjustment", "Pending", "Memo");

function paypalCsv(header: string[], rows: string[][], separator: string) {
  return [header, ...rows].map((row) => row.join(separator)).join("\r\n");
}

function paypalTotals(file: BankFile) {
  const rows = file.transactions.map((row) => ({
    ...row, id: row.externalId, date: row.bookingDate, amount: Number(row.amount), account: "paypal",
    source: "paypal" as const, homeAtImport: "GBP" as const,
  }));
  const input = paypalInput(rows, "2028-03-01", [], sortPayments);
  const { total } = buildDashboard(buildDashboardSource({ ...input, homeCurrency: "GBP" }));
  return [total.income, total.expense];
}

test("PayPal reports only the bookings it cannot place and excludes own movements and holds from totals", () => {
  const file = readBankText(paypalCsv(paypalHeader, [pending, unclassified, purchase, funding, withdraw, hold, release, noId, memo], ","), [], gbp);
  assert.deepEqual(file.transactions.filter((row) => ![funding[8], withdraw[8]].includes(row.externalId))
    .map((row) => row.externalId), ["FICTION-PENDING", "FICTION-NOVEL", "FICTION-ORDER"]);
  assert.deepEqual(file.paypalRows, {
    withoutId: 1, notCompleted: [{ status: "Pending", count: 1 }],
    unknownTypes: [{ type: "Fablefinch Adjustment", currency: "GBP", count: 1, total: "-1.50" }],
  });
  assert.deepEqual(paypalTotals(file), [0, 16.25]);
});

test("PayPal ZIP overlaps count once in bookings and reports even when the member tables differ", () => {
  const secondHeader = [...paypalHeader, "Receipt ID"];
  const secondRows = [
    ...[["02/03/2028", ...pending.slice(1)], ["02/03/2028", ...unclassified.slice(1)], ["02/13/2028", ...purchase.slice(1)]],
    pp("02/17/2028", "FICTION-CREDIT", "0.75", "Fablefinch Adjustment", "Completed", "Credit"),
    pp("02/18/2028", "FICTION-FOREIGN", "3.00", "Fablefinch Adjustment", "Completed", "Credit", "USD"),
    pp("02/19/2028", "", "-8.50"),
  ].map((row) => [...row, ""]);
  const file = readBankFile(zipOf({
    "z.csv": paypalCsv(secondHeader, secondRows, ";"),
    "a.csv": paypalCsv(paypalHeader, [pending, unclassified, purchase], ","),
    "b.csv": paypalCsv(paypalHeader, [purchase], ","),
  }), [], gbp);
  assert.deepEqual(file.tables, [{ header: paypalHeader, separator: "," }, { header: secondHeader, separator: ";" }]);
  assert.equal(file.dateOrder, undefined);
  assert.equal(file.dateOrderFrom, "file");
  assert.deepEqual(file.transactions.map((row) => row.externalId).sort(),
    ["FICTION-CREDIT", "FICTION-FOREIGN", "FICTION-NOVEL", "FICTION-ORDER", "FICTION-PENDING"]);
  assert.deepEqual(file.paypalRows?.notCompleted, [{ status: "Pending", count: 1 }]);
  assert.equal(file.paypalRows?.withoutId, 1);
  assert.deepEqual(file.paypalRows?.unknownTypes.map((row) => [row.currency, row.count, row.total]).sort(),
    [["GBP", 2, "-0.75"], ["USD", 1, "3.00"]]);
  assert.deepEqual(paypalTotals(file), [0.75, 16.25]);
});
