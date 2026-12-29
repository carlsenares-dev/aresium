// PayPal's files with reader options: which layouts are read, whose dates decide, what is reported, and PayPal in ZIP and
// Excel files. Also Excel files with several tables.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { bankWorkbook, type ExcelCell } from "../../eval/files/make-containers.js";
import { buildDashboard, buildDashboardSource, decodeBankFile, isPaypalShortLayout, readBankFile, readBankText, readingsOfUnknownFile, sortPayments, type BankFile, type CsvLayout, type ReaderOptions } from "./index.js";
import { SEPARATORS, splitCsv } from "./readers/csv.js";
import { readPaypalRows } from "./readers/compat/paypal-csv.js";
import type { BankFileError } from "./readers/errors.js";
import { listedWorkbook, sheetsWorkbook, workbookRows } from "./testing/archive-cases.js";
import { CASE_CATEGORIES, zipOf, type CaseRow } from "./testing/currency-cases.js";

const GBP: ReaderOptions = { defaultCurrency: "GBP" };
const EUR: ReaderOptions = { defaultCurrency: "EUR" };
const bytes = (text: string) => new TextEncoder().encode(text);
const fixture = async (name: string) => decodeBankFile(new Uint8Array(await readFile(new URL(`fixtures/${name}`, import.meta.url))));
const cells = (text: string) => splitCsv(text.replace(/^\uFEFF/, "").trimEnd(), ",");
const workbook = (text: string) => new Uint8Array(bankWorkbook(cells(text)));

type Refusal = { code: string; details: unknown };
// The refusal's code and details; fails when the file is read.
function refusal(read: () => unknown): Refusal {
  try { read(); }
  catch (error) {
    assert.equal((error as Error).name, "BankFileError", String(error));
    const { code, details } = error as Refusal;
    return { code, details };
  }
  return assert.fail("the file is read, and was to be refused");
}

// --- the short layouts, without a transaction code or without gross and net ---
const SHORT = ["paypal-gb-short.csv", "paypal-us-short.csv", "paypal-gb-15.csv"];
const shortLayout = { code: "unknown", details: { reason: "paypalShortLayout" } };

test("PayPal's short layouts are recognised by their ten words together, in any order and spelling", async () => {
  for (const file of SHORT) {
    const [header] = cells(await fixture(`uk-us/${file}`));
    assert.equal(isPaypalShortLayout(header), true, file);
    assert.equal(isPaypalShortLayout([...header].reverse()), true);
    assert.equal(isPaypalShortLayout(header.map((name) => ` ${name.toUpperCase()} `)), true);
  }
  const [ten] = cells(await fixture("uk-us/paypal-gb-short.csv"));
  assert.equal(ten.length, 10);
  for (const missing of ten) assert.equal(isPaypalShortLayout(ten.filter((name) => name !== missing)), false, `without ${missing}`);
  assert.equal(isPaypalShortLayout([...ten, "Gross"]), true, "still no transaction code");
  assert.equal(isPaypalShortLayout([...ten, "Transaction ID", "Net"]), false, "the reader takes this one");
  assert.equal(isPaypalShortLayout([]), false);
});

test("no line of any other file is taken for a short PayPal layout", async () => {
  let lines = 0;
  for (const folder of ["", "banks/", "currencies/", "share/", "uk-us/"]) {
    const names = await readdir(new URL(`fixtures/${folder}`, import.meta.url));
    for (const name of names.filter((n) => n.endsWith(".csv") && !SHORT.includes(n))) {
      const text = await fixture(folder + name);
      for (const separator of SEPARATORS) for (const row of splitCsv(text, separator)) {
        assert.equal(isPaypalShortLayout(row), false, `${folder}${name}: ${row}`);
        lines++;
      }
    }
  }
  assert.ok(lines > 1000);
});

for (const file of SHORT) {
  test(`${file} is refused, also below other lines, with a saved layout, in a ZIP and in Excel`, async () => {
    const text = await fixture(`uk-us/${file}`);
    const body = text.replace(/^\uFEFF/, "");
    // Without options the file asks for its columns, as any unknown CSV. That layout doesn't open it with options.
    const saved: CsvLayout = readBankText(text).needsLayout!.layout!;
    for (const options of [GBP, { defaultCurrency: "USD" }, EUR, {}, { ...GBP, answeredDateOrder: "dmy" }] as const) {
      assert.deepEqual(refusal(() => readBankText(text, [], options)), shortLayout);
      assert.deepEqual(refusal(() => readBankFile(bytes(text), [saved], options)), shortLayout);
      assert.deepEqual(readingsOfUnknownFile(bytes(text), [], options), []);
    }
    for (const above of [1, 7, 59]) {
      const preamble = Array.from({ length: above }, (_, i) => (i % 3 ? `Line ${i}` : "")).join("\n") + "\n";
      assert.deepEqual(refusal(() => readBankText(preamble + body, [], GBP)), shortLayout, `${above} lines above`);
    }
    assert.deepEqual(refusal(() => readBankFile(workbook(text), [], GBP)), shortLayout);
    assert.deepEqual(readingsOfUnknownFile(workbook(text), [], GBP), []);
    const inZip = { code: "unknown", details: { reason: "paypalShortLayout", member: "b.csv" } };
    const long = Array.from({ length: 59 }, () => "Line").join("\n") + "\n" + body;
    const full = await fixture("uk-us/paypal-gb.csv"), bank = await fixture("banks/dkb.csv");
    for (const others of [{}, { "a.csv": full }, { "c.csv": full }, { "a.csv": bank }, { "c.csv": bank }] as Record<string, string>[]) {
      for (const member of [text, long]) {
        assert.deepEqual(refusal(() => readBankFile(zipOf({ ...others, "b.csv": member }), [], GBP)), inZip, Object.keys(others).join());
      }
    }
    assert.deepEqual(refusal(() => readBankFile(zipOf({ "b.txt": long }), [], GBP)).details, { reason: "paypalShortLayout", member: "b.txt" });
  });
}

// --- dates and amounts ---
const day = (file: BankFile) => file.transactions.map((t) => t.bookingDate.slice(0, 10));
const order = (file: BankFile) => [file.dateOrder, file.dateOrderFrom];
// The UK file with every day at 12 or below: its dates read both ways.
const openDates = async () => (await fixture("uk-us/paypal-gb.csv")).replace(/^"(\d\d)\//gm, (_, d: string) => `"${String(((+d - 1) % 12) + 1).padStart(2, "0")}/`);

test("a PayPal file says which way round its dates are, and whether the file itself decided it", async () => {
  for (const [name, expected] of [
    ["paypal.csv", ["dmy", "file"]], ["banks/paypal-statement-de.csv", ["dmy", "file"]], // dates with dots
    ["banks/paypal-activity-en.csv", ["mdy", "default"]],
    ...["eur-only", "gbp-three-votes", "tie", "usd-from-gbp", "usd-only"].map((n) => [`currencies/paypal-${n}.csv`, ["mdy", "default"]]),
    ["uk-us/paypal-gb.csv", ["dmy", "file"]], ["uk-us/paypal-gb.2.csv", ["dmy", "file"]], ["uk-us/paypal-us.csv", ["mdy", "file"]],
  ] as [string, string[]][]) {
    const text = await fixture(name);
    for (const options of [GBP, EUR, {}]) {
      const { dateOrder, dateOrderFrom, currencyCheck, tables, ...file } = readBankText(text, [], options);
      assert.deepEqual([dateOrder, dateOrderFrom], expected, name);
      assert.equal(tables?.length, 1, name);
      // Otherwise as without options, but for the currency of rows that name none.
      const plain = readBankText(text);
      assert.deepEqual(file.transactions.map(({ currency: _, currencyEvidence: __, ...t }) => t), plain.transactions.map(({ currency: _, ...t }) => t), name);
      assert.deepEqual(Object.keys(file).sort(), Object.keys(plain).sort(), name);
    }
  }
});

test("dates that read both ways take the person's answer, else the month first; a region's hint decides nothing", async () => {
  const text = await openDates();
  const read = (options: ReaderOptions) => readBankText(text, [], options);
  const dayFirst = read({ ...GBP, answeredDateOrder: "dmy" }), monthFirst = read({ ...GBP, answeredDateOrder: "mdy" });
  assert.deepEqual(order(dayFirst), ["dmy", "answer"]);
  assert.deepEqual(order(monthFirst), ["mdy", "answer"]);
  assert.deepEqual([day(dayFirst)[0], day(monthFirst)[0]], ["2026-09-08", "2026-08-09"]);
  for (const hints of [undefined, { dateOrder: "dmy" }, { dateOrder: "mdy" }] as const) {
    const open = read({ ...GBP, hints });
    assert.deepEqual(order(open), ["mdy", "default"]);
    assert.deepEqual(open.transactions, monthFirst.transactions);
  }
  assert.deepEqual(dayFirst.transactions.map((t) => t.externalId), monthFirst.transactions.map((t) => t.externalId), "the same ids either way");
});

// The full files against their raw rows, split without the engine. Their month sums are the README's.
type Sums = Record<string, [moneyIn: number, moneyOut: number, rows: number]>;
const FULL: { file: string; home: "GBP" | "USD"; order: "dmy" | "mdy"; months: Sums }[] = [
  { file: "paypal-gb.csv", home: "GBP", order: "dmy",
    months: { "2026-09 GBP": [1399.47, 1372.62, 14], "2026-10 GBP": [56.57, 48.97, 11], "2026-09 USD": [25, 25, 2], "2026-10 USD": [25, 25, 2] } },
  { file: "paypal-gb.2.csv", home: "GBP", order: "dmy",
    months: { "2026-10 GBP": [19.60, 12, 3], "2026-10 USD": [25, 25, 2], "2026-11 GBP": [20.47, 20.47, 6] } },
  { file: "paypal-us.csv", home: "USD", order: "mdy", months: { "2026-09 USD": [1302.97, 1302.97, 12], "2026-10 USD": [22.97, 22.97, 6] } },
];
const cents = (amount: number) => Math.round(amount * 100);
for (const { file, home, order: dateOrder, months } of FULL) {
  test(`${file} reads as PayPal without a question: every row, on its day, with its sign, currency and code`, async () => {
    const text = await fixture(`uk-us/${file}`), [header, ...lines] = cells(text);
    const at = (row: string[], name: string) => row[header.indexOf(name)];
    const raw = lines.map((row) => {
      const [first, second, year] = at(row, "Date").split("/");
      return [dateOrder === "dmy" ? `${year}-${second}-${first}` : `${year}-${first}-${second}`, cents(Number(at(row, "Net").replaceAll(",", ""))), at(row, "Currency"), at(row, "Transaction ID")];
    });
    const input = new Uint8Array(await readFile(new URL(`fixtures/uk-us/${file}`, import.meta.url)));
    for (const options of [{ defaultCurrency: home, hints: { dateOrder, decimalMark: "." } }, { defaultCurrency: home }] as const) {
      const read = readBankFile(input, [], options);
      assert.deepEqual([read.format, read.needsLayout, read.paypalRows, read.skippedBookedCount, ...order(read)], ["paypal", undefined, undefined, undefined, dateOrder, "file"]);
      assert.deepEqual(read.transactions.map((t) => [t.bookingDate.slice(0, 10), cents(Number(t.amount)), t.currency, t.externalId]), raw);
      const sums: Record<string, number[]> = {};
      for (const t of read.transactions) {
        const month = sums[`${t.bookingDate.slice(0, 7)} ${t.currency}`] ??= [0, 0, 0], amount = cents(Number(t.amount));
        month[amount > 0 ? 0 : 1] += Math.abs(amount);
        month[2]++;
      }
      assert.deepEqual(sums, Object.fromEntries(Object.entries(months).map(([month, [inn, out, n]]) => [month, [cents(inn), cents(out), n]])));
      assert.deepEqual(readBankFile(input, [], options), read, "the same again");
      assert.equal(new Set(read.transactions.map((t) => t.externalId)).size, raw.length, "one id each");
      // In Excel and in a ZIP: the same payments (a ZIP gives them by day).
      assert.deepEqual(readBankFile(workbook(text), [], options).transactions, read.transactions);
      assert.deepEqual(readBankFile(zipOf({ "a.csv": text }), [], options).transactions, [...read.transactions].sort((a, b) => (a.bookingDate < b.bookingDate ? -1 : a.bookingDate > b.bookingDate ? 1 : 0)));
    }
  });
}

test("the second UK PayPal file has the rows it shares with the first under the same ids", async () => {
  const [first, second] = await Promise.all(["paypal-gb.csv", "paypal-gb.2.csv"].map(async (file) => readBankText(await fixture(`uk-us/${file}`), [], GBP).transactions));
  const shared = second.filter((t) => t.bookingDate < "2026-11-01");
  assert.equal(shared.length, 5);
  assert.deepEqual(shared, first.slice(-5));
  assert.deepEqual(shared.slice(-2).map((t) => [t.amount, t.bookingDate]), [first.at(-1), first.at(-1)].map((t) => [t!.amount, t!.bookingDate]), "two equal payments on one day stay two");
  assert.ok(second.filter((t) => !shared.includes(t)).every((t) => first.every((other) => other.externalId !== t.externalId)));
});

const EN = "Date,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID,Balance Impact";
const row = (date: string, amount: string, id: string, { type = "Express Checkout Payment", status = "Completed", impact = "Debit", currency = "GBP", net = amount } = {}) =>
  [date, "Quarzmarkt", type, status, currency, amount, "0.00", net, id, impact].map((cell) => `"${cell}"`).join(",");
const activity = (...rows: string[]) => [EN, ...rows].join("\n") + "\n";

test("a PayPal file's own dates win over an answer", async () => {
  for (const answeredDateOrder of ["dmy", "mdy"] as const) {
    const options = { ...GBP, answeredDateOrder };
    assert.deepEqual(order(readBankText(await fixture("uk-us/paypal-gb.csv"), [], options)), ["dmy", "file"]);
    assert.deepEqual(order(readBankText(await fixture("uk-us/paypal-us.csv"), [], options)), ["mdy", "file"]);
    assert.deepEqual(order(readBankText(await fixture("paypal.csv"), [], options)), ["dmy", "file"]);
    // One date decides, also without leading zeros and in a row that is no payment.
    for (const [text, days, decided] of [
      [activity(row("2/3/2026", "-1.00", "QZ1"), row("13/3/2026", "-2.00", "QZ2")), ["2026-03-02", "2026-03-13"], "dmy"],
      [activity(row("2/3/2026", "-1.00", "QZ1"), row("3/13/2026", "-2.00", "QZ2")), ["2026-02-03", "2026-03-13"], "mdy"],
      [activity(row("2/3/2026", "-1.00", "QZ1"), row("13/3/2026", "-2.00", "QZ2", { impact: "Memo" })), ["2026-03-02"], "dmy"],
      [activity(row("2/3/2026", "-1.00", "QZ1"), row("13/3/2026", "-2.00", "")), ["2026-03-02"], "dmy"],
    ] as const) {
      const file = readBankText(text, [], options);
      assert.deepEqual([day(file), order(file)], [[...days], [decided, "file"]]);
    }
    // Year first is neither.
    const iso = readBankText(activity(row("2026-03-02", "-1.00", "QZ1")), [], options);
    assert.deepEqual([day(iso), order(iso)], [["2026-03-02"], [undefined, undefined]]);
  }
});

test("an unreadable PayPal date or amount refuses the file and names its row and column", async () => {
  const good = row("13/03/2026", "-2.00", "QZ1");
  const text = (...rows: string[]) => activity(good, ...rows);
  const german = await fixture("paypal.csv");
  const cases: [name: string, text: string, reason: string, column: string, line: number][] = [
    ["no day of the calendar", text(row("31/11/2026", "-1.00", "QZ2")), "paypalDate", "Date", 2],
    ["text", text(row("yesterday", "-1.00", "QZ2")), "paypalDate", "Date", 2],
    ["no date", text(row("", "-1.00", "QZ2")), "paypalDate", "Date", 2],
    ["both orders", text(row("14/03/2026", "-1.00", "QZ2"), row("03/16/2026", "-1.00", "QZ3")), "paypalDate", "Date", 3],
    ["both orders, the month first above", activity(row("03/02/2026", "-1.00", "QZ1"), row("03/16/2026", "-1.00", "QZ2"), row("16/03/2026", "-1.00", "QZ3")), "paypalDate", "Date", 3],
    ["an amount with a letter", text(row("14/03/2026", "-1.O0", "QZ2")), "paypalAmount", "Net", 2],
    ["no amount", text(row("14/03/2026", "", "QZ2")), "paypalAmount", "Net", 2],
    ["the gross stands in for a blank net", text(row("14/03/2026", "1,2,3", "QZ2", { net: "" })), "paypalAmount", "Gross", 2],
    ["the first of several", text(row("14/03/2026", "n/a", "QZ2"), row("32/03/2026", "-1.00", "QZ3")), "paypalAmount", "Net", 2],
    ["blank lines count", text("", ",,,,,,,,,", row("14/03/2026", "n/a", "QZ2")), "paypalAmount", "Net", 4],
    ["lines above the header count", `Activity\n\n${text(row("14/03/2026", "n/a", "QZ2"))}`, "paypalAmount", "Net", 4],
    ["German columns, a date", german.replace("04.02.2026", "31.02.2026"), "paypalDate", "Datum", 4],
    ["German columns, an amount", german.replace(/"3,50","3,50"/, '"3,50","3,5O"'), "paypalAmount", "Netto", 4],
  ];
  for (const [name, broken, reason, column, line] of cases) {
    for (const options of [GBP, EUR, { ...GBP, answeredDateOrder: "dmy" }, { ...GBP, answeredDateOrder: "mdy" }] as const) {
      const details = { reason, column, row: line };
      assert.deepEqual(refusal(() => readBankText(broken, [], options)), { code: "unknown", details }, name);
      assert.deepEqual(refusal(() => readBankFile(zipOf({ "paypal.csv": broken }), [], options)), { code: "unknown", details: { ...details, member: "paypal.csv" } }, name);
    }
    assert.deepEqual(refusal(() => readBankText(broken)), { code: "unknown", details: undefined }, `${name}, without options`);
  }
  // An answer doesn't make a date of the other order readable.
  assert.deepEqual(refusal(() => readBankText(activity(row("02/03/2026", "-1.00", "QZ1"), row("30/02/2026", "-1.00", "QZ2")), [], { answeredDateOrder: "mdy" })).details,
    { reason: "paypalDate", column: "Date", row: 2 });
  assert.deepEqual(refusal(() => readBankFile(workbook(text(row("14/03/2026", "n/a", "QZ2"))), [], GBP)).details, { reason: "paypalAmount", column: "Net", row: 2 });
});

test("a blank line below PayPal's header is read past with reader options, and refuses the file without them", () => {
  const head = "Date,Name,Type,Status,Currency,Net,Transaction ID", payment = "15/02/2026,Quarzmarkt,General Payment,Completed,GBP,-4.50,QZ1";
  const below = `${head}\n\n${payment}\n`, between = `${head}\n${payment}\n\n${payment.replace("QZ1", "QZ2")}\n`;
  for (const read of [(text: string, options?: ReaderOptions) => readBankText(text, [], options),
    (text: string, options?: ReaderOptions) => readBankFile(zipOf({ "a.csv": text }), [], options)]) {
    assert.deepEqual(read(below, GBP).transactions.map((t) => [t.externalId, t.amount]), [["QZ1", "-4.50"]]);
    assert.throws(() => read(below), { message: "Required columns are missing from the PayPal CSV file." });
    for (const options of [GBP, undefined]) assert.deepEqual(read(between, options).transactions.map((t) => t.externalId), ["QZ1", "QZ2"]);
  }
});

// --- rows the reader can't place ---
const gb = () => fixture("uk-us/paypal-gb.csv");
// The UK file with one more payment row, made of the fixture's bowl for 16.50.
const withRows = async (...changes: Record<string, string>[]) => {
  const text = await gb(), [header, ...rows] = cells(text);
  const bowl = rows.find((cell) => cell.includes("QZGBKERA00000001P"))!;
  return text.trimEnd() + "\n" + changes.map((change, i) => header.map((name, j) =>
    `"${change[name] ?? (name === "Transaction ID" ? `QZNEW${i}` : bowl[j])}"`).join(",")).join("\n") + "\n";
};

test("the PayPal files with nothing to report say nothing", async () => {
  for (const name of ["paypal.csv", "banks/paypal-activity-en.csv", "banks/paypal-statement-de.csv", "uk-us/paypal-gb.csv", "uk-us/paypal-gb.2.csv", "uk-us/paypal-us.csv",
    ...["eur-only", "gbp-three-votes", "tie", "usd-from-gbp", "usd-only"].map((n) => `currencies/paypal-${n}.csv`)]) {
    assert.equal("paypalRows" in readBankText(await fixture(name), [], GBP), false, name);
  }
});

test("rows without a transaction code, not completed or of an unknown type are reported, and read as before", async () => {
  const none = { withoutId: 0, notCompleted: [], unknownTypes: [] };
  for (const [name, changes, report] of [
    ["no code", [{ "Transaction ID": "" }, { "Transaction ID": "  " }], { ...none, withoutId: 2 }],
    ["pending", [{ Status: "Pending" }], { ...none, notCompleted: [{ status: "Pending", count: 1 }] }],
    // The words German downloads keep for good: the pairs read them as pending (./paypal-pairs.ts), the report as written.
    ["still in progress, in German", [{ Status: "Wird bearbeitet" }, { Status: "In Bearbeitung" }, { Type: "General Withdrawal", Name: "", Status: "Wird bearbeitet" }],
      { ...none, notCompleted: [{ status: "Wird bearbeitet", count: 1 }, { status: "In Bearbeitung", count: 1 }] }],
    ["denied and pending", [{ Status: "Denied" }, { Status: "Pending" }, { Status: " Denied " }], { ...none, notCompleted: [{ status: "Denied", count: 2 }, { status: "Pending", count: 1 }] }],
    ["a blank status", [{ Status: "" }], { ...none, notCompleted: [{ status: "", count: 1 }] }],
    ["completed, spelled otherwise", [{ Status: " COMPLETED " }, { Status: "Abgeschlossen" }], undefined],
    ["an unknown type", [{ Type: "Quarz Transfer" }, { Type: "Quarz Transfer", Net: "1,000.25", "Balance Impact": "Credit" }],
      { ...none, unknownTypes: [{ type: "Quarz Transfer", currency: "GBP", count: 2, total: "983.75" }] }],
    ["the same type in two currencies", [{ Type: "Quarz Transfer" }, { Type: "Quarz Transfer", Currency: "USD" }],
      { ...none, unknownTypes: [{ type: "Quarz Transfer", currency: "GBP", count: 1, total: "-16.50" }, { type: "Quarz Transfer", currency: "USD", count: 1, total: "-16.50" }] }],
    ["a blank type", [{ Type: "" }], { ...none, unknownTypes: [{ type: "", currency: "GBP", count: 1, total: "-16.50" }] }],
    ["pending and unknown", [{ Type: "Quarz Transfer", Status: "Pending" }],
      { ...none, notCompleted: [{ status: "Pending", count: 1 }], unknownTypes: [{ type: "Quarz Transfer", currency: "GBP", count: 1, total: "-16.50" }] }],
    // Rows that moved no money are no payments, whatever else they lack.
    ["memo", [{ "Balance Impact": "Memo", Status: "Pending" }, { "Balance Impact": "Memo", "Transaction ID": "" }, { "Balance Impact": "Memo", Type: "Quarz Transfer" }], undefined],
    ["an authorization", [{ Type: "General Authorization", Status: "Pending" }, { Type: "Reserve Hold", "Transaction ID": "" }], undefined],
    // PayPal's own deposits often stay pending after they are done; neither they nor withdrawals count in a total.
    ["pending deposits and withdrawals", ["Bank Deposit to PP Account ", "Bank Deposit to PP Account (Obselete)", "General Card Deposit", "User Initiated Withdrawal", "General withdrawal: bank account", "General Withdrawal"]
      .map((Type) => ({ Type, Name: "", Status: "Pending" })), undefined],
    ["a deposit without a code", [{ Type: "General Card Deposit", "Transaction ID": "" }], { ...none, withoutId: 1 }],
    ["a pending conversion", [{ Type: "General Currency Conversion", Name: "", Status: "Pending" }], { ...none, notCompleted: [{ status: "Pending", count: 1 }] }],
    // Payments and refunds under PayPal's other names.
    ["known payments", ["Website Payment", "Mobile Payment", "Subscription Payment", "Payment Reversal", "Donation Payment", "eBay auction payment", "express checkout payment", "Rückzahlung"].map((Type) => ({ Type })), undefined],
    ["money that is neither", ["User Initiated Currency Conversion", "Payment Review Hold"].map((Type) => ({ Type, Name: "" })),
      { ...none, unknownTypes: ["User Initiated Currency Conversion", "Payment Review Hold"].map((type) => ({ type, currency: "GBP", count: 1, total: "-16.50" })) }],
  ] as [string, Record<string, string>[], unknown][]) {
    const text = await withRows(...changes);
    for (const options of [GBP, EUR]) {
      const file = readBankText(text, [], options);
      assert.deepEqual(file.paypalRows, report, name);
      assert.deepEqual(file.transactions.map((t) => [t.externalId, t.amount, t.description]), readBankText(text).transactions.map((t) => [t.externalId, t.amount, t.description]), name);
    }
    assert.equal("paypalRows" in readBankText(text), false, "only with reader options");
  }
});

test("the report shows names a screen can show, and leaves out what the file has no column for", () => {
  const read = (text: string, options = GBP) => readBankText(text, [], options);
  const odd = read(activity(row("13/03/2026", "-1.00", "QZ1", { type: "Quarz\tTransfer\u200B", status: "\u200BPend\ning" })));
  assert.deepEqual(odd.paypalRows, { withoutId: 0, notCompleted: [{ status: "Pend ing", count: 1 }], unknownTypes: [{ type: "Quarz Transfer", currency: "GBP", count: 1, total: "-1.00" }] });
  const bare = "Date,Name,Net,Transaction ID\n13/03/2026,Quarzmarkt,-1.00,QZ1\n";
  assert.equal(read(bare).paypalRows, undefined);
  assert.equal(read(bare + ",,,\n\n").paypalRows, undefined, "a blank line is no row");
  assert.equal(read(bare + "14/03/2026,Hofladen,-2.00,\n").paypalRows?.withoutId, 1);
  // A payment that names no currency is in the proposed one, as in the file.
  const open = read(activity(row("13/03/2026", "-1.00", "QZ1", { type: "Quarz Transfer", currency: "" })), { defaultCurrency: "USD" });
  assert.equal(open.paypalRows?.unknownTypes[0].currency, "USD");
  assert.equal(open.transactions[0].currency, "USD");
  // PayPal's statement has its types under "Description".
  const statement = "Date,Description,Currency,Gross,Fee,Net,Balance,Transaction ID,Name\n13/03/2026,Express Checkout Payment,GBP,-1.00,0.00,-1.00,0.00,QZ1,Quarzmarkt\n";
  assert.equal(read(statement).paypalRows, undefined);
  assert.equal(read(statement.replace("Express Checkout Payment", "Quarz Transfer")).paypalRows?.unknownTypes[0].type, "Quarz Transfer");
});

// --- PayPal's English names for rows that German files leave out ---
const HOLD = "Account Hold for Open Authorization", RELEASE = "Reversal of General Account Hold";
const CASE_LIST = CASE_CATEGORIES.map((c) => ({ id: c.id! }));
// A file's income and spending per month, counted on its own in pounds.
function monthTotals(file: BankFile) {
  const rows: CaseRow[] = file.transactions.map((t) => ({ ...t, id: t.externalId, source: "paypal", account: "paypal",
    date: t.bookingDate.slice(0, 10), amount: Number(t.amount), homeAtImport: "GBP" }));
  const sorted = sortPayments(rows, { categories: CASE_LIST });
  const board = buildDashboard(buildDashboardSource({ today: "2026-11-30", homeCurrency: "GBP", categories: CASE_CATEGORIES,
    transactions: rows.map((r, i) => ({ ...r, externalId: r.id, category: CASE_CATEGORIES.find((c) => c.id === sorted[i].categoryId)?.name ?? null })) }));
  return Object.fromEntries(board.months.map(({ key }, i) => [key, [board.overview.income[i], board.overview.expense[i]]]));
}
// The UK file by hand. September: in 80.00 and a refund of 12.00; out 9.99 + 5.99 + 4.49 + 1249.00 + 38.00 and 20.15 for the
// game in dollars. October: refunds of 16.50 and 19.60; out 16.50 + 9.99 + 5.99 + 4.49 and twice 6.00.
const UK_TOTALS = { "2026-09": [92, 1327.62], "2026-10": [36.10, 48.97] };

test("a hold and its release under their English names are left out with reader options, in a file and in a ZIP", async () => {
  const text = await gb(), without = readBankText(text, [], GBP);
  for (const changes of [[{ Type: HOLD }], [{ Type: RELEASE, Gross: "16.50", Net: "16.50" }], [{ Type: HOLD }, { Type: RELEASE, Gross: "16.50", Net: "16.50" }],
    // Nor are they reported or asked about, whatever else they lack.
    [{ Type: HOLD, Status: "Pending" }, { Type: RELEASE, "Transaction ID": "" }, { Type: HOLD, Net: "n/a" }]] as Record<string, string>[][]) {
    const held = await withRows(...changes);
    for (const options of [GBP, EUR, {}]) {
      assert.deepEqual(readBankText(held, [], options), readBankText(text, [], options));
      assert.deepEqual(zipFile({ "a.csv": held }, options), zipFile({ "a.csv": text }, options));
      const second = await fixture("uk-us/paypal-gb.2.csv");
      assert.deepEqual(bothOrders(held, second, options).map((read) => read()), bothOrders(text, second, options).map((read) => read()));
    }
  }
  const pair = await withRows({ Type: HOLD }, { Type: RELEASE, Gross: "16.50", Net: "16.50" });
  assert.deepEqual(monthTotals(without), UK_TOTALS);
  assert.deepEqual(monthTotals(readBankText(pair, [], GBP)), UK_TOTALS);
  // Without reader options both are read, and each adds 16.50 to one side of October.
  const plain = readBankText(pair);
  assert.deepEqual(plain.transactions.slice(-2).map((t) => [t.externalId, t.amount]), [["QZNEW0", "-16.50"], ["QZNEW1", "16.50"]]);
  assert.deepEqual(monthTotals(plain), { ...UK_TOTALS, "2026-10": [52.60, 65.47] });
  // Only these names; a longer one is a payment as before.
  assert.equal(readBankText(await withRows({ Type: `${HOLD} Fee` }), [], GBP).transactions.length, without.transactions.length + 1);
});

test("every English hold that PayPal publishes is left out together with its release", async () => {
  const text = await gb(), without = readBankText(text, [], GBP);
  for (const type of ["General Account Hold", HOLD, "Account Hold for ACH Deposit", "Hold on Available Balance", "Temporary Hold on Available Balance", "General account hold"]) {
    const held = await withRows({ Type: type }, { Type: RELEASE, Gross: "16.50", Net: "16.50" });
    for (const read of [readBankText(held, [], GBP), zipFile({ "a.csv": held })]) {
      assert.deepEqual(read.transactions, without.transactions, type);
      assert.equal(read.paypalRows, undefined, type);
      assert.deepEqual(monthTotals(read), UK_TOTALS, type);
    }
    assert.deepEqual(readBankText(held).transactions.slice(-2).map((t) => t.amount), ["-16.50", "16.50"], `${type} without reader options`);
  }
  // Both halves of a German general hold are temporary, so neither counts or appears in the report.
  const german = readBankText(await withRows({ Type: "Allgemeine Einbehaltung" }, { Type: "Rückbuchung allgemeiner Einbehaltung", Net: "16.50" }), [], GBP);
  assert.deepEqual(german.transactions, without.transactions);
  assert.equal(german.paypalRows, undefined);
});

test("only PayPal's payments settle its number format, and one that stays open is refused", () => {
  type Row = [type: string, net: string, change?: { impact?: string; id?: string; currency?: string }];
  const file = (german: boolean, rows: Row[]) => [
    german ? ["Datum", "Name", "Typ", "Status", "Währung", "Netto", "Transaktionscode", "Auswirkung auf Guthaben"]
      : ["Date", "Name", "Type", "Status", "Currency", "Net", "Transaction ID", "Balance Impact"],
    ...rows.map(([type, net, { impact = "Debit", id, currency = "GBP" } = {}], i) => [german ? "14.03.2026" : "14/03/2026", "Kiesel", type, "Completed", currency, net, id ?? `QZ${i}`, impact]),
  ].map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n");
  const pay = (net: string, currency?: string): Row => ["General Payment", net, { currency }];
  const kwd = pay("-1,234", "KWD"), held = "Einbehaltung für offene Autorisierung";
  // With reader options the first payment's amount, or the row that is refused; without them the first payment's amount.
  for (const [name, german, rows, expected, without] of [
    // No left-out row has a say.
    ...([["General Account Hold", "-2,50"], [HOLD, "-2,50"], [RELEASE, "2,50"]] as Row[]).flatMap((row) => [
      [row[0], false, [pay("-1,234"), row], "-1234.00", "-1.234"], [`${row[0]}, dinars`, false, [kwd, row], 1, "-1.234"]] as const),
    ...([["General Payment", "-2,50", { impact: "Memo" }], ["General Authorization", "-2,50"], ["General Payment", "-2,50", { id: "" }]] as Row[]).flatMap((row) => [
      [row[0], false, [pay("-1,234"), row], "-1234.00", "-1234.00"], [`${row[0]}, dinars`, false, [kwd, row], 1, "-1234.00"]] as const),
    ["a German hold in a file with decimal points", true, [pay("-1.234"), [held, "-2.50"]], "-1234.00", "-1234.00"],
    ["a memo of zero", true, [pay("-1.234", "EUR"), ["General Payment", "0.00", { impact: "Memo" }]], "-1234.00", "-1234.00"],
    // One group is thousands, whatever the headings' language.
    ["a comma under English headings", false, [pay("-1,234")], "-1234.00", "-1234.00"],
    ["a point under English headings", false, [pay("-1.234")], "-1234.00", "-1.234"],
    ["a comma under German headings", true, [pay("-1,234")], "-1234.00", "-1.234"],
    ["yen", false, [pay("-1,234", "JPY")], "-1234.00", "-1234.00"],
    ["whole amounts beside a zero with a point", true, [pay("-40"), pay("0.00")], "-40.00", "-40.00"],
    // Three decimals, or a currency that can't be read: open unless a payment proves the format.
    ["a blank currency", false, [pay("-1,234", "")], 1, "-1234.00"],
    ["an unreadable currency", false, [pay("-40"), pay("-1,234", "N/A")], 2, "-40.00"],
    ["dinars beside a group in pounds", false, [pay("-2,100"), kwd], 2, "-2100.00"],
    ["payments with decimal commas", false, [kwd, pay("-4,50", "KWD"), ["General Authorization", "-2.50"]], "-1.234", "-1.234"],
    ["payments with decimal points", false, [kwd, pay("-4.50", "KWD"), ["General Authorization", "-2,50"]], "-1234.00", "-1234.00"],
    ["a zero before the mark", false, [kwd, pay("-0,500")], "-1.234", "-1234.00"],
    // Payments that contradict each other.
    ["euros against yen", false, [pay("-12,50", "EUR"), pay("-1,234", "JPY")], 2, "-12.50"],
    ["a comma against a point", false, [pay("-1,234"), pay("-40"), pay("-12,50")], 3, "-1.234"],
    ["groups both ways", false, [pay("-1,234"), pay("-1.234")], 2, "-1234.00"],
  ] as [string, boolean, Row[], string | number, string][]) {
    const text = file(german, rows);
    for (const run of [(options?: typeof GBP) => readBankText(text, [], options), (options?: typeof GBP) => readBankFile(zipOf({ "a.csv": text }), [], options),
      (options?: typeof GBP) => readBankFile(workbook(text), [], options)]) {
      for (const options of [GBP, EUR]) {
        if (typeof expected === "string") assert.equal(run(options).transactions[0].amount, expected, name);
        else assert.throws(() => run(options), ({ details }: BankFileError) => details?.reason === "paypalAmount" && details.column === (german ? "Netto" : "Net")
          && details.row === expected, name);
      }
      assert.equal(run().transactions[0].amount, without, `${name}, without reader options`);
    }
  }
});

test("a number typed into an Excel cell of PayPal's file keeps its value or refuses the file", () => {
  const file = (german: boolean, ...payments: [net: ExcelCell, currency: string][]) => new Uint8Array(bankWorkbook([
    german ? ["Datum", "Name", "Typ", "Status", "Währung", "Netto", "Transaktionscode", "Auswirkung auf Guthaben"]
      : ["Date", "Name", "Type", "Status", "Currency", "Net", "Transaction ID", "Balance Impact"],
    ...payments.map(([net, currency], i): ExcelCell[] => [german ? "14.03.2026" : "14/03/2026", "Kiesel", "General Payment", "Completed", currency, net, `QZ${i}`, "Debit"])]));
  const typed: ExcelCell = { type: "number", value: "-1.234" };
  for (const german of [false, true]) for (const currency of ["GBP", "KWD", "JPY"]) {
    assert.deepEqual(readBankFile(file(german, [typed, currency]), [], GBP).transactions.map((t) => t.amount), ["-1.234"]);
    assert.deepEqual(readBankFile(file(german, [typed, currency], ["-12.50", "GBP"]), [], GBP).transactions.map((t) => t.amount), ["-1.234", "-12.50"]);
    assert.deepEqual(refusal(() => readBankFile(file(german, [typed, currency], ["-12,50", "GBP"]), [], GBP)),
      { code: "unknown", details: { reason: "paypalAmount", column: german ? "Netto" : "Net", row: 2 } });
  }
});

test("a general withdrawal moves money to the bank: read and unreported, in no total, also under Description", async () => {
  const withdrawal = await withRows({ Type: "General Withdrawal", Name: "", Status: "Pending" });
  for (const file of [readBankText(withdrawal, [], GBP), zipFile({ "a.csv": withdrawal }), zipFile({ "a.csv": withdrawal, "b.csv": await fixture("uk-us/paypal-us.csv") })]) {
    const row = file.transactions.find((t) => t.externalId === "QZNEW0")!;
    assert.deepEqual([row.amount, row.description, file.paypalRows], ["-16.50", "General Withdrawal", undefined]);
    assert.deepEqual(monthTotals({ ...file, transactions: file.transactions.filter((t) => !t.externalId.startsWith("QZUS")) }), UK_TOTALS);
  }
  const statement = readBankText(["Date,Description,Currency,Gross,Fee,Net,Balance,Transaction ID,Name",
    "13/03/2026,Express Checkout Payment,GBP,-1.00,0.00,-1.00,49.00,QZ1,Quarzmarkt", "14/03/2026,General Withdrawal,GBP,-20.00,0.00,-20.00,29.00,QZ2,"].join("\n"), [], GBP);
  assert.equal(statement.paypalRows, undefined);
  assert.deepEqual(monthTotals(statement), { "2026-03": [0, 1] });
});

// --- PayPal in a ZIP ---
const zipFile = (members: Record<string, string>, options: ReaderOptions = GBP) => readBankFile(zipOf(members), [], options);
// The same two files, each once the first by name and in the archive.
const bothOrders = (one: string, other: string, options?: ReaderOptions) =>
  [{ "a.txt": one, "b.txt": other }, { "a.txt": other, "b.txt": one }, { "b.txt": one, "a.txt": other }].map((members) => () => zipFile(members, options));

test("a ZIP with a PayPal file beside a bank file is refused, whatever the order and the bank's format", async () => {
  for (const bank of ["banks/mt940.sta", "camt.xml", "banks/camt053-v08.xml", "banks/dkb.csv", "vrbank.csv", "uk-us/monzo.csv", "uk-us/chase.csv"]) {
    for (const paypal of [await gb(), await fixture("banks/paypal-activity-en.csv"), await fixture("paypal.csv")]) {
      for (const read of [...bothOrders(await fixture(bank), paypal), ...bothOrders(await fixture(bank), paypal, EUR)]) {
        assert.deepEqual(refusal(read), { code: "zipAccounts", details: { reason: "mixedArchive" } }, bank);
      }
    }
    const members = { "a.txt": await gb(), "b.txt": await fixture(bank) };
    assert.deepEqual(readingsOfUnknownFile(zipOf(members), [], GBP), []);
  }
  // Two PayPal files, one of them damaged: that is what the refusal says.
  const damaged = (await fixture("uk-us/paypal-gb.2.csv")).trimEnd().slice(0, -1);
  for (const read of bothOrders(await gb(), damaged)) assert.deepEqual(refusal(read), { code: "unknown", details: undefined });
});

test("a ZIP with a PayPal file whose dates read both ways is refused and names it", async () => {
  const english = await fixture("banks/paypal-activity-en.csv"), open = await openDates(), decided = await gb();
  const details = (member: string) => ({ code: "zipLayout", details: { reason: "paypalDateInArchive", member } });
  for (const text of [english, open]) for (const options of [GBP, EUR, { ...GBP, hints: { dateOrder: "dmy" } }] as const) {
    assert.deepEqual(refusal(() => zipFile({ "activity.csv": text }, options)), details("activity.csv"));
    assert.deepEqual(refusal(() => zipFile({ "a.csv": decided, "b.csv": text }, options)), details("b.csv"));
    assert.deepEqual(refusal(() => zipFile({ "a.csv": text, "b.csv": decided }, options)), details("a.csv"));
  }
  const answered = zipFile({ "activity.csv": open }, { ...GBP, answeredDateOrder: "dmy" });
  assert.deepEqual([order(answered), day(answered)[0]], [["dmy", "answer"], "2026-09-02"]);
});

test("a ZIP with only PayPal files whose dates decide reads each payment once", async () => {
  const first = await gb(), second = await fixture("uk-us/paypal-gb.2.csv");
  const alone = [first, second].map((text) => readBankText(text, [], GBP).transactions);
  const ids = alone.map((payments) => payments.map((t) => t.externalId));
  const union = new Map(alone.flat().map((t) => [t.externalId, t]));
  assert.ok(union.size < ids[0].length + ids[1].length, "the files overlap");
  for (const read of bothOrders(first, second)) {
    const file = read();
    assert.equal(file.format, "paypal");
    assert.deepEqual(file.bank, { id: "paypal", name: "PayPal" });
    assert.deepEqual(file.account, { name: "PayPal", currency: "GBP" });
    assert.deepEqual(order(file), ["dmy", "file"]);
    assert.equal("paypalRows" in file, false);
    assert.deepEqual(file.transactions.map((t) => t.externalId).sort(), [...union.keys()].sort());
    for (const t of file.transactions) assert.deepEqual(t, union.get(t.externalId));
    assert.deepEqual(day(file), [...day(file)].sort());
  }
  // A single file reads as on its own, by day.
  const single = zipFile({ "a.csv": first });
  assert.deepEqual(single.transactions.map((t) => t.externalId).sort(), [...ids[0]].sort());
  // Files in different orders: each reads in its own, and the ZIP has no order of its own.
  for (const read of bothOrders(first, await fixture("uk-us/paypal-us.csv"))) {
    const file = read();
    assert.deepEqual(order(file), [undefined, "file"]);
    assert.equal(file.transactions.find((t) => t.externalId === "QZUSZELV00000001P")?.bookingDate.slice(0, 10), "2026-09-12");
    assert.equal(file.transactions.find((t) => t.externalId === "QZGBZELV00000001P")?.bookingDate.slice(0, 10), "2026-09-14");
  }
  // The same transaction code with another amount is no overlap.
  for (const read of bothOrders(first, activity(row("14/09/2026", "-39.00", "QZGBZELV00000001P")))) {
    assert.deepEqual([refusal(read).code, (refusal(read).details as { reason: string }).reason], ["unknown", "duplicateBooking"]);
  }
});

test("a ZIP adds up what its PayPal files can't place, a row in two of them once", () => {
  const pending = row("14/03/2026", "-2.00", "QZ2", { status: "Pending" }), unknown = row("15/03/2026", "-3.00", "QZ3", { type: "Quarz Transfer" });
  const without = row("16/03/2026", "-4.00", ""), otherWithout = row("17/03/2026", "-5.00", "");
  const good = row("13/03/2026", "-1.00", "QZ1");
  const report = (one: string[], other: string[]) => {
    const [a, b, c] = bothOrders(activity(good, ...one), activity(good, ...other)).map((read) => read().paypalRows);
    assert.deepEqual(a, c);
    assert.deepEqual([a?.withoutId, a?.notCompleted.map(({ count }) => count), a?.unknownTypes], [b?.withoutId, b?.notCompleted.map(({ count }) => count), b?.unknownTypes]);
    return a;
  };
  const type = (count: number, total: string) => [{ type: "Quarz Transfer", currency: "GBP", count, total }];
  assert.equal(report([], []), undefined);
  const all = { withoutId: 1, notCompleted: [{ status: "Pending", count: 1 }], unknownTypes: type(1, "-3.00") };
  assert.deepEqual(report([pending, unknown, without], []), all);
  assert.deepEqual(report([pending, unknown, without], [pending, unknown, without]), all, "the same rows");
  assert.deepEqual(report([pending, unknown, without], [row("18/03/2026", "-6.00", "QZ4", { type: "Quarz Transfer" }), otherWithout, row("19/03/2026", "-7.00", "QZ5", { status: "Pending" })]),
    { withoutId: 2, notCompleted: [{ status: "Pending", count: 2 }], unknownTypes: type(2, "-9.00") });
  // Two equal rows of one file are two rows; the other file's copy of them adds none.
  assert.equal(report([without, without], [without])?.withoutId, 2);
  assert.equal(report([without, without], [without, otherWithout])?.withoutId, 3);
  // A payment that one file has as completed and the other as pending is reported.
  assert.deepEqual(report([pending], [row("14/03/2026", "-2.00", "QZ2")])?.notCompleted, [{ status: "Pending", count: 1 }]);
});

// --- several tables in one Excel file ---
const payments = (text: string, n: number) => [["Date", "Description", "Amount (GBP)"], ...Array.from({ length: 3 }, (_, i) => [`2026-1${n}-1${i}`, `${text} ${i}`, `-${i + 1}.50`])];
const notes = [["About this file"], ["Made", "13/11/2026"], ["Rows", "3"]];
const severalSheets = { code: "xlsx", details: { reason: "severalSheets" } };

test("an Excel file with several payment tables is refused with reader options", async () => {
  const one = payments("Quarzmarkt", 0), other = payments("Hofladen", 1);
  const paypal = cells(await gb()), short = cells(await fixture("uk-us/paypal-gb-short.csv")), known = splitCsv(await fixture("banks/n26.csv"), ",");
  for (const sheets of [[one, other], [other, one], [one, one], [notes, one, notes, other], [one, paypal], [paypal, one], [one, short], [short, one], [known, one], [one, known]]) {
    const book = sheetsWorkbook(...sheets);
    for (const options of [GBP, EUR, {}]) {
      assert.deepEqual(refusal(() => readBankFile(book, [], options)), severalSheets);
      assert.deepEqual(readingsOfUnknownFile(book, [], options), []);
    }
    const saved = readBankFile(sheetsWorkbook(one), [], GBP).needsLayout!.layout!;
    assert.deepEqual(refusal(() => readBankFile(book, [saved], GBP)), severalSheets, "a saved layout doesn't choose a sheet");
    // Without options the first table is read.
    assert.deepEqual(readBankFile(book), readBankFile(sheetsWorkbook(sheets.find((sheet) => sheet !== notes)!)));
  }
  // A layout without a header fits a sheet only when no sheet has a table of its own.
  const headerless = (rows: string[][]) => rows.slice(1).map((r) => [r[0], r[1], "x", r[2]]);
  const layout: CsvLayout = { version: 1, separator: ";", header: [], columnCount: 4, dateFormat: "YYYY-MM-DD", numberFormat: "en", columns: { date: 0, text: [1], amount: 3 } };
  assert.deepEqual(refusal(() => readBankFile(sheetsWorkbook(headerless(one), headerless(other)), [layout], GBP)), severalSheets);
});

test("an Excel file with one payment table gives the same table to the preview, the readings and the import", () => {
  const one = payments("Quarzmarkt", 0), alone = sheetsWorkbook(one);
  // Neither a cover sheet nor a sheet that can't be read (here with a formula) after the payments is a second table.
  for (const book of [alone, sheetsWorkbook(notes, one), sheetsWorkbook(one, notes), sheetsWorkbook([one[0]], one), sheetsWorkbook(one, "formula")]) {
    const asked = readBankFile(book, [], GBP).needsLayout!;
    const readings = readingsOfUnknownFile(book, [], GBP);
    assert.deepEqual(readings[0].layout, asked.layout);
    assert.deepEqual(readings[0].preview, asked.preview);
    assert.deepEqual(readings, readingsOfUnknownFile(alone, [], GBP));
    const read = readBankFile(book, [readings[0].layout], GBP);
    assert.deepEqual(read.transactions, readings[0].preview);
    assert.deepEqual(read.transactions.map((t) => t.amount), ["-1.50", "-2.50", "-3.50"]);
  }
  assert.deepEqual(refusal(() => readBankFile(sheetsWorkbook("formula", one), [], GBP)), { code: "xlsx", details: undefined }, "before them it may hide payments");
});

test("a sheet part that a workbook lists many times is read once", () => {
  const one = payments("Quarzmarkt", 0), alone = sheetsWorkbook(one);
  const text = workbookRows(Array.from({ length: 60 }, () => Array<string>(4).fill("Quarznotiz ohne Tabelle ".repeat(20))));
  const listed = listedWorkbook([text], Array<number>(2000).fill(1));
  assert.ok(listed.length < 20_000);
  for (const options of [GBP, undefined]) {
    assert.deepEqual(readBankFile(listedWorkbook([workbookRows(one)], [1, 1, 1]), [], options), readBankFile(alone, [], options), "payments listed three times");
    const start = Date.now();
    assert.equal(refusal(() => readBankFile(listed, [], options)).code, "zip");
    // Read 2,000 times it takes most of a minute; once, a few milliseconds.
    assert.ok(Date.now() - start < 10_000, `${Date.now() - start} ms`);
  }
});

// Rows with a cell in this column: in IV they are 256 cells wide, in XFD, Excel's last, 16,384. `beside`: with cells in A and B
// too, so that a row could hold a payment.
const farSheet = (column: string, rows: number, beside = false) => `<worksheet><sheetData>${Array.from({ length: rows }, (_, i) =>
  `<row r="${i + 1}">${beside ? `<c r="A${i + 1}"><v>1</v></c><c r="B${i + 1}"><v>2</v></c>` : ""}<c r="${column}${i + 1}"><v>3</v></c></row>`).join("")}</sheetData></worksheet>`;
const sheetOf = (row: string, rows: number) => `<worksheet><sheetData>${`<row>${row}</row>`.repeat(rows)}</sheetData></worksheet>`;
const many = (sheet: string, n: number) => Array<string>(n).fill(sheet);
const longText = "Quarznotiz ".repeat(91); // the workbook's one shared string
const book = (...sheets: string[]) => listedWorkbook(sheets, sheets.map((_, i) => i + 1), longText);
const tooLarge = { code: "xlsx", details: undefined };
// Generous, as other work may share the machine: without the limits these files take minutes.
const within = <T>(seconds: number, run: () => T): T => {
  const start = Date.now(), result = run();
  assert.ok(Date.now() - start < seconds * 1000, `${Date.now() - start} ms`);
  return result;
};

test("sheets that can't hold a payment cost a workbook nothing, whatever their size", async () => {
  const paypal = workbookRows(cells(await gb())), bank = workbookRows(payments("Quarzmarkt", 0));
  const saved = [readBankFile(book(bank), [], GBP).needsLayout!.layout!];
  const text = '<c t="s"><v>0</v></c>', empty = '<c t="inlineStr"><is><t> </t></is></c>';
  for (const [name, sheets] of [
    ["one cell a row", many(farSheet("IV", 1954), 10)], ["one cell a row, beyond a sheet's own limit", [farSheet("IV", 3907), farSheet("XFD", 5000)]],
    ["one cell in the last column", many(farSheet("XFD", 1), 900)], ["60 rows to the last column", many(farSheet("XFD", 60), 300)],
    ["one long text a row", many(sheetOf(text, 1000), 27)], ["a text beside empty cells", many(sheetOf(`<c/>${text}${empty}`, 1000), 5)],
  ] as const) {
    for (const options of [GBP, undefined]) for (const [order, layouts] of [[[...sheets, paypal], []], [[bank, ...sheets], saved]] as const) {
      const alone = readBankFile(book(layouts.length ? bank : paypal), layouts, options);
      assert.ok(alone.transactions.length);
      assert.deepEqual(within(20, () => readBankFile(book(...order), layouts, options)), alone, name);
    }
  }
  // Cells that are only formatted: 1,000,200 on two sheets.
  const blank = sheetOf("<c/>".repeat(100), 5001);
  assert.ok(within(20, () => readBankFile(book(blank, blank, bank), saved, GBP)).transactions.length);
});

test("a sheet that could hold payments has a limit of its own, counted before its table is built", () => {
  const bank = workbookRows(payments("Quarzmarkt", 0)), long = '<c t="s"><v>0</v></c>'.repeat(2);
  const fits = farSheet("IV", 3906, true), wide = farSheet("IV", 3907, true); // 999,936 and 1,000,192 cells
  assert.ok(readBankFile(book(fits, bank), [], GBP).needsLayout?.layout);
  assert.ok(book(sheetOf(long, 13_200)).length < 10_000);
  for (const sheet of [wide, farSheet("XFD", 5000, true), sheetOf(long, 13_200)]) { // the last one with 26 million characters
    for (const options of [GBP, undefined]) assert.deepEqual(within(20, () => refusal(() => readBankFile(book(sheet, bank), [], options))), tooLarge);
    // After the payments it may hold more of them. Without reader options the first table ends the search.
    assert.deepEqual(refusal(() => readBankFile(book(bank, sheet), [], GBP)), tooLarge);
    assert.ok(readBankFile(book(bank, sheet)).needsLayout?.layout);
  }
});

test("the sheets of a workbook share one budget for the cells they write, and for the tables built from them", () => {
  const bank = workbookRows(payments("Quarzmarkt", 0)), long = '<c t="s"><v>0</v></c>'.repeat(2);
  for (const [sheet, fits, over] of [[farSheet("IV", 3906, true), 3, 20], [sheetOf(long, 1000), 12, 300]] as const) { // 999,936 cells, 2 million characters
    assert.ok(within(20, () => readBankFile(book(...many(sheet, fits), bank), [], GBP)).needsLayout?.layout);
    // Without reader options too, where only the sheets before the payments count.
    assert.deepEqual(within(20, () => refusal(() => readBankFile(book(...many(sheet, over), bank)))), tooLarge);
    assert.deepEqual(refusal(() => readBankFile(book(bank, ...many(sheet, fits + 2)), [], GBP)), tooLarge);
    assert.ok(readBankFile(book(bank, ...many(sheet, over))).needsLayout?.layout);
  }
  // 300 sheets of 60 rows up to the last column, in a file of 240 kB.
  assert.deepEqual(within(20, () => refusal(() => readBankFile(book(...many(farSheet("XFD", 60, true), 300), bank), [], GBP))), tooLarge);
  // Empty cells count as written, on any sheet: a million on each of three.
  assert.deepEqual(within(60, () => refusal(() => readBankFile(book(...many(sheetOf("<c/>".repeat(1000), 1000), 3), bank), [], GBP))), tooLarge);
});

test("statement descriptions identify holds only when the file has no type heading", () => {
  for (const heading of ["Beschreibung", "Description"]) {
    const file = [
      "Date," + heading + ",Currency,Gross,Fee,Net,Balance,Transaction ID,Name",
      "13/03/2028,Allgemeine Einbehaltung,EUR,-20.00,0.00,-20.00,0.00,QH,Quarz",
      "13/03/2028,Rückbuchung allgemeiner Einbehaltung,EUR,20.00,0.00,20.00,0.00,QR,Quarz",
      "13/03/2028,PayPal Express-Zahlung,USD,-20.00,0.00,-20.00,0.00,QP,Quarz",
      "13/03/2028,Rückzahlung,USD,20.00,0.00,20.00,0.00,QF,Quarz",
      "13/03/2028,Allgemeine Währungsumrechnung,USD,20.00,0.00,20.00,0.00,QC,",
      "13/03/2028,Allgemeine Währungsumrechnung,EUR,-18.00,0.00,-18.00,0.00,QD,",
    ];
    for (const options of [undefined, EUR]) {
      const rows = readBankText(file.join("\n"), [], options).transactions;
      assert.deepEqual(rows.map((p) => p.externalId), ["QP", "QF", "QC", "QD"]);
      const unnamed = heading === "Beschreibung" ? "Allgemeine Währungsumrechnung" : "PayPal";
      assert.deepEqual(rows.map((p) => p.description), ["Quarz", "Quarz", unnamed, unnamed]);
      for (const type of ["Type", "Typ"]) {
        const notes = file.map((line, i) => line + "," + (i ? "" : type)).join("\n").replace("Allgemeine Einbehaltung", "Reserve Hold");
        assert.equal(readBankText(notes, [], options).transactions.length, 6);
      }
    }
  }
});

test("a missing trailing type cell still leaves the type heading visible to the PayPal parser", () => {
  for (const type of ["Type", "Typ"]) {
    const short = [
      "Date,Description,Currency,Gross,Fee,Net,Balance,Transaction ID,Name," + type,
      "13/03/2028,Reserve Hold,EUR,-20.00,0.00,-20.00,0.00,QH,Quarz",
      "13/03/2028,Reserve Release,EUR,20.00,0.00,20.00,0.00,QR,Quarz,",
    ].join("\n");
    // The public reader checks the width first. The underlying parser accepts the short row.
    assert.throws(() => readBankText(short, [], EUR), { code: "unknown", message: /missing columns/ });
    for (const options of [undefined, {}]) {
      assert.deepEqual(readPaypalRows(short, options).file.transactions.map((p) => p.externalId), ["QH", "QR"]);
    }
  }
});
