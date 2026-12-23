// The number format of a bank file's amounts and the work a workbook may cause, checked only through the public reader:
// made-up files as banks, PayPal, Excel and Numbers write them, and what must come out of them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "csv-parse/sync";
import { bankWorkbook, type ExcelCell } from "../../eval/files/make-containers.js";
import {
  decodeBankFile, readBankFile, readingsOfUnknownFile,
  type BankFile, type CsvLayout, type ReaderOptions, type RefusalDetails,
} from "./index.js";
import { listedWorkbook, sheetsWorkbook, workbookRows } from "./testing/archive-cases.js";
import { zipOf } from "./testing/currency-cases.js";

type Format = CsvLayout["numberFormat"];
type Rows = string[][];
type Packed = readonly [name: string, file: Uint8Array];

const EUR: ReaderOptions = { defaultCurrency: "EUR" };
const GBP: ReaderOptions = { defaultCurrency: "GBP" };
const USD: ReaderOptions = { defaultCurrency: "USD" };
const THREE_DECIMALS = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"];

// --- files ---
const csvText = (rows: Rows, separator = ";") => rows.map((row) => row.map((cell) =>
  cell.includes(separator) || /["\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell).join(separator)).join("\r\n") + "\r\n";
const csvFile = (rows: Rows, separator?: string) => new TextEncoder().encode(csvText(rows, separator));
/** The same table as a CSV, in a ZIP and as an Excel file whose cells are all text. */
const packings = (rows: Rows, separator?: string): Packed[] => [
  ["CSV", csvFile(rows, separator)], ["ZIP", zipOf({ "export.csv": csvText(rows, separator) })], ["Excel", sheetsWorkbook(rows)],
];
const day = (i: number) => new Date(Date.UTC(2027, 0, 4 + i)).toISOString().slice(0, 10);
const shops = ["Quarzmarkt", "Hofladen Birke", "Tavrix Radio", "Fernlatch Florist", "Mothwillow Books"];
const shop = (i: number) => shops[i % shops.length];
/** One payment per entry: its amount in euros, or its amount and currency. */
const payments = (...entries: (string | readonly [amount: string, currency: string])[]): Rows => {
  const withCurrency = entries.some((entry) => typeof entry !== "string");
  return [["Date", "Description", ...(withCurrency ? ["Amount", "Currency"] : ["Amount (EUR)"])],
    ...entries.map((entry, i) => [day(i), shop(i), ...(typeof entry === "string" ? [entry] : entry)])];
};
/** The table with further columns at its end, each a heading and its cells. */
const beside = (rows: Rows, ...columns: (readonly [heading: string, ...cells: string[]])[]): Rows =>
  rows.map((row, i) => [...row, ...columns.map((column) => column[i] ?? "")]);

// --- expectations ---
const numbers = (file: Pick<BankFile, "transactions">) => file.transactions.map((t) => Number(t.amount));
const copy = (layout: CsvLayout): CsvLayout => JSON.parse(JSON.stringify(layout));

function refused(read: () => BankFile, code: string, reason: RefusalDetails["reason"] | undefined, label: string) {
  let file: BankFile;
  try { file = read(); }
  catch (error) {
    const { name, code: actual, details } = error as Error & { code?: string; details?: RefusalDetails };
    assert.deepEqual([name, actual, details?.reason], ["BankFileError", code, reason], label);
    return;
  }
  assert.fail(`${label}: read as ${numbers(file).slice(0, 5).join(" ")}, and was to be refused`);
}

/**
 * The file asks for its number format, and each reading reads the whole file once it is confirmed. The readings come in this
 * order, except with a saved layout, where both only have to be there.
 */
function asks(file: Uint8Array, options: ReaderOptions, expected: readonly (readonly [Format, readonly number[]])[], label: string,
  { saved = [], first }: { saved?: CsvLayout[]; first?: string } = {}) {
  const read = readBankFile(file, saved, options);
  assert.ok(read.needsLayout?.unsure.includes("numberFormat"), `${label}: asks for the number format; read ${numbers(read).slice(0, 5).join(" ")}`);
  assert.deepEqual(read.transactions, [], `${label}: nothing is imported before the answer`);
  const readings = readingsOfUnknownFile(file, saved, options);
  const offered = saved.length ? expected.map(([format]) => readings.find(({ layout }) => layout.numberFormat === format))
    : [readings[0], readings.find(({ reason }) => reason === "numberFormat")];
  assert.deepEqual(offered.map((reading) => reading?.layout.numberFormat), expected.map(([format]) => format), `${label}: both readings are on offer`);
  offered.forEach((reading, i) => {
    const confirmed = readBankFile(file, [copy(reading!.layout)], options);
    assert.equal(confirmed.needsLayout, undefined, `${label}: an answered format is not asked again`);
    assert.deepEqual(numbers(confirmed), expected[i][1], `${label}: read as ${expected[i][0]}`);
    if (first === undefined) return;
    const shown = reading!.preview[0];
    assert.equal(shown.bookingDate.slice(0, 10), first, `${label}: the changed payment comes first`);
    assert.equal(shown.amount, confirmed.transactions.find((t) => t.externalId === shown.externalId)?.amount, label);
  });
}

/** An unknown bank's file still asks for its columns, but not for its number format. */
function settled(file: Uint8Array, options: ReaderOptions, expected: readonly number[], label: string): CsvLayout {
  const guess = readBankFile(file, [], options).needsLayout;
  assert.ok(guess?.layout, `${label}: a layout is found`);
  assert.equal(guess.unsure.includes("numberFormat"), false, `${label}: no question about the number format`);
  assert.equal(readingsOfUnknownFile(file, [], options).some(({ reason }) => reason === "numberFormat"), false, `${label}: no other format on offer`);
  const read = readBankFile(file, [copy(guess.layout)], options);
  assert.equal(read.needsLayout, undefined, label);
  assert.deepEqual(numbers(read), expected, label);
  return guess.layout;
}

/** A file with a saved layout or of a known bank is read at once. */
function reads(file: Uint8Array, saved: CsvLayout[], options: ReaderOptions, expected: readonly number[], label: string) {
  const read = readBankFile(file, saved, options);
  assert.equal(read.needsLayout, undefined, `${label}: no question`);
  assert.deepEqual(numbers(read), expected, label);
}

const hinted = (options: ReaderOptions): ReaderOptions[] => [options, { ...options, hints: { decimalMark: "," } }, { ...options, hints: { decimalMark: "." } }];

// ── A bank file with a guessed layout ─────────────────────────────────────────────────────────────

test("one payment with decimals settles the whole amounts beside it, in both formats and whatever the hint", () => {
  for (const [name, options, amounts, separator] of [
    ["US", USD, ["-1,234", "-12.50", "2,450", "-40"], ","],
    ["British", GBP, ["-1,234", "-12.50", "2,450", "-40"], ","],
    ["German", EUR, ["-1.234", "-12,50", "2.450", "-40"], ";"],
  ] as const) for (const option of hinted(options)) for (const [packing, file] of packings(payments(...amounts), separator)) {
    settled(file, option, [-1234, -12.5, 2450, -40], `${name}, ${packing}`);
  }
});

test("every cell that reads in one format only is a proof: one decimal, no thousands, or two groups", () => {
  for (const [proof, value] of [["-1,234.56", -1234.56], ["-0.5", -0.5], ["-12.5", -12.5], ["-1,234,567", -1234567], ["(12.50)", -12.5]] as const) {
    settled(csvFile(payments("-2,100", proof)), GBP, [-2100, value], proof);
  }
  for (const [proof, value] of [["-1.234,56", -1234.56], ["-0,5", -0.5], ["-12,5", -12.5], ["-1.234.567", -1234567], ["12,50-", -12.5]] as const) {
    settled(csvFile(payments("-2.100", proof)), EUR, [-2100, value], proof);
  }
});

test("whole amounts with one group ask, the thousands first in either format, and the changed payment is shown first", () => {
  for (const [amount, whole, decimal] of [["2,100", "en", "de"], ["2.100", "de", "en"]] as const) {
    for (const options of [...hinted(GBP), ...hinted(EUR)]) for (const [packing, file] of packings(payments("-40", "-15", amount, "-7"))) {
      asks(file, options, [[whole, [-40, -15, 2100, -7]], [decimal, [-40, -15, 2.1, -7]]], `${amount}, ${packing}`, { first: day(2) });
    }
  }
});

test("one open payment far down a long file still asks and leads both previews", () => {
  const amounts = Array.from({ length: 900 }, (_, i) => i === 870 ? "-1,750" : String(-(i % 90) - 1));
  const values = (open: number) => amounts.map((amount, i) => i === 870 ? open : Number(amount));
  asks(csvFile(payments(...amounts)), GBP, [["en", values(-1750)], ["de", values(-1.75)]], "row 871", { first: day(870) });
});

test("a balance with decimals doesn't settle the payments, in the same format or the other", () => {
  for (const balances of [["5,234.56", "5,194.56"], ["5.234,56", "5.194,56"]]) {
    for (const [packing, file] of packings(beside(payments("-2,100", "-40"), ["Balance", ...balances]))) {
      asks(file, GBP, [["en", [-2100, -40]], ["de", [-2.1, -40]]], `${balances[0]}, ${packing}`, { first: day(0) });
    }
  }
});

test("fees, times, notes and other amounts beside the payments don't settle them", () => {
  for (const [name, columns] of [
    ["fee", [["Fee", "0,50", "0,00", "0,00"]]],
    ["time", [["Time", "10.30", "11.45", "18.05"]]],
    ["note", [["Notes", "12,50 each", "3,75", "2,5 kg"]]],
    ["original amount", [["Original amount", "-12,50", "-46,30", "-8,05"], ["Original currency", "EUR", "EUR", "EUR"]]],
  ] as [string, [string, ...string[]][]][]) {
    for (const [packing, file] of packings(beside(payments(["-2,100", "GBP"], ["-40", "GBP"], ["-7", "GBP"]), ...columns))) {
      asks(file, GBP, [["en", [-2100, -40, -7]], ["de", [-2.1, -40, -7]]], `${name}, ${packing}`, { first: day(0) });
    }
  }
});

test("the currency of another amount neither excuses a payment's open group nor turns the order round", () => {
  for (const other of ["KWD", "JPY"]) {
    const rows = beside(payments(["-2,100", "GBP"], ["-40", "GBP"]), ["Original amount", "-820", "-16"], ["Original currency", other, other]);
    asks(csvFile(rows), GBP, [["en", [-2100, -40]], ["de", [-2.1, -40]]], other, { first: day(0) });
  }
});

test("rows that become no payment don't settle the format: a total without a date, a day the calendar doesn't have", () => {
  for (const [name, row] of [["total", ["", "Total", "-2.140,75"]], ["damaged date", ["2027-02-31", "Quarzmarkt", "-12,50"]]] as const) {
    asks(csvFile([...payments("-2,100", "-40", "-8"), [...row]]), GBP, [["en", [-2100, -40, -8]], ["de", [-2.1, -40, -8]]], name, { first: day(0) });
  }
});

test("debit and credit are both payment cells: decimals in one settle the other, balances settle neither", () => {
  const table = (balance: string[], ...rows: [debit: string, credit: string][]): Rows => [
    ["Date", "Description", "Debit (GBP)", "Credit (GBP)", "Balance (GBP)"],
    ...rows.map(([debit, credit], i) => [day(i), shop(i), debit, credit, balance[i]])];
  const balances = ["4,900.10", "4,912.60", "4,872.60"];
  for (const [packing, file] of packings(table(balances, ["2,100", ""], ["", "12.50"], ["40", ""]), ",")) {
    settled(file, GBP, [-2100, 12.5, -40], `credit with decimals, ${packing}`);
  }
  for (const [packing, file] of packings(table(balances, ["2,100", ""], ["", "1,300"], ["40", ""]), ",")) {
    asks(file, GBP, [["en", [-2100, 1300, -40]], ["de", [-2.1, 1.3, -40]]], `whole amounts, ${packing}`);
  }
});

test("a three-decimal currency's group says nothing: another payment's decimals decide it, in both directions", () => {
  for (const code of THREE_DECIMALS) {
    for (const [amount, proof, value] of [["-1,234", "-12,50", -1.234], ["-1,234", "-12.50", -1234], ["-1.234", "-12.50", -1.234], ["-1.234", "-12,50", -1234]] as const) {
      settled(csvFile(payments([amount, code], [proof, "EUR"], ["-40", "EUR"])), EUR, [value, -12.5, -40], `${code} ${amount} beside ${proof}`);
    }
  }
  for (const [packing, file] of packings(payments(["-1,234", "KWD"], ["-12,50", "EUR"]))) settled(file, EUR, [-1.234, -12.5], packing);
});

test("a three-decimal currency's own three decimals beside a thousands mark are a proof", () => {
  settled(csvFile(payments(["-1,234.500", "KWD"], ["-2,100", "KWD"])), GBP, [-1234.5, -2100], "point");
  settled(csvFile(payments(["-1.234,500", "KWD"], ["-2,100", "KWD"])), GBP, [-1234.5, -2.1], "comma");
});

test("where only a three-decimal currency's payment changes, the decimals are offered first", () => {
  for (const [amount, decimal, whole] of [["-1,234", "de", "en"], ["-1.234", "en", "de"]] as const) {
    for (const options of hinted(GBP)) for (const [packing, file] of packings(payments(["-40", "GBP"], [amount, "KWD"], ["-7", "GBP"]))) {
      asks(file, options, [[decimal, [-40, -1.234, -7]], [whole, [-40, -1234, -7]]], `${amount}, ${packing}`, { first: day(1) });
    }
  }
});

test("groups that occur only in currencies without decimals read as whole numbers without a question", () => {
  for (const code of ["JPY", "KRW"]) for (const amount of ["-1,200", "-1.200"]) for (const options of hinted(EUR)) {
    for (const [packing, file] of packings(payments(["-40", "EUR"], [amount, code], ["-300", code]))) {
      settled(file, options, [-40, -1200, -300], `${code} ${amount}, ${packing}`);
    }
  }
});

test("a yen payment doesn't excuse an open payment in euros", () => {
  const rows = payments(["-1,200", "JPY"], ["-2,100", "EUR"], ["-40", "EUR"]);
  for (const [packing, file] of packings(rows)) {
    const read = readBankFile(file, [], EUR);
    assert.ok(read.needsLayout?.unsure.includes("numberFormat"), packing);
    const readings = readingsOfUnknownFile(file, [], EUR), other = readings.find(({ reason }) => reason === "numberFormat");
    assert.deepEqual([readings[0].layout.numberFormat, other?.layout.numberFormat], ["en", "de"], packing);
    assert.deepEqual(numbers(readBankFile(file, [copy(readings[0].layout)], EUR)), [-1200, -2100, -40], packing);
    assert.equal(numbers(readBankFile(file, [copy(other!.layout)], EUR))[1], -2.1, packing);
  }
});

test("whole amounts without groups raise no question, and the hint names the format", () => {
  for (const [packing, file] of packings(payments("-40", "2150", "-5", "-1380"))) {
    settled(file, GBP, [-40, 2150, -5, -1380], packing);
    for (const [decimalMark, format] of [[",", "de"], [".", "en"]] as const) {
      const layout = settled(file, { ...GBP, hints: { decimalMark } }, [-40, 2150, -5, -1380], packing);
      assert.equal(layout.numberFormat, format, packing);
    }
  }
  // Beside a balance with decimals there is still nothing to ask.
  settled(csvFile(beside(payments("-40", "2150"), ["Balance", "1,234.56", "3,384.56"]), ","), GBP, [-40, 2150], "with a balance");
});

test("a group that speaks against another payment's decimals is a question, never a silent choice", () => {
  for (const [open, proof] of [["-1.234", "-12.50"], ["-1,234", "-12,50"]] as const) {
    for (const [packing, file] of packings(payments(open, proof, "-40"))) {
      const guess = readBankFile(file, [], EUR).needsLayout;
      assert.ok(guess?.unsure.includes("numberFormat"), `${open} beside ${proof}, ${packing}`);
      const formats = readingsOfUnknownFile(file, [], EUR).map(({ layout }) => layout.numberFormat);
      assert.deepEqual([...new Set(formats)].sort(), ["de", "en"], `${open} beside ${proof}, ${packing}: both on offer`);
    }
  }
});

// ── Numeric Excel cells ───────────────────────────────────────────────────────────────────────────

const number = (value: string): ExcelCell => ({ value, type: "number" });
const excel = (...amounts: (ExcelCell | readonly [ExcelCell, string])[]): Uint8Array => {
  const withCurrency = amounts.some((amount) => Array.isArray(amount));
  return new Uint8Array(bankWorkbook([["Date", "Description", ...(withCurrency ? ["Amount", "Currency"] : ["Amount (EUR)"])],
    ...amounts.map((amount, i): ExcelCell[] => [{ value: day(i), type: "date" }, shop(i), ...(Array.isArray(amount) ? amount as ExcelCell[] : [amount as ExcelCell])])]));
};

test("an Excel file with numeric amounts reads their values, with and without decimals", () => {
  for (const options of [...hinted(GBP), ...hinted(EUR)]) {
    settled(excel(number("-12.5"), number("-1234"), number("2450.75"), number("-40")), options, [-12.5, -1234, 2450.75, -40], "decimals");
    settled(excel(number("-1234"), number("2450"), number("-40")), options, [-1234, 2450, -40], "whole");
  }
});

test("a text amount beside numeric Excel cells is read as thousands or asked, never silently as decimals", () => {
  const comma = excel("-1,234", number("-12.5"), number("-40"));
  const guess = readBankFile(comma, [], GBP).needsLayout;
  assert.ok(guess?.layout);
  assert.deepEqual(numbers(readBankFile(comma, [copy(guess.layout)], GBP)), [-1234, -12.5, -40]);
  // As text the numeric cell proves the point, as a value it says nothing: the German thousands are open both ways.
  assert.ok(readBankFile(excel("-1.234", number("-12.5"), number("-40")), [], EUR).needsLayout?.unsure.includes("numberFormat"));
});

test("a numeric Excel cell of a three-decimal currency is never silently a thousand times too large", () => {
  const file = excel([number("-1.234"), "KWD"], [number("-40"), "KWD"]);
  const [first] = readingsOfUnknownFile(file, [], GBP);
  assert.deepEqual(numbers(readBankFile(file, [copy(first.layout)], GBP)), [-1.234, -40]);
});

// ── Saved layouts and known banks ─────────────────────────────────────────────────────────────────

const savedLayout = (numberFormat: Format, extra: Partial<CsvLayout> = {}): CsvLayout => ({
  version: 1, separator: ";", header: ["Date", "Description", "Amount", "Currency"], dateFormat: "YYYY-MM-DD", numberFormat,
  columns: { date: 0, text: [1], amount: 2, currency: 3 }, ...extra,
});

test("a saved layout reads whole amounts and groups of its own format without a question", () => {
  for (const [format, group] of [["en", "-1,234"], ["de", "-1.234"]] as const) for (const options of hinted(GBP)) {
    for (const [packing, file] of packings(payments([group, "GBP"], ["-40", "GBP"]))) reads(file, [savedLayout(format)], options, [-1234, -40], `${format}, ${packing}`);
    for (const [packing, file] of packings(payments(["-1234", "GBP"], ["-40", "GBP"]))) reads(file, [savedLayout(format)], options, [-1234, -40], `${format} whole, ${packing}`);
  }
});

test("a saved layout asks when a payment's group speaks for the other format, and each answer is read", () => {
  for (const [saved, group, whole] of [["en", "-1.234", "de"], ["de", "-1,234", "en"]] as const) {
    const rows = payments(["-40", "GBP"], [group, "GBP"]);
    for (const [packing, file] of [["CSV", csvFile(rows)], ["Excel", sheetsWorkbook(rows)]] as const) {
      asks(file, GBP, [[whole, [-40, -1234]], [saved, [-40, -1.234]]], `saved ${saved}, ${packing}`, { saved: [savedLayout(saved)] });
    }
  }
});

test("a saved layout asks when a payment proves the other format, and no payment is lost", () => {
  for (const [saved, other, amounts] of [["en", "de", ["-12,50", "-1.234,56", "-40"]], ["de", "en", ["-12.50", "-1,234.56", "-40"]]] as const) {
    const file = csvFile(payments(...amounts.map((amount) => [amount, "EUR"] as const)));
    const read = readBankFile(file, [savedLayout(saved)], EUR);
    assert.ok(read.needsLayout?.unsure.includes("numberFormat"), `saved ${saved}: asks; read ${numbers(read).join(" ")}, left out ${read.skipped ?? 0}`);
    const right = readingsOfUnknownFile(file, [savedLayout(saved)], EUR).find(({ layout }) => layout.numberFormat === other);
    assert.ok(right, `saved ${saved}: the format of the file is on offer`);
    reads(file, [copy(right.layout)], EUR, [-12.5, -1234.56, -40], `saved ${saved}, answered`);
  }
});

test("a three-decimal currency's group never makes a saved layout ask", () => {
  for (const code of THREE_DECIMALS) for (const [format, amount, value] of [
    ["en", "-1,234", -1234], ["en", "-1.234", -1.234], ["de", "-1,234", -1.234], ["de", "-1.234", -1234],
  ] as const) reads(csvFile(payments([amount, code], ["-40", "EUR"])), [savedLayout(format)], EUR, [value, -40], `${code} ${amount} in ${format}`);
});

test("balances, fees, notes and pending rows in the other format don't make a saved layout ask", () => {
  const header = ["Date", "Description", "Amount", "Currency", "Balance", "Status", "Notes"];
  const layout = savedLayout("en", { header, skipStatus: ["pending"], columns: { date: 0, text: [1], amount: 2, currency: 3, balance: 4, status: 5 } });
  const rows = [header,
    [day(0), shop(0), "-1,234", "GBP", "5.234,56", "booked", "12,50 each"], [day(1), shop(1), "-12.50", "GBP", "5.222,06", "booked", "3,75"],
    [day(2), shop(2), "-8,20", "GBP", "", "pending", ""]];
  for (const [packing, file] of packings(rows)) reads(file, [layout], GBP, [-1234, -12.5], packing);
});

const bankFixture = (name: string, delimiter = ",") => parse(decodeBankFile(readFileSync(new URL(`fixtures/${name}`, import.meta.url))).replace(/^\uFEFF/, ""),
  { delimiter, relax_column_count: true, relax_quotes: true, skip_empty_lines: true }) as string[][];

test("a known bank's file reads without a question while only its other amounts have the other format", () => {
  const rows = bankFixture("banks/n26.csv"), [header] = rows;
  const original = header.indexOf("Original Amount"), amount = header.indexOf("Amount (EUR)");
  const changed = rows.map((row, i) => row.map((cell, c) => i && c === original ? cell.replace(".", ",") : cell));
  assert.notDeepEqual(changed, rows, "the fixture has original amounts");
  for (const [packing, file] of packings(changed, ",")) {
    const read = readBankFile(file, [], EUR);
    assert.deepEqual([read.needsLayout, read.bank?.id], [undefined, "n26"], packing);
    assert.deepEqual(numbers(read).sort(), rows.slice(1).map((row) => Number(row[amount])).sort(), packing);
  }
});

test("a known bank's file saved again in the other number format asks or reads right, and drops no payment", () => {
  for (const [name, separator, heading, from, to] of [["banks/n26.csv", ",", "Amount (EUR)", ".", ","], ["banks/dkb.csv", ";", "Betrag (€)", ",", "."]] as const) {
    const rows = bankFixture(name, separator), top = rows.findIndex((row) => row.includes(heading)), amount = rows[top].indexOf(heading);
    const plain = numbers(readBankFile(csvFile(rows, separator), [], EUR));
    assert.ok(plain.length > 2, name);
    const mark = (cell: string) => cell.replaceAll(to, "").replace(from, to);
    const file = csvFile(rows.map((row, i) => row.map((cell, c) => i > top && c === amount ? mark(cell) : cell)), separator);
    let read = readBankFile(file, [], EUR);
    if (read.needsLayout) {
      assert.ok(read.needsLayout.unsure.includes("numberFormat"), name);
      const other = readingsOfUnknownFile(file, [], EUR).find(({ layout }) => layout.numberFormat === (to === "," ? "de" : "en"));
      assert.ok(other, `${name}: the format of the file is on offer`);
      read = readBankFile(file, [copy(other.layout)], EUR);
    }
    assert.deepEqual(numbers(read), plain, name);
  }
});

// ── PayPal ────────────────────────────────────────────────────────────────────────────────────────

type PaypalRow = { net: string; currency?: string; gross?: string; fee?: string; balance?: string; type?: string; impact?: string; id?: string };
const paypal = (...rows: PaypalRow[]): Rows => [
  ["Date", "Name", "Type", "Status", "Currency", "Gross", "Fee", "Net", "Transaction ID", "Balance", "Balance Impact"],
  ...rows.map(({ net, currency = "GBP", gross = net, fee = "0", balance = "", type = "Express Checkout Payment", impact = "Debit", id }, i) =>
    [day(i), shop(i), type, "Completed", currency, gross, fee, net, id ?? `FICTION-${i + 1}`, balance, impact])];
const paypalReads = (rows: Rows, expected: number[], label: string, options: ReaderOptions = GBP) => {
  for (const [packing, file] of packings(rows, ",")) {
    const read = readBankFile(file, [], options);
    assert.equal(read.format, "paypal", `${label}, ${packing}`);
    assert.deepEqual(numbers(read), expected, `${label}, ${packing}`);
  }
};
const paypalRefused = (rows: Rows, label: string, options: ReaderOptions = GBP) => {
  for (const [packing, file] of packings(rows, ",")) refused(() => readBankFile(file, [], options), "unknown", "paypalAmount", `${label}, ${packing}`);
};

test("a lone group in a PayPal file is a whole amount, whatever the hint", () => {
  for (const options of hinted(GBP)) {
    for (const currency of ["GBP", "USD", "EUR", "JPY"]) paypalReads(paypal({ net: "-1,234", currency }), [-1234], currency, options);
    paypalReads(paypal({ net: "-1,234" }, { net: "-40" }, { net: "2,100" }), [-1234, -40, 2100], "with whole amounts", options);
  }
  const german: Rows = [["Datum", "Name", "Typ", "Status", "Währung", "Brutto", "Gebühr", "Netto", "Transaktionscode"],
    ["04.01.2027", "Hofladen Birke", "Allgemeine Zahlung", "Abgeschlossen", "EUR", "-1.234", "0", "-1.234", "FICTION-1"]];
  for (const options of hinted(EUR)) paypalReads(german, [-1234], "German", options);
});

test("PayPal's left-out rows don't settle an open payment", () => {
  for (const [name, row] of [
    ["memo", { impact: "Memo" }], ["hold", { type: "General Account Hold" }], ["authorization", { type: "General Authorization" }], ["no transaction code", { id: "" }],
  ] as const) paypalReads(paypal({ net: "-1,234" }, { net: "-2,50", ...row }), [-1234], name);
});

test("PayPal's fee, balance and unused gross neither settle nor contradict the payments", () => {
  for (const [name, cells] of [["fee", { fee: "-0,50" }], ["balance", { balance: "5.234,56" }], ["gross", { gross: "-12,50" }]] as const) {
    paypalReads(paypal({ net: "-1,234", ...cells }), [-1234], `${name} beside a group`);
    paypalReads(paypal({ net: "-12.50", ...cells }, { net: "-1,234" }), [-12.5, -1234], `${name} beside decimals`);
  }
});

test("a PayPal payment in a three-decimal or unreadable currency with nothing to settle it refuses the file", () => {
  for (const currency of THREE_DECIMALS) paypalRefused(paypal({ net: "-1,234", currency }), currency);
  paypalRefused(paypal({ net: "-1,234", currency: "K?D" }), "unreadable currency");
  paypalRefused(paypal({ net: "-40" }, { net: "-1,234", currency: "KWD" }), "beside a whole amount");
  paypalRefused(paypal({ net: "-1,234", currency: "KWD" }, { net: "-2,50", impact: "Memo" }), "beside a memo with decimals");
});

test("another PayPal payment's decimals settle a three-decimal currency, also from the gross that stands in for a blank net", () => {
  paypalReads(paypal({ net: "-1,234", currency: "KWD" }, { net: "-12,50", currency: "EUR" }), [-1.234, -12.5], "comma");
  paypalReads(paypal({ net: "-1,234", currency: "KWD" }, { net: "-12.50", currency: "USD" }), [-1234, -12.5], "point");
  paypalReads(paypal({ net: "-1,234", currency: "KWD" }, { net: "", gross: "-12,50", currency: "EUR" }), [-1.234, -12.5], "gross");
});

test("PayPal payments that contradict each other refuse the file", () => {
  for (const [name, ...amounts] of [
    ["two proofs", "-12,50", "-3.50"], ["a group against decimals", "-1,234", "-12,50"], ["decimals against a group", "-12.50", "-1.234"], ["two groups", "-1,234", "-2.345"],
  ]) {
    paypalRefused(paypal(...amounts.map((net) => ({ net }))), name);
    paypalRefused(paypal(...amounts.map((net) => ({ net })).reverse()), `${name}, reversed`);
  }
});

test("a PayPal file whose spreadsheet dropped the closing zeros and the group marks keeps every amount", () => {
  for (const [name, options] of [["uk-us/paypal-gb.csv", GBP], ["uk-us/paypal-us.csv", USD]] as const) {
    const rows = bankFixture(name), money = ["Gross", "Fee", "Net", "Balance"].map((heading) => rows[0].indexOf(heading));
    const again = rows.map((row, i) => row.map((cell, c) => i && money.includes(c) && cell ? String(Number(cell.replaceAll(",", ""))) : cell));
    const expected = numbers(readBankFile(csvFile(rows, ","), [], options));
    assert.ok(expected.length > 10);
    for (const [packing, file] of packings(again, ",").filter(([packing]) => packing !== "ZIP")) {
      assert.deepEqual(numbers(readBankFile(file, [], options)), expected, `${name}, ${packing}`);
    }
  }
});

// ── Without reader options ────────────────────────────────────────────────────────────────────────

test("without reader options nothing about the number format changes", () => {
  const guessed = (...amounts: string[]) => {
    const guess = readBankFile(csvFile(payments(...amounts))).needsLayout;
    return [guess?.layout?.numberFormat ?? null, guess?.unsure.includes("numberFormat")];
  };
  assert.deepEqual({
    group: guessed("-2,100", "-40"), point: guessed("-1,234", "-12.50", "-3.10"), comma: guessed("-1.234", "-12,50", "-3,10"),
    contradicting: guessed("-1.234", "-12.50", "-3.10"),
  }, { group: [null, false], point: ["en", false], comma: ["de", false], contradicting: ["en", false] });
  const plain = (rows: Rows, saved: CsvLayout[] = []) => numbers(readBankFile(csvFile(rows, saved.length ? ";" : ","), saved));
  assert.deepEqual({
    lone: plain(paypal({ net: "-1,234" })), dinar: plain(paypal({ net: "-1,234", currency: "KWD" })),
    memo: plain(paypal({ net: "-1,234" }, { net: "-2,50", impact: "Memo" })), mixed: plain(paypal({ net: "-1,234" }, { net: "-12,50" })),
    savedEn: plain(payments(["-1.234", "GBP"], ["-40", "GBP"]), [savedLayout("en")]), savedDe: plain(payments(["-1,234", "GBP"], ["-40", "GBP"]), [savedLayout("de")]),
  }, { lone: [-1234], dinar: [-1234], memo: [-1234], mixed: [-1.234, -12.5], savedEn: [-1.234, -40], savedDe: [-1.234, -40] });
});

// ── Workbooks ─────────────────────────────────────────────────────────────────────────────────────

const book = (...sheets: string[]) => listedWorkbook(sheets, sheets.map((_, i) => i + 1));
const sheetXml = (rows: number, cells: (row: number) => string) =>
  `<worksheet><sheetData>${Array.from({ length: rows }, (_, i) => `<row r="${i + 1}">${cells(i + 1)}</row>`).join("")}</sheetData></worksheet>`;
const times = (sheet: string, n: number) => Array<string>(n).fill(sheet);
const bankSheet = workbookRows(payments(["-12.50", "GBP"], ["-1,234", "GBP"], ["2,450.75", "GBP"]));
const bankLayouts = [savedLayout("en")], bankAmounts = [-12.5, -1234, 2450.75];
/** Within a minute, also on a busy machine: no file may keep the reader for several. */
function quickly<T>(work: () => T, label: string): T {
  const start = performance.now(), result = work(), took = performance.now() - start;
  assert.ok(took < 60_000, `${label}: ${Math.round(took)} ms`);
  return result;
}
const bookReads = (file: Uint8Array, label: string, options?: ReaderOptions) => {
  const read = readBankFile(file, bankLayouts, options);
  assert.equal(read.needsLayout, undefined, label);
  assert.deepEqual(numbers(read), bankAmounts, label);
};
const bookSkips = (file: Uint8Array, label: string, options?: ReaderOptions) => quickly(() => bookReads(file, label, options), label);
const bookRefused = (file: Uint8Array, label: string, options?: ReaderOptions) =>
  quickly(() => refused(() => readBankFile(file, bankLayouts, options), "xlsx", undefined, label), label);

test("sheets with one filled cell in each row are skipped, however wide and however many", () => {
  // 40 sheets of 60 rows up to Excel's last column: 39 million cells if their tables were built.
  const wide = times(sheetXml(60, (r) => `<c r="XFD${r}"><v>1</v></c>`), 40);
  for (const options of [GBP, undefined]) {
    bookSkips(book(...wide, bankSheet), "before the payments", options);
    bookSkips(book(bankSheet, ...wide), "after the payments", options);
  }
});

test("an empty formatted cell isn't a filled one: an old template's sheets are skipped", () => {
  const column = (c: number) => c < 26 ? String.fromCharCode(65 + c) : "XFD";
  const numbered = times(sheetXml(60, (r) => `<c r="A${r}"><v>${r}</v></c>${Array.from({ length: 26 }, (_, c) => `<c r="${column(c + 1)}${r}" s="1"/>`).join("")}`), 40);
  const blank = times(sheetXml(60, (r) => `<c r="A${r}" s="1"/><c r="XFD${r}" s="1"/>`), 40);
  for (const [name, sheets] of [["numbered", numbered], ["blank", blank]] as const) for (const options of [GBP, undefined]) {
    bookSkips(book(...sheets, bankSheet), `${name}, before the payments`, options);
    bookSkips(book(bankSheet, ...sheets), `${name}, after the payments`, options);
  }
});

test("a sheet with two filled cells in one row counts towards the workbook's three million filled-up cells", () => {
  // 1,900 rows from A to IV: 486,400 cells filled up, 3,800 written.
  const audit = sheetXml(1900, (r) => `<c r="A${r}"><v>${r}</v></c><c r="IV${r}"><v>1</v></c>`);
  for (const options of [GBP, undefined]) {
    bookReads(book(...times(audit, 6), bankSheet), "2.9 million, before the payments", options);
    bookRefused(book(...times(audit, 7), bankSheet), "3.4 million, before the payments", options);
  }
  bookReads(book(bankSheet, ...times(audit, 6)), "2.9 million, after the payments", GBP);
  bookRefused(book(bankSheet, ...times(audit, 7)), "3.4 million, after the payments", GBP);
});

test("one sheet beyond its own million cells refuses the workbook, one just below it doesn't", () => {
  const wide = (rows: number) => sheetXml(rows, (r) => `<c r="A${r}"><v>${r}</v></c><c r="IV${r}"><v>1</v></c>`);
  for (const options of [GBP, undefined]) {
    bookReads(book(wide(3906), bankSheet), "999,936 cells", options);
    bookRefused(book(wide(3907), bankSheet), "1,000,192 cells", options);
  }
  bookRefused(book(bankSheet, wide(3907)), "after the payments", GBP);
});

test("the text of skipped sheets is not counted, the text of built ones is", () => {
  // One shared text of 1,001 characters in a thousand rows: a million characters a sheet.
  const shared = "Quarznotiz ".repeat(91), sheet = (cells: string) => sheetXml(1000, () => cells);
  const withText = (n: number, cells: string) => { const sheets = [...times(sheet(cells), n), bankSheet]; return listedWorkbook(sheets, sheets.map((_, i) => i + 1), shared); };
  const text = '<c t="s"><v>0</v></c>';
  for (const options of [GBP, undefined]) {
    bookSkips(withText(40, text), "40 sheets of notes", options);
    bookReads(withText(20, `${text}<c><v>1</v></c>`), "20 built sheets", options);
    bookRefused(withText(30, `${text}<c><v>1</v></c>`), "30 built sheets", options);
  }
});

test("more than three million written cells over several sheets refuse the workbook, half as many don't", () => {
  const dense = sheetXml(7800, () => `${"<c><v>1</v></c>".repeat(2)}${"<c/>".repeat(98)}`);
  bookRefused(book(...times(dense, 4), bankSheet), "3.1 million, before the payments", GBP);
  bookRefused(book(bankSheet, ...times(dense, 4)), "3.1 million, after the payments", GBP);
  bookReads(book(...times(dense, 2), bankSheet), "1.6 million", GBP);
});
