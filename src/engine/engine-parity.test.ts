import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { confirmedCsv, files, loadBundle, outputs, phoneCases, serializedProfiles } from "../../scripts/engine-parity.js";
import * as engine from "./index.js";
import { reviewCsvCases } from "./testing/csv-cases.js";

test("the exported bank profiles equal the baseline profiles, including key order", async () => {
  const baseline = await readFile(new URL("../../build/parity-baseline/dist/aresium-engine.js", import.meta.url), "utf8")
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
  const actual = serializedProfiles(engine);
  if (baseline !== undefined) {
    assert.equal(actual, serializedProfiles(loadBundle(baseline)));
  } else {
    // The test also runs in checkouts without a baseline bundle.
    const digest = createHash("sha256").update(actual).digest("hex");
    assert.equal(digest, "f53dc11abe730b39acc6fee369637028c3d3d9a0f97171849bedb91de3ed49d2");
  }
});

test("parity sorts and counts a confirmed unknown CSV after the initial read asks for a layout", () => {
  const compared = outputs(engine, { name: "confirmed.csv", bytes: new TextEncoder().encode(confirmedCsv) });
  assert.ok(JSON.parse(compared.get("readBankFile")!).needsLayout);
  assert.equal(JSON.parse(compared.get("readBankFile(confirmed reading 0)")!).transactions.length, 2);
  assert.equal(JSON.parse(compared.get("confirmed reading 0: sortPayments")!).length, 2);
  assert.equal(JSON.parse(compared.get("confirmed reading 0: buildDashboardSource")!).transactions.length, 2);
  assert.equal(JSON.parse(compared.get("confirmed reading 0: buildDashboard")!).total.expense, 36);
  assert.equal(JSON.parse(compared.get("confirmed reading 0: buildLedgerDashboard")!).total.expense, 36);
});

test("phone parity includes bank and typed balances, receipts, cash entries and an applied payback", () => {
  const compared = phoneCases(engine);
  const withPayback: engine.Dashboard = JSON.parse(compared.get("with payback: buildLedgerDashboard")!);
  const withoutPayback: engine.Dashboard = JSON.parse(compared.get("with payback subtraction off: buildLedgerDashboard")!);
  assert.equal(withPayback.accounts?.latest.totalCents, 8000);
  assert.equal(withPayback.accounts?.months["2026-03"].rows[0].source, "bank");
  assert.equal(withPayback.accounts?.latest.rows[0].source, "typed");
  assert.ok(withPayback.transactions.some((row) => row.receiptId === "quarz-card"));
  assert.ok(withPayback.cash?.movements.some((row) => row.id === "quarz-receipt"));
  assert.ok(withPayback.cash?.movements.some((row) => row.id === "quarz-cash-out"));
  assert.equal(withoutPayback.total.expense - withPayback.total.expense, 20);
  assert.deepEqual(JSON.parse(compared.get("validatePaybackLinks")!), []);
});

test("parity passes reader options to the readers, and refusals keep what they name in the file", () => {
  const input = { name: "confirmed.csv", bytes: new TextEncoder().encode(confirmedCsv) };
  const evidence = (options?: engine.ReaderOptions) =>
    JSON.parse(outputs(engine, input, options).get("readBankFile(confirmed reading 0)")!).transactions
      .map((row: engine.BankTxn) => [row.currency, row.currencyEvidence]);
  assert.deepEqual(evidence(), [["EUR", undefined], ["EUR", undefined]]);
  assert.deepEqual(evidence({ defaultCurrency: "GBP" }), [["GBP", "proposed"], ["GBP", "proposed"]]);
  const refusing = { name: "foreign-fee.csv", bytes: new TextEncoder().encode(reviewCsvCases.inlineForeignFee) };
  const refusal = JSON.parse(outputs(engine, refusing, { defaultCurrency: "EUR" }).get("readBankFile")!);
  assert.equal(refusal.error?.details?.reason, "componentCurrency", JSON.stringify(refusal).slice(0, 300));
});

test("parity compares the UK and US fixtures and skips their README", async () => {
  const names = (await files()).map(({ name }) => name).filter((name) => name.startsWith("fixtures/uk-us/"));
  assert.equal(names.length, 18);
  assert.ok(names.every((name) => name.endsWith(".csv")));
});
