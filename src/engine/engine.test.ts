import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { bundleEngine, buildTimingSource } from "../../scripts/build-engine.js";
import { buildDashboard } from "./counting.js";
import { buildSampleSource } from "./testing/sample-source.js";
import { parseVrBankCsv } from "./readers/compat/vrbank-csv.js";
import { parseCamt } from "./readers/compat/camt.js";
import { parsePaypalCsv } from "./readers/compat/paypal-csv.js";
import * as engine from "./index.js";

const context = createContext({}); // No Node require/process/Buffer or web APIs injected.
runInContext(await bundleEngine(), context);
const bundled = context.AresiumEngine as typeof engine;
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

test("bundle exposes the engine API without Node globals", () => {
  assert.equal(runInContext("typeof require", context), "undefined");
  assert.equal(runInContext("typeof process", context), "undefined");
  assert.equal(runInContext("typeof Buffer", context), "undefined");
  assert.deepEqual(Object.keys(bundled).sort(), Object.keys(engine).sort());
  assert.equal(bundled.version, engine.version);
});
test("bundled sorting and learning run without Node or web APIs", () => {
  const payments = [{ counterparty: "EDEKA Filiale 123 Hamburg" }, { counterparty: "EDEKA Filiale 456 Bremen" }];
  const categories = [...engine.DEFAULT_CATEGORIES, { id: "custom" }];
  const learned = bundled.learn({}, payments[0], "custom");
  assert.equal(bundled.merchantKey(payments[0]), "edeka");
  assert.deepEqual(json(bundled.DEFAULT_CATEGORIES), json(engine.DEFAULT_CATEGORIES));
  assert.deepEqual(json(bundled.sortPayments(payments, { categories, learned })),
    engine.sortPayments(payments, { categories, learned }));
  assert.deepEqual(json(bundled.sortPayments(payments, { categories })),
    [{ categoryId: "groceries", source: "starter" }, { categoryId: "groceries", source: "starter" }]);
});
test(
  "bundled shop identities and cross-shop learning equal the direct engine without host APIs",
  () => {
    const keys = [
      "quarz grafik llc",
      "quarz grafik uab",
      "ficton markt gmbh",
      "ficton markt",
      "lumen akustik ag",
      "lumen akustik llc",
      "quarzbirke lagerver",
      "quarzbirke lagerverzei",
      "Max Mustermann",
      "Max Otto Mustermann",
      ""
    ];
    assert.deepEqual(json(bundled.shopIdentities(keys)), engine.shopIdentities(keys));
    const payments = [
      {
        counterparty: "Quarz Grafik UAB",
        amount: -12
      },
      {
        counterparty: "Lumen Akustik AG",
        amount: -8
      }
    ];
    const options = {
      categories: [{
        id: "custom"
      }],
      learned: {
        "quarz grafik llc": "custom",
        "lumen akustik llc": "custom"
      }
    };
    assert.deepEqual(json(bundled.sortPayments(payments, options)), engine.sortPayments(payments, options));
    assert.ok(bundled.sortPayments(payments, options).every((result) => result.source === "learned"));
    assert.equal(
      bundled.merchantKey(
        {
          description: "FIKTIVSHOP          USA MUSTERSTADT            USD 100,00 Kurs: 1,250000 "
            + "1,00% Auslandsums. 1,00Umsatz vom 09.10.2025 Debitkarte"
        }),
      "fiktivshop");
  });
test("bundled sample dashboard equals the direct calculation", () => {
  const source = buildSampleSource();
  assert.deepEqual(json(bundled.buildDashboard(source)), json(buildDashboard(source)));
});

test("sample balances and category totals reconcile", () => {
  const source = buildSampleSource();
  const dashboard = buildDashboard(source);
  assert.deepEqual(source, buildSampleSource());
  assert.equal(dashboard.transactions.filter((p) => p.categoryName === "Salary & side jobs").length, 20);
  assert.equal(dashboard.byMonth["2025-10"].dayBalance.length, 20);
  assert.deepEqual(dashboard.byMonth["2025-03"].incomeBuckets.find((p) => p.name === "Clothes"), { name: "Clothes", total: 40 });
  assert.equal(dashboard.overview.balance.at(-1), source.openingBalance! + dashboard.total.income - dashboard.total.expense);
});
for (const [name, parser, bundledParser] of [
  ["vrbank.csv", parseVrBankCsv, bundled.parseVrBankCsv],
  ["camt.xml", parseCamt, bundled.parseCamt],
  ["paypal.csv", parsePaypalCsv, bundled.parsePaypalCsv],
] as const) {
  test(
    `bundled ${name} equals the direct parser and stored answer, with ISO dates`,
    async () => {
      const file = new URL(`fixtures/${name}`, import.meta.url);
      const input = await readFile(file, "utf8");
      const expected = json(parser(input));
      assert.deepEqual(JSON.parse(await readFile(new URL(`${file.href}.expected.json`), "utf8")), expected);
      assert.deepEqual(json(bundledParser(input)), expected);
      assert.ok(bundledParser(input).transactions.every((txn) => typeof txn.bookingDate === "string"));
    });
}
test("timing source is deterministic and covers 24 months and 5,000 unique transactions", () => {
  const source = buildTimingSource();
  assert.deepEqual(source, buildTimingSource());
  assert.equal(source.transactions.length, 5000);
  assert.equal(new Set(source.transactions.map((txn) => txn.id)).size, 5000);
  assert.equal(new Set(source.transactions.map((txn) => txn.date.slice(0, 7))).size, 24);
  assert.deepEqual(json(bundled.buildDashboard(source)), json(buildDashboard(source)));
});
