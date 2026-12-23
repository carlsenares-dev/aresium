// The currency fixtures (src/engine/fixtures/currencies/) and the UK and US bank files (src/engine/fixtures/uk-us/) read
// with reader options, against their answers (<file>.read.json). Check them by default; to create or refresh the answers,
// run `npx tsx scripts/currency-fixtures.ts --update` and review the diff.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readBankFile } from "../src/engine/readers/read.js";
import { readingsOfUnknownFile } from "../src/engine/readers/readings.js";
import type { ReaderOptions } from "../src/engine/readers/currency.js";
import { BankFileError } from "../src/engine/readers/errors.js";
import type { CsvLayout } from "../src/engine/readers/types.js";
import { splitCsv } from "../src/engine/readers/csv.js";
import { sheetsWorkbook } from "../src/engine/testing/archive-cases.js";
import { zipOf } from "../src/engine/testing/currency-cases.js";

export const currencyFolder = new URL("../src/engine/fixtures/currencies/", import.meta.url);
export const ukUsFolder = new URL("../src/engine/fixtures/uk-us/", import.meta.url);

export type CurrencyFixture = {
  file: string;
  /** The folder it is in, currencyFolder if left out. */
  folder?: URL;
  options: ReaderOptions;
  /** A layout the person confirmed (a JSON file here); an unknown CSV without one is read with its first reading. */
  layout?: string;
  /** A ZIP made of these files (paths in this folder). */
  members?: string[];
  /** An Excel file with these CSV files (paths in this folder) as its sheets. */
  sheets?: string[];
  /** The reader refuses this file: its answer is the refusal, `{ "error": { "code", "message", "details" } }`. */
  refused?: true;
};

export const CURRENCY_FIXTURES: readonly CurrencyFixture[] = [
  { file: "uk-bank.csv", layout: "uk-bank.layout.json", options: { defaultCurrency: "EUR" } },
  { file: "usd-column.csv", options: { defaultCurrency: "EUR" } },
  { file: "amount-signs.csv", options: { defaultCurrency: "EUR" } },
  { file: "pound-header.csv", options: { defaultCurrency: "EUR" } },
  { file: "jpy.csv", layout: "jpy.layout.json", options: { defaultCurrency: "JPY" } },
  { file: "two-statements.camt053.xml", options: { defaultCurrency: "EUR" } },
  { file: "two-statements.mt940.sta", options: { defaultCurrency: "GBP" } },
  { file: "overlapping.zip", members: ["members/overlapping-stated.xml", "members/overlapping-open.xml"], options: {} },
  { file: "paypal-usd-from-gbp.csv", options: { defaultCurrency: "EUR" } },
  { file: "paypal-eur-only.csv", options: { defaultCurrency: "GBP" } },
  { file: "paypal-gbp-three-votes.csv", options: { defaultCurrency: "EUR" } },
  { file: "paypal-tie.csv", options: { defaultCurrency: "EUR" } },
  { file: "paypal-usd-only.csv", options: { defaultCurrency: "EUR" } },
];

const ukHome: ReaderOptions = { defaultCurrency: "GBP", hints: { dateOrder: "dmy", decimalMark: "." } };
const usHome: ReaderOptions = { defaultCurrency: "USD", hints: { dateOrder: "mdy", decimalMark: "." } };

/** The bank files and PayPal's, each read as in its own country, and PayPal in ZIP and Excel files made of them. */
export const UK_US_FIXTURES: readonly CurrencyFixture[] = [
  ...["barclays-uk.csv", "barclays-uk.whole.csv", "lloyds.csv", "lloyds.2.csv", "monzo.csv", "monzo.2.csv", "uk-month-names.csv"]
    .map((file) => ({ file, folder: ukUsFolder, options: ukHome })),
  ...["bofa.csv", "bofa.2.csv", "chase.csv", "chase.2.csv", "chase-card.csv"]
    .map((file) => ({ file, folder: ukUsFolder, options: usHome })),
  { file: "paypal-gb.csv", folder: ukUsFolder, options: ukHome },
  { file: "paypal-gb.2.csv", folder: ukUsFolder, options: ukHome },
  { file: "paypal-us.csv", folder: ukUsFolder, options: usHome },
  { file: "paypal-gb-15.csv", folder: ukUsFolder, options: ukHome, refused: true },
  { file: "paypal-gb-short.csv", folder: ukUsFolder, options: ukHome, refused: true },
  { file: "paypal-us-short.csv", folder: ukUsFolder, options: usHome, refused: true },
  { file: "paypal-both.zip", members: ["paypal-gb.csv", "paypal-gb.2.csv"], folder: ukUsFolder, options: ukHome },
  { file: "paypal-and-bank.zip", members: ["monzo.csv", "paypal-gb.csv"], folder: ukUsFolder, options: ukHome, refused: true },
  { file: "paypal-open-dates.zip", members: ["../banks/paypal-activity-en.csv"], folder: ukUsFolder, options: ukHome, refused: true },
  { file: "paypal-short.zip", members: ["paypal-gb.csv", "paypal-gb-short.csv"], folder: ukUsFolder, options: ukHome, refused: true },
  { file: "paypal-short.xlsx", sheets: ["paypal-gb-short.csv"], folder: ukUsFolder, options: ukHome, refused: true },
  { file: "two-tables.xlsx", sheets: ["chase.csv", "chase-card.csv"], folder: ukUsFolder, options: usHome, refused: true },
];

const answerFile = (fixture: CurrencyFixture) => new URL(`${fixture.file}.read.json`, fixture.folder ?? currencyFolder);

export const savedAnswer = async (fixture: CurrencyFixture): Promise<unknown> => JSON.parse(await readFile(answerFile(fixture), "utf8"));

/** The fixture's bytes (a ZIP is made of its members, an Excel file of its sheets) and the layouts the person confirmed for it. */
export async function fixtureInput(fixture: CurrencyFixture): Promise<{ bytes: Uint8Array; layouts: CsvLayout[] }> {
  const folder = fixture.folder ?? currencyFolder;
  const text = (name: string) => readFile(new URL(name, folder), "utf8");
  const bytes = fixture.members
    ? zipOf(Object.fromEntries(await Promise.all(fixture.members.map(async (name) => [name.split("/").pop()!, await text(name)]))))
    : fixture.sheets
      ? sheetsWorkbook(...(await Promise.all(fixture.sheets.map(text))).map((csv) => splitCsv(csv.replace(/^\uFEFF/, ""), ",")))
      : new Uint8Array(await readFile(new URL(fixture.file, folder)));
  if (fixture.layout) return { bytes, layouts: [JSON.parse(await text(fixture.layout))] };
  const first = readingsOfUnknownFile(bytes, [], fixture.options)[0];
  return { bytes, layouts: first ? [first.layout] : [] };
}

/** What the readers make of the fixture. Fails when a file to be refused reads, and when any other is refused or still asks. */
export async function currencyAnswer(fixture: CurrencyFixture): Promise<unknown> {
  let file;
  try {
    const { bytes, layouts } = await fixtureInput(fixture);
    file = readBankFile(bytes, layouts, fixture.options);
  }
  catch (error) {
    if (!(error instanceof BankFileError)) throw error;
    const { code, message, details } = error;
    assert.ok(fixture.refused, `${fixture.file} is refused: ${code}, ${message}`);
    return JSON.parse(JSON.stringify({ error: { code, message, details } }));
  }
  assert.ok(!fixture.refused, `${fixture.file} is read, and was to be refused`);
  assert.ok(!file.needsLayout, `${fixture.file} still asks for a layout`);
  return JSON.parse(JSON.stringify(file));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--update")) throw new Error("Expected --update or no arguments");
  for (const fixture of [...CURRENCY_FIXTURES, ...UK_US_FIXTURES]) {
    const answer = await currencyAnswer(fixture);
    if (args.length) await writeFile(answerFile(fixture), JSON.stringify(answer, null, 2) + "\n");
    else assert.deepEqual(answer, await savedAnswer(fixture), fixture.file);
  }
}
