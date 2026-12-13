import { readFileSync } from "node:fs";
import { fixtureDigest } from "./testing/digest.js";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { bundleEngine } from "../../scripts/build-engine.js";
import { buildDashboard } from "./counting.js";
import { buildSampleSource } from "./testing/sample-source.js";
import { buildDashboardSource, type DashboardSourceInput } from "./source.js";
import { buildLedgerDashboard, emptyLedgerSettings } from "./ledger-dashboard.js";
import type * as Engine from "./index.js";

const json = (value: unknown) => JSON.parse(JSON.stringify(value));
const category = {
  id: "fictional-category", name: "Fictional category", icon: "Tag", color: "#123456", excludeFromTotals: false,
};

const answers = new Map<string, string>(Object.entries(
  JSON.parse(readFileSync(new URL("./testing/money.json", import.meta.url), "utf8")),
));
function check(label: string, value: unknown) {
  assert.equal(fixtureDigest(value), answers.get(label), label);
  answers.delete(label);
}

test("complete dashboards match fixed expectations for fictional samples and bank fixtures", async () => {
  check("static sample", buildDashboard(buildSampleSource()));
  const directory = new URL("./fixtures/", import.meta.url);
  const files = (await readdir(directory, { recursive: true })).filter((file) => file.endsWith(".expected.json"));
  for (const file of files) {
    const fixture = JSON.parse(await readFile(new URL(file, directory), "utf8"));
    const input: DashboardSourceInput = {
      today: "2026-11-03", categories: [category],
      transactions: fixture.transactions.map((p: Record<string, unknown>, index: number) => ({
        ...p, id: `fictional-${index}`, accountId: "fictional-account", date: p.bookingDate,
        amount: Number(p.amount), balance: p.balance == null ? null : Number(p.balance), category: category.name,
      })),
    };
    const source = buildDashboardSource(input);
    check(`${file}: source`, source);
    check(`${file}: dashboard`, buildDashboard(source));
  }
});

test("cent nets and single Uncategorised rows match in the standalone engine bundle", async () => {
  const context = createContext({});
  runInContext(await bundleEngine(), context);
  const bundled = context.AresiumEngine as typeof Engine;
  const input: DashboardSourceInput = {
    today: "2025-11-03", categories: [{ ...category, name: "Uncategorised" }],
    transactions: [0.1, 0.2, -0.3].map((amount, index) => ({
      id: `fictional-${index}`, externalId: `fictional-${index}`, date: "2025-10-01", amount, currency: "EUR",
      description: "Fictional shop", category: index ? "Uncategorised" : null,
    })),
  };
  const source = buildDashboardSource(input);
  const d = buildDashboard(source);
  assert.equal(d.categories.length, 1);
  assert.equal(d.categories[0].kind, "spend");
  assert.deepEqual(json(bundled.buildDashboard(bundled.buildDashboardSource(input))), d);
  assert.deepEqual(
    json(bundled.buildLedgerDashboard(source, input.transactions.slice(), emptyLedgerSettings(), input.today)),
    json(buildLedgerDashboard(source, input.transactions.slice(), emptyLedgerSettings(), input.today)));
});
