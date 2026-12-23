import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDashboard, buildDashboardSource, readBankFile, readingsOfUnknownFile,
  type BankFile, type ReaderOptions,
} from "./index.js";

const gbp: ReaderOptions = { defaultCurrency: "GBP", hints: { dateOrder: "dmy", decimalMark: "." } };
const usd: ReaderOptions = { defaultCurrency: "USD", hints: { dateOrder: "mdy", decimalMark: "." } };

function booked(text: string, options: ReaderOptions): BankFile {
  const bytes = new TextEncoder().encode(text);
  const first = readBankFile(bytes, [], options);
  if (!first.needsLayout) return first;
  const [reading] = readingsOfUnknownFile(bytes, [], options);
  assert.ok(reading, "the table offers a reading");
  const file = readBankFile(bytes, [reading.layout], options);
  assert.equal(file.needsLayout, undefined);
  return file;
}

const bookings = (file: BankFile) => file.transactions.map((row) =>
  [row.bookingDate.slice(0, 10), Number(row.amount), row.currency, Number(row.balance)]);

function totals(file: BankFile, homeCurrency: "GBP" | "USD") {
  const transactions = file.transactions.map((row) => ({
    ...row, id: row.externalId, date: row.bookingDate, amount: Number(row.amount), category: null,
    balance: row.balance == null ? null : Number(row.balance), accountId: "current", homeAtImport: homeCurrency,
  }));
  const { byMonth } = buildDashboard(buildDashboardSource({
    today: "2028-03-01", homeCurrency, categories: [], transactions,
    phoneLedger: { accounts: [{ id: "current" }], importSpans: [], transferContext: [], excludedPaymentIds: [] },
  }));
  const months = [...new Set(file.transactions.map((row) => row.bookingDate.slice(0, 7)))].sort();
  return months.map((month) => [month, byMonth[month].income, byMonth[month].expense]);
}

const lloydsHeader = ["Transaction Date", "Transaction Type", "Sort Code", "Account Number",
  "Transaction Description", "Debit Amount", "Credit Amount", "Balance", ""];
const lloydsRows = [
  ["31/12/2027", "DEB", "'00-00-91", "00009631", 'Rookmere Books, "Annex"', "12.50", "", "987.50"],
  ["01/01/2028", "BGC", "'00-00-91", "00009631", "Brindlewake Wages", "", "1,200", "2,187.50"],
  ["03/01/2028", "DEB", "'00-00-91", "00009631", "Mothwillow Pantry", "100", "", "2,087.50"],
  ["29/02/2028", "BGC", "'00-00-91", "00009631", "Rookmere Rebate", "", "25", "2,112.50"],
];
const lloydsBookings = [
  ["2027-12-31", -12.50, "GBP", 987.50],
  ["2028-01-01", 1200, "GBP", 2187.50],
  ["2028-01-03", -100, "GBP", 2087.50],
  ["2028-02-29", 25, "GBP", 2112.50],
];

for (const { name, separator, endings, bom, reverse, quoteAll, order } of [
  { name: "comma with trailing header cell", separator: ",", endings: ["\n"] },
  { name: "BOM and descending rows with CRLF", separator: ",", endings: ["\r\n"], bom: true, reverse: true },
  { name: "quoted semicolon cells and mixed line ends", separator: ";", endings: ["\r\n", "\n"], quoteAll: true },
  { name: "tab and credit before debit", separator: "\t", endings: ["\n"], order: [0, 4, 6, 7, 5, 1, 2, 3, 8] },
]) {
  test(`Lloyds amounts, balances and booking days survive ${name}`, () => {
    const rows = reverse ? lloydsRows.slice().reverse() : lloydsRows;
    const columns = order ?? lloydsHeader.map((_, i) => i);
    const quote = (cell: string) => quoteAll || cell.includes(separator) || cell.includes('"')
      ? '"' + cell.replaceAll('"', '""') + '"' : cell;
    const header = columns.map((i) => lloydsHeader[i]);
    const lines = [header, ...rows.map((row) => columns.filter((i) => i < row.length).map((i) => row[i]))];
    const text = (bom ? "\uFEFF" : "") + lines.map((row, i) =>
      row.map(quote).join(separator) + endings[i % endings.length]).join("");
    const file = booked(text, gbp);
    assert.deepEqual(bookings(file), reverse ? lloydsBookings.slice().reverse() : lloydsBookings);
    assert.deepEqual(file.tables, [{ header, separator }]);
    assert.equal(file.skippedBookedCount ?? 0, 0);
    assert.deepEqual(totals(file, "GBP"), [["2027-12", 0, 12.50], ["2028-01", 1200, 100], ["2028-02", 25, 0]]);
  });
}

test("Bank of America reads split year and leap day with accounting negatives and a running balance", () => {
  const file = booked([
    "Description,,Summary Amt.",
    'Beginning balance as of 12/31/2027,,"2,000.00"',
    'Total credits,,"1,250.00"',
    'Total debits,,"-1,212.50"',
    'Ending balance as of 02/29/2028,,"2,037.50"',
    "",
    "Date,Description,Amount,Running Bal.",
    '12/31/2027,Beginning balance as of 12/31/2027,,"2,000.00"',
    '12/31/2027,Tealbirch Furniture,"(1,200.00)",800.00',
    '01/02/2028,Brindlewake Wages,"+1,250.00","2,050.00"',
    '02/29/2028,Mothwillow Pantry,12.50-,"2,037.50"',
  ].join("\r\n"), usd);
  assert.deepEqual(bookings(file), [
    ["2027-12-31", -1200, "USD", 800], ["2028-01-02", 1250, "USD", 2050], ["2028-02-29", -12.50, "USD", 2037.50],
  ]);
  assert.equal(file.skippedBookedCount ?? 0, 0);
  assert.deepEqual(totals(file, "USD"), [["2027-12", 0, 1200], ["2028-01", 1250, 0], ["2028-02", 0, 12.50]]);
});

test("US slash dates with a two-digit year are refused", () => {
  assert.throws(() => booked([
    "Date,Description,Amount,Balance",
    "12/31/27,Thimblewake Press,-4.75,95.25",
    "01/02/28,Rookmere Rebate,20.00,115.25",
    "02/29/28,Mothwillow Pantry,-2.50,112.75",
  ].join("\n"), usd), { name: "BankFileError", code: "noTable" });
});

test("English month names keep the calendar day and amount", () => {
  const file = booked([
    "Date,Description,Amount,Balance",
    "31 dECember 2027,Thimblewake Press,-4.75,95.25",
    "2-Jan-2028,Rookmere Rebate,20.00,115.25",
    "29 Feb 2028 07:30,Mothwillow Pantry,-2.50,112.75",
    "3-Sept-2028,Mothwillow Pantry,-1.25,111.50",
  ].join("\n"), gbp);
  assert.deepEqual(bookings(file), [
    ["2027-12-31", -4.75, "GBP", 95.25], ["2028-01-02", 20, "GBP", 115.25],
    ["2028-02-29", -2.50, "GBP", 112.75], ["2028-09-03", -1.25, "GBP", 111.50],
  ]);
});

test("Monzo counts the account amount and currency for an overseas purchase", () => {
  const text = [
    "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In",
    "tx_fablefinch_01,13/02/2028,08:15:01,Card payment,Larkspindle Cafe,,Eating out,-12.50,GBP,-15.60,USD,,,,LARKSPINDLE CAFE,,-12.50,",
    "tx_fablefinch_02,14/02/2028,09:15:01,Faster payment,Fernspire Works,,Income,1500.00,GBP,1500.00,GBP,,,,FERNSPIRE WORKS,,,1500.00",
  ].join("\r\n");
  const file = booked(text, gbp);
  assert.deepEqual(file.transactions.map((row) => [Number(row.amount), row.currency]), [[-12.5, "GBP"], [1500, "GBP"]]);
  assert.deepEqual(totals(file, "GBP"), [["2028-02", 1500, 12.5]]);
});

test("PayPal uses Net with the file's decimal evidence and keeps a grouped whole credit", () => {
  const file = booked([
    "Date,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID",
    '12/31/2027,Tealbirch Market,General Payment,Completed,USD,"-1,199.00",-1.20,"-1,200.20",FICTION-NET-1',
    '01/02/2028,Brindlewake Wages,General Payment,Completed,USD,"1,207.00",-7.00,"1,200",FICTION-NET-2',
  ].join("\r\n"), usd);
  assert.deepEqual(file.transactions.map((row) => [row.bookingDate.slice(0, 10), Number(row.amount)]),
    [["2027-12-31", -1200.2], ["2028-01-02", 1200]]);
  assert.deepEqual(totals(file, "USD"), [["2027-12", 0, 1200.20], ["2028-01", 1200, 0]]);
});
