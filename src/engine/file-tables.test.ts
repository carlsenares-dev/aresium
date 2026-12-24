// `BankFile.tables`: the headings and separator of every table a file was read from, with reader options.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ukUsFolder } from "../../scripts/currency-fixtures.js";
import { readBankFile, readBankText, readCsv, readingsOfUnknownFile, type BankTable, type CsvLayout, type ReaderOptions } from "./index.js";
import { splitCsv } from "./readers/csv.js";
import { BankFileError } from "./readers/errors.js";
import { archiveCases, camtMember, sheetsWorkbook, zipOrders } from "./testing/archive-cases.js";
import { zipOf } from "./testing/currency-cases.js";
import { mtPage } from "./testing/statement-cases.js";

const EUR: ReaderOptions = { defaultCurrency: "EUR" }, GBP: ReaderOptions = { defaultCurrency: "GBP" };
const bytes = (text: string) => new TextEncoder().encode(text);
const bank = (name: string) => readFile(new URL(`fixtures/banks/${name}`, import.meta.url));
const uk = (name: string) => readFile(new URL(name, ukUsFolder), "utf8");
const IBAN = "DE02120300000000202051";

/** The file's tables with reader options; without them the same file names none. */
function tablesOf(file: Uint8Array, saved: CsvLayout[], options: ReaderOptions): BankTable[] | undefined {
  const plain = readBankFile(file, saved);
  assert.ok(!("tables" in plain), "nothing new without reader options");
  return readBankFile(file, saved, options).tables;
}

const own = "Datum;Text;Betrag\n02.03.2026;Quarzmarkt;-12,50\n13.03.2026;Tavrix Hofladen;-8,00\n";
const ownLayout: CsvLayout = { version: 1, header: ["Datum", "Text", "Betrag"], separator: ";", dateFormat: "DD.MM.YYYY", numberFormat: "de",
  columns: { date: 0, text: [1], amount: 2 } };

test("a CSV names its table by a saved, a guessed and a bank's own layout, and by readCsv", async () => {
  const entry = { header: ["Datum", "Text", "Betrag"], separator: ";" };
  assert.deepEqual(tablesOf(bytes(own), [ownLayout], EUR), [entry]);
  assert.deepEqual(readCsv(own, ownLayout, EUR).tables, [entry]);
  assert.ok(!("tables" in readCsv(own, ownLayout)));
  // An unknown file is not read before its layout is confirmed; the guess names its header itself.
  const asked = readBankFile(bytes(own), [], EUR);
  assert.ok(asked.needsLayout && !("tables" in asked));
  assert.deepEqual(readBankFile(bytes(own), [readingsOfUnknownFile(bytes(own), [], EUR)[0].layout], EUR).tables, [entry]);
  // A bank with a layout of its own, below lines about the account; and VR Bank's file, which has a reader of its own.
  const [dkb] = tablesOf(await bank("dkb.csv"), [], EUR)!;
  assert.deepEqual([dkb.header.slice(0, 4), dkb.separator, dkb.header.length], [["Buchungsdatum", "Wertstellung", "Status", "Zahlungspflichtige*r"], ";", 12]);
  const vr = await readFile(new URL("fixtures/vrbank.csv", import.meta.url), "utf8");
  assert.deepEqual(tablesOf(bytes(vr), [], EUR), [{ header: vr.split("\n")[0].replace("\r", "").split(";"), separator: ";" }]);
});

test("the headings are the file's own spelling, whatever the saved layout's is", () => {
  const spelled = own.replace("Datum;Text;Betrag", ' DATUM ;"Text";Betrag:;');
  assert.deepEqual(tablesOf(bytes(`\uFEFF${spelled}`), [ownLayout], EUR), [{ header: [" DATUM ", "Text", "Betrag:", ""], separator: ";" }]);
});

test("a table without headings has its width instead", async () => {
  const rows = own.split("\n").slice(1).join("\n");
  assert.deepEqual(tablesOf(bytes(rows), [{ ...ownLayout, header: [], columnCount: 3 }], EUR), [{ header: [], separator: ";", columns: 3 }]);
  const [targobank] = tablesOf(await bank("targobank.csv"), [], EUR)!;
  assert.deepEqual([targobank.header, targobank.columns], [[], 7]);
});

test("PayPal's file names its table, alone, in Excel and in a ZIP; two files with the same headings are one entry", async () => {
  const [first, second] = [await uk("paypal-gb.csv"), await uk("paypal-gb.2.csv")];
  const header = first.replace(/^\uFEFF/, "").split(/\r?\n/)[0].split(",").map((cell) => cell.replace(/^"|"$/g, ""));
  assert.equal(header.length, 41);
  const entry = { header, separator: "," };
  assert.deepEqual(tablesOf(bytes(first), [], GBP), [entry]);
  assert.deepEqual(tablesOf(sheetsWorkbook(splitCsv(first.replace(/^\uFEFF/, ""), ",")), [], GBP), [{ header, separator: ";" }], "Excel's sheets are read with semicolons");
  assert.deepEqual(readBankFile(zipOf({ "a.csv": first, "b.csv": second }), [], GBP).tables, [entry]);
});

test("an Excel sheet names its headings", () => {
  const sheet = own.trim().split("\n").map((line) => line.split(";"));
  assert.deepEqual(tablesOf(sheetsWorkbook([["Notes"]], sheet), [ownLayout], EUR), [{ header: ["Datum", "Text", "Betrag"], separator: ";" }]);
});

test("CAMT and MT940 have no table", () => {
  const camt = camtMember([["QZ-1", "12.00", "EUR"]]);
  for (const text of [camt, mtPage(1, "EUR", "EUR")]) assert.ok(!("tables" in readBankText(text, [], EUR)));
  assert.ok(!("tables" in readBankFile(zipOf({ "a.xml": camt, "b.xml": camtMember([["QZ-2", "24.00", "EUR"]]) }), [], EUR)));
});

test("a ZIP of one table names it once for each spelling of its headings, also for a member that only repeats bookings", () => {
  const { entries, saved } = archiveCases(camtMember([["QZ-1", "12.00", "EUR"]])).suggestion;
  const table = { header: ["Date", "Description", "Amount", "Account IBAN"], separator: "," };
  const [[, first], [, second]] = entries, spelled = second.replace("Description", " DESCRIPTION ");
  for (const members of [[["a.csv", first]], entries, [["a.csv", first], ["b.csv", first]]] as [string, string][][]) {
    for (const zip of zipOrders(members)) assert.deepEqual(readBankFile(zip, saved, EUR).tables, [table]);
  }
  const both = readBankFile(zipOf({ "a.csv": first, "b.csv": spelled }), saved, EUR);
  assert.equal(both.transactions.length, 2);
  assert.deepEqual(both.tables, [table, { ...table, header: ["Date", " DESCRIPTION ", "Amount", "Account IBAN"] }]);
});

// --- a ZIP has one format ---
const camtZip = (ref: string, amount = "12.00") => camtMember([[ref, amount, "EUR"]]);
const row = (reference: string, day = 1) => `2026-03-0${day},Quarzmarkt,-10.00,${IBAN},${reference}`;
const header = ["Date", "Description", "Amount", "Account IBAN", "Reference"], renamed = [...header.slice(0, 4), "Bank reference"];
const layout = (names: string[], separator: "," | ";" = ","): CsvLayout => ({ version: 1, header: names, separator, dateFormat: "YYYY-MM-DD", numberFormat: "en",
  columns: { date: 0, text: [1], amount: 2, accountIban: 3, reference: 4 }, ...(names.length ? {} : { columnCount: 5 }) });
const layouts = [layout(header), layout(renamed), layout(header, ";"), layout([])];
const table = (names: string[], ...rows: string[]) => [names.join(), ...rows].join("\n");

const refusal = (members: Record<string, string | Uint8Array>): unknown => {
  try { readBankFile(zipOf(members), layouts, EUR); }
  catch (error) { return error instanceof BankFileError ? { code: error.code, ...error.details } : error; }
  return null;
};

test("a ZIP with files in several formats is refused, whichever comes first", () => {
  const one = table(header, row("QZ-1")), camt = camtZip("QZ-7"), empty = camtMember([]);
  const others: Record<string, string> = {
    "other headings": table(renamed, row("QZ-2", 2)),
    "other headings, the same booking": table(renamed, row("QZ-1")),
    "another separator": table(header, row("QZ-2", 2)).replaceAll(",", ";"),
    "no headings": row("QZ-2", 2),
    "a statement": camt,
    "a statement with the same booking": camtMember([["QZ-1", "10.00", "EUR"]]).replace("Einkauf QZ-1", "Quarzmarkt"),
    "a statement without a booking": empty,
  };
  for (const [name, other] of Object.entries(others)) {
    for (const members of [{ "a.csv": one, "b.csv": other }, { "a.csv": other, "b.csv": one }]) {
      assert.deepEqual(refusal(members), { code: "zipAccounts", reason: "severalFormats" }, name);
    }
  }
  assert.equal(readBankFile(zipOf({ "a.csv": one, "b.csv": others["other headings"] }), layouts).transactions.length, 2, "without reader options as before");
  const mt940 = mtPage(1, "EUR", "EUR").replace("12030000/0000202051", IBAN);
  assert.deepEqual(refusal({ "a.xml": camt, "b.sta": mt940 }), { code: "zipAccounts", reason: "severalFormats" });
});

test("a table that needs its columns confirmed is named as such beside another table, not beside a statement", () => {
  const unknown = `Tag;Wer;Euro;Konto\n02.03.2026;Quarzmarkt;-12,50;${IBAN}\n13.03.2026;Tavrix Hofladen;-8,00;${IBAN}`;
  assert.deepEqual(refusal({ "a.csv": table(header, row("QZ-1")), "b.csv": unknown }), { code: "zipLayout" });
  assert.deepEqual(refusal({ "a.xml": camtZip("QZ-1"), "b.csv": unknown }), { code: "zipAccounts", reason: "severalFormats" });
});

test("a workbook or a ZIP beside a bank file is refused, not left out; notes and hidden files don't matter", () => {
  const one = table(header, row("QZ-1")), sheet = sheetsWorkbook([header, row("QZ-2", 2).split(",")]);
  for (const [name, other] of [["b.xlsx", sheet], ["b.dat", sheet], ["b.zip", zipOf({ "c.csv": one })], ["b.xls", "old"]] as const) {
    assert.deepEqual(refusal({ "a.csv": one, [name]: other }), { code: "zipAccounts", reason: "severalFormats", member: name });
  }
  const file = readBankFile(zipOf({ "a.csv": one, "notes.txt": "Notes", "__MACOSX/._b.xlsx": "x", ".c.xlsx": "x" }), layouts, EUR);
  assert.equal(file.transactions.length, 1);
  assert.deepEqual(refusal({ "b.xlsx": sheet, "c.zip": zipOf({ "c.csv": one }) }), { code: "zipNoBankFile" });
});
