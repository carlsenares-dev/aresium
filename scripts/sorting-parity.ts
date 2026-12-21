// Records what the engine's sorting gives a fixed set of payments, or checks it against such a record, so a change
// to sorting can show that German results stay exactly as they are.
//
//   npx tsx scripts/sorting-parity.ts [--root <dir>] --write <file>
//   npx tsx scripts/sorting-parity.ts [--root <dir>] --check <file> [--home <code>]
//
// The inputs always come from this checkout: every case of the sorting evaluation (grouped as eval/sorting/score.ts
// groups them), every fixture the reader turns into payments without options (src/engine/fixtures/*.csv and *.xml,
// src/engine/fixtures/banks/*, without files that need a layout or are refused), and the made-up rows of
// src/engine/testing/uk-us-rows.ts. The engine code comes from `--root` (default: this checkout), so the same inputs
// can be measured on another checkout of the engine. `--home <code>` gives every payment `homeAtImport: <code>`.
//
// For each payment and each of seven learned states (none; every merchant key learned; every second key in sorted
// order changed to travel; and four sparse states) it records the category and its source, and once the merchant key,
// its shop identity and the shop list's decision. The sparse states learn one key per shop identity, so a payment's
// category shows which rule it inherits through its identity. Two learn travel: once on a payment service's descriptor
// (a key with a processor prefix) where the identity has one, once on a key without that prefix where it has one;
// otherwise on its first key. Two learn a category that leaves the totals on the first key, sorted with the built-in
// categories too: Savings & investing, and Own transfers. Identities for choosing the keys come from all rows' keys
// together. A sparse state whose map a record lacks is not checked. The learned maps are written into the record and
// read back by `--check`, so both runs use the same maps. Then two ledgers go through buildDashboardSource with their import spans: all fixtures, and the
// made-up German ledger of src/engine/testing/german-ledger.ts, whose bank PayPal lines fall inside its PayPal
// export's dates (top-ups) and whose money paid back is linked by hand (paybacks). Each is recorded as sorted,
// re-sorted with the third learned state, and sorted again with its PayPal import (or else its first) left out: every
// counted transaction with its amount, top-up flag and payback marks. `--check` prints every difference and exits 1 on
// any.
//
// A record also holds an `expanded` part (written always, checked when the record has it): the reading's made-up lines
// (PROBE_ROWS and MATRIX_ROWS of src/engine/testing/uk-us-rows.ts) recorded as the rows above with learned maps of their
// own; every row sorted with the built-in categories as well as the defaults (Own transfers is built in), in each
// learned state; and both ledgers sorted with the built-in categories, and with their PayPal import (or else their
// first) left out or taken back in after sorting, without sorting again.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GERMAN_LEDGER } from "../src/engine/testing/german-ledger.js";
import { GERMAN_PROBE_ROWS, MATRIX_ROWS, PROBE_ROWS, UK_ROWS, US_ROWS, type MadeUpRow } from "../src/engine/testing/uk-us-rows.js";
import type { PaymentLink } from "../src/engine/counting.js";
import type { TransferPayment } from "../src/engine/sorting/transfers.js";

type Payment = TransferPayment & { homeAtImport?: string; paysBack?: PaymentLink[] };
type Result = { categoryId: string | null; source: string | null };
type Category = { id: string; kind: string };
type Engine = {
  sortPayments(payments: readonly Payment[], options: { categories: readonly { id: string }[];
    learned?: Record<string, string>; phoneCoverage?: unknown }): Result[];
  merchantKey(payment: Payment): string;
  SHOP_PROCESSOR_PREFIX: RegExp;
  shopIdentities(keys: string[]): string[];
  findShop(payment: Payment): unknown;
  buildDashboardSource(input: unknown): { transactions: unknown[]; categoryChangedPaymentIds?: string[] };
  readBankFile(bytes: Uint8Array): { format: string; account?: { iban?: string }; needsLayout?: unknown;
    transactions: { externalId: string; bookingDate: string; amount: string; currency: string; description: string;
      counterparty?: string | null; counterpartyIban?: string; raw: unknown }[] };
  DEFAULT_CATEGORIES: readonly Category[];
  BUILT_IN_CATEGORIES: readonly Category[];
};

const here = new URL("../", import.meta.url);
const STATES = ["none", "learned", "changed"] as const;
const SPARSE_STATES = ["sparseDescriptor", "sparsePlain", "sparseSavings", "sparseOwnTransfers"] as const;
type SparseState = (typeof SPARSE_STATES)[number];
// Own transfers is a built-in category: without those it would never be allowed.
const WITH_BUILT_IN: ReadonlySet<SparseState> = new Set(["sparseSavings", "sparseOwnTransfers"]);

async function loadEngine(root: string): Promise<Engine> {
  const load = (path: string) => import(pathToFileURL(join(root, path)).href);
  const [sort, merchant, identity, starter, source, read, categories] = await Promise.all([
    load("src/engine/sorting/sort.ts"), load("src/engine/sorting/merchant.ts"), load("src/engine/sorting/shop-identity.ts"),
    load("src/engine/sorting/starter-rules.ts"), load("src/engine/source.ts"), load("src/engine/readers/read.ts"),
    load("src/engine/categories.ts"),
  ]);
  return {
    sortPayments: sort.sortPayments, merchantKey: merchant.merchantKey, SHOP_PROCESSOR_PREFIX: merchant.SHOP_PROCESSOR_PREFIX, shopIdentities: identity.shopIdentities,
    findShop: starter.findShop, buildDashboardSource: source.buildDashboardSource, readBankFile: read.readBankFile,
    DEFAULT_CATEGORIES: categories.DEFAULT_CATEGORIES, BUILT_IN_CATEGORIES: categories.BUILT_IN_CATEGORIES,
  };
}

type Group = { name: string; rows: { id: string; payment: Payment }[] };

async function evalGroups(): Promise<Group[]> {
  const lines = async (name: string) => (await readFile(new URL(`eval/sorting/${name}`, here), "utf8"))
    .split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line) as { id: string; group?: string; payment: Payment });
  const cases = [...await lines("cases.jsonl"), ...await lines("cases.heldback.jsonl")];
  const row = (c: { id: string; payment: Payment }) => ({ id: `eval:${c.id}`, payment: c.payment });
  // As the evaluation sorts them: plain bank cases, plain PayPal cases, then each scenario on its own.
  const plain = cases.filter((c) => !c.group);
  const groups: Group[] = [
    { name: "eval:bank", rows: plain.filter((c) => c.payment.source !== "paypal").map(row) },
    { name: "eval:paypal", rows: plain.filter((c) => c.payment.source === "paypal").map(row) },
  ];
  const scenarios = new Map<string, Group>();
  for (const c of cases) if (c.group) {
    const group = scenarios.get(c.group) ?? { name: `eval:scenario:${c.group}`, rows: [] };
    group.rows.push(row(c));
    scenarios.set(c.group, group);
  }
  return [...groups, ...scenarios.values()];
}

type Fixture = { name: string; format: string; payments: (Payment & { id: string })[] };

async function fixtures(engine: Engine): Promise<Fixture[]> {
  const folders = [["fixtures", new URL("src/engine/fixtures/", here), /\.(csv|xml)$/i],
    ["banks", new URL("src/engine/fixtures/banks/", here), /./]] as const;
  const found: Fixture[] = [];
  for (const [prefix, folder, wanted] of folders) {
    for (const file of (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort()) {
      if (!wanted.test(file) || file.endsWith(".json") || file.startsWith(".") || /^readme/i.test(file)) continue;
      const name = `${prefix}/${file}`;
      let read;
      try { read = engine.readBankFile(new Uint8Array(await readFile(new URL(file, folder)))); } catch { continue; }
      if (read.needsLayout || !read.transactions.length) continue;
      const source = read.format === "paypal" ? "paypal" : "bank";
      found.push({ name, format: read.format, payments: read.transactions.map((txn, index) => ({
        id: `${name}#${index}`, source, account: name, accountIban: read.account?.iban ?? null,
        counterpartyIban: txn.counterpartyIban ?? null, externalId: txn.externalId, date: txn.bookingDate,
        amount: Number(txn.amount), currency: txn.currency, description: txn.description,
        counterparty: txn.counterparty ?? null, raw: txn.raw,
      })) });
    }
  }
  return found;
}

const plainJson = (value: unknown) => JSON.parse(JSON.stringify(value ?? null));

type States = Record<(typeof STATES)[number], Result>;
type RowRecord = { merchantKey: string; identity: string; findShop: unknown } & Partial<Record<SparseState, Result>> & States;
type Maps = Record<"learned" | "changed", Record<string, string>> & Partial<Record<SparseState, Record<string, string>>>;
type Expanded = { maps: Maps; rows: Record<string, RowRecord>; builtIn: Record<string, States>;
  ledger: Record<string, unknown>; germanLedger: Record<string, unknown> };
type Snapshot = { maps: Maps; rows: Record<string, RowRecord>; ledger: Record<string, unknown>;
  germanLedger: Record<string, unknown>; expanded?: Expanded };

function learnedMaps(groups: Group[], firstResults: Map<string, Result>, engine: Engine): Maps {
  const learned: Record<string, string> = {};
  for (const group of groups) for (const { id, payment } of group.rows) {
    const key = engine.merchantKey(payment);
    if (key && !Object.hasOwn(learned, key)) learned[key] = firstResults.get(id)!.categoryId ?? "shopping";
  }
  const changed = { ...learned };
  Object.keys(learned).sort().forEach((key, index) => { if (index % 2 === 1) changed[key] = "travel"; });
  return { learned, changed, ...sparseMaps(Object.keys(learned).sort(), engine) };
}

/**
 * One rule per shop identity. Travel on a processor descriptor where there is one, and on a plain key where there is
 * one; Savings & investing, and Own transfers, on the first key.
 */
function sparseMaps(keys: string[], engine: Engine): Record<SparseState, Record<string, string>> {
  const identities = engine.shopIdentities(keys);
  const byIdentity = new Map<string, string[]>();
  keys.forEach((key, index) => {
    if (identities[index]) byIdentity.set(identities[index], [...byIdentity.get(identities[index]) ?? [], key]);
  });
  const maps: Record<SparseState, Record<string, string>> = { sparseDescriptor: {}, sparsePlain: {}, sparseSavings: {}, sparseOwnTransfers: {} };
  for (const members of byIdentity.values()) {
    const descriptor = members.find((key) => engine.SHOP_PROCESSOR_PREFIX.test(key));
    const plain = members.find((key) => !engine.SHOP_PROCESSOR_PREFIX.test(key));
    maps.sparseDescriptor[descriptor ?? members[0]] = "travel";
    maps.sparsePlain[plain ?? members[0]] = "travel";
    maps.sparseSavings[members[0]] = "savings-investing";
    maps.sparseOwnTransfers[members[0]] = "own-transfers";
  }
  return maps;
}

/** One ledger's payments, import spans and dashboard source, to sort and count it in different ways. */
function ledgerParts(engine: Engine, files: Fixture[], home: string | undefined) {
  const categories = [...engine.DEFAULT_CATEGORIES, ...engine.BUILT_IN_CATEGORIES].map((c) => ({
    id: c.id, name: c.id, icon: "Tag", color: "#000000", excludeFromTotals: c.kind === "transfer" }));
  const payments = files.flatMap((file) => file.payments).map((p) => home === undefined ? p : { ...p, homeAtImport: home });
  const spans = files.map((file) => {
    const days = file.payments.map((p) => p.date!.slice(0, 10)).sort();
    return { accountId: file.name, source: file.format === "paypal" ? "paypal" as const : "bank" as const,
      firstDay: days[0], lastDay: days.at(-1)!, isIncluded: true };
  });
  const today = spans.map((span) => span.lastDay).sort().at(-1)!;
  const sortWith = (map: Record<string, string>, importSpans: typeof spans, sortCategories: readonly { id: string }[] = engine.DEFAULT_CATEGORIES) =>
    engine.sortPayments(payments, { categories: sortCategories, learned: map, phoneCoverage: { today, importSpans } });
  const build = (results: Result[], importSpans: typeof spans, excludedPaymentIds: string[]) => {
    const source = engine.buildDashboardSource({
      today, categories,
      transactions: payments.map((p, i) => ({ id: p.id, externalId: p.externalId, accountId: p.account, date: p.date,
        amount: p.amount, currency: p.currency, description: p.description, counterparty: p.counterparty, raw: p.raw,
        category: results[i].categoryId, categorySource: results[i].source, ...p.paysBack ? { paysBack: p.paysBack } : {} })),
      phoneLedger: { importSpans, excludedPaymentIds, transferContext: payments, accounts: [] },
    });
    return plainJson({ transactions: source.transactions, categoryChangedPaymentIds: source.categoryChangedPaymentIds });
  };
  const leftOut = files.find((file) => file.format === "paypal") ?? files[0];
  const withoutOne = spans.map((span) => span.accountId === leftOut.name ? { ...span, isIncluded: false } : span);
  return { today, spans, sortWith, build, leftOut, withoutOne, leftOutIds: leftOut.payments.map((p) => p.id) };
}

function ledger(engine: Engine, files: Fixture[], learned: Record<string, string>, home: string | undefined) {
  const { today, spans, sortWith, build, leftOut, withoutOne, leftOutIds } = ledgerParts(engine, files, home);
  const sorted = sortWith({}, spans);
  return {
    today, leftOut: leftOut.name,
    all: build(sorted, spans, []),
    changed: build(sortWith(learned, spans), spans, []),
    oneLeftOut: build(sortWith({}, withoutOne), withoutOne, leftOutIds),
  };
}

/**
 * A ledger sorted with the built-in categories too, and with its PayPal import (or else its first) left out or taken
 * back in after sorting: the stored categories stay as they were sorted, only the import's coverage changes.
 */
function ledgerExpanded(engine: Engine, files: Fixture[], learned: Record<string, string>, home: string | undefined) {
  const { spans, sortWith, build, withoutOne, leftOutIds } = ledgerParts(engine, files, home);
  const builtIn = [...engine.DEFAULT_CATEGORIES, ...engine.BUILT_IN_CATEGORIES];
  const states = (sortCategories: readonly { id: string }[]) => ({
    all: build(sortWith({}, spans, sortCategories), spans, []),
    changed: build(sortWith(learned, spans, sortCategories), spans, []),
    oneLeftOut: build(sortWith({}, withoutOne, sortCategories), withoutOne, leftOutIds),
    leftOutAfterSorting: build(sortWith({}, spans, sortCategories), withoutOne, leftOutIds),
    takenInAfterSorting: build(sortWith({}, withoutOne, sortCategories), spans, []),
  });
  return { defaults: states(engine.DEFAULT_CATEGORIES), builtIn: states(builtIn) };
}

const madeUp = (name: string, rows: readonly MadeUpRow[]): Group => ({ name, rows: rows.map(({ id, payment }) => ({ id, payment })) });
const withHome = (groups: Group[], home: string | undefined) => home === undefined ? groups
  : groups.map((group) => ({ ...group, rows: group.rows.map((r) => ({ ...r, payment: { ...r.payment, homeAtImport: home } })) }));

/** Each row's merchant key, shop identity and shop-list decision, and its result in each learned state. */
function recordRows(engine: Engine, groups: Group[], first: Map<string, Result>, used: Maps,
  sortGroup: (group: Group, learned: Record<string, string>, categories?: readonly { id: string }[]) => Result[]): Record<string, RowRecord> {
  const rows: Record<string, RowRecord> = {};
  const allCategories = [...engine.DEFAULT_CATEGORIES, ...engine.BUILT_IN_CATEGORIES];
  for (const group of groups) {
    const keys = group.rows.map((r) => engine.merchantKey(r.payment));
    const distinct = [...new Set(keys)];
    const found = engine.shopIdentities(distinct);
    const identities = new Map(distinct.map((key, i) => [key, found[i]]));
    const learned = sortGroup(group, used.learned), changed = sortGroup(group, used.changed);
    const sparse = SPARSE_STATES.flatMap((state) => {
      const map = used[state];
      return map ? [[state, WITH_BUILT_IN.has(state) ? sortGroup(group, map, allCategories) : sortGroup(group, map)] as const] : [];
    });
    group.rows.forEach(({ id, payment }, i) => {
      if (Object.hasOwn(rows, id)) throw new Error(`Two inputs share the id ${id}`);
      rows[id] = plainJson({ merchantKey: keys[i], identity: identities.get(keys[i]), findShop: engine.findShop(payment),
        none: first.get(id), learned: learned[i], changed: changed[i],
        ...Object.fromEntries(sparse.map(([state, results]) => [state, results[i]])) });
    });
  }
  return rows;
}

export async function measure(root: string, maps: Maps | null, home?: string, expandedMaps?: Maps | null): Promise<Snapshot> {
  const engine = await loadEngine(root);
  const files = await fixtures(engine);
  const groups = withHome([...await evalGroups(), { name: "fixtures", rows: files.flatMap((file) => file.payments.map((p) => ({ id: p.id, payment: p }))) },
    madeUp("uk", UK_ROWS), madeUp("us", US_ROWS), madeUp("de-probe", GERMAN_PROBE_ROWS)], home);
  const sortGroup = (group: Group, learned: Record<string, string>, categories: readonly { id: string }[] = engine.DEFAULT_CATEGORIES) =>
    engine.sortPayments(group.rows.map((r) => r.payment), { categories, learned });
  const firstOf = (list: Group[]) => {
    const first = new Map<string, Result>();
    for (const group of list) sortGroup(group, {}).forEach((result, i) => first.set(group.rows[i].id, result));
    return first;
  };
  const first = firstOf(groups);
  const used = maps ?? learnedMaps(groups, first, engine);
  const snapshot: Snapshot = { maps: used, rows: recordRows(engine, groups, first, used, sortGroup), ledger: ledger(engine, files, used.changed, home),
    germanLedger: ledger(engine, GERMAN_LEDGER.map((file) => ({ ...file, payments: [...file.payments] })), used.changed, home) };
  if (expandedMaps === undefined) return snapshot;
  // The reading's made-up lines, with learned maps of their own; then every row with the built-in categories too.
  const added = withHome([madeUp("probe", PROBE_ROWS), madeUp("matrix", MATRIX_ROWS)], home);
  const addedFirst = firstOf(added);
  const addedMaps = expandedMaps ?? learnedMaps(added, addedFirst, engine);
  const builtIn: Record<string, States> = {};
  const allCategories = [...engine.DEFAULT_CATEGORIES, ...engine.BUILT_IN_CATEGORIES];
  for (const [list, map] of [[groups, used], [added, addedMaps]] as const) for (const group of list) {
    const [none, learned, changed] = [{}, map.learned, map.changed].map((m) => sortGroup(group, m, allCategories));
    group.rows.forEach(({ id }, i) => { builtIn[id] = plainJson({ none: none[i], learned: learned[i], changed: changed[i] }); });
  }
  const germanFiles = GERMAN_LEDGER.map((file) => ({ ...file, payments: [...file.payments] }));
  snapshot.expanded = { maps: addedMaps, rows: recordRows(engine, added, addedFirst, addedMaps, sortGroup), builtIn,
    ledger: ledgerExpanded(engine, files, used.changed, home), germanLedger: ledgerExpanded(engine, germanFiles, used.changed, home) };
  return snapshot;
}

/** Every path where the two values differ, with both sides. */
export function differences(expected: unknown, actual: unknown, path = ""): string[] {
  if (Object.is(expected, actual)) return [];
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  if (!isObject(expected) || !isObject(actual) || Array.isArray(expected) !== Array.isArray(actual)) {
    return [`${path || "(root)"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
  }
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])];
  return keys.flatMap((key) => {
    const at = Array.isArray(expected) ? `${path}[${key}]` : `${path}${path ? "." : ""}${key}`;
    if (!Object.hasOwn(expected, key)) return [`${at}: not in the record, got ${JSON.stringify(actual[key])}`];
    if (!Object.hasOwn(actual, key)) return [`${at}: expected ${JSON.stringify(expected[key])}, missing`];
    return differences(expected[key], actual[key], at);
  });
}

async function main(args: string[]): Promise<number> {
  const value = (flag: string) => {
    const index = args.indexOf(flag);
    if (index < 0) return undefined;
    const given = args[index + 1];
    if (!given || given.startsWith("--")) throw new Error(`${flag} needs a value`);
    return given;
  };
  const known = new Set(["--root", "--write", "--check", "--home"]);
  args.forEach((arg, i) => {
    if (arg.startsWith("--") && !known.has(arg)) throw new Error(`Unknown argument ${arg}`);
    if (!arg.startsWith("--") && (i === 0 || !known.has(args[i - 1]))) throw new Error(`Unexpected argument ${arg}`);
  });
  const root = resolve(value("--root") ?? fileURLToPath(here));
  const write = value("--write"), check = value("--check"), home = value("--home");
  if ((write === undefined) === (check === undefined)) throw new Error("Give either --write <file> or --check <file>");
  if (write !== undefined) {
    if (home !== undefined) throw new Error("--home is for --check only: a record is made without it");
    await writeFile(write, JSON.stringify(await measure(root, null, undefined, null)) + "\n");
    return 0;
  }
  const expected = JSON.parse(await readFile(check!, "utf8")) as Snapshot;
  // A record made before the expanded part is checked without it.
  const found = differences(expected, await measure(root, expected.maps, home, expected.expanded ? expected.expanded.maps : undefined));
  for (const line of found) console.log(line);
  return found.length ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error((error as Error).message); process.exitCode = 2; }
}
