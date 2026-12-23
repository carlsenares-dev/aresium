import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  guessCsvLayout, isPaypalShortLayout, readBankFile, readBankText, readingsOfUnknownFile, shareableLayout,
  type BankFile, type CsvLayout, type ReaderOptions, type RefusalDetails,
} from "./index.js";
import { camtMember, sheetsWorkbook } from "./testing/archive-cases.js";
import { zipOf } from "./testing/currency-cases.js";
import { mtPage } from "./testing/statement-cases.js";

const gbp: ReaderOptions = { defaultCurrency: "GBP" };
const eur: ReaderOptions = { defaultCurrency: "EUR", hints: { dateOrder: "dmy", decimalMark: "," } };
const bytes = (text: string) => new TextEncoder().encode(text);
const header = "Date,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID";
const payment = (date: string, id: string, net = "-12.50", name = "Mothwillow Gallery") =>
  `${date},${name},General Payment,Completed,GBP,-13.00,0.50,${net},${id}`;
const csv = (...lines: string[]) => lines.join("\r\n") + "\r\n";

function refuses(read: () => BankFile, code: string, details?: Partial<RefusalDetails>) {
  assert.throws(read, (error: unknown) => {
    assert.ok(error instanceof Error);
    const refusal = error as Error & { code?: string; details?: RefusalDetails };
    assert.deepEqual([refusal.name, refusal.code], ["BankFileError", code]);
    if (details) assert.partialDeepStrictEqual(refusal.details, details);
    return true;
  });
}

test("an invalid PayPal leap day names its date column and physical line after the preamble", () => {
  const text = csv("Activity download", "", header, payment("28/02/2027", "D-1"), payment("29/02/2027", "D-2"));
  refuses(() => readBankText(text, [], gbp), "unknown", { reason: "paypalDate", column: "Date", row: 4 });
});

test("contradictory PayPal slash orders refuse on the first contradictory row even with an answer", () => {
  const text = csv(header, payment("13/02/2028", "D-1"), payment("02/14/2028", "D-2"), payment("15/02/2028", "D-3"));
  refuses(() => readBankText(text, [], { ...gbp, answeredDateOrder: "dmy" }),
    "unknown", { reason: "paypalDate", column: "Date", row: 2 });
});

test("a misgrouped PayPal Net names the table's row after a quoted multiline name", () => {
  const text = csv(header, payment("13/02/2028", "N-1", "-12.50", '"Mothwillow\r\nGallery"'),
    payment("14/02/2028", "N-2", '"-12,34.56"'));
  refuses(() => readBankText(text, [], gbp), "unknown", { reason: "paypalAmount", column: "Net", row: 2 });
});

test("a short PayPal header is recognised through ZIP, Excel and a stored generic layout", () => {
  const shortHeader = ["Date", "Time", "TimeZone", "Name", "Type", "Status", "Currency", "Amount", "Receipt ID", "Balance"];
  const rows = [
    ["13/02/2028", "10:00:00", "GMT", "Rookmere Books", "General Payment", "Completed", "GBP", "-12.50", "R-1", "25.00"],
    ["14/02/2028", "11:00:00", "GMT", "Driftthimble Bakery", "General Payment", "Completed", "GBP", "-3.75", "R-2", "21.25"],
  ];
  const text = csv(...[shortHeader, ...rows].map((row) => row.join(",")));
  const saved: CsvLayout = {
    version: 1, header: shortHeader, separator: ",", dateFormat: "DD/MM/YYYY", numberFormat: "en",
    columns: { date: 0, text: [3], amount: 7, currency: 6, balance: 9 },
  };
  assert.equal(isPaypalShortLayout(shortHeader.slice().reverse()), true);
  assert.equal(isPaypalShortLayout(header.split(",")), false);
  assert.equal(isPaypalShortLayout(shortHeader.filter((name) => name !== "Receipt ID")), false);
  for (const [file, layouts] of [
    [bytes(text), [saved]], [zipOf({ "activity.csv": text }), []], [sheetsWorkbook([shortHeader, ...rows]), []],
  ] as const) {
    refuses(() => readBankFile(file, [...layouts], eur), "unknown", { reason: "paypalShortLayout" });
  }
});

test("a ZIP refuses a PayPal member that needs a date answer and names it", () => {
  const fixed = csv(header, payment("13/02/2028", "D-1"), payment("14/02/2028", "D-2"));
  const ambiguous = csv(header, payment("03/02/2028", "A-1"), payment("04/02/2028", "A-2"));
  const archive = zipOf({ "z-activity.csv": ambiguous, "a-activity.csv": fixed });
  refuses(() => readBankFile(archive, [], gbp), "zipLayout", { reason: "paypalDateInArchive", member: "z-activity.csv" });
});

test("a PayPal ZIP mixed with a bank statement is refused in either member-name order", () => {
  const activity = csv(header, payment("13/02/2028", "D-1"), payment("14/02/2028", "D-2"));
  for (const [extension, statement] of [
    ["sta", mtPage(1, "GBP", "GBP")], ["xml", camtMember([["FICTION-1", "12.50", "GBP"]])],
  ]) {
    for (const [paypalName, bankName] of [["a.csv", `z.${extension}`], ["z.csv", `a.${extension}`]]) {
      const archive = zipOf({ [paypalName]: activity, [bankName]: statement });
      refuses(() => readBankFile(archive, [], gbp), "zipAccounts", { reason: "mixedArchive" });
    }
  }
});

test("two Excel payment sheets are refused, while notes beside a payment sheet are readable", () => {
  const titles = ["Date", "Description", "Amount"];
  const first = [titles, ["2028-02-13", "Rookmere Books", "-12.50"], ["2028-02-14", "Brindlewake Wages", "40.00"]];
  const second = [titles, ["2028-03-13", "Driftthimble Bakery", "-4.50"], ["2028-03-14", "Brindlewake Wages", "40.00"]];
  const layout: CsvLayout = { version: 1, header: titles, separator: ";", dateFormat: "YYYY-MM-DD", numberFormat: "en",
    columns: { date: 0, text: [1], amount: 2 } };
  refuses(() => readBankFile(sheetsWorkbook(first, second), [layout], gbp), "xlsx", { reason: "severalSheets" });
  const clean = readBankFile(sheetsWorkbook([["Statement notes"]], first), [layout], gbp);
  assert.deepEqual(clean.transactions.map((row) => Number(row.amount)), [-12.5, 40]);
  assert.deepEqual(clean.tables, [{ header: titles, separator: ";" }]);
});

test("a month-name layout reads when confirmed and is invalid for sharing", () => {
  const text = csv("Date,Description,Amount", "28 February 2028,Rookmere Books,-12.50", "29 Feb 2028,Mothwillow Gallery,-3.50");
  refuses(() => readBankText(text), "noTable");
  const [first] = readingsOfUnknownFile(bytes(text), [], gbp);
  assert.equal(first.layout.dateFormat, "DD MMM YYYY");
  assert.deepEqual(shareableLayout(first.layout), { ok: false, reason: "invalid" });
  assert.deepEqual(readBankText(text, [first.layout], gbp).transactions.map((row) => row.bookingDate.slice(0, 10)),
    ["2028-02-28", "2028-02-29"]);
});

test("a headingless table reports its width and statement formats have no CSV tables", () => {
  const rows = "2028-02-28;Rookmere Books;-12.50\r\n2028-02-29;Mothwillow Gallery;-3.50\r\n";
  const layout: CsvLayout = { version: 1, header: [], columnCount: 3, separator: ";", dateFormat: "YYYY-MM-DD", numberFormat: "en",
    columns: { date: 0, text: [1], amount: 2 } };
  const file = readBankText(rows, [layout], gbp);
  assert.deepEqual(file.tables, [{ header: [], separator: ";", columns: 3 }]);
  assert.deepEqual(file.transactions.map((row) => Number(row.amount)), [-12.5, -3.5]);
  for (const text of [camtMember([["FICTION-1", "12.50", "EUR"]]), mtPage(1, "EUR", "EUR")]) {
    const statement = readBankText(text, [], eur);
    assert.equal(statement.transactions.length, 1);
    assert.equal(statement.tables, undefined);
  }
});

test("VR Bank keeps its recorded EUR bookings and ids with and without reader options", () => {
  const fixture = new URL("fixtures/banks/volksbank.csv", import.meta.url);
  const file = readFileSync(fixture);
  const expected = JSON.parse(readFileSync(new URL("fixtures/banks/volksbank.csv.expected.json", import.meta.url), "utf8"));
  const plain = readBankFile(file);
  assert.deepEqual(plain, expected);
  const interpreted = readBankFile(file, [], eur);
  assert.deepEqual(interpreted.transactions.map(({ currencyEvidence, ...row }) => {
    assert.equal(currencyEvidence, "stated");
    return row;
  }), plain.transactions);
  assert.equal(interpreted.skippedBookedCount ?? 0, 0);
  assert.equal(interpreted.tables?.[0].separator, ";");
  assert.ok(interpreted.tables?.[0].header.includes("IBAN Auftragskonto"));
});

test("a PayPal date answer belongs to its call and yields to proof in another file", () => {
  const first = csv(header, payment("03/02/2028", "A-1"), payment("04/02/2028", "A-2"));
  const second = csv(header, payment("03/02/2028", "B-1"), payment("02/13/2028", "B-2"));
  const regional = { ...gbp, hints: { dateOrder: "dmy" } } as const;
  const answer = { ...regional, answeredDateOrder: "dmy" } as const;
  const check = (text: string, options: ReaderOptions, expected: unknown[]) => {
    const file = readBankText(text, [], options);
    assert.deepEqual([file.dateOrder, file.dateOrderFrom, ...file.transactions.map((row) => row.bookingDate.slice(0, 10))], expected);
  };
  check(first, answer, ["dmy", "answer", "2028-02-03", "2028-02-04"]);
  check(second, answer, ["mdy", "file", "2028-03-02", "2028-02-13"]);
  check(first, regional, ["mdy", "default", "2028-03-02", "2028-04-02"]);
});

for (const [group, primary, other] of [["-1,200", "en", "de"], ["-1.200", "de", "en"]] as const) {
  test(`grouping ${group} offers both number formats and puts the changed booking first in both previews`, () => {
    const text = csv("Date;Description;Amount (GBP)",
      "2028-02-24;Rookmere Books;12", "2028-02-25;Fernlatch Florist;-8", "2028-02-26;Driftthimble Bakery;-7",
      `2028-02-27;Tealbirch Market;${group}`);
    const options = { ...gbp, hints: { decimalMark: primary === "en" ? "," : "." } } as const;
    const asked = readBankText(text, [], options);
    assert.ok(asked.needsLayout?.unsure.includes("numberFormat"),
      `reported uncertainty: ${asked.needsLayout?.unsure.join(", ")}, preview: ${asked.needsLayout?.preview.length}`);
    assert.equal(asked.tables, undefined);
    const [first, ...rest] = readingsOfUnknownFile(bytes(text), [], options);
    const alternative = rest.find((reading) => reading.reason === "numberFormat");
    assert.ok(alternative);
    assert.deepEqual([first.layout.numberFormat, alternative.layout.numberFormat], [primary, other]);
    assert.deepEqual([first, alternative].map((reading) =>
      [reading.preview[0].bookingDate.slice(0, 10), Number(reading.preview[0].amount)]),
    [["2028-02-27", -1200], ["2028-02-27", -1.2]]);
    for (const [reading, amount] of [[first, -1200], [alternative, -1.2]] as const) {
      const confirmed = readBankText(text, [reading.layout], options);
      assert.deepEqual(confirmed.transactions.map((row) => Number(row.amount)), [12, -8, -7, amount]);
      assert.equal(reading.preview[0].externalId, confirmed.transactions[3].externalId);
    }
    assert.equal(guessCsvLayout(text, options).layout?.numberFormat, primary);
  });
}

test("monetary decimal evidence wins over hints, text cells and the choice for another file", () => {
  const titles = "Date;Description;Amount;Memo";
  const us = csv(titles, "2028-02-27;Rookmere Books;-1,200.50;12,50", "2028-02-28;Mothwillow Gallery;22;14,50");
  const german = csv(titles, "2028-02-27;Rookmere Books;-1.200,50;12.50", "2028-02-28;Mothwillow Gallery;22;14.50");
  for (const [text, hint, format] of [[us, ",", "en"], [german, ".", "de"], [us, ",", "en"]] as const) {
    const options = { ...gbp, hints: { decimalMark: hint } };
    const [first] = readingsOfUnknownFile(bytes(text), [], options);
    assert.equal(first.layout.numberFormat, format);
    assert.deepEqual(readBankText(text, [first.layout], options).transactions.map((row) => Number(row.amount)), [-1200.5, 22]);
  }
});

test("ascending slash dates beat a contrary hint when both orders are possible", () => {
  const text = csv("Date;Description;Amount", "09/01/2028;Rookmere Books;-4.75",
    "02/02/2028;Mothwillow Gallery;18.25", "05/02/2028;Driftthimble Bakery;-3.50");
  const options = { ...gbp, hints: { dateOrder: "mdy" } } as const;
  const [first, ...others] = readingsOfUnknownFile(bytes(text), [], options);
  assert.deepEqual(first.preview.map((row) => row.bookingDate.slice(0, 10)), ["2028-01-09", "2028-02-02", "2028-02-05"]);
  assert.ok(others.some((reading) => reading.reason === "dateFormat"));
});

test("a slash-date hint resolves a tie for one file without carrying into the next call", () => {
  const text = csv("Date;Description;Amount", "03/02/2028;Rookmere Books;-4.75",
    "04/03/2028;Mothwillow Gallery;18.25", "05/04/2028;Driftthimble Bakery;-3.50");
  const dates = (options: ReaderOptions) => readingsOfUnknownFile(bytes(text), [], options)[0].preview
    .map((row) => row.bookingDate.slice(0, 10));
  assert.deepEqual(dates({ ...gbp, hints: { dateOrder: "mdy" } }), ["2028-03-02", "2028-04-03", "2028-05-04"]);
  assert.deepEqual(dates(gbp), ["2028-02-03", "2028-03-04", "2028-04-05"]);
});
