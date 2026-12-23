// `BankFile.tables`: the headings and separator of every table a file was read from, with reader options.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ukUsFolder } from "../../scripts/currency-fixtures.js";
import { readBankFile, readBankText, readCsv, readingsOfUnknownFile, type BankFile, type BankTable, type CsvLayout, type ReaderOptions } from "./index.js";
import { splitCsv } from "./readers/csv.js";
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

test("a ZIP names the tables of all its members, by the members' names", () => {
  const { entries, saved } = archiveCases(camtMember([["QZ-1", "12.00", "EUR"]])).suggestions;
  const table = (column: string) => ({ header: ["Date", "Description", column, "Account IBAN"], separator: "," });
  const read = (members: [string, string][]): BankFile[] => zipOrders(members).map((zip) => readBankFile(zip, saved, EUR));
  // Two tables of one account, in whichever order the ZIP stores them.
  for (const file of read(entries as [string, string][])) {
    assert.equal(file.transactions.length, 2);
    assert.deepEqual(file.tables, [table("Amount"), table("Sum")]);
  }
  // Beside a CAMT statement only the CSV has a table, before or after it.
  const [[, amount]] = entries, camt = camtMember([["QZ-1", "12.00", "EUR"]]);
  for (const [csvName, camtName] of [["a.csv", "b.xml"], ["b.csv", "a.xml"]]) for (const file of read([[csvName, amount], [camtName, camt]])) {
    assert.equal(file.transactions.length, 2);
    assert.deepEqual(file.tables, [table("Amount")]);
  }
  // A single member, and members with the same headings: one entry. Another separator is another table.
  const later = `Date,Description,Amount,Account IBAN\n2026-03-05,Quarzmarkt 5,30.00,${IBAN}`;
  for (const file of [...read([["a.csv", amount]]), ...read([["a.csv", amount], ["b.csv", later]])]) assert.deepEqual(file.tables, [table("Amount")]);
  const semicolons: CsvLayout = { ...saved[0], separator: ";" };
  assert.deepEqual(readBankFile(zipOf({ "a.csv": amount, "b.csv": later.replaceAll(",", ";") }), [...saved, semicolons], EUR).tables,
    [table("Amount"), { ...table("Amount"), separator: ";" }]);
});

test("a member whose bookings another member has too still names its table", () => {
  const row = (reference: string) => `2026-03-01,Quarzmarkt,-10.00,${IBAN},${reference}`;
  const header = ["Date", "Description", "Amount", "Account IBAN", "Reference"], renamed = [...header.slice(0, 4), "Bank reference"];
  const layout = (names: string[]): CsvLayout => ({ version: 1, header: names, separator: ",", dateFormat: "YYYY-MM-DD", numberFormat: "en",
    columns: { date: 0, text: [1], amount: 2, accountIban: 3, reference: 4 } });
  const file = readBankFile(zipOf({ "a.csv": `${header}\n${row("QZ-1")}`, "b.csv": `${renamed}\n${row("QZ-1")}` }), [layout(header), layout(renamed)], EUR);
  assert.equal(file.transactions.length, 1);
  assert.deepEqual(file.tables, [{ header, separator: "," }, { header: renamed, separator: "," }]);
});
