// The UK and US bank files of fixtures/uk-us/, read with reader options as the app passes them.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "csv-parse/sync";
import { zipSync } from "fflate";
import { currencyAnswer, savedAnswer, UK_US_FIXTURES, ukUsFolder } from "../../scripts/currency-fixtures.js";
import { bankWorkbook, type ExcelCell } from "../../eval/files/make-containers.js";
import { decodeBankFile, guessCsvLayout, readBankFile, readBankText, readCsv, readingsOfUnknownFile, shareableLayout, type BankFile, type BankTxn, type CsvLayout, type ReaderOptions } from "./index.js";
import type { BankFileError } from "./readers/errors.js";
import { parseDate, readMonetaryCell } from "./readers/values.js";
import { zipOf } from "./testing/currency-cases.js";

test("the fixture runner keeps a refusal as its answer, and fails when a file reads or is refused against its entry", async () => {
  const readable = { file: "uk-bank.csv", layout: "uk-bank.layout.json", options: { defaultCurrency: "EUR" } };
  const noBankFile = { file: "uk-bank.layout.json", options: { defaultCurrency: "EUR" } };
  assert.deepEqual(await currencyAnswer({ ...noBankFile, refused: true }),
    { error: { code: "unknown", message: "The file has a broken or unfinished quoted field. Download it again." } });
  await assert.rejects(currencyAnswer(noBankFile), /is refused: unknown/);
  await assert.rejects(currencyAnswer({ ...readable, refused: true }), /was to be refused/);
  await assert.rejects(currencyAnswer({ file: "uk-bank.csv", options: {}, layout: "jpy.layout.json" }), /still asks for a layout/);
});

const bytes = (text: string) => new TextEncoder().encode(text);
const table = (header: string, ...rows: string[]) => [header, ...rows].join("\n") + "\n";
const days = (payments: readonly BankTxn[]) => payments.map((t) => t.bookingDate.slice(0, 10));
const amounts = (payments: readonly BankTxn[]) => payments.map((t) => t.amount);
const GBP: ReaderOptions = { defaultCurrency: "GBP" }, EUR: ReaderOptions = { defaultCurrency: "EUR" };

// --- hints for what the file leaves open ---
const slashDates = (...dates: string[]) => table("Date,Description,Amount",
  ...dates.map((date, i) => `${date},Quarzmarkt ${i + 1},-${i + 1}2.50`));

test("a date hint decides which way round slash dates read first when their order says nothing", () => {
  const unsorted = slashDates("03/04/2026", "02/05/2026", "04/03/2026"); // in order neither way round
  const sorted = slashDates("03/04/2026", "04/05/2026"); // in order both ways
  for (const text of [unsorted, sorted]) for (const [hint, first, other] of [
    [undefined, "DD/MM/YYYY", "MM/DD/YYYY"], ["dmy", "DD/MM/YYYY", "MM/DD/YYYY"], ["mdy", "MM/DD/YYYY", "DD/MM/YYYY"],
  ] as const) {
    const options = hint ? { ...GBP, hints: { dateOrder: hint } } : GBP;
    const guess = guessCsvLayout(text, options);
    assert.equal(guess.layout?.dateFormat, first);
    assert.ok(guess.unsure.includes("dateFormat"), "the person is still asked");
    const readings = readingsOfUnknownFile(bytes(text), [], options);
    assert.equal(readings[0].layout.dateFormat, first);
    assert.equal(readings.find(({ reason }) => reason === "dateFormat")?.layout.dateFormat, other, "the other way round stays offered");
  }
});

test("the file's own dates and the order of its rows win over a date hint", () => {
  for (const hints of [{ dateOrder: "dmy" }, { dateOrder: "mdy" }] as const) {
    const guess = (...dates: string[]) => guessCsvLayout(slashDates(...dates), { ...GBP, hints });
    assert.equal(guess("13/04/2026", "02/05/2026").layout?.dateFormat, "DD/MM/YYYY");
    assert.equal(guess("04/13/2026", "05/02/2026").layout?.dateFormat, "MM/DD/YYYY");
    assert.equal(guess("05/03/2026", "02/04/2026", "06/05/2026").layout?.dateFormat, "DD/MM/YYYY", "sorted day first only");
    assert.equal(guess("03/05/2026", "04/02/2026", "05/06/2026").layout?.dateFormat, "MM/DD/YYYY", "sorted month first only");
  }
});

test("damaged dates leave the order of the others open", () => {
  // Post Date always reads, so the rows with a damaged Transaction Date stay among the file's rows.
  const two = (order: (month: number, day: number) => string, ...damaged: string[]) => table("Transaction Date,Post Date,Description,Amount",
    ...Array.from({ length: 9 }, (_, i) => `${order(3, i + 1)},${order(4, i + 1)},Quarzmarkt ${i + 1},-${i + 1}2.50`),
    ...damaged.map((cell, i) => `${cell},${order(4, 10 + i)},Hofladen ${i + 1},-3.20`));
  const both = (month: number, day: number) => `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}/2026`;
  const uk = (month: number, day: number) => both(day, month);
  const march = Array.from({ length: 9 }, (_, i) => `2026-03-0${i + 1}`);
  for (const [order, dateOrder, format, other] of [[both, "mdy", "MM/DD/YYYY", "DD/MM/YYYY"], [uk, "dmy", "DD/MM/YYYY", "MM/DD/YYYY"]] as const) {
    const options = { ...GBP, hints: { dateOrder } };
    for (const damaged of [[], ["03/xx/2026"], ["bad"], ["00/03/2026"]]) {
      const text = two(order, ...damaged), guess = guessCsvLayout(text, options), label = `${dateOrder} ${damaged}`;
      assert.deepEqual([guess.layout?.columns.date, guess.layout?.dateFormat], [0, format], label);
      assert.ok(guess.unsure.includes("dateFormat"), label);
      const readings = readingsOfUnknownFile(bytes(text), [], options);
      assert.equal(readings.find(({ reason }) => reason === "dateFormat")?.layout.dateFormat, other, label);
      const read = readBankText(text, [readings[0].layout], options);
      assert.deepEqual(days(read.transactions), march, label);
      assert.deepEqual([read.skipped, read.skippedBookedCount], [damaged.length, damaged.length && damaged[0] !== "bad" ? 1 : undefined], label);
    }
  }
  // One date column of twenty rows, two of them damaged: neither order keeps the rows in order, or only one does.
  const one = (cells: string[]) => slashDates(...cells.slice(0, 10), "03/xx/2026", ...cells.slice(10), "3/-/2026");
  const mixed = Array.from({ length: 18 }, (_, i) => both(1 + (i * 5) % 12, 1 + (i * 7) % 12)), sorted = Array.from({ length: 18 }, (_, i) => both(1 + Math.floor(i / 9), 1 + (i % 9)));
  for (const [cells, dateOrder, format] of [[mixed, "mdy", "MM/DD/YYYY"], [mixed, "dmy", "DD/MM/YYYY"], [sorted, "dmy", "MM/DD/YYYY"], [sorted, "mdy", "MM/DD/YYYY"]] as const) {
    const guess = guessCsvLayout(one([...cells]), { ...GBP, hints: { dateOrder } });
    assert.deepEqual([guess.layout?.dateFormat, guess.unsure.includes("dateFormat")], [format, true], `${dateOrder} ${cells[1]}`);
  }
  // A real date that only one order reads still decides, beside a damaged one.
  const shown = guessCsvLayout(two(both, "03/xx/2026", "03/13/2026"), { ...GBP, hints: { dateOrder: "dmy" } });
  assert.deepEqual([shown.layout?.dateFormat, shown.unsure.includes("dateFormat")], ["MM/DD/YYYY", false]);
});

test("reader options refuse a hint or a date answer they don't know", () => {
  const text = slashDates("03/04/2026", "04/05/2026");
  for (const wrong of [
    { hints: { dateOrder: "ymd" } }, { hints: { dateOrder: "DMY" } }, { hints: { decimalMark: ";" } }, { hints: { decimalMark: "" } },
    { hints: "dmy" }, { hints: ["dmy"] }, { answeredDateOrder: "ymd" }, { answeredDateOrder: true },
  ]) {
    assert.throws(() => readBankText(text, [], wrong as unknown as ReaderOptions), /dateOrder|decimalMark|hints|answeredDateOrder/, JSON.stringify(wrong));
  }
  for (const right of [{ hints: {} }, { hints: { dateOrder: "mdy", decimalMark: "," } }, { answeredDateOrder: "mdy" },
    { hints: null, answeredDateOrder: null }, { hints: { dateOrder: null, decimalMark: null } }]) {
    assert.ok(readBankText(text, [], right as unknown as ReaderOptions).needsLayout);
  }
  // The answer is for PayPal's files only.
  assert.equal(guessCsvLayout(text, { ...GBP, answeredDateOrder: "mdy" }).layout?.dateFormat, "DD/MM/YYYY");
});

// --- the layouts banks publish ---
type Raw = [day: string, amount: number, currency: string];
type BankFixture = {
  file: string;
  home: "GBP" | "USD";
  firstRow: number; // the line of the first payment, counted from 0
  row: (cells: string[]) => Raw;
  months: Record<string, [moneyIn: number, moneyOut: number, rows: number]>; // the README's sums
  skipped?: number;
};
const number = (cell: string) => Number(cell.replace(/[£,]/g, "") || 0);
const dmy = (cell: string) => cell.split("/").reverse().join("-");
const mdy = (cell: string) => { const [m, d, y] = cell.split("/"); return `${y}-${m}-${d}`; };
const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const named = (cell: string) => {
  const [d, m, y] = cell.split(" ");
  return `${y}-${String(monthNames.indexOf(m) + 1).padStart(2, "0")}-${d.padStart(2, "0")}`;
};
const monzo = (c: string[]): Raw => [dmy(c[1]), number(c[7]), c[8]];
const lloyds = (c: string[]): Raw => [dmy(c[0]), number(c[6]) - number(c[5]), "GBP"];
const barclays = (c: string[]): Raw => [dmy(c[1]), number(c[3]), "GBP"];
const chase = (c: string[]): Raw => [mdy(c[1]), number(c[3]), "USD"];
const bofa = (c: string[]): Raw => [mdy(c[0]), number(c[2]), "USD"];
const BANK_FIXTURES: BankFixture[] = [
  { file: "monzo.csv", home: "GBP", firstRow: 1, row: monzo, months: { "2026-09": [1250.49, 2213.63, 11], "2026-10": [1309.70, 826.49, 14] } },
  { file: "monzo.2.csv", home: "GBP", firstRow: 1, row: monzo, months: { "2026-10": [1294.70, 256.45, 8], "2026-11": [0, 595.63, 6] } },
  { file: "lloyds.csv", home: "GBP", firstRow: 1, row: lloyds, months: { "2026-09": [2395, 1154.98, 12], "2026-10": [2365, 1623.24, 13] } },
  { file: "lloyds.2.csv", home: "GBP", firstRow: 1, row: lloyds, months: { "2026-10": [2350, 61.95, 7], "2026-11": [0.42, 1068.89, 6] } },
  ...["barclays-uk.csv", "barclays-uk.whole.csv"].map((file): BankFixture =>
    ({ file, home: "GBP", firstRow: 1, row: barclays, months: { "2026-09": [1380, 744.15, 8], "2026-10": [1400, 734.84, 9] } })),
  { file: "uk-month-names.csv", home: "GBP", firstRow: 5, row: (c) => [named(c[0]), number(c[4]) - number(c[3]), "GBP"],
    months: { "2026-09": [1580, 844.26, 6], "2026-10": [1604.99, 796.29, 7], "2026-11": [0, 752.15, 2] } },
  { file: "chase.csv", home: "USD", firstRow: 1, row: chase, months: { "2026-09": [2570, 2365.84, 11], "2026-10": [7369.50, 2493.43, 14] } },
  { file: "chase.2.csv", home: "USD", firstRow: 1, row: chase, months: { "2026-10": [2450, 396.35, 6], "2026-11": [2450, 1803.73, 5] } },
  { file: "chase-card.csv", home: "USD", firstRow: 1, row: (c) => [mdy(c[0]), number(c[5]), "USD"],
    months: { "2026-09": [420, 1453.24, 6], "2026-10": [330.25, 269.29, 8] } },
  // The row after the header is the opening balance: no payment, but one of the lines that are not.
  { file: "bofa.csv", home: "USD", firstRow: 8, row: bofa, skipped: 1, months: { "2026-09": [1875, 1562.92, 8], "2026-10": [4062.30, 1445.94, 10] } },
  { file: "bofa.2.csv", home: "USD", firstRow: 8, row: bofa, skipped: 1, months: { "2026-10": [1875, 84.80, 4], "2026-11": [1875, 1296.94, 4] } },
];
const fixtureBytes = async (file: string) => new Uint8Array(await readFile(new URL(file, ukUsFolder)));
const optionsFor = (home: "GBP" | "USD"): ReaderOptions =>
  ({ defaultCurrency: home, hints: { dateOrder: home === "GBP" ? "dmy" : "mdy", decimalMark: "." } });
const cents = (amount: number) => Math.round(amount * 100);

for (const { file, home, firstRow, row, months, skipped = 0 } of BANK_FIXTURES) {
  test(`${file}: the first reading has every payment, on its day, with its sign and currency`, async () => {
    const input = await fixtureBytes(file);
    // The raw rows, split without the engine.
    const lines: string[][] = parse(decodeBankFile(input), { relax_column_count: true, skip_empty_lines: false });
    const raw = lines.slice(firstRow).filter((cells) => cells.some((cell) => cell.trim())).map(row);
    for (const options of [optionsFor(home), { defaultCurrency: home }]) {
      const asked = readBankFile(input, [], options);
      assert.ok(asked.needsLayout, "an unknown bank asks once");
      const [first] = readingsOfUnknownFile(input, [], options);
      assert.equal(first.reason, null);
      assert.deepEqual(first.layout, asked.needsLayout.layout);
      const read = readBankFile(input, [JSON.parse(JSON.stringify(first.layout))], options);
      assert.equal(read.needsLayout, undefined, "and not again");
      assert.deepEqual(read.transactions.map((t) => [t.bookingDate.slice(0, 10), cents(Number(t.amount)), t.currency]),
        raw.map(([day, amount, currency]) => [day, cents(amount), currency]));
      assert.equal(read.skippedBookedCount, undefined, "no booking left unread");
      assert.equal(read.skipped, skipped);
      const sums: Record<string, number[]> = {};
      for (const t of read.transactions) {
        const month = sums[t.bookingDate.slice(0, 7)] ??= [0, 0, 0], amount = cents(Number(t.amount));
        month[amount > 0 ? 0 : 1] += Math.abs(amount);
        month[2]++;
      }
      assert.deepEqual(sums, Object.fromEntries(Object.entries(months).map(([month, [inn, out, n]]) => [month, [cents(inn), cents(out), n]])));
      assert.deepEqual(readBankFile(input, [first.layout], options).transactions, read.transactions, "the same ids again");
      assert.equal(new Set(read.transactions.map((t) => t.externalId)).size, raw.length, "one id each");
    }
  });
}

for (const [main, second] of [["monzo.csv", "monzo.2.csv"], ["lloyds.csv", "lloyds.2.csv"], ["chase.csv", "chase.2.csv"], ["bofa.csv", "bofa.2.csv"]]) {
  test(`${second}: the rows it shares with ${main} have the same ids`, async () => {
    const options = optionsFor(/chase|bofa/.test(main) ? "USD" : "GBP");
    const [a, b] = await Promise.all([main, second].map(async (file) => {
      const input = await fixtureBytes(file);
      return readBankFile(input, [readingsOfUnknownFile(input, [], options)[0].layout], options).transactions;
    }));
    const shared = b.filter((t) => a.some((other) => JSON.stringify(other.raw) === JSON.stringify(t.raw)));
    assert.ok(shared.length > 2);
    const ids = new Set(a.map((t) => t.externalId));
    assert.ok(shared.every((t) => ids.has(t.externalId)));
    assert.ok(b.filter((t) => !shared.includes(t)).every((t) => !ids.has(t.externalId)));
  });
}

for (const { file, home, skipped = 0 } of BANK_FIXTURES) {
  test(`${file} in a ZIP or as an Excel file gives the payments of the file itself`, async () => {
    const input = await fixtureBytes(file), text = decodeBankFile(input), options = optionsFor(home);
    const layout = readingsOfUnknownFile(input, [], options)[0].layout;
    const own = readBankFile(input, [layout], options).transactions;
    const byDay = (payments: readonly BankTxn[]) => [...payments].sort((a, b) => (a.bookingDate < b.bookingDate ? -1 : a.bookingDate > b.bookingDate ? 1 : 0));
    const zipped = zipSync({ [file]: input });
    assert.deepEqual(readingsOfUnknownFile(zipped, [], options)[0].layout, layout);
    const fromZip = readBankFile(zipped, [layout], options);
    assert.deepEqual(new Map(fromZip.transactions.map((t) => [t.externalId, t])), new Map(own.map((t) => [t.externalId, t])));
    assert.deepEqual(days(fromZip.transactions), days(byDay(own)));
    // A sheet has no separator of its own: its first reading is asked for again.
    const rows: string[][] = parse(text, { relax_column_count: true, skip_empty_lines: false });
    const width = Math.max(...rows.map((row) => row.length));
    const book = new Uint8Array(bankWorkbook(rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""))));
    const [first] = readingsOfUnknownFile(book, [], options);
    const fromExcel = readBankFile(book, [first.layout], options);
    assert.deepEqual(fromExcel.transactions.map((t) => [t.bookingDate, t.amount, t.currency]), own.map((t) => [t.bookingDate, t.amount, t.currency]));
    for (const read of [fromZip, fromExcel]) assert.deepEqual([read.skipped, read.skippedBookedCount], [skipped, undefined]);
  });
}

// --- dates with month names ---
test("a month-name date is a day, an English month and a four-digit year", () => {
  const read = (value: string) => parseDate(value, "DD MMM YYYY");
  for (const [value, day] of [
    ["13 Nov 2026", "2026-11-13"], ["13-Nov-2026", "2026-11-13"], ["13 November 2026", "2026-11-13"], ["3 Sept 2026", "2026-09-03"],
    ["03 Sep 2026", "2026-09-03"], ["03-SEPTEMBER-2026", "2026-09-03"], ["1 may 2026", "2026-05-01"], ["29 Feb 2028", "2028-02-29"],
    [" 13 Nov 2026 ", "2026-11-13"], ["13 Nov 2026 09:41", "2026-11-13"], ["13 Nov 2026, 09:41", "2026-11-13"],
    ...monthNames.map((month, i) => [`5 ${month} 2026`, `2026-${String(i + 1).padStart(2, "0")}-05`]),
  ]) assert.equal(read(value), day, value);
  for (const value of ["31 Nov 2026", "29 Feb 2026", "0 Nov 2026", "13 Nov 26", "13 Nov 20265", "Nov 13, 2026", "Nov 2026", "13 Okt 2026", "13 Dezember 2026",
    "13 Novem 2026", "13 No 2026", "13Nov2026", "13/Nov/2026", "13.Nov.2026", "13  Nov 2026", "13 11 2026", "13 Nov 1969", "13 Nov 2101", "113 Nov 2026"]) {
    assert.equal(read(value), null, value);
  }
});

test("a month-name file reads with reader options, saved or guessed, and is refused without them", async () => {
  const input = await fixtureBytes("uk-month-names.csv");
  assert.throws(() => readBankFile(input), { code: "noTable" });
  assert.deepEqual(readingsOfUnknownFile(input), []);
  const layout = readBankFile(input, [], GBP).needsLayout!.layout!;
  assert.equal(layout.dateFormat, "DD MMM YYYY");
  assert.equal(readCsv(decodeBankFile(input), layout, GBP).transactions.length, 15);
  assert.deepEqual(shareableLayout(layout), { ok: false, reason: "invalid" }, "such a layout can't be shared");
  assert.ok(shareableLayout({ ...layout, dateFormat: "DD/MM/YYYY" }).ok);
});

test("month names count as dates only in a file without a column of other dates", () => {
  // The value date and the text start with month-name dates: the columns stay what they are.
  const german = table("Buchungstag;Info;Verwendungszweck;Betrag", "03.02.2026;13 Nov 2026;5 Sep 2026 Quarzmarkt;-12,50", "04.02.2026;14 Nov 2026;6 Sep 2026 Hofladen;-3,20");
  const guess = guessCsvLayout(german, { defaultCurrency: "EUR" });
  assert.deepEqual(guess.columns.map(({ kind }) => kind), ["date", "text", "text", "amount"]);
  assert.deepEqual(guess.layout?.columns, { ...guess.layout?.columns, date: 0, text: [2], amount: 3 });
  // A line above the table that names a day does not make its neighbour the header.
  const preamble = table("Konto;Inhaber;Stand", "Giro;Alex Beispiel;13 Nov 2026", "Buchungstag;Verwendungszweck;Betrag", "03.02.2026;Quarzmarkt;-12,50");
  assert.equal(guessCsvLayout(preamble, { defaultCurrency: "EUR" }).headerRow, 2);
  const account = table("Account,Type,From", "0001,Current,01/11/2026", "", "Date,Description,Amount", "13 Nov 2026,Quarzmarkt,-12.50");
  assert.deepEqual(days(guessCsvLayout(account, GBP).preview), ["2026-11-13"]);
  // The other way round: another date in a text doesn't hide the month names.
  const uk = table("Date,Description,Amount", "13 Nov 2026,Quarzmarkt,-12.50", "14 Nov 2026,12/11/2026 Hofladen,-3.20", "15 Nov 2026,Quarzbahn,-4.00");
  assert.deepEqual(days(guessCsvLayout(uk, GBP).preview), ["2026-11-13", "2026-11-14", "2026-11-15"]);
});

test("a month-name file keeps the checks of every other file", () => {
  const text = table("Date,Description,Amount,Balance", "13 Nov 2026,Quarzmarkt,-12.50,87.50", "14 Nov 2026,Hofladen,-3.20,84.30");
  const layout = guessCsvLayout(text, GBP).layout!;
  assert.throws(() => readBankText(text + "15 Nov 2026,Quarzbahn\n", [layout], GBP), /cut off/);
  assert.throws(() => readBankText(text + "15/11/2026,Quarzbahn,-1.00,83.30\n", [layout], GBP), /mixes incompatible formats/);
  const headerless = "13 Nov 2026,Quarzmarkt,-12.50\n14 Nov 2026,Hofladen,-3.20\n";
  const first = readingsOfUnknownFile(bytes(headerless), [], GBP)[0];
  assert.deepEqual(amounts(readBankText(headerless, [first.layout], GBP).transactions), ["-12.50", "-3.20"]);
});

// --- amounts ---
test("an amount cell takes the forms banks write, and nothing that is no amount", () => {
  const read = (value: string) => { const { amount, unit } = readMonetaryCell(value, "en"); return [amount, unit.kind === "valid" ? unit.code : undefined]; };
  for (const [value, amount, code] of [["£19.99", "19.99", "GBP"], ["-£19.99", "-19.99", "GBP"], ["£-19.99", "-19.99", "GBP"], ["£1,250.00", "1250.00", "GBP"],
    ["$1,250.00", "1250.00"], ["(12.34)", "-12.34"], ["\u221212.34", "-12.34"], ["\u201312.34", "-12.34"], ["12.34 USD", "12.34", "USD"], ["GBP 12.34", "12.34", "GBP"],
    ["-50", "-50.00"], ["-2.9", "-2.90"], ["1,932.00", "1932.00"]] as const) assert.deepEqual(read(value), [amount, code], value);
  for (const value of ["13/10/2026", "13 Nov 2026", "20-00-00 12345678", "'30-00-00", "DEB", "£", "$", "-", "--12.50", "12.50.00", "1,2,3", "12.50abc", ""]) {
    assert.equal(read(value)[0], null, value);
  }
  // A bare account number is a number like any other: the column it is in tells it from money.
  assert.equal(read("12345678")[0], "12345678.00");
});

// --- "Debit Amount" and "Credit Amount" with whole amounts ---
const pairOf = (rows: string[], options: ReaderOptions, header = "Debit Amount,Credit Amount") => {
  const text = table(`Date,Description,${header}`, ...rows.map((row, i) => `2026-02-${10 + i},Fiktiv ${i + 1},${row}`));
  try {
    const { layout } = guessCsvLayout(text, options);
    return layout ? [layout.columns.debit, layout.columns.credit] : null;
  } catch (error) {
    assert.equal((error as { code?: string }).code, "unknown", "one side alone leaves most rows unread");
    return null;
  }
};
const PAIR = [2, 3];

test("decimals on one side of Debit Amount and Credit Amount are enough for a GBP or USD home", () => {
  for (const rows of [["12.50,", ",2150", "3.10,"], ["12,", ",2150.25", "3,"], ["12,", "5,", "40,", "3.10,", ",200"], ["-12.50,", ",2150", "-3,"]]) {
    for (const home of ["GBP", "USD"]) assert.deepEqual(pairOf(rows, { defaultCurrency: home }), PAIR, `${home} ${rows}`);
    for (const options of [{ defaultCurrency: "EUR" }, {}, { defaultCurrency: "EUR", assumedCurrency: "GBP" }]) assert.notDeepEqual(pairOf(rows, options), PAIR, `not ${JSON.stringify(options)} ${rows}`);
  }
  assert.deepEqual(pairOf(["12.50,", ",2150", "3.10,"], { defaultCurrency: "GBP", assumedCurrency: "EUR" }), PAIR, "the home counts, not the choice for one file");
  assert.deepEqual(pairOf(["12,", ",2150", "3,"], { defaultCurrency: "GBP", assumedCurrency: "JPY" }), PAIR, "yen have no decimals");
  // Whole amounts on both sides say nothing about a decimal mark.
  assert.notDeepEqual(pairOf(["12,", ",2150", "3,"], GBP), PAIR);
});

test("the other conditions for a pair stay with a GBP home", () => {
  for (const [header, rows] of [
    ["Debit Amount,Credit Amount,Amount", ["12.50,,-12.50", ",2150,2150", "3.10,,-3.10"]], // another amount column
    ["Debit Amount,Credit Amount", ["12.50,", ",-2150", "3.10,"]], // money in with a minus
    ["Debit Amount,Credit Amount", ["12.50,", ",2150", "-3,"]], // money out with and without a minus
    ["Debit Amount,Credit Amount", ["12.50,10", ",2150", "3.10,"]], // both sides filled
    ["Debit Amount (GBP),Credit Amount (EUR)", ["12.50,", ",2150", "3.10,"]], // two currencies
    ["Debit Amount,Credit Amount,Balance", ["12.50,,112.50", ",20,92.50", "3.10,,95.60"]], // a balance the other way round
  ] as const) assert.notDeepEqual(pairOf([...rows], GBP, header), PAIR, `${header} ${rows}`);
});

test("one unreadable amount leaves the pair and its row unread", () => {
  assert.deepEqual(pairOf(["12.50,", ",2l50", "3.10,"], GBP), PAIR);
  assert.notDeepEqual(pairOf(["12.50,", ",2l50", "3.10,"], { defaultCurrency: "EUR" }), PAIR);
  assert.notDeepEqual(pairOf(["12.50,see note", ",2150", "3.10,"], GBP), PAIR, "beside a filled side it is no money column");
  assert.notDeepEqual(pairOf(["12.50,", ",2l50", ",3l", "3.10,"], GBP), PAIR, "two in a short file");
  const long = Array.from({ length: 18 }, (_, i) => (i % 9 ? `${i}.50,` : `,${i + 1}00`));
  assert.deepEqual(pairOf([...long, ",2l50", ",3l"], GBP), PAIR, "up to a tenth");
});

// --- bookings the reader could not read ---
for (const [file, written, damaged] of [
  ["monzo.csv", ",-23.45,GBP,-23.45", ",-23.4S,GBP,-23.45"], ["lloyds.csv", ",,2150,", ",,21S0,"], ["lloyds.csv", ",28.75,,", ",2B.75,,"],
  ["barclays-uk.csv", ",-17.25,", ",-17.2S,"], ["uk-month-names.csv", '"£', '"£?'], ["chase.csv", ",-61.20,", ",-61.2O,"],
  ["chase-card.csv", ",-98.00,", ",-9B.00,"], ["bofa.csv", '"-47.30"', '"-47.3O"'],
] as const) {
  test(`${file}: a damaged amount (${damaged}) leaves one booking out and counts it`, async () => {
    const { home, skipped = 0, firstRow } = BANK_FIXTURES.find((fixture) => fixture.file === file)!, options = optionsFor(home);
    const whole = decodeBankFile(await fixtureBytes(file)), start = whole.split("\n").slice(0, firstRow).join("\n").length;
    const text = whole.slice(0, start) + whole.slice(start).replace(written, damaged);
    assert.notEqual(text, whole);
    const layout = readingsOfUnknownFile(bytes(whole), [], options)[0].layout;
    const all = readBankText(whole, [layout], options).transactions;
    for (const saved of [layout, readingsOfUnknownFile(bytes(text), [], options)[0].layout]) {
      const read = readBankText(text, [saved], options);
      assert.equal(read.skippedBookedCount, 1);
      assert.equal(read.skipped, skipped + 1);
      assert.equal(read.transactions.length, all.length - 1);
      assert.deepEqual(saved.columns, layout.columns, "the first reading keeps its columns");
      const ids = new Set(all.map((t) => t.externalId));
      assert.ok(read.transactions.every((t) => ids.has(t.externalId)), "every other payment as before");
    }
    assert.equal(readCsv(text, layout, options).skippedBookedCount, 1);
    assert.equal(readBankText(text, [layout]).skippedBookedCount, undefined, "only with reader options");
  });
}

const unread = (text: string, options: ReaderOptions, saved: CsvLayout[] = []) => {
  const read = readBankText(text, saved, options);
  return [read.transactions.length, read.skippedBookedCount ?? 0, read.skipped];
};

test("a row counts as an unread booking by its day and its amount", () => {
  const rows = (...extra: string[]) => table("Date,Description,Amount,Balance",
    "2026-11-02,Quarzmarkt,-12.50,87.50", "2026-11-03,Hofladen,-3.20,84.30", "2026-11-04,Quarzbahn,-4.00,80.30", ...extra);
  const saved = [guessCsvLayout(rows(), GBP).layout!];
  for (const [row, counted] of [
    ["2026-11-05,Quarzmarkt,-1O.00,70.30", 1], ["2026-11-05,Quarzmarkt,,70.30", 1], ["2026-11-31,Quarzmarkt,-10.00,70.30", 1],
    ["2026-11-05,Quarzmarkt,n/a,70.30", 1], ["20261-11-05,Quarzmarkt,-10.00,70.30", 1],
    ["2026-11-05,Beginning balance as of 11/05/2026,,70.30", 0], ["2026-11-05,BALANCE BROUGHT FORWARD,,70.30", 0], ["2026-11-05,Endsaldo,,70.30", 0],
    ["2026-11-05,Closing balance,--,70.30", 0], ["Total,,-19.70,", 0], ["Summe,,-19.70,", 0], ["pending,Quarzmarkt,-10.00,", 0], [",Quarzmarkt,-10.00,", 0],
    [",,,", 0], ["Downloaded 05/11/2026,,,", 0], ["31/31/2026,no amount either,,", 0], ["2026-11-05,Card check,0.00,80.30", 0],
  ] as const) assert.deepEqual(unread(rows(row), GBP, saved), [3, counted, row === ",,," ? 0 : 1], row);
});

test("a German row that names a balance is no unread booking", () => {
  const rows = (...extra: string[]) => table("Buchungstag;Buchungstext;Verwendungszweck;Betrag", "02.11.2026;Lastschrift;Quarzmarkt;-12,50",
    "03.11.2026;Lastschrift;Hofladen;-3,20", "04.11.2026;Gutschrift;Quarzbahn;4,00", ...extra);
  const options = { defaultCurrency: "EUR" }, saved = [guessCsvLayout(rows(), options).layout!];
  for (const text of ["Saldovortrag", "Anfangsbestand", "Endbestand", "Schlusssaldo", "Tagessaldo", "Übertrag", "U\u0308bertrag", "Uebertrag", "ÜBERTRAG 01.11.2026",
    "Übertrag vom 01.11.2026", "Endsaldo", "Tagessaldo 05.11.2026", "Neuer Endbestand"]) {
    for (const row of [`05.11.2026;${text};;`, `05.11.2026;;${text};-`]) assert.deepEqual(unread(rows(row), options, saved), [3, 0, 1], row);
    assert.deepEqual(unread(rows(`05.11.2026;${text};;12,E4`), options, saved), [3, 1, 1], `${text} with something written as its amount`);
  }
  for (const row of ["05.11.2026;Übertrag / Überweisung;Hofladen;", "05.11.2026;Gutschrift;Übertrag vom Girokonto;", "05.11.2026;Lastschrift;Datenübertragung;",
    "05.11.2026;Lastschrift;Bestandskunde;"]) assert.deepEqual(unread(rows(row), options, saved), [3, 1, 1], row);
});

test("a damaged amount beside a zero, or a filled other side, is an unread booking", () => {
  for (const [header, options, mark] of [
    ["Date;Description;Debit;Credit", GBP, "."], ["Date;Description;Debit Amount;Credit Amount", GBP, "."],
    ["Date;Description;Debit Amount;Credit Amount", { defaultCurrency: "USD" }, "."], ["Datum;Text;Soll;Haben", { defaultCurrency: "EUR" }, ","],
  ] as const) {
    const zero = `0${mark}00`;
    const file = (...extra: string[]) => table(header, ...Array.from({ length: 12 }, (_, i) => [`2026-11-${String(i + 1).padStart(2, "0")}`,
      `Quarzmarkt ${i + 1}`, ...(i % 3 ? [`${i}${mark}50`, zero] : [zero, `${i + 1}0${mark}25`])].join(";")), ...extra);
    const whole = guessCsvLayout(file(), options).layout!;
    assert.deepEqual([whole.columns.debit, whole.columns.credit], PAIR, header);
    for (const [row, counted] of [
      [`BROKEN;${zero}`, 1], [`${zero};BROKEN`, 1], [`12${mark}5O;0`, 1], [`0;12${mark}5O`, 1], ["BROKEN;", 1], [";BROKEN", 1], ["BROKEN;BROKEN", 1],
      [`${zero};${zero}`, 0], [`;${zero}`, 0], [`${zero};`, 0], [`-;${zero}`, 0], [`EUR;${zero}`, 0], [";", 1],
    ] as const) {
      const text = file(`2026-11-20;Quarzmarkt;${row}`), label = `${header} ${row}`;
      const first = readingsOfUnknownFile(bytes(text), [], options)[0].layout;
      assert.deepEqual(first.columns, whole.columns, label);
      for (const layout of [whole, first]) assert.deepEqual(unread(text, options, [layout]), [12, counted, 1], label);
      assert.equal(readBankText(text, [whole]).skippedBookedCount, undefined, "only with reader options");
    }
    // Which of the two is right can't be told, so the booking isn't read from one side alone.
    assert.deepEqual(unread(file(`2026-11-20;Quarzmarkt;1x0${mark}00;5${mark}00`), options, [whole]), [12, 1, 1], header);
    assert.deepEqual(unread(file(`2026-11-20;Quarzmarkt;EUR;5${mark}00`), options, [whole]), [13, 0, 0], "a currency alone is no amount");
  }
});

test("a signed amount that reads is the booking, whatever a debit or credit column beside it holds", () => {
  const columns = { date: 0, text: [1], amount: 2 };
  for (const [layout, options] of [
    [{ version: 1, separator: ",", header: ["Date", "Description", "Amount", "Debit", "Credit"], dateFormat: "YYYY-MM-DD", numberFormat: "en", columns }, GBP],
    [{ version: 1, separator: ";", header: ["Datum", "Text", "Betrag", "Soll", "Haben"], dateFormat: "YYYY-MM-DD", numberFormat: "de", columns }, { defaultCurrency: "EUR" }],
  ] as const satisfies readonly (readonly [CsvLayout, ReaderOptions])[]) {
    const { separator, header } = layout, cell = (amount: string) => layout.numberFormat === "de" ? amount.replace(".", ",") : amount;
    const rows = (...ends: [string, string, string][]) => [[...header], ...ends.map(([amount, debit, credit], i) =>
      [`2026-11-0${i + 2}`, `Quarzmarkt ${i + 1}`, cell(amount), debit, credit])];
    const all = rows(["-12.50", "memo", ""], ["-3.20", "8.1O", "0"], ["4.00", "", "x"], ["-5.10", "", ""]);
    // With an amount that is blank or damaged itself the row is still an unread booking.
    const damaged = rows(["-12.50", "", ""], ["-3.20", "", ""], ["", "memo", ""], ["4.0O", "", ""]);
    for (const beside of [{ debit: 3 }, { credit: 4 }, { debit: 3, credit: 4 }]) {
      const saved: CsvLayout[] = [{ ...layout, columns: { ...columns, ...beside } }], label = `${header} ${JSON.stringify(beside)}`;
      const files = (cells: string[][]) => {
        const text = cells.map((row) => row.join(separator)).join("\n");
        return [readBankText(text, saved, options), readCsv(text, saved[0], options), readBankFile(zipOf({ "a.csv": text }), saved, options),
          readBankFile(new Uint8Array(bankWorkbook(cells)), saved.map((one) => ({ ...one, separator: ";" })), options)];
      };
      for (const read of files(all)) assert.deepEqual([amounts(read.transactions), read.skippedBookedCount], [["-12.50", "-3.20", "4.00", "-5.10"], undefined], label);
      for (const read of files(damaged)) assert.deepEqual([amounts(read.transactions), read.skippedBookedCount], [["-12.50", "-3.20"], 2], label);
    }
  }
});

test("a layout in the wrong number format asks beside zeros as beside blanks", () => {
  const text = (other: string) => table("Datum;Text;Soll;Haben", ...["12", "8.75", "9.20", "4.10"].map((debit, i) => `0${i + 1}.11.2026;Quarzmarkt;${debit};${other}`));
  const layout: CsvLayout = { version: 1, separator: ";", header: ["Datum", "Text", "Soll", "Haben"], dateFormat: "DD.MM.YYYY", numberFormat: "de",
    columns: { date: 0, text: [1], debit: 2, credit: 3 } };
  for (const other of ["", "0"]) {
    const { needsLayout, transactions } = readBankText(text(other), [layout], GBP);
    assert.deepEqual([needsLayout?.unsure, needsLayout?.layout?.numberFormat, transactions], [["numberFormat"], "en", []], `"${other}"`);
    assert.deepEqual(amounts(readBankText(text(other), [needsLayout!.layout!], GBP).transactions), ["-12.00", "-8.75", "-9.20", "-4.10"]);
  }
});

test("a row that is not booked yet counts as no unread booking", () => {
  const booked = table("Date,Description,Amount,Status", "2026-11-02,Quarzmarkt,-12.50,Booked", "2026-11-03,Hofladen,-3.20,Booked");
  const saved = [guessCsvLayout(booked, GBP).layout!];
  assert.deepEqual(unread(booked + "2026-11-04,Quarzbahn,n/a,Pending\n2026-11-05,Quarzbahn,n/a,Declined\n", GBP, saved), [2, 0, 2]);
});

test("known banks, VR Bank's file and Excel count unread bookings too", async () => {
  const eur = { defaultCurrency: "EUR" };
  const vr = decodeBankFile(new Uint8Array(await readFile(new URL("fixtures/vrbank.csv", import.meta.url))));
  assert.deepEqual(unread(vr.replace(";12,34;", ";12,E4;"), eur), [1, 1, 1]);
  const n26 = decodeBankFile(new Uint8Array(await readFile(new URL("fixtures/banks/n26.csv", import.meta.url))));
  const known = readBankText(n26, [], eur);
  assert.ok(known.bank && !known.skippedBookedCount);
  const damaged = readBankText(n26.replace(",-36.40,", ",-36.4O,"), [], eur);
  assert.deepEqual([damaged.transactions.length, damaged.skippedBookedCount], [known.transactions.length - 1, 1]);

  const sheet = [["Date", "Description", "Amount"], ["2026-11-02", "Quarzmarkt", "-12.50"], ["2026-11-03", "Hofladen", "-3.20"], ["2026-11-04", "Quarzbahn", "-4.00"]];
  const [first] = readingsOfUnknownFile(new Uint8Array(bankWorkbook(sheet)), [], GBP);
  const workbook = new Uint8Array(bankWorkbook(sheet.map((row) => row.map((cell) => cell.replace("-4.00", "-4.O0")))));
  const read = readBankFile(workbook, [first.layout], GBP);
  assert.deepEqual([read.transactions.length, read.skippedBookedCount], [2, 1]);
});

test("a ZIP adds up the unread bookings of its members", () => {
  const iban = "GB70FICT00000012345678";
  const member = (day: number, amount: string) => table("Date,Description,Amount,Account IBAN",
    `2026-11-0${day},Quarzmarkt,-12.50,${iban}`, `2026-11-0${day + 1},Hofladen,${amount},${iban}`);
  const layout: CsvLayout = { version: 1, separator: ",", header: ["Date", "Description", "Amount", "Account IBAN"],
    dateFormat: "YYYY-MM-DD", numberFormat: "en", columns: { date: 0, text: [1], amount: 2, accountIban: 3 } };
  const zip = (...members: string[]) => readBankFile(zipOf(Object.fromEntries(members.map((text, i) => [`${i}.csv`, text]))), [layout], GBP);
  const count = (file: BankFile) => [file.transactions.length, file.skippedBookedCount];
  assert.deepEqual(count(zip(member(2, "-3.20"), member(4, "-4.20"))), [4, undefined]);
  assert.deepEqual(count(zip(member(2, "-3.20"), member(4, "-4.2O"))), [3, 1]);
  assert.deepEqual(count(zip(member(2, "-3.2O"), member(4, "-4.2O"))), [2, 2]);
  assert.deepEqual(count(zip(member(2, "-3.2O"))), [1, 1]);
});

// --- number formats the decimals leave open ---
const amountTable = (header: string, ...cells: string[]) => table(`Date,Description,${header}`,
  ...cells.map((cell, i) => `2026-11-${String(i + 2).padStart(2, "0")},Quarzmarkt ${i + 1},${/[,;]/.test(cell) ? `"${cell}"` : cell}`));

function bothFormats(text: string, options: ReaderOptions) {
  const guess = guessCsvLayout(text, options);
  const readings = readingsOfUnknownFile(bytes(text), [], options);
  const other = readings.find(({ reason }) => reason === "numberFormat");
  assert.deepEqual(readings[0].layout, guess.layout);
  assert.deepEqual(readings[0].preview, guess.preview);
  assert.equal(guess.unsure.includes("numberFormat"), other !== undefined, "unsure exactly when the other format is offered");
  for (const { layout } of [readings[0], ...(other ? [other] : [])]) {
    const read = readBankText(text, [JSON.parse(JSON.stringify(layout))], options);
    assert.equal(read.needsLayout, undefined, "a confirmed format is not asked again");
  }
  return { guess, first: readings[0], other, read: (layout: CsvLayout) => readBankText(text, [layout], options).transactions };
}

test("comma groups in whole amounts read as thousands first, the decimal comma stays offered", () => {
  const text = amountTable("Amount (GBP)", "-40", "-15", "-7", "-30", "-8", "2,100", "1,000");
  for (const options of [GBP, { defaultCurrency: "EUR" }, { ...GBP, hints: { decimalMark: "," } }] as const) {
    const { guess, first, other, read } = bothFormats(text, options);
    assert.equal(guess.layout?.numberFormat, "en");
    assert.deepEqual(amounts(read(first.layout)), ["-40.00", "-15.00", "-7.00", "-30.00", "-8.00", "2100.00", "1000.00"]);
    assert.deepEqual(amounts(read(other!.layout)), ["-40.00", "-15.00", "-7.00", "-30.00", "-8.00", "2.10", "1.00"]);
    assert.deepEqual([amounts(first.preview)[0], amounts(other!.preview)[0]], ["2100.00", "2.10"], "both start with the first payment that differs");
    assert.deepEqual(amounts(first.preview).slice(1), ["-40.00", "-15.00", "-7.00", "-30.00"]);
    assert.deepEqual(read(first.layout).map((t) => t.externalId), read(other!.layout).map((t) => t.externalId), "the same ids either way");
  }
});

test("dot groups in whole euros stay German, the decimal point is offered", () => {
  const text = "Datum;Text;Betrag (EUR)\n02.11.2026;Quarzmarkt;-40\n03.11.2026;Hofladen;1.000\n04.11.2026;Quarzbahn;-15\n";
  for (const hints of [undefined, { decimalMark: "." }] as const) {
    const { guess, first, other, read } = bothFormats(text, { defaultCurrency: "EUR", hints });
    assert.equal(guess.layout?.numberFormat, "de");
    assert.deepEqual(amounts(read(first.layout)), ["-40.00", "1000.00", "-15.00"]);
    assert.deepEqual(amounts(read(other!.layout)), ["-40.00", "1.00", "-15.00"]);
    assert.deepEqual([amounts(first.preview)[0], amounts(other!.preview)[0]], ["1000.00", "1.00"]);
  }
});

test("a decimal hint decides only what decimals and groups leave open", () => {
  const formatOf = (cells: string[], decimalMark?: "," | ".") =>
    bothFormats(amountTable("Amount (GBP)", ...cells), { ...GBP, hints: { decimalMark } }).guess.layout?.numberFormat;
  for (const [cells, without, comma, point] of [
    [["-40", "2100"], "de", "de", "en"], // nothing to go by, and nothing to ask: both formats give the same amounts
    [["-1,200", "2.100"], "de", "de", "en"], // one group each way
    [["-40", "2,100"], "en", "en", "en"], [["-40", "2.100"], "de", "de", "de"],
    [["-4,50", "-1"], "de", "de", "de"], [["-4.50", "-1"], "en", "en", "en"],
  ] as const) {
    assert.deepEqual([formatOf([...cells]), formatOf([...cells], ","), formatOf([...cells], ".")], [without, comma, point], cells.join(" "));
  }
  assert.equal(bothFormats(amountTable("Amount (GBP)", "-40", "2100"), GBP).other, undefined);
});

test("a name or a note that looks like a currency code decides nothing about the amounts", () => {
  const file = (payee: string, note: string, heading = "Notes", amount = "2,100") => table(`Date,Payee,Amount (GBP),${heading}`,
    `2026-11-02,${payee},-40,${note}`, `2026-11-03,Hofladen,"${amount}",`, "2026-11-04,Quarzbahn,-15,");
  for (const [payee, note, heading] of [
    ["Lydia Brown", ""], ["Jodie", ""], ["Biffa", ""], ["Asterisk Books", ""], ["Quarzmarkt", "JPY"], ["Quarzmarkt", "JPY trip"], ["Quarzmarkt", "KWD 5"],
    ["Quarzmarkt", "Kiosk", "Notes (JPY)"], ["Quarzmarkt", "JPY", "Channel"],
  ] as const) {
    const label = `${payee} ${note} ${heading}`;
    const { guess, first, other, read } = bothFormats(file(payee, note, heading), GBP);
    assert.equal(guess.layout?.numberFormat, "en", label);
    assert.deepEqual(amounts(read(first.layout)), ["-40.00", "2100.00", "-15.00"], label);
    assert.deepEqual(amounts(read(other!.layout)), ["-40.00", "2.10", "-15.00"], label);
    assert.equal(bothFormats(file(payee, note, heading, "2100"), { ...GBP, hints: { decimalMark: "." } }).guess.layout?.numberFormat, "en", `${label}, by the hint`);
  }
});

test("a payment's own currency without two decimals decides what its group can be", () => {
  const rows = (amount: (value: string) => string, ...rest: string[]) => ["-40", "2,100", "-15"].map((value, i) =>
    ["2026-11-0" + (i + 2), `Quarzmarkt ${i + 1}`, `"${amount(value)}"`, ...rest].join(","));
  for (const [name, text, options, read, asks = false] of [
    ["a code beside the numbers", table("Date,Payee,Amount", ...rows((v) => `JPY ${v}`)), GBP, "2100.00"],
    ["a currency column", table("Date,Payee,Amount,Currency", ...rows(String, "JPY")), GBP, "2100.00"],
    ["the amounts' heading", table("Date,Payee,Amount (KWD)", ...rows(String)), GBP, "2.10", true],
    ["the person's choice", table("Date,Payee,Amount", ...rows(String)), { ...GBP, assumedCurrency: "JPY" }, "2100.00"],
  ] as const) {
    const guess = guessCsvLayout(text, options);
    assert.equal(guess.layout?.numberFormat, "de", name);
    assert.equal(guess.unsure.includes("numberFormat"), asks, name);
    assert.equal(guess.preview.find(({ description }) => description === "Quarzmarkt 2")?.amount, read, name);
  }
});

test("only the payments' own cells and their own currency decide an open number format", () => {
  const file = (rest: string, amount = "-2,100", heading = "Amount (GBP)", ...cells: string[]) =>
    ["Date;Payee;" + [heading, ...rest ? [rest] : []].join(";"), ["2026-03-13", "Kiesel", amount, ...cells].join(";")].join("\n") + "\n";
  // No other column has a say, whatever it holds or is called.
  for (const [rest, ...others] of [["Remarks", "JPY 200"], ["Remarks", "JPY 2,300"], ["Remarks", "KWD 1,250"], ["Remarks (JPY)", "200"], ["Project (JPY)", ""], ["Project (JPY)", "7"],
    ["Fee;Fee Currency", "0", "JPY"], ["Budget;Remarks", "JPY 200", "KWD 5"], ["Original Amount (JPY)", ""], ["Balance (JPY)", ""], ["Account Currency", "JPY"]]) {
    const text = file(rest, "-2,100", "Amount (GBP)", ...others), label = `${rest} ${others}`;
    const { guess, first, other, read } = bothFormats(text, GBP);
    assert.deepEqual([guess.layout?.numberFormat, amounts(read(first.layout))], ["en", ["-2100.00"]], label);
    assert.deepEqual(amounts(read(other!.layout)), ["-2.10"], label);
    const rows = text.trimEnd().split("\n").map((row) => row.split(";"));
    for (const packed of [zipOf({ "a.csv": text }), new Uint8Array(bankWorkbook(rows))]) {
      const readings = readingsOfUnknownFile(packed, [], GBP);
      assert.deepEqual(readings.slice(0, 2).map(({ reason, preview }) => [reason, preview[0].amount]), [[null, "-2100.00"], ["numberFormat", "-2.10"]], label);
    }
  }
  // The payments' own currency with three decimals puts the decimals first, also under a heading that names no amount.
  for (const [text, options] of [
    [file("Remarks", "-2,100", "Amount (KWD)", "GBP 200"), GBP], [file("Remarks", "-2,100 KWD", "Amount", "GBP 200"), GBP], [file("Remarks", "-2,100 KWD", "Movement", "GBP 200"), GBP],
    [file("Currency;Remarks", "-2,100", "Amount", "KWD", "GBP 200"), GBP], [file("Debit Currency;Credit", "2,100", "Debit", "KWD", ""), GBP],
  ] as const) {
    const { first, other } = bothFormats(text, options);
    assert.deepEqual([first.layout.numberFormat, first.preview[0].amount, other?.preview[0].amount], ["de", "-2.10", "-2100.00"], text);
  }
  const pounds = bothFormats(file("Remarks", "-2,100 GBP", "Amount", "7"), { ...GBP, assumedCurrency: "KWD" });
  assert.deepEqual([pounds.first.preview[0].amount, pounds.other?.preview[0].amount], ["-2100.00", "-2.10"], "the code beside the amount, not the proposed one");
  // Whole amounts without a currency of their own make no layout. The balance's currency says nothing about them.
  for (const code of ["KWD", "GBP"]) assert.equal(guessCsvLayout(file(`Balance (${code})`, "-2,100", "Amount", "7,300"), GBP).numberFormat, "en");
});

test("a guess without a layout names the number format a found layout would have", () => {
  const formatOf = (header: string, rows: string[], decimalMark?: "," | ".") => {
    const guess = guessCsvLayout(table(header, ...rows), { ...GBP, hints: { decimalMark } });
    return { ...guess, format: guess.layout ? guess.layout.numberFormat : guess.numberFormat };
  };
  const rows = (...cells: string[]) => cells.map((cell, i) => `2026-11-0${i + 2},Quarzmarkt ${i + 1},${cell}`);
  for (const [heading, cells, without, comma, point] of [
    ["", rows("12", "-8", "-7", '"-1,200"'), "en", "en", "en"], // groups with a comma
    ["", rows("12", "-8", "-7", "-1.200"), "de", "de", "de"], // groups with a point
    [",Balance", rows("12,112.50", "-8,104.50", "-7,97.50"), "en", "en", "en"], // decimals in another money column
    [",Balance", rows('12,"112,50"', '-8,"104,50"', '-7,"97,50"'), "de", "de", "de"],
    [",Balance", rows('"-1,200","2.500,50"', '-8,"2.492,50"', '-7,"2.485,50"'), "en", "en", "en"], // the amounts before the balance
    ["", rows("12", "-8", "-7", "-1200"), "de", "de", "en"], // only the hint, or nothing at all
  ] as const) {
    for (const [hint, expected] of [[undefined, without], [",", comma], [".", point]] as const) {
      const open = formatOf(`Date,Description,Amount${heading}`, [...cells], hint);
      const found = formatOf(`Date,Description,Amount (GBP)${heading}`, [...cells], hint);
      const label = `${cells.join(" ")} ${hint}`;
      assert.deepEqual([open.layout, open.missing, open.numberFormat], [null, ["amount"], expected], label);
      assert.equal(found.format, expected, `${label}: as with a found layout`);
      assert.ok(found.layout);
      assert.equal("numberFormat" in found, false, "a found layout has its own");
    }
  }
});

test("without reader options a guess without a layout names no number format", () => {
  const text = table("Date,Description,Amount", "2026-11-02,Quarzmarkt,12", '2026-11-03,Hofladen,"-1,200"');
  const guess = guessCsvLayout(text);
  assert.equal(guess.layout, null);
  assert.equal("numberFormat" in guess, false);
  assert.equal("numberFormat" in readBankText(text).needsLayout!, false);
  const file = readBankFile(bytes(text), [], GBP);
  assert.deepEqual([file.needsLayout?.layout, file.needsLayout?.numberFormat], [null, "en"], "and with them the file passes it on");
});

test("decimals decide without a question, and only in columns that can hold amounts", () => {
  const memo = table("Date,Description,Memo,Amount", '2026-11-02,Quarzmarkt,"12,50",-4.50', '2026-11-03,Hofladen,"7,20",-3.20', '2026-11-04,"9,99",,-15', '2026-11-05,Quarzbahn,"8,10",-2');
  for (const options of [GBP, { defaultCurrency: "EUR" }]) {
    const { guess, other } = bothFormats(memo, options);
    assert.equal(guess.layout?.numberFormat, "en");
    assert.deepEqual(amounts(guess.preview), ["-4.50", "-3.20", "-15.00", "-2.00"]);
    assert.equal(other, undefined);
  }
  const grouped = bothFormats(amountTable("Amount", "-4.50", "2,100.00", "1,300.00", "3,400"), GBP);
  assert.deepEqual(amounts(grouped.guess.preview), ["-4.50", "2100.00", "1300.00", "3400.00"]);
  assert.equal(grouped.other, undefined);
});

test("the other number format is offered only when it reads the same bookings", () => {
  const { guess, other } = bothFormats(amountTable("Amount (GBP)", "-40", "2,100", "1,234,567"), GBP);
  assert.deepEqual(amounts(guess.preview), ["-40.00", "2100.00", "1234567.00"]);
  assert.equal(other, undefined, "1,234,567 is no number with a decimal comma");
});

test("the other number format keeps a place among four readings", () => {
  // Day and month, the sign and the other party are open too.
  const text = table("Date,Description,Note,Amount (GBP)", "03/04/2026,Quarzmarkt,Milk and bread,40", '04/05/2026,Hofladen,Cheese,"2,100"', "05/06/2026,Quarzbahn,Ticket,15");
  const { guess } = bothFormats(text, GBP);
  assert.deepEqual(["dateFormat", "sign", "counterparty", "numberFormat"].filter((doubt) => !guess.unsure.includes(doubt)), []);
  const readings = readingsOfUnknownFile(bytes(text), [], GBP);
  // A thousandfold difference gets checked before the direction.
  assert.deepEqual(readings.map(({ reason }) => reason), [null, "dateFormat", "numberFormat", "invertSign"]);
  const without = readingsOfUnknownFile(bytes(text.replace('"2,100"', "2100")), [], GBP);
  assert.deepEqual(without.map(({ reason }) => reason), [null, "dateFormat", "invertSign", "counterpartyText"]);
});

test("a group is a whole number in a currency without decimals, and may have decimals in one with three", () => {
  for (const [code, first] of [["JPY", "-1200.00"], ["KWD", "-1.20"]]) {
    for (const [text, options] of [[amountTable("Amount", "-1,200", "-40"), { defaultCurrency: code }], [amountTable("Amount", "-1,200", "-40"), { ...GBP, assumedCurrency: code }],
      [amountTable(`Amount (${code})`, "-1,200", "-40"), GBP], [amountTable("Amount", `-1,200 ${code}`, `-40 ${code}`), GBP],
      [table("Date,Description,Amount,Currency", `2026-11-02,Quarzmarkt,"-1,200",${code}`, `2026-11-03,Hofladen,-40,${code}`), GBP]] as const) {
      const guess = guessCsvLayout(text, options);
      if (!guess.layout) continue; // whole amounts need a word for their currency
      assert.equal(guess.layout.numberFormat, "de", text);
      assert.equal(guess.preview[0].amount, first, text);
      assert.equal(guess.unsure.includes("numberFormat"), code === "KWD", text);
    }
  }
});

test("a layout read with thousands commas keeps them when it is shared", () => {
  const text = amountTable("Amount (GBP)", "-40", "2,100").replace("Amount (GBP)", "Amount").replace(/(-40|"2,100")/g, "$1").replace('"2,100"', '"£2,100"');
  const { first } = bothFormats(text, GBP);
  const shared = shareableLayout(first.layout);
  assert.ok(shared.ok, JSON.stringify(shared));
  assert.deepEqual(amounts(readBankText(text, [shared.layout], GBP).transactions), ["-40.00", "2100.00"]);
});

test("the UK and US bank files read in their own country give their answers", async () => {
  const answers = (await readdir(ukUsFolder)).filter((name) => name.endsWith(".read.json")).sort();
  assert.deepEqual(answers, UK_US_FIXTURES.map(({ file }) => `${file}.read.json`).sort(), "an answer for every file in the list");
  for (const fixture of UK_US_FIXTURES) assert.deepEqual(await currencyAnswer(fixture), await savedAnswer(fixture), fixture.file);
});

test("a layout says that its number format is settled where the booking ids have another one", () => {
  const formatOf = (text: string) => {
    const layout = guessCsvLayout(text, { defaultCurrency: "EUR" }).layout!;
    const shared = shareableLayout(layout);
    return [layout.numberFormat, layout.idNumberFormat, layout.commaGrouping, shared.ok && shared.layout.numberFormat];
  };
  // Numbers in a text column speak for a decimal comma, the amounts for a point.
  assert.deepEqual(formatOf(table("Date,Description,Memo,Amount", '2026-11-02,Quarzmarkt,"12,50",-4.50', '2026-11-03,Hofladen,"7,20",-3.20',
    '2026-11-04,Quarzbahn,"8,10",-2.10')), ["en", "de", "format", "en"]);
  assert.deepEqual(formatOf(table("Date,Description,Amount,Currency", '2026-11-02,Quarzmarkt,"-1,200",GBP', '2026-11-03,Quarzwerk,"250,000,000",GBP')),
    ["en", "de", "format", "en"]);
});

// --- what settles a number format, and what is asked ---
const ask = (file: BankFile) => file.needsLayout?.unsure.includes("numberFormat") ?? false;
const layoutOf = (header: string, numberFormat: "de" | "en", columns: CsvLayout["columns"] = { date: 0, text: [1], amount: 2 }): CsvLayout =>
  ({ version: 1, separator: ";", header: header.split(";"), dateFormat: "YYYY-MM-DD", numberFormat, columns });

test("a time, a zero or another amount leaves a payment's group open", () => {
  for (const [header, cells, first, second] of [
    ["Datum;Text;Betrag (EUR);Uhrzeit", ["-2.100;14.05"], "-2100.00", "-2.10"],
    ["Date;Payee;Amount (GBP);Original Amount (JPY)", ["-2,100;200"], "-2100.00", "-2.10"],
    ["Datum;Text;Betrag (EUR)", ["-2.100", "0.00"], "-2100.00", "-2.10"],
    ["Datum;Text;Betrag (EUR);Gebühr", ["-2.100;0.50"], "-2100.00", "-2.10"],
    ["Datum;Text;Betrag (EUR);Saldo", ["-2.100;1,234.56"], "-2100.00", "-2.10"],
    // The payment in the row that is left out for its date has no say.
    ["Datum;Text;Betrag (EUR)", ["-2.100", "-12.50"], "-2100.00", "-2.10"],
  ] as [string, string[], string, string][]) {
    const text = table(header, ...cells.map((cell, i) => `${i && cells[1] === "-12.50" ? "offen" : `2026-11-0${i + 2}`};Quarzmarkt ${i + 1};${cell}`));
    const { first: thousands, other } = bothFormats(text, { defaultCurrency: "EUR" });
    assert.deepEqual([thousands.preview[0].amount, other?.preview[0].amount], [first, second], text);
  }
});

test("payments that contradict each other are offered both ways, the format most of them prove first, else the hint's", () => {
  const readings = (cells: string[], decimalMark?: "," | ".") => {
    const text = table("Date;Payee;Amount (GBP)", ...cells.map((cell, i) => `2026-11-0${i + 2};Quarzmarkt ${i + 1};${cell}`));
    const { first, other } = bothFormats(text, { ...GBP, hints: { decimalMark } });
    return [first.layout.numberFormat, amounts(first.preview), other && amounts(other.preview)];
  };
  assert.deepEqual(readings(["-2,100", "-3.200"]), ["de", ["-2.10", "-3200.00"], ["-2100.00", "-3.20"]]);
  assert.deepEqual(readings(["-2,100", "-3.200"], "."), ["en", ["-2100.00", "-3.20"], ["-2.10", "-3200.00"]]);
  for (const hint of [undefined, ",", "."] as const) { // the other format can't read "-12,50" at all
    assert.deepEqual(readings(["-12,50", "-2,100"], hint), ["de", ["-2.10", "-12.50"], ["-2100.00"]]);
    assert.deepEqual(readings(["-12.50", "-2.100"], hint), ["en", ["-2.10", "-12.50"], ["-2100.00"]]);
  }
});

test("a mark that can't separate thousands proves the decimal mark", () => {
  for (const [cell, amount] of [["-0,500", "-0.50"], ["-1234,567", "-1234.567"], ["-12,5", "-12.50"]]) {
    const { guess, other } = bothFormats(table("Date;Payee;Amount (GBP)", `2026-11-02;Quarzmarkt;${cell}`, "2026-11-03;Hofladen;3.200"), { ...GBP, hints: { decimalMark: "." } });
    assert.deepEqual([guess.layout?.numberFormat, amounts(guess.preview), other], ["de", [amount, "3200.00"], undefined], cell);
  }
});

test("where every payment reads alike in both formats, the balance names it, then the hint", () => {
  for (const [header, balance, hint, format] of [
    ["Date;Payee;Amount (GBP);Balance", ";1.234,50", ".", "de"], ["Date;Payee;Amount (GBP);Balance", ";1,234.50", ",", "en"],
    ["Date;Payee;Amount (GBP);Balance", ";1234", ".", "en"], ["Date;Payee;Amount (GBP);Remarks", ";12,50", ".", "en"],
    ["Date;Payee;Amount (JPY)", "", ",", "de"],
  ] as const) {
    const cell = header.includes("JPY") ? "-2,100" : "-40"; // whole yen read as 2100 either way
    const { guess, other } = bothFormats(table(header, `2026-11-02;Quarzmarkt;${cell}${balance}`), { ...GBP, hints: { decimalMark: hint } });
    assert.deepEqual([guess.layout?.numberFormat, amounts(guess.preview), other], [format, [cell === "-40" ? "-40.00" : "-2100.00"], undefined], `${header} ${balance} ${hint}`);
  }
});

test("a saved layout asks where a payment is written as in the other number format, and nowhere else", () => {
  const header = "Date;Payee;Amount;Currency;Balance;Remarks", columns = { date: 0, text: [1], amount: 2, currency: 3, balance: 4 };
  const file = (cells: readonly string[]) => table(header, ...cells.map((cell, i) => `2026-11-0${i + 2};Quarzmarkt ${i + 1};${cell}`));
  const saved = (format: "de" | "en") => [layoutOf(header, format, columns)];
  for (const [format, cells, expected] of [
    ["de", ["-2.100;GBP;;"], ["-2100.00"]], ["en", ["-2,100;GBP;;"], ["-2100.00"]], ["de", ["-2,100;KWD;;"], ["-2.10"]], ["en", ["-2,100;KWD;;"], ["-2100.00"]],
    ["de", ["-2,100;JPY;;"], ["-2100.00"]], ["de", ["-40;GBP;1,234.50;12.50"], ["-40.00"]], ["de", ["-12,50;GBP;;", "-2,100;JPY;;"], ["-12.50", "-2100.00"]],
  ] as const) {
    const read = readBankText(file(cells), saved(format), GBP);
    assert.deepEqual([read.needsLayout, amounts(read.transactions)], [undefined, expected], `${format} ${cells}`);
    assert.deepEqual(readingsOfUnknownFile(bytes(file(cells)), saved(format), GBP), []);
  }
  for (const [format, cells, ...offered] of [
    ["de", ["-2,100;GBP;;"], ["-2100.00"], ["-2.10"]], ["en", ["-2.100;GBP;;"], ["-2100.00"], ["-2.10"]],
    ["de", ["-12,50;GBP;;", "-2,100;GBP;;"], ["-2.10", "-12.50"], ["-2100.00"]], ["de", ["-2,100;JPY;;", "-1,234;KWD;;"], ["-1.234", "-2100.00"], ["-1234.00", "-2100.00"]],
    ["en", ["-0,500;GBP;;", "-40;GBP;;"], ["-0.50", "-40.00"], ["-500.00", "-40.00"]],
    ["en", ["-12,50;GBP;;"], ["-12.50"]], // the layout's own format reads no payment
  ] as [("de" | "en"), string[], ...string[][]][]) {
    const text = file(cells), label = `${format} ${cells}`;
    for (const read of [readBankText(text, saved(format), GBP), readCsv(text, saved(format)[0], GBP), readBankFile(new Uint8Array(bankWorkbook(text.trimEnd().split("\n").map((row) => row.split(";")))), saved(format), GBP)]) {
      assert.deepEqual([read.transactions, read.needsLayout?.unsure, amounts(read.needsLayout!.preview)], [[], ["numberFormat"], offered[0]], label);
    }
    const readings = readingsOfUnknownFile(bytes(text), saved(format), GBP);
    assert.deepEqual(readings.map(({ preview }) => amounts(preview)), offered, label);
    assert.deepEqual(readings[0].layout, readBankText(text, saved(format), GBP).needsLayout?.layout, label);
    assert.throws(() => readBankFile(zipOf({ "a.csv": text, "b.csv": text }), saved(format), GBP), { code: "zipLayout" }, label);
  }
});

test("an answered layout reads its file, keeps its ids and asks again only for a file that contradicts it", () => {
  const file = (...cells: string[]) => table("Date;Payee;Amount (GBP)", ...cells.map((cell, i) => `2026-11-0${i + 2};Quarzmarkt ${i + 1};${cell}`));
  const [thousands, decimals] = readingsOfUnknownFile(bytes(file("-2,100")), [], GBP).map(({ layout }) => JSON.parse(JSON.stringify(layout)) as CsvLayout);
  const read = (layout: CsvLayout, ...cells: string[]) => readBankText(file(...cells), [layout], GBP);
  assert.deepEqual([amounts(read(thousands, "-2,100").transactions), amounts(read(decimals, "-2,100").transactions)], [["-2100.00"], ["-2.10"]]);
  assert.equal(read(thousands, "-2,100").transactions[0].externalId, read(decimals, "-2,100").transactions[0].externalId);
  assert.deepEqual([ask(read(thousands, "-3,200", "-4.50")), ask(read(thousands, "-3.200")), ask(read(thousands, "-4,50"))], [false, true, true]);
  assert.deepEqual([ask(read(decimals, "-3,200", "-4,50")), ask(read(decimals, "-4.50"))], [false, true]);
});

test("a known bank asks for the number format where its payments contradict it, and keeps its own rules", () => {
  const file = (...cells: string[]) => table("Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance",
    ...cells.map((cell, i) => `Card Payment,Current,2026-03-0${i + 2},2026-03-0${i + 2},Quarzmarkt ${i + 1},"${cell}",0,GBP,COMPLETED,`),
    'Card Payment,Current,2026-03-08,2026-03-08,Hofladen,"-7,20",0.00,GBP,REVERTED,');
  assert.deepEqual(amounts(readBankText(file("-2,100", "-4.50"), [], GBP).transactions), ["-2100.00", "-4.50"]);
  const text = file("-2.100", "-4.50", "-30", "-8"), asked = readBankText(text, [], GBP);
  assert.deepEqual([asked.transactions, asked.needsLayout?.unsure], [[], ["numberFormat"]]);
  const readings = readingsOfUnknownFile(bytes(text), [], GBP);
  assert.deepEqual(readings.map(({ preview }) => amounts(preview)), [["-2.10", "-4.50", "-30.00", "-8.00"], ["-2100.00", "-30.00", "-8.00"]]);
  const answered = readBankText(text, [readings[0].layout], GBP);
  assert.deepEqual([amounts(answered.transactions), answered.transactions[0].externalId], [["-2.10", "-4.50", "-30.00", "-8.00"], readBankText(text).transactions[0].externalId]);
});

test("no file has the amount of a payment changed by its number format without a question", () => {
  let seed = 476;
  const random = (bound: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * bound);
  };
  const pick = <T>(...from: T[]) => from[random(from.length)];
  // What a cell says in a format, worked out from its characters alone; NaN when it can't be read in it.
  const value = (cell: string, format: string, code: string) => {
    const [group, mark] = format === "de" ? [".", ","] : [",", "."], digits = cell.replace("-", "");
    if (code === "JPY" && /^\d{1,3}[.,]\d{3}$/.test(digits)) return -Number(digits.replace(/[.,]/, ""));
    const [whole, decimals, ...rest] = digits.split(mark), groups = whole.split(group);
    if (rest.length || decimals?.includes(group) || (groups.length > 1 && (/^0/.test(groups[0]) || groups[0].length > 3 || groups.slice(1).some((part) => part.length !== 3)))) return NaN;
    return -Number(groups.join("") + (decimals ? `.${decimals}` : ""));
  };
  const cell = (style: string, code: string) => {
    const en = pick("40", "7", "1200", "2,100", "1,234", "12,000", "12.50", "3.4", "1,234.56", "1,234,567", "1234.567", "0.00", code === "JPY" ? "9" : "0.500");
    return `-${style === "en" ? en : en.replace(/[.,]/g, (mark) => mark === "." ? "," : ".")}`;
  };
  const counts = { read: 0, asked: 0, refused: 0, paypal: 0, workbooks: 0 };
  for (let round = 0; round < 700; round++) {
    const paypal = random(4) === 0, style = pick("en", "de", "mixed"), codes = pick(["GBP"], ["EUR"], ["GBP", "JPY"], ["KWD"], ["EUR", "KWD", "JPY"]);
    const payments = Array.from({ length: 1 + random(4) }, (_, i) => {
      const code = pick(...codes);
      return { cell: cell(style === "mixed" ? pick("en", "de") : style, code), code, day: `2026-11-0${i + 2}`, name: `Quarzmarkt ${i + 1}` };
    });
    const stray = () => pick("", "14.05", "14,05", "JPY 200", "KWD 1,250", "1.234,56", "1,234.56", "2,50", "0.00");
    const rows = paypal ? [["Date", "Name", "Type", "Currency", "Net", "Transaction ID", "Balance Impact", "Fee"],
      ...payments.map(({ cell, code, day, name }, i) => [day, name, "General Payment", code, cell, `QZ${i}`, "Debit", stray()]),
      ...random(2) ? [["2026-11-08", "Hofladen", pick("General Account Hold", "General Payment"), pick(...codes), cell(pick("en", "de"), "GBP"), "QZ9", "Memo", stray()]] : []]
      : [["Date", "Payee", "Amount", "Currency", pick("Remarks", "Project (JPY)", "Original Amount (JPY)", "Time", "Balance"), "Balance (KWD)"],
        ...payments.map(({ cell, code, day, name }) => [day, name, cell, code, stray(), ""]),
        ...random(2) ? [["offen", "Hofladen", cell(pick("en", "de"), "GBP"), pick(...codes), stray(), ""]] : []];
    const text = rows.map((row) => row.join(";")).join("\n") + "\n", options = { ...GBP, hints: { decimalMark: pick(undefined, ",", ".") } as const };
    const layout = { ...layoutOf(rows[0].join(";"), pick("de", "en")), columns: { date: 0, text: [1], amount: 2, currency: 3 } };
    const saved = paypal || random(2) ? [] : [layout];
    // Now and then as a workbook, where plain numbers are numeric cells.
    const workbook = random(6) === 0;
    const typed = (v: string) => workbook && /^-\d+(\.\d{1,3})?$/.test(v) && random(2) > 0;
    const cellsOf = rows.map((row, r) => row.map((v): ExcelCell => {
      if (!r || !typed(v)) return v;
      // A number has one value: to the check it is an amount with four decimals, which reads in no other way.
      const payment = payments[r - 1];
      if (payment?.cell === v && /\.\d{3}$/.test(v)) payment.cell += "0";
      return { type: "number", value: v, style: random(2) * 2 };
    }));
    const input = workbook ? new Uint8Array(bankWorkbook(cellsOf)) : bytes(text);
    let file: BankFile;
    try { file = readBankFile(input, saved, options); }
    catch (error) {
      assert.ok(["unknown", "zip", "noTable"].includes((error as { code: string }).code), String(error));
      counts.refused++;
      continue;
    }
    if (ask(file)) { counts.asked++; continue; }
    if (file.needsLayout && file.needsLayout.layout?.columns.amount !== 2) continue; // the question is which column it is
    const read = file.needsLayout?.preview ?? file.transactions;
    counts[paypal ? "paypal" : workbook ? "workbooks" : "read"]++;
    // A zero is a payment of PayPal's only.
    const shown = payments.filter(({ cell }) => paypal || /[1-9]/.test(cell)), formats = ["de", "en"];
    // The formats that every payment can be read in and that no payment's group speaks against.
    const holds = (format: string) => shown.every(({ cell, code }) => !Number.isNaN(value(cell, format, code)) &&
      (code === "KWD" || code === "JPY" || !new RegExp(`^-[1-9]\\d{0,2}\\${format === "de" ? "," : "."}\\d{3}$`).test(cell)));
    const settled = formats.filter(holds), label = JSON.stringify([rows, saved[0]?.numberFormat, options.hints, workbook]);
    for (const { cell, code, day } of shown) {
      const got = read.find((t) => t.bookingDate.startsWith(day));
      const possible = new Set((settled.length ? settled : formats).map((format) => value(cell, format, code)).filter((v) => !Number.isNaN(v)));
      if (!got) { assert.ok((file.skippedBookedCount ?? 0) > 0 || file.needsLayout, `a payment is lost: ${label}`); continue; }
      // A saved layout says how to read what no payment shows.
      if (saved.length && settled.length === 2) assert.equal(Number(got.amount), value(cell, layout.numberFormat, code), label);
      else assert.deepEqual([possible.size, Number(got.amount) + 0], [1, [...possible][0] + 0], label);
    }
  }
  assert.ok(Math.min(...Object.values(counts)) >= 20, JSON.stringify(counts));
});

test("a number typed into an Excel cell keeps its value beside texts with a decimal comma", () => {
  const amount = (value: string): ExcelCell => ({ type: "number", value });
  const file = (cells: ExcelCell[], header = ["Date", "Payee", "Amount", "Currency"]) =>
    new Uint8Array(bankWorkbook([header, ...cells.map((cell, i): ExcelCell[] => [`2026-11-${i + 10}`, `Quarzmarkt ${i + 1}`, cell, i ? "EUR" : "KWD"])]));
  const saved = (format: "de" | "en") => layoutOf("Date;Payee;Amount;Currency", format, { date: 0, text: [1], amount: 2, currency: 3 });
  // Alone it is that amount, without a question about its format.
  for (const value of ["-1.234", "-0.125", "-12.345", "-1234.567"]) {
    const alone = readBankFile(file([amount(value)]), [], EUR);
    assert.deepEqual([ask(alone), amounts(alone.needsLayout!.preview)], [false, [value]]);
    assert.deepEqual(amounts(readBankFile(file([amount(value)]), [saved("en")], EUR).transactions), [value]);
    const beside = file([amount(value), ...Array<string>(12).fill("-12,50")]);
    // A guess leaves out and counts what its format can't read. A saved layout asks or refuses the file.
    const guessed = readingsOfUnknownFile(beside, [], EUR);
    assert.ok(guessed.length);
    for (const { layout } of guessed) {
      const read = readBankFile(beside, [layout], EUR);
      if (ask(read)) continue;
      assert.ok(read.transactions.every((t) => [value, "-12.50"].includes(`-${t.amount.replace("-", "")}`)), `${value}: ${amounts(read.transactions)}`);
      assert.equal(read.transactions.length + (read.skippedBookedCount ?? 0), 13);
    }
    assert.ok(ask(readBankFile(beside, [saved("de")], EUR)), value);
    assert.throws(() => readBankFile(beside, [saved("en")], EUR), { code: "unknown" }, `${value}: most payments don't read in that layout`);
  }
  // A fee beside a payment with a decimal comma is refused, not taken a thousand times over.
  const withFee = { ...layoutOf("Date;Payee;Amount;Fee", "de"), columns: { date: 0, text: [1], amount: 2, fees: [3] } };
  const fee = new Uint8Array(bankWorkbook([["Date", "Payee", "Amount", "Fee"], ["2026-11-02", "Quarzmarkt", "-12,50", amount("1.234")]]));
  assert.throws(() => readBankFile(fee, [withFee], EUR), ({ details }: BankFileError) => details?.reason === "componentAmount");
});

test("a number typed into an Excel cell keeps a payment's id, and a known bank's text its digits", () => {
  const n26 = (purpose: ExcelCell, value: ExcelCell) => new Uint8Array(bankWorkbook([
    ["Date", "Payee", "Account number", "Transaction type", "Payment reference", "Amount (EUR)"], ["2026-11-02", "Quarzmarkt", "", "Presentation", purpose, value]]));
  const typed = readBankFile(n26({ type: "number", value: "1.234", style: 0 }, { type: "number", value: "-12.5" }), [], EUR).transactions[0];
  assert.deepEqual([typed.amount, typed.description], ["-12.50", "1.234"]);
  assert.equal(typed.externalId, readBankFile(n26("1.234", "-12.50"), [], EUR).transactions[0].externalId);
  const file = new Uint8Array(bankWorkbook([["Date", "Payee", "Amount (KWD)"], ["2026-11-02", "Quarzmarkt", { type: "number", value: "-1.234" }]]));
  const layout = layoutOf("Date;Payee;Amount (KWD)", "en");
  assert.equal(readBankFile(file, [layout], EUR).transactions[0].externalId, readBankFile(file, [layout]).transactions[0].externalId);
});

test("a known bank's row that is left out decides no payment's number format", () => {
  const row = (amount: string, state = "COMPLETED", fee = "0", currency = "KWD", day = "2026-03-03") => `Card Payment,Current,${day},${day},Hofladen,"${amount}","${fee}",${currency},${state},`;
  const file = (...left: string[]) => table("Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance", row("-1,234", "COMPLETED", "0", "KWD", "2026-03-02"), ...left);
  // The bank's own format, a decimal point, reads the payment that nothing else shows the format of.
  for (const left of [[], [row("-7,25", "REVERTED")], [row("-7.25", "REVERTED")], [row("-7,25", "PENDING"), row("-8,25", "DECLINED")], [row("-7,25", "COMPLETED", "0", "KWD", "offen")], [row("0,00")]]) {
    assert.deepEqual(amounts(readBankText(file(...left), [], EUR).transactions), ["-1234.00"], left.join(" "));
  }
  // A fee that takes the whole amount moves no money either.
  assert.ok(ask(readBankText(file(row("7,25", "COMPLETED", "7,25")), [], EUR)));
  // A payment does decide it.
  assert.deepEqual(amounts(readBankText(file(row("-7,25")), [], EUR).transactions), ["-1.234", "-7.25"]);
});

test("no fixture is asked about its number format under any default currency", async () => {
  const folders = ["fixtures/", "fixtures/banks/", "fixtures/currencies/", "fixtures/uk-us/", "../../eval/files/cases/"].map((name) => new URL(name, import.meta.url));
  let read = 0;
  for (const folder of folders) for (const { name } of (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile() && /\.(csv|xlsx|zip)$/.test(entry.name))) {
    const content = new Uint8Array(await readFile(new URL(name, folder)));
    for (const defaultCurrency of ["EUR", "GBP", "USD"]) {
      let file: BankFile;
      try { file = readBankFile(content, [], { defaultCurrency }); } catch { continue; }
      assert.equal(ask(file), false, `${name}, ${defaultCurrency}`);
      read++;
    }
  }
  assert.ok(read > 200, String(read));
});

test("DR and CR direct unsigned amounts only under GBP and USD, also after saving the reading", () => {
  const csv = table("Date,Description,DR/CR,Amount,Balance", "2028-03-01,Quarz,DR,45.20,100.00",
    "2028-03-02,Lumen,CR,80.00,180.00", "2028-03-03,Fjord,dr,10.00,170.00");
  for (const options of [GBP, { defaultCurrency: "USD" }]) {
    const [first, ...others] = readingsOfUnknownFile(bytes(csv), [], options);
    assert.equal(first.layout.columns.sign, 2);
    assert.deepEqual(amounts(first.preview), ["-45.20", "80.00", "-10.00"]);
    assert.deepEqual(amounts(readCsv(csv, first.layout, options).transactions), amounts(first.preview));
    assert.ok(!others.some((r) => r.reason === "invertSign"));
    const signed = csv.replace(",45.20,", ",-45.20,");
    const marked = readingsOfUnknownFile(bytes(signed), [], options).find((r) => r.reason === "sign");
    assert.deepEqual(amounts(marked!.preview), ["-45.20", "80.00", "-10.00"]);
  }
  for (const options of [undefined, EUR, { ...EUR, assumedCurrency: "USD" }]) {
    const guess = guessCsvLayout(csv, options);
    assert.equal(guess.layout?.columns.sign, undefined);
    assert.deepEqual(amounts(guess.preview), ["45.20", "80.00", "10.00"]);
  }
});

test("positive card purchases can be reversed on the transaction date even with a refund and two dates", () => {
  for (const options of [GBP, { defaultCurrency: "USD" }]) for (const posting of ["Post Date", "Posting Date"]) {
    for (const first of [true, false]) {
      const pair = (a: string, b: string) => first ? [a, b].join(",") : [b, a].join(",");
      const text = table(pair("Trans. Date", posting) + ",Description,Amount,Category",
        pair("03/04/2028", "04/05/2028") + ",Quarz,12.00,Food", pair("04/05/2028", "05/06/2028") + ",Lumen,-5.00,Refund");
      const readings = readingsOfUnknownFile(bytes(text), [], options);
      assert.deepEqual(readings.slice(0, 3).map((r) => r.reason), [null, "dateFormat", "invertSign"]);
      assert.equal(readings[0].layout.columns.date, first ? 0 : 1);
      assert.equal(readings[0].layout.columns.valueDate, first ? 1 : 0);
      assert.deepEqual(amounts(readings[2].preview), ["-12.00", "5.00"]);
      assert.deepEqual(days(readings[2].preview), days(readings[0].preview));
      assert.ok(readings.length <= 4);
      if (!first) assert.equal(guessCsvLayout(text, EUR).layout?.columns.date, 0);
    }
  }
  const purchases = table("Trans. Date,Post Date,Description,Amount,Category",
    "03/04/2028,04/05/2028,Quarz,12.00,Food", "04/05/2028,05/06/2028,Lumen,5.00,Fuel");
  const reversed = readingsOfUnknownFile(bytes(purchases), [], { defaultCurrency: "USD" }).find((r) => r.reason === "invertSign");
  assert.deepEqual(amounts(reversed!.preview), ["-12.00", "-5.00"]);
  const short = table("Trans. Date,Amount", "2028-03-01,12.00", "2028-03-02,-5.00");
  assert.equal(guessCsvLayout(short, GBP).layout?.columns.date, 0);
  for (const csv of [
    table("Date,Description,Amount,Balance", "2028-03-01,Quarz,12.00,40.00", "2028-03-02,Lumen,-5.00,35.00"),
    table("Date,Description,Amount,Direction", "2028-03-01,Quarz,-12.00,DR", "2028-03-02,Lumen,5.00,CR"),
    table("Date,Description,Debit,Credit", "2028-03-01,Quarz,12.00,", "2028-03-02,Lumen,,5.00"),
  ]) assert.ok(!readingsOfUnknownFile(bytes(csv), [], GBP).some((r) => r.reason === "invertSign"), csv);
});

test("a repeated partner IBAN belongs to the other side on fresh guesses only", () => {
  const iban = "DE04000000000000556677";
  for (const heading of ["Partner IBAN", "IBAN Empfänger", "Zahlungsempfänger-IBAN", "IBAN Zahlungsbeteiligter",
    "Auftraggeber IBAN", "IBAN Begünstigter", "IBAN Gegenkonto", "Payee IBAN", "IBAN Counterparty", "Beneficiary IBAN"]) {
    const csv = table("Datum;Text;Betrag;" + heading, "13.02.2028;Quarz;200,00;" + iban, "14.03.2028;Lumen;200,00;" + iban);
    const fresh = guessCsvLayout(csv, EUR).layout!;
    assert.equal(fresh.columns.iban, 3, heading);
    assert.equal(fresh.columns.accountIban, undefined);
    const saved = { ...fresh, columns: { date: 0, text: [1], amount: 2, accountIban: 3 } };
    const previous = readBankText(csv, [saved], EUR);
    assert.equal(previous.account?.iban, iban);
    const current = readCsv(csv, fresh, EUR);
    assert.equal(current.transactions[0].counterpartyIban, iban);
    // The partner IBAN enters the booking hash only on a fresh guess. Saved layouts retain their old ids.
    assert.notEqual(current.transactions[0].externalId, previous.transactions[0].externalId);
    for (const own of ["Eigene IBAN", "Eigene IBAN (Auftraggeber)", "IBAN Auftraggeberkonto"]) {
      assert.equal(guessCsvLayout(csv.replace(heading, own), EUR).layout?.columns.accountIban, 3, own);
    }
  }
});
