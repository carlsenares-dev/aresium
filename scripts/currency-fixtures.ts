// The currency fixtures (src/engine/fixtures/currencies/) read with currency options, against their answers
// (<file>.read.json). Check them by default; to create or refresh the answers, run
// `npx tsx scripts/currency-fixtures.ts --update` and review the diff.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readBankFile } from "../src/engine/readers/read.js";
import { readingsOfUnknownFile } from "../src/engine/readers/readings.js";
import type { ReaderOptions } from "../src/engine/readers/currency.js";
import type { CsvLayout } from "../src/engine/readers/types.js";
import { zipOf } from "../src/engine/testing/currency-cases.js";

export const currencyFolder = new URL("../src/engine/fixtures/currencies/", import.meta.url);

export type CurrencyFixture = {
  file: string;
  options: ReaderOptions;
  /** A layout the person confirmed (a JSON file here); an unknown CSV without one is read with its first reading. */
  layout?: string;
  /** A ZIP made of these files (paths in this folder). */
  members?: string[];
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

/** The fixture's bytes (a ZIP is made of its members) and the layouts the person confirmed for it. */
export async function fixtureInput(fixture: CurrencyFixture): Promise<{ bytes: Uint8Array; layouts: CsvLayout[] }> {
  const text = (name: string) => readFile(new URL(name, currencyFolder), "utf8");
  const bytes = fixture.members
    ? zipOf(Object.fromEntries(await Promise.all(fixture.members.map(async (name) => [name.split("/").pop()!, await text(name)]))))
    : new Uint8Array(await readFile(new URL(fixture.file, currencyFolder)));
  if (fixture.layout) return { bytes, layouts: [JSON.parse(await text(fixture.layout))] };
  const first = readingsOfUnknownFile(bytes, [], fixture.options)[0];
  return { bytes, layouts: first ? [first.layout] : [] };
}

export async function currencyAnswer(fixture: CurrencyFixture): Promise<unknown> {
  const { bytes, layouts } = await fixtureInput(fixture);
  return JSON.parse(JSON.stringify(readBankFile(bytes, layouts, fixture.options)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--update")) throw new Error("Expected --update or no arguments");
  for (const fixture of CURRENCY_FIXTURES) {
    const file = new URL(`${fixture.file}.read.json`, currencyFolder);
    const answer = await currencyAnswer(fixture);
    if (args.length) await writeFile(file, JSON.stringify(answer, null, 2) + "\n");
    else assert.deepEqual(answer, JSON.parse(await readFile(file, "utf8")), fixture.file);
  }
}
