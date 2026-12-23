// Compares two engine bundles on the same inputs: `npx tsx scripts/engine-parity.ts <other bundle>` loads the given
// bundle and the one `npm run engine` builds, runs both without any of the optional arguments over every fixture and
// a few extra made-up inputs (evidence that disagrees, overlapping statements, a ZIP of them, PayPal sets paid from a
// EUR and a GBP balance) through the readers, sortPayments and the dashboards, and prints every difference.
// It exits with 1 when an output differs. The version may differ.
// With `--options '<json>'` (`{"defaultCurrency":"EUR"}`) the readers of both bundles get these reader options;
// everything else runs as without them.
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createContext, runInContext } from "node:vm";
import type * as Engine from "../src/engine/index.js";
import {
  bankToPaypal, CASE_CATEGORIES, CONFLICTING_CSV, eurFromGbp, fallbackBalanceCases, gbpFromEur, MIXED_CURRENCY_CSV, OVERLAPPING_CSVS, PAYPAL_CSVS,
  paypalCsv, paypalInput, paypalSpan, usdFromEur, usdFromGbp, zipOf, type CaseRow,
} from "../src/engine/testing/currency-cases.js";

import { archiveCases, archiveOverlapCases, reviewArchiveCases, twoSheetWorkbook, zipOrders, type ArchiveCase } from "../src/engine/testing/archive-cases.js";
import { readingCases } from "../src/engine/testing/reading-cases.js";
import { reviewStatementCases, statementCases } from "../src/engine/testing/statement-cases.js";
import { componentPlaceholderCases, confirmationCsvCases, groupingReviewCases, csvCases, csvLayout, currencyDigitCase, currencyDuplicateCase, currencyHeaderCases, inertHeadings, mapCsvCases, reviewCsvCases, reviewSavedCases, savedCsvCases } from "../src/engine/testing/csv-cases.js";
import {
  oneCurrencySlips, receiptComponentCases, receiptConversionCases, receiptCurrencyCases, receiptCurrencyMatrix, receiptDateProbes,
  receiptEvidenceProbes, receiptInput, receiptMultiPriceCases, receiptMultiPriceCharge, receiptOpenGrossCases,
  receiptReviewCases, receiptSeparatedDigitCases, receiptSlipEvidenceCases, reviewGroupingCases,
  reviewRateLines, reviewSymbolCases, sharedSymbolCases,
} from "../src/engine/testing/receipt-cases.js";

type AnyEngine = typeof Engine;
const root = new URL("../", import.meta.url);
const fixtures = new URL("src/engine/fixtures/", root);

export function loadBundle(code: string): AnyEngine {
  const context = createContext({});
  runInContext(code, context);
  return context.AresiumEngine as AnyEngine;
}

// A result as JSON, or the error it threw (its code, message and what it names in the file).
function outcome(run: () => unknown): string {
  try {
    return JSON.stringify(run()) ?? '"(undefined)"';
  } catch (error) {
    const { code, key, message, details } = error as { code?: string; key?: string; message?: string; details?: unknown };
    return JSON.stringify({ error: { code: code ?? key ?? null, message: message ?? String(error), details } });
  }
}

// Every place where two JSON values differ, as paths.
function differences(a: unknown, b: unknown, path = "", found: string[] = []): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return found;
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const key of keys) {
      differences((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}/${key}`, found);
    }
    return found;
  }
  found.push(`${path || "/"}: ${JSON.stringify(a)?.slice(0, 160)} → ${JSON.stringify(b)?.slice(0, 160)}`);
  return found;
}

type Input = { name: string; bytes: Uint8Array; saved?: readonly Engine.CsvLayout[] };
export const serializedProfiles = (engine: AnyEngine): string => JSON.stringify(engine.BANK_PROFILES);
export const confirmedCsv = "Date,Description,Amount\n2026-03-02,Quarzmarkt,-12.00\n2026-03-03,Tavrix Hofladen,-24.00";

export async function files(): Promise<Input[]> {
  const inputs: Input[] = [];
  for (const folder of ["", "banks/", "share/", "currencies/", "currencies/members/", "uk-us/"]) {
    let names: string[];
    try {
      names = (await readdir(new URL(folder, fixtures), { withFileTypes: true }))
        .filter((entry) => entry.isFile()).map((entry) => entry.name);
    } catch { continue; }
    for (const name of names.sort()) {
      if (name.endsWith(".json") || name.startsWith(".") || name === "README.md") continue;
      const bytes = new Uint8Array(await readFile(new URL(folder + name, fixtures)));
      inputs.push({ name: `fixtures/${folder}${name}`, bytes });
    }
  }
  const text = (name: string, value: string) => ({ name, bytes: new TextEncoder().encode(value) });
  inputs.push(text("made-up/confirmed.csv", confirmedCsv));
  inputs.push(text("made-up/conflicting.csv", CONFLICTING_CSV));
  inputs.push(text("made-up/mixed-currency.csv", MIXED_CURRENCY_CSV));
  OVERLAPPING_CSVS.forEach((csv, i) => inputs.push(text(`made-up/overlapping-${i + 1}.csv`, csv)));
  inputs.push({ name: "made-up/overlapping.zip", bytes: zipOf({ "march-1.csv": OVERLAPPING_CSVS[0], "march-2.csv": OVERLAPPING_CSVS[1] }) });
  const members = ["overlapping-stated.xml", "overlapping-open.xml"];
  const camt = await Promise.all(members.map(async (name) =>
    [name, await readFile(new URL(`currencies/members/${name}`, fixtures), "utf8")] as const));
  zipOrders(camt).forEach((bytes, i) => inputs.push({ name: `fixtures/currencies/overlapping-${i}.zip`, bytes }));
  for (const [name, csv] of Object.entries(PAYPAL_CSVS)) inputs.push(text(`made-up/paypal-${name}.csv`, csv));
  const paypalTie = await readFile(new URL("currencies/paypal-tie.csv", fixtures), "utf8");
  inputs.push(text("made-up/paypal-blank-line.csv", "\n" + paypalTie));
  inputs.push(text("made-up/paypal-symbol.csv", paypalCsv([
    ["03/02/2026", "Express Checkout Payment", "Quarzmarkt", "£", "-10.00", "QZ1", ""],
    ["03/03/2026", "Express Checkout Payment", "Quarzmarkt", "", "-12.00", "QZ2", ""],
  ])));
  for (const [name, raw] of Object.entries(csvCases)) {
    inputs.push({ ...text(`made-up/${name}.csv`, raw), saved: name in savedCsvCases
      ? [savedCsvCases[name as keyof typeof savedCsvCases]] : undefined });
  }
  for (const [name, raw] of Object.entries(mapCsvCases)) inputs.push(text(`made-up/map-${name}.csv`, raw));
  for (const [i, { header, rows, columns }] of [...currencyHeaderCases()].entries()) {
    inputs.push({ ...text(`made-up/map-header-${i}.csv`, [header, ...rows].map((row) => row.join(",")).join("\n")),
      saved: [csvLayout(header.join(","), columns)] });
  }
  for (const [i, heading] of inertHeadings.entries()) {
    const header = ["Date", "Description", "Payment Amount (EUR)", "Currency", heading];
    const data = ["2026-03-02", "Quarzmarkt", "-10.00", "GBP", "USD"];
    for (const [j, order] of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [1, 3, 0, 4, 2]].entries()) {
      const names = order.map((k) => header[k]);
      inputs.push({ ...text(`made-up/map-inert-${i}-${j}.csv`, [names, order.map((k) => data[k])].map((row) => row.join(",")).join("\n")),
        saved: [csvLayout(names.join(","), { date: order.indexOf(0), text: [order.indexOf(1)], amount: order.indexOf(2) })] });
    }
  }
  for (const code of ["JPY", "KRW", "KWD", "EUR"]) for (const source of ["cell", "header", "default", "choice", "vote"] as const) {
    const { text: raw, layout } = currencyDigitCase(code, source);
    inputs.push(text(`made-up/map-digits-${code}-${source}.csv`, raw));
    for (const numberFormat of ["de", "en"] as const) {
      inputs.push({ ...text(`made-up/map-digits-${code}-${source}-${numberFormat}.csv`, raw),
        saved: [{ ...layout, numberFormat }] });
    }
  }
  for (const reference of [true, false]) {
    const duplicate = currencyDuplicateCase("JPY", reference);
    const label = reference ? "reference" : "hash";
    for (const [name, raw] of duplicate.entries) inputs.push({ ...text(`made-up/map-${label}-${name}`, raw), saved: duplicate.saved });
    zipOrders(duplicate.entries).forEach((bytes, i) => inputs.push({ name: `made-up/map-overlap-${label}-${i}.zip`, bytes, saved: duplicate.saved }));
  }
  for (const [name, raw] of Object.entries(confirmationCsvCases)) inputs.push(text(`made-up/confirmation-${name}.csv`, raw));
  const { text: placeholders, layout: components, unreadable } = componentPlaceholderCases;
  for (const [name, raw] of [["placeholders", placeholders], ...unreadable.map(({ component, text }) => [component, text])]) {
    inputs.push(text(`made-up/components-${name}.csv`, raw));
    inputs.push({ ...text(`made-up/components-${name}-mapped.csv`, raw), saved: [components] });
  }
  for (const [index, { text: raw, profile }] of [...groupingReviewCases()].entries()) {
    inputs.push(text(`made-up/grouping-review-${index}.csv`, raw));
    inputs.push(text(`made-up/grouping-review-profile-${index}.csv`, profile));
  }
  const repeated = currencyDuplicateCase("JPY", false);
  zipOrders(repeated.entries.map(([, raw]) => ["same.csv", raw] as const)).forEach((bytes, index) =>
    inputs.push({ name: `made-up/grouping-review-repeated-${index}.zip`, bytes, saved: repeated.saved }));
  const statementFixture = await readFile(new URL("currencies/two-statements.camt053.xml", fixtures), "utf8");
  const archives: Record<string, ArchiveCase> = { ...archiveCases(statementFixture), ...archiveOverlapCases };
  for (const [name, { entries, saved }] of Object.entries(archives)) {
    zipOrders(entries).forEach((bytes, i) => inputs.push({ name: `made-up/${name}-${i}.zip`, bytes, saved }));
  }
  for (const [name, raw] of Object.entries(statementCases(statementFixture))) {
    inputs.push(text(`made-up/${name}.${raw.startsWith("<") ? "xml" : "sta"}`, raw));
  }
  for (const [name, raw] of Object.entries(readingCases)) inputs.push(text(`made-up/${name}.csv`, raw));
  for (const name of ["container", "containerLong"] as const) {
    inputs.push({ name: `made-up/${name}.zip`, bytes: zipOf({ "march.csv": readingCases[name] }) });
  }
  for (const name of ["xlsx-unknown", "xlsx-dkb"]) {
    inputs.push({ name: name + ".xlsx", bytes: await readFile(new URL(`eval/files/cases/${name}.xlsx`, root)) });
  }
  for (const [name, raw] of Object.entries(reviewCsvCases)) {
    const saved = reviewSavedCases[name as keyof typeof reviewSavedCases];
    inputs.push({ ...text(`made-up/${name}.csv`, raw), ...(saved ? { saved: [saved] } : {}) });
  }
  inputs.push({ ...text("made-up/twoBalances-mapped.csv", reviewCsvCases.twoBalances),
    saved: [{ ...reviewSavedCases.twoBalances, columns: { ...reviewSavedCases.twoBalances.columns, currency: 6 } }] });
  for (const name of ["zeroFee", "zeroFeeDebitNext"] as const) {
    inputs.push(text(`made-up/${name}-plain.csv`, reviewCsvCases[name].replace(/(\d\.00) GBP,GBP/, "$1,GBP")));
  }
  for (const [name, raw] of Object.entries(reviewStatementCases)) inputs.push(text(`made-up/${name}.xml`, raw));
  for (const [name, { entries }] of Object.entries(reviewArchiveCases)) {
    zipOrders(entries).forEach((bytes, i) => inputs.push({ name: `made-up/${name}-${i}.zip`, bytes }));
  }
  for (const entries of [[["bad.csv", reviewCsvCases.inlineForeignFee]],
    [["bad.csv", reviewCsvCases.inlineForeignFee], reviewArchiveCases.otherIdentity.entries[0]]] as const) {
    zipOrders(entries).forEach((bytes, i) => inputs.push({ name: `made-up/component-${entries.length}-${i}.zip`, bytes }));
  }
  inputs.push({ name: "made-up/two-sheets.xlsx", bytes: twoSheetWorkbook() });
  return inputs;
}

const today = "2026-11-03";

// Every output an input gives, by a name; `options` are the reader options (none: read without them).
export function outputs(engine: AnyEngine, input: Input, options?: Engine.ReaderOptions): Map<string, string> {
  const out = new Map<string, string>();
  const categories = [...engine.DEFAULT_CATEGORIES, ...engine.BUILT_IN_CATEGORIES];
  const sourceCategories = categories.map((c) => ({
    id: c.id, name: c.name.en, icon: "Tag", color: "#123456", excludeFromTotals: c.kind === "transfer",
  }));
  out.set("readBankFile", outcome(() => engine.readBankFile(input.bytes, [], options)));
  out.set("readingsOfUnknownFile", outcome(() => engine.readingsOfUnknownFile(input.bytes, [], options)));
  let readings: ReturnType<AnyEngine["readingsOfUnknownFile"]> = [];
  try { readings = engine.readingsOfUnknownFile(input.bytes, [], options); } catch { readings = []; }
  let text: string | undefined;
  try { text = engine.decodeBankFile(input.bytes); } catch { text = undefined; }
  if (input.saved) {
    out.set("readBankFile(saved layout)", outcome(() => engine.readBankFile(input.bytes, input.saved, options)));
    out.set("readingsOfUnknownFile(saved layout)", outcome(() => engine.readingsOfUnknownFile(input.bytes, input.saved, options)));
  }
  out.set("decodeBankFile", outcome(() => engine.decodeBankFile(input.bytes)));
  if (text !== undefined && !input.name.endsWith(".zip")) {
    out.set("detectBankFile", outcome(() => engine.detectBankFile(text!)));
    out.set("readBankText", outcome(() => engine.readBankText(text!, [], options)));
    out.set("guessCsvLayout", outcome(() => engine.guessCsvLayout(text!, options)));
    out.set("readCamt", outcome(() => engine.readCamt(text!, options)));
    out.set("readMt940", outcome(() => engine.readMt940(text!, options)));
    if (input.name === "fixtures/vrbank.csv") out.set("parseVrBankCsv", outcome(() => engine.parseVrBankCsv(text!)));
    if (input.name === "fixtures/camt.xml") out.set("parseCamt", outcome(() => engine.parseCamt(text!)));
    if (input.name.includes("paypal")) out.set("parsePaypalCsv", outcome(() => engine.parsePaypalCsv(text!)));
    input.saved?.forEach((layout, i) => {
      out.set(`readCsv(saved ${i})`, outcome(() => engine.readCsv(text!, layout, options)));
      out.set(`readBankText(saved ${i})`, outcome(() => engine.readBankText(text!, [layout], options)));
    });
    readings.forEach(({ layout }, i) => {
      out.set(`readCsv(reading ${i})`, outcome(() => engine.readCsv(text!, layout, options)));
      out.set(`readBankText(saved reading ${i})`, outcome(() => engine.readBankText(text!, [layout], options)));
    });
  }
  const count = (name: string, read: () => Engine.BankFile) => {
    let file: Engine.BankFile;
    try { file = read(); } catch { return; }
    if (!file.transactions.length) return;
    const payments = file.transactions.map((t) => ({
      source: file.format === "paypal" ? "paypal" as const : "bank" as const, account: file.account?.iban ?? input.name,
      date: t.bookingDate, amount: Number(t.amount), currency: t.currency, counterparty: t.counterparty,
      description: t.description, raw: t.raw, externalId: t.externalId,
    }));
    out.set(name + "sortPayments", outcome(() => engine.sortPayments(payments, { categories })));
    out.set(name + "ownTransfers", outcome(() => engine.ownTransfers(payments)));
    let sorted: ReturnType<AnyEngine["sortPayments"]>;
    try { sorted = engine.sortPayments(payments, { categories }); } catch { return; }
    const transactions = file.transactions.map((t, i) => ({
      ...t, id: `${input.name}-${i}`, accountId: payments[i].account, date: t.bookingDate, amount: Number(t.amount),
      balance: t.balance == null ? null : Number(t.balance),
      category: sourceCategories.find((c) => c.id === sorted[i].categoryId)?.name ?? null, categorySource: sorted[i].source,
    }));
    dashboardOutputs(out, engine, { today, categories: sourceCategories, transactions }, name);
  };
  count("", () => engine.readBankFile(input.bytes, [], options));
  readings.forEach(({ layout }, i) => {
    const read = () => engine.readBankFile(input.bytes, [layout], options);
    out.set(`readBankFile(confirmed reading ${i})`, outcome(read));
    count(`confirmed reading ${i}: `, read);
  });
  return out;
}

function dashboardOutputs(out: Map<string, string>, engine: AnyEngine, input: Engine.DashboardSourceInput, name: string) {
  const source = () => engine.buildDashboardSource(input);
  out.set(name + "buildDashboardSource", outcome(source));
  out.set(name + "buildDashboard", outcome(() => engine.buildDashboard(source())));
  out.set(name + "buildLedgerDashboard", outcome(() => engine.buildLedgerDashboard(
    source(), input.transactions.slice(), engine.emptyLedgerSettings(), input.today)));
}

export function phoneCases(engine: AnyEngine): Map<string, string> {
  const payment = (id: string, date: string, amount: number, extra: Partial<Engine.SourcePayment> = {}): Engine.SourcePayment => ({
    id, externalId: id, date, amount, accountId: "quarz", currency: "EUR", category: null, description: "Quarzmarkt", ...extra,
  });
  const receipt = (id: string, date: string, total: number, extra: Partial<Engine.SourceReceipt> = {}): Engine.SourceReceipt => ({
    id, date, total, method: "cash", paymentId: null, currency: "EUR", shop: "Tavrix Hofladen", category: null, ...extra,
  });
  const input: Engine.DashboardSourceInput = {
    today: "2026-04-04",
    categories: CASE_CATEGORIES,
    transactions: [
      payment("quarz-meal", "2026-03-02", -50),
      payment("quarz-payback", "2026-03-03", 20, { paysBack: [{ payment: "quarz-meal", amount: 20 }] }),
      payment("quarz-withdrawal", "2026-03-04", -40, { description: "Geldautomat" }),
    ],
    receipts: [
      receipt("quarz-receipt", "2026-03-05", 12, { paidFrom: "quarz-withdrawal" }),
      receipt("quarz-card", "2026-03-06", 11, { method: "card" }),
      receipt("quarz-cash-in", "2026-04-01", 20, { kind: "manual", direction: "in" }),
      receipt("quarz-cash-out", "2026-04-02", 5, { kind: "manual", paidFrom: "quarz-cash-in" }),
    ],
    phoneLedger: {
      accounts: [{ id: "quarz", typedBalance: { day: "2026-04-04", cents: 8000, currency: "EUR" } }],
      balanceObservations: [{ accountId: "quarz", paymentId: "quarz-withdrawal", day: "2026-03-04", cents: 8000 }],
      transferContext: [], excludedPaymentIds: [],
      importSpans: [{ accountId: "quarz", source: "bank", firstDay: "2026-03-01", lastDay: "2026-03-31", isIncluded: true }],
    },
  };
  const out = new Map<string, string>();
  dashboardOutputs(out, engine, input, "with payback: ");
  dashboardOutputs(out, engine, { ...input, subtractPaybacks: false }, "with payback subtraction off: ");
  out.set("validatePaybackLinks", outcome(() => engine.validatePaybackLinks(input)));
  const mixed = { ...input, transactions: [...input.transactions,
    payment("quarz-gbp", "2026-03-07", 100, { accountId: "quarz-gbp", currency: "GBP", balance: 900 }),
    payment("quarz-eur", "2026-03-07", 100, { balance: 800 }),
  ] };
  dashboardOutputs(out, engine, { ...mixed, phoneLedger: undefined }, "mixed accounts: ");
  dashboardOutputs(out, engine, { ...mixed, phoneLedger: { ...input.phoneLedger!, accounts: [
    ...input.phoneLedger!.accounts, { id: "quarz-gbp", typedBalance: { day: "2026-04-04", cents: 90000, currency: "GBP" } },
  ] } }, "mixed accounts with phone data: ");
  return out;
}

// The PayPal sets of the home-currency tests, read as the app reads them (with PayPal's imported days).
function paypalCases(engine: AnyEngine): Map<string, string> {
  const span = [paypalSpan("2026-03-01", "2026-03-10")];
  const cases: [string, CaseRow[], string, Parameters<typeof paypalInput>[4]?][] = [
    ["$120.00 paid from GBP", usdFromGbp(), "2026-04-05"],
    ["€100.00 paid from GBP", eurFromGbp(), "2026-04-05"],
    ["$24.00 paid from EUR", usdFromEur(), "2026-04-05"],
    ["$24.00 paid from EUR, its conversion rows after today", usdFromEur("2026-03-10", "2026-04-06"), "2026-04-05"],
    ["$120.00 paid from GBP, bank debit within the margin", [...usdFromGbp(), bankToPaypal("debit", "2026-03-12", -90, "GBP")], "2026-04-05"],
    ["$120.00 paid from GBP, bank debit outside the margin", [...usdFromGbp(), bankToPaypal("debit", "2026-03-20", -90, "GBP")], "2026-04-05"],
    ["£50.00 paid from EUR, its EUR row left out", gbpFromEur(), "2026-04-05", { accounts: [{ id: "paypal" }], excludedPaymentIds: ["eur-out"] }],
    ["£50.00 paid from EUR", gbpFromEur(), "2026-04-05", { accounts: [{ id: "paypal" }] }],
  ];
  const out = new Map<string, string>();
  for (const [name, rows, day, extra] of cases) {
    const input = paypalInput(rows, day, span, engine.sortPayments, extra);
    dashboardOutputs(out, engine, input, `${name}: `);
    out.set(`${name}: validatePaybackLinks`, outcome(() => engine.validatePaybackLinks(input)));
  }
  return out;
}

async function main() {
  const { positionals: [other], values } = parseArgs({ allowPositionals: true, options: { options: { type: "string" } } });
  if (!other) throw new Error("Usage: npx tsx scripts/engine-parity.ts <other bundle> [--options '<json>']");
  const options: Engine.ReaderOptions | undefined = values.options === undefined ? undefined : JSON.parse(values.options);
  const base = loadBundle(await readFile(resolve(other), "utf8"));
  const built = loadBundle(await readFile(new URL("dist/aresium-engine.js", root), "utf8"));
  let count = 0;
  const report = (name: string, a: string, b: string) => {
    if (a === b) return;
    count++;
    console.log(`DIFFERENT ${name}`);
    const places = differences(JSON.parse(a), JSON.parse(b));
    for (const line of places) console.log(`  ${line}`);
    if (!places.length) console.log("  JSON key order differs.");
  };

  if (base.version !== built.version) console.log(`version: ${base.version} → ${built.version}`);
  const newExports = new Set(["DEFAULT_HOME_CURRENCY", "HOME_CURRENCIES", "isPaypalShortLayout"]);
  const added = Object.keys(built).filter((key) => !(key in base) && !newExports.has(key)).sort();
  const removed = Object.keys(base).filter((key) => !(key in built)).sort();
  for (const key of added) report(`export ${key}`, "false", "true");
  for (const key of removed) report(`export ${key}`, "true", "false");
  // Exported data (not functions): compared as JSON.
  for (const key of Object.keys(base).sort()) {
    const value = (base as Record<string, unknown>)[key];
    if (key === "version" || typeof value === "function" || !(key in built)) continue;
    if (key === "BANK_PROFILES") report(`export ${key}`, serializedProfiles(base), serializedProfiles(built));
    else report(`export ${key}`, outcome(() => value), outcome(() => (built as Record<string, unknown>)[key]));
  }

  const inputs = await files();
  for (const input of inputs) {
    const a = outputs(base, input, options), b = outputs(built, input, options);
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      report(`${input.name}: ${key}`, a.get(key) ?? "\"(none)\"", b.get(key) ?? "\"(none)\"");
    }
  }
  for (const name of ["dashboard.sample-source.json", "dashboard.sample-expected.json"]) {
    const baseline = await readFile(resolve(dirname(other), name));
    const actual = await readFile(new URL(`dist/${name}`, root));
    if (!baseline.equals(actual)) {
      count++;
      console.log(`DIFFERENT dist/${name}`);
    }
  }
  const sample = JSON.parse(await readFile(new URL("dist/dashboard.sample-source.json", root), "utf8"));
  report("dist sample: buildDashboard", outcome(() => base.buildDashboard(sample)), outcome(() => built.buildDashboard(sample)));
  for (const [name, cases] of [["PayPal", paypalCases], ["Phone", phoneCases]] as const) {
    const a = cases(base), b = cases(built);
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      report(`${name} ${key}`, a.get(key) ?? '"(none)"', b.get(key) ?? '"(none)"');
    }
  }
  for (const [name, input] of Object.entries(fallbackBalanceCases)) {
    const a = new Map<string, string>(), b = new Map<string, string>();
    dashboardOutputs(a, base, input, "");
    dashboardOutputs(b, built, input, "");
    for (const [key, value] of a) report(`Fallback balances ${name}: ${key}`, value, b.get(key)!);
  }
  const receipts = new URL("receipts/", fixtures);
  for (const name of (await readdir(receipts)).sort()) {
    const input = JSON.parse(await readFile(new URL(name, receipts), "utf8"));
    const receipt = input.input ?? input;
    report(`fixtures/receipts/${name}: readReceipt`, outcome(() => base.readReceipt(receipt)), outcome(() => built.readReceipt(receipt)));
  }
  for (const { name, lines } of [...receiptCurrencyCases, ...receiptConversionCases]) {
    const input = receiptInput(...lines);
    report(`made-up receipt: ${name}`, outcome(() => base.readReceipt(input)), outcome(() => built.readReceipt(input)));
  }
  const generatedReceipts = [
    ...[...receiptCurrencyMatrix()].map(({ lines }) => lines),
    ...receiptEvidenceProbes.map(({ lines }) => lines),
    ...[...receiptSlipEvidenceCases()].map(({ lines }) => lines),
    ...receiptReviewCases.map(({ lines }) => lines),
    ...reviewRateLines.flatMap((line) => [["TOTAL EUR 20.00", line], ["TOTAL 20.00", line], ["Tea 2.00", line]]),
    ...reviewGroupingCases.map(([line]) => [line]),
    ...reviewSymbolCases.map(([symbol]) => [`TOTAL ${symbol} 12.50`]),
    ...sharedSymbolCases.map(([symbol]) => [`TOTAL ${symbol} 12.50`]),
    ...receiptDateProbes.map(([total, , item]) => [...(item ? [item] : []), "03/04/2026", total]),
    ...oneCurrencySlips.flatMap(([total, tip, ordinary, charged]) => [[total, tip, ordinary], [total, tip, charged]]),
    ...receiptOpenGrossCases,
    receiptMultiPriceCharge,
  ];
  for (const lines of generatedReceipts) {
    const input = receiptInput(...lines);
    report(`made-up receipt: ${lines.join(" / ")}`, outcome(() => base.readReceipt(input)), outcome(() => built.readReceipt(input)));
  }
  for (const input of [
    ...[...receiptComponentCases()].map(({ input }) => input),
    ...[...receiptMultiPriceCases()].map(({ input }) => input),
    ...receiptSeparatedDigitCases(),
  ]) {
    report(`made-up receipt: ${input.observations.map(({ text }) => text).join(" / ")}`,
      outcome(() => base.readReceipt(input)), outcome(() => built.readReceipt(input)));
  }
  const { codes } = JSON.parse(await readFile(new URL("de-register-code.json", receipts), "utf8"));
  const coded = { ...receiptInput("TOTAL £41.50"), codes };
  report("made-up receipt: register code and printed GBP", outcome(() => base.readReceipt(coded)), outcome(() => built.readReceipt(coded)));
  const unmarked = receiptInput("TOTAL 12.50");
  report("made-up receipt: unmarked total", outcome(() => base.readReceipt(unmarked)), outcome(() => built.readReceipt(unmarked)));
  if (count) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
