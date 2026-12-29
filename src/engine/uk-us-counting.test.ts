// Counting under a GBP and a USD home: the files of fixtures/uk-us/, read with reader options and counted together as the
// app does it (one ledger, each import with its days). Every expected sum is added up by hand from the files' rows; the
// comment beside it says from which. The month sums of the raw rows are the ones of fixtures/uk-us/README.md.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ukUsFolder } from "../../scripts/currency-fixtures.js";
import { buildDashboard, buildDashboardSource, decodeBankFile, OWN_TRANSFERS, readBankFile, readBankText, readingsOfUnknownFile, sortPayments, type BankFile, type ReaderOptions } from "./index.js";
import type { ImportSpan } from "./phone-ledger.js";
import type { SourcePayment } from "./source.js";
import { isPaypalBankLine } from "./sorting/transfers.js";
import { CASE_CATEGORIES, paypalInput, type CaseRow } from "./testing/currency-cases.js";
import { GERMAN_LEDGER } from "./testing/german-ledger.js";

type Home = "EUR" | "GBP" | "USD";
/** One import: its rows, and the days it covers (its rows' days, unless a test says otherwise). */
type Import = { account: string; source: "bank" | "paypal"; rows: CaseRow[]; days?: [first: string, last: string] };

// --- imports ---
const homeOf = (file: string): Home => /chase|bofa|paypal-us/.test(file) ? "USD" : "GBP";
const optionsOf = (home: Home): ReaderOptions =>
  ({ defaultCurrency: home, hints: { dateOrder: home === "USD" ? "mdy" : "dmy", decimalMark: home === "EUR" ? "," : "." } });

function importOf(file: BankFile, account: string, home: Home): Import {
  const source = file.format === "paypal" ? "paypal" : "bank";
  return { account, source, rows: file.transactions.map((t) => ({
    id: `${account}:${t.externalId}`, externalId: t.externalId, source, account, date: t.bookingDate.slice(0, 10),
    amount: Number(t.amount), currency: t.currency, counterparty: t.counterparty, description: t.description, raw: t.raw,
    counterpartyIban: t.counterpartyIban, homeAtImport: home,
  })) };
}

/** Reads a fixture in its own country; the first and the second file of a bank are one account. `change` edits its text. */
async function imported(name: string, change?: (text: string) => string): Promise<Import> {
  const home = homeOf(name), options = optionsOf(home);
  let bytes = new Uint8Array(await readFile(new URL(name, ukUsFolder)));
  if (change) {
    const text = decodeBankFile(bytes), changed = change(text);
    assert.notEqual(changed, text, `${name}: the change finds its rows`);
    bytes = new TextEncoder().encode(changed);
  }
  const first = readingsOfUnknownFile(bytes, [], options)[0];
  return importOf(readBankFile(bytes, first ? [first.layout] : [], options), name.replace(/(\.2)?\.csv$/, ""), home);
}
const all = (...names: string[]) => Promise.all(names.map((name) => imported(name)));

// --- counting ---
type Counting = {
  home: Home;
  /** Imports the person has switched off after they were sorted. */
  off?: readonly Import[];
  /** The order in which the payments arrive. */
  arrange?: (rows: CaseRow[]) => CaseRow[];
  /** What the person changes by hand. */
  edit?: (payment: SourcePayment) => SourcePayment;
};

/** The imports in one ledger. The app's store keeps a payment that two files hold once, by its id. */
function count(imports: readonly Import[], { home, off = [], arrange = (rows) => rows, edit = (payment) => payment }: Counting) {
  const stored = new Map<string, CaseRow>();
  for (const { rows } of imports) for (const row of rows) if (!stored.has(row.id)) stored.set(row.id, row);
  const rows = arrange([...stored.values()]);
  const spans = (included: (one: Import) => boolean): ImportSpan[] => imports.map((one) => {
    const days = one.rows.map((row) => row.date).sort();
    const [firstDay, lastDay] = one.days ?? [days[0], days.at(-1)!];
    return { accountId: one.account, source: one.source, firstDay, lastDay, isIncluded: included(one) };
  });
  const sorted = paypalInput(rows, "2026-12-31", spans(() => true), sortPayments);
  const kept = new Set(imports.filter((one) => !off.includes(one)).flatMap((one) => one.rows.map((row) => row.id)));
  return buildDashboard(buildDashboardSource({
    ...sorted, homeCurrency: home, transactions: sorted.transactions.map(edit),
    phoneLedger: { ...sorted.phoneLedger!, importSpans: spans((one) => !off.includes(one)),
      excludedPaymentIds: rows.filter((row) => !kept.has(row.id)).map((row) => row.id) },
  }));
}
type Board = ReturnType<typeof count>;

/** Each payment in the category it had when only these imports were on: the others are switched on without sorting again. */
function asSortedFrom(imports: readonly Import[], home: Home) {
  const spans = imports.map((one): ImportSpan => {
    const days = one.rows.map((r) => r.date).sort();
    return { accountId: one.account, source: one.source, firstDay: days[0], lastDay: days.at(-1)!, isIncluded: true };
  });
  const sorted = new Map(paypalInput(imports.flatMap((one) => one.rows), "2026-12-31", spans, sortPayments).transactions.map((p) => [p.id, p]));
  return (payment: SourcePayment): SourcePayment => {
    const was = sorted.get(payment.id);
    return was ? { ...payment, category: was.category, categorySource: was.categorySource } : payment;
  };
}

/** Income and spending per month. */
const months = (board: Board): Record<string, [income: number, spending: number]> =>
  Object.fromEntries(board.months.map(({ key }, i) => [key, [board.overview.income[i], board.overview.expense[i]]]));
const [OWN, SALARY, SAVINGS, CLOTHES] = [OWN_TRANSFERS, "salary", "savings-investing", "clothes"].map((id) => CASE_CATEGORIES.find((c) => c.id === id)!.name);
const notCounted = new Set(CASE_CATEGORIES.filter((c) => c.excludeFromTotals).map((c) => c.name));
const counted = (board: Board) => board.transactions.filter((t) => t.uncountedCurrency === undefined && !notCounted.has(t.categoryName));
const row = (board: Board, id: string) => board.transactions.find((t) => t.id === id);
/** The bank lines that stand for a counted PayPal purchase, as day and amount. */
const topUps = (board: Board) => board.transactions.filter((t) => t.paypalTopUp).map((t) => [t.date, t.amount]);

// --- every file on its own ---
// The README's sums of the raw rows, less what is no income or spending:
//   Monzo: pot transfers, 100.00 out in September and 50.00 in in October (2213.63 - 100, 1309.70 - 50, 1294.70 - 50).
//   PayPal: its deposits from the bank or card, as they mirror the purchase, and the withdrawal of 45.00. UK deposits in
//   September: 9.99 + 5.99 + 4.49 + 1249.00 + 38.00 = 1307.47, so in 1399.47 - 1307.47 and out 1372.62 - 45; in October and
//   November 9.99 + 5.99 + 4.49 = 20.47, so in 56.57 - 20.47 and 20.47 - 20.47. In the US every row in is a deposit.
//   PayPal's rows in dollars count nowhere under a GBP home.
const ALONE: Record<string, Record<string, [number, number]>> = {
  "monzo.csv": { "2026-09": [1250.49, 2113.63], "2026-10": [1259.70, 826.49] },
  "monzo.2.csv": { "2026-10": [1244.70, 256.45], "2026-11": [0, 595.63] },
  "lloyds.csv": { "2026-09": [2395, 1154.98], "2026-10": [2365, 1623.24] },
  "lloyds.2.csv": { "2026-10": [2350, 61.95], "2026-11": [0.42, 1068.89] },
  "barclays-uk.csv": { "2026-09": [1380, 744.15], "2026-10": [1400, 734.84] },
  "barclays-uk.whole.csv": { "2026-09": [1380, 744.15], "2026-10": [1400, 734.84] },
  "uk-month-names.csv": { "2026-09": [1580, 844.26], "2026-10": [1604.99, 796.29], "2026-11": [0, 752.15] },
  "paypal-gb.csv": { "2026-09": [92, 1327.62], "2026-10": [36.10, 48.97] },
  "paypal-gb.2.csv": { "2026-10": [19.60, 12], "2026-11": [0, 20.47] },
  "chase.csv": { "2026-09": [2570, 2365.84], "2026-10": [7369.50, 2493.43] },
  "chase.2.csv": { "2026-10": [2450, 396.35], "2026-11": [2450, 1803.73] },
  "chase-card.csv": { "2026-09": [420, 1453.24], "2026-10": [330.25, 269.29] },
  "bofa.csv": { "2026-09": [1875, 1562.92], "2026-10": [4062.30, 1445.94] },
  "bofa.2.csv": { "2026-10": [1875, 84.80], "2026-11": [1875, 1296.94] },
  "paypal-us.csv": { "2026-09": [0, 1302.97], "2026-10": [0, 22.97] },
};
for (const [file, expected] of Object.entries(ALONE)) {
  test(`${file} on its own counts what its rows add up to`, async () => {
    const one = await imported(file), home = homeOf(file);
    assert.deepEqual(months(count([one], { home })), expected);
    // Under another home the same rows are foreign and count nowhere.
    const abroad = count([one], { home: "EUR" });
    assert.deepEqual([abroad.total.income, abroad.total.expense, counted(abroad)], [0, 0, []]);
  });
}

// --- the files of one person together ---
const UK = ["monzo.csv", "monzo.2.csv", "lloyds.csv", "lloyds.2.csv", "barclays-uk.csv", "paypal-gb.csv", "paypal-gb.2.csv"];
const US = ["chase.csv", "chase.2.csv", "chase-card.csv", "bofa.csv", "bofa.2.csv", "paypal-us.csv"];
// A bank's own sums less its PayPal lines, plus PayPal's own sums. The rows that a bank's two files share count once: the
// first file has all of October, so only November comes from the second.
// UK, September. In: Monzo 1250.49 + Lloyds 2395 - 45 (from PayPal) + Barclays 1380 + PayPal 92 = 5072.49.
//   Out: Monzo 2113.63 - 9.99 - 1249.00 = 854.64; Lloyds 1154.98 - 5.99 - 38.00 = 1110.99; Barclays 744.15 - 4.49 = 739.66;
//   PayPal 1327.62; together 4032.91.
// UK, October. In: 1259.70 + 2365 + 1400 + 36.10 = 5060.80. Out: 826.49 - 9.99 = 816.50; 1623.24 - 5.99 = 1617.25;
//   734.84 - 4.49 = 730.35; PayPal 48.97; together 3213.07.
// UK, November. In: 0.42 of interest. Out: 595.63 - 9.99 = 585.64; 1068.89 - 5.99 = 1062.90; PayPal 20.47; together 1669.01.
// US, September. In: Chase 2570 + the card 420 + Bank of America 1875 = 4865. Out: 2365.84 - 11.99 - 42.00 = 2311.85;
//   the card 1453.24 - 3.99 - 1180.00 = 269.25; 1562.92 - 6.99 - 58.00 = 1497.93; PayPal 1302.97; together 5382.00.
// US, October. In: 7369.50 + 330.25 + 4062.30 = 11762.05. Out: 2493.43 - 11.99 = 2481.44; 269.29 - 3.99 = 265.30;
//   1445.94 - 6.99 = 1438.95; PayPal 22.97; together 4208.66.
// US, November, after PayPal's last day: the banks' PayPal lines count. In: 2450 + 1875. Out: 1803.73 + 1296.94.
const SETS = [
  { home: "GBP", files: UK, expected: { "2026-09": [5072.49, 4032.91], "2026-10": [5060.80, 3213.07], "2026-11": [0.42, 1669.01] } },
  // Remove both sides of the card bill from the sums above, 420 in September and 310.25 in October.
  { home: "USD", files: US, expected: { "2026-09": [4445, 4962], "2026-10": [11451.80, 3898.41], "2026-11": [4325, 3100.67] } },
] as const;

for (const { home, files, expected } of SETS) {
  test(`the ${home} files of one person together give the months' sums, in any order of imports`, async () => {
    const imports = await all(...files);
    const board = count(imports, { home });
    assert.deepEqual(months(board), expected);
    assert.equal(board.accounts?.error, undefined, "the accounts' changes add up to the same months");
    assert.deepEqual(months(count([...imports].reverse(), { home })), expected);
  });

  test(`50 shuffled orders of the ${home} payments count the same payments`, async () => {
    const imports = await all(...files);
    const ids = (board: Board) => counted(board).map((t) => t.id).sort();
    const usual = ids(count(imports, { home }));
    let seed = 20261;
    const random = () => { // a small generator with a fixed seed, so that a failure repeats
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const orders = new Set<string>();
    for (let round = 0; round < 50; round++) {
      const board = count(imports, { home, arrange: (rows) => {
        const mixed = [...rows];
        for (let i = mixed.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
        orders.add(mixed.map(({ id }) => id).join());
        return mixed;
      } });
      assert.deepEqual(months(board), expected, `order ${round}`);
      assert.deepEqual(ids(board), usual, `order ${round}`);
    }
    assert.equal(orders.size, 50);
  });
}

// --- PayPal's lines on the bank's statement ---
// Which texts of the banks are recognised as PayPal's (sorting/transfers.ts). "fixture": such a line is in the files here;
// where the text was seen is in fixtures/uk-us/README.md.
const BANK_TEXTS: [text: string, amount: number, paidBy: string, seen: "fixture" | "public" | "assumed", recognised: boolean][] = [
  ["PAYPAL *QUARZFILM      35300000001   GBR", -9.99, "card, UK", "fixture", true],
  ["PAYPAL PAYMENT", -5.99, "bank, UK", "fixture", true],
  ["PAYPAL", 45, "money from PayPal, UK", "fixture", true],
  ["PAYPAL PAYMENT         4QUARZFICT0001 DDR", -4.49, "bank, UK", "fixture", true],
  ["PAYPAL INST XFER QUARZFILM WEB ID: PAYPALSI77", -11.99, "bank, US", "fixture", true],
  ["PAYPAL *QUARTZ BIKES", -1180, "card, US", "fixture", true],
  ["PAYPAL DES:INST XFER ID:TAVRIX RADIO INDN:SAM EXAMPLE CO ID:PAYPALSI77 WEB", -6.99, "bank, US", "fixture", true],
  ["CHECKCARD PAYPAL *QUARZFILM", -11.99, "card, US", "public", true],
  ["PAYPAL DES:TRANSFER ID:0000001 INDN:SAM EXAMPLE CO ID:PAYPALSD11 PPD", 20, "money from PayPal, US", "assumed", true],
  ["CHECKCARD 0922 PAYPAL *QUARZFILM QUARZSTADT CA", -11.99, "card, US", "public", true],
  ["PAYPALINST XFER", -11.99, "bank, US", "public", true],
  ["ORIG CO NAME:PAYPAL ORIG ID:PAYPALSI77 DESC DATE:260908 CO ENTRY DESCR:INST XFER SEC:WEB", -11.99, "bank, US", "public", true],
  ["ORIG CO NAME:PAYPAL           CO ENTRY DESCR:INST XFER  SEC:WEB IND ID:QUARZFILM ORIG ID:PAYPALSI77", -11.99, "bank, US", "public", true],
  ["Orig CO Name:Paypal Orig ID:Paypalsd11 Desc Date:260908 CO Entry Descr:Transfer Sec:PPD", 20, "money from PayPal, US", "public", true],
  // Not recognised: a known limit, tested below. "PP*" is also a payment at PayPal's card reader in a shop, which is in no
  // PayPal file of the person who paid: taken for PayPal's line, that purchase would count nowhere.
  ["PP*QUARZFILM", -9.99, "card", "public", false],
  ["PYPL *QUARZFILM", -9.99, "card", "public", false],
  ["CHECKCARD 0922 PAYPAL QUARZFILM", -11.99, "card, US", "assumed", false],
  // Rightly left alone: a person or a shop that only mentions PayPal.
  ["Dinner, paid without PayPal", 15, "a friend", "assumed", false],
  ["PAYPALOOZA QUARZFORD GB", -12, "a shop", "assumed", false],
  ["PAYPALINSTITUT XFER 12", -12, "a shop", "assumed", false],
  ["PAYPALINST XFERRY TICKETS", -12, "a shop", "assumed", false],
  ["ORIG CO NAME:PAYPALOOZA ORIG ID:9000000001 DESC DATE:260908", -12, "a shop, by bank", "assumed", false],
  ["ORIG CO NAME:QUARZ TOOLS ORIG ID:9000000002 CO ENTRY DESCR:PAYPAL SEC:WEB", -12, "a shop, by bank", "assumed", false],
];

test("which PayPal texts on UK and US statements are recognised as PayPal's", async () => {
  for (const [description, amount, paidBy, seen, recognised] of BANK_TEXTS) for (const homeAtImport of ["GBP", "USD"]) {
    assert.equal(isPaypalBankLine({ source: "bank", description, amount, homeAtImport }), recognised, `${paidBy}, ${seen}: ${description}`);
  }
  // Every PayPal line of the banks' files is recognised, and has the form of one of the texts above.
  const form = (text: string) => text.replace(/\s+/g, " ").replace(/(PAYPAL (?:\*|INST XFER |DES:INST XFER ID:)).*?(?= WEB ID| INDN| \d{6}|$)/, "$1SHOP").trim();
  const known = new Set(BANK_TEXTS.filter(([, , , seen]) => seen === "fixture").map(([text]) => form(text)));
  const found = new Set<string>();
  for (const one of await all(...UK, ...US, "uk-month-names.csv")) if (one.source === "bank") for (const payment of one.rows) {
    const mentions = /paypal/i.test(`${payment.counterparty} ${payment.description}`);
    assert.equal(isPaypalBankLine(payment), mentions, payment.description);
    if (mentions) found.add(form(payment.description));
  }
  assert.deepEqual([...found].sort(), [...known].sort());
});

test("a pot, a shop or a person named like PayPal is no line of PayPal's", async () => {
  const { rows } = await imported("monzo.csv", (text) => text.replaceAll(",Savings,", ",PayPal buffer,"));
  const pot = rows.find((r) => (r.raw as Record<string, string>).Name === "PayPal buffer")!;
  assert.equal(isPaypalBankLine(pot), false);
  assert.equal(isPaypalBankLine({ ...pot, homeAtImport: "EUR" }), true, "the pot rule is for GBP and USD imports");
});

const BANKS_WITH_PAYPAL = [
  { bank: "monzo.csv", paypal: "paypal-gb.csv", lines: [["2026-09-08", -9.99], ["2026-09-14", -1249], ["2026-10-08", -9.99]] },
  { bank: "lloyds.csv", paypal: "paypal-gb.csv", lines: [["2026-09-08", -5.99], ["2026-09-16", -38], ["2026-10-08", -5.99]], fromPaypal: { "2026-09": 45 } },
  { bank: "barclays-uk.csv", paypal: "paypal-gb.csv", lines: [["2026-09-09", -4.49], ["2026-10-08", -4.49]] },
  { bank: "chase.csv", paypal: "paypal-us.csv", lines: [["2026-09-08", -11.99], ["2026-09-14", -42], ["2026-10-08", -11.99]] },
  { bank: "chase-card.csv", paypal: "paypal-us.csv", lines: [["2026-09-08", -3.99], ["2026-09-20", -1180], ["2026-10-08", -3.99]] },
  { bank: "bofa.csv", paypal: "paypal-us.csv", lines: [["2026-09-08", -6.99], ["2026-09-21", -58], ["2026-10-08", -6.99]] },
] as { bank: string; paypal: string; lines: [string, number][]; fromPaypal?: Record<string, number> }[];

for (const { bank, paypal, lines, fromPaypal = {} } of BANKS_WITH_PAYPAL) {
  test(`${bank}: with PayPal's file its PayPal lines are top-ups and the purchases count, without it the lines count`, async () => {
    const [bankFile, paypalFile] = await all(bank, paypal), home = homeOf(bank);
    // The bank's own sums less these lines and less money from PayPal, plus PayPal's own sums.
    const together = Object.fromEntries(Object.entries(ALONE[bank]).map(([month, [income, spending]]) => {
      const moved = lines.filter(([day]) => day.startsWith(month)).reduce((sum, [, amount]) => sum - amount, 0);
      const [paypalIn, paypalOut] = ALONE[paypal][month];
      return [month, [income - (fromPaypal[month] ?? 0) + paypalIn, spending - moved + paypalOut].map((n) => Math.round(n * 100) / 100)];
    }));
    for (const imports of [[bankFile, paypalFile], [paypalFile, bankFile]]) {
      const both = count(imports, { home });
      assert.deepEqual(topUps(both).sort(), [...lines].sort());
      assert.deepEqual(months(both), together);
      // Money from PayPal is no top-up, and no income either.
      assert.equal(both.transactions.filter((t) => t.amount > 0 && /paypal/i.test(t.place) && !notCounted.has(t.categoryName)).length, 0);
    }
    // The same sums when a person or a receipt has sorted the bank's debits, and the bank's own when PayPal's file goes.
    for (const categorySource of ["manual", "single", "receipt"]) {
      const edit = (p: SourcePayment) => p.accountId === bankFile.account && p.amount < 0 && /paypal/i.test(`${p.counterparty} ${p.description}`)
        ? { ...p, category: CLOTHES, categorySource } : p;
      const decided = count([bankFile, paypalFile], { home, edit });
      assert.deepEqual([months(decided), topUps(decided).sort()], [together, [...lines].sort()], categorySource);
      assert.equal(decided.pairs!.length, lines.length + (Object.keys(fromPaypal).length ? 1 : 0));
      assert.ok(decided.pairs!.every((pair) => pair.unambiguous));
      assert.deepEqual(months(count([bankFile, paypalFile], { home, edit, off: [paypalFile] })), ALONE[bank], categorySource);
    }
    const bankOnly = count([bankFile], { home });
    assert.deepEqual([months(bankOnly), topUps(bankOnly)], [ALONE[bank], []]);
    assert.deepEqual(months(count([paypalFile], { home })), ALONE[paypal]);
    // PayPal's file switched off after both were sorted: the bank's lines are the record again, out and in.
    const switchedOff = count([bankFile, paypalFile], { home, off: [paypalFile] });
    assert.deepEqual([months(switchedOff), topUps(switchedOff)], [ALONE[bank], []]);
    const bankOff = count([bankFile, paypalFile], { home, off: [bankFile] });
    assert.deepEqual(Object.values(months(bankOff)), Object.values(ALONE[paypal]));
  });
}

test("Lloyds' money from PayPal counts by the imports that are on, whenever it was sorted", async () => {
  // Lloyds has 45.00 from PayPal on 29 September in its 2395 of income; PayPal's own September income is 92.
  const [lloyds, paypal] = await all("lloyds.csv", "paypal-gb.csv"), home = "GBP";
  assert.deepEqual(months(count([lloyds, paypal], { home, off: [paypal] })), ALONE["lloyds.csv"]);
  assert.equal(months(count([lloyds, paypal], { home, edit: asSortedFrom([lloyds], home) }))["2026-09"][0], 2442, "2395 - 45 + 92");
});

test("a bank line counts from the fourth day after PayPal's last day or before its first", async () => {
  // Monzo has PayPal lines on 8 and 14 September and on 8 October; PayPal's days are set around the first two. Without
  // its deposits PayPal's file has only its days to say something about a line.
  const [monzo, paypal] = await all("monzo.csv", "paypal-gb.csv");
  const undeposited = { ...paypal, rows: paypal.rows.filter((row) => !/ Deposit/.test(row.description)) };
  assert.equal(paypal.rows.length - undeposited.rows.length, 8);
  const lines = (first: string, last: string, file = undeposited) =>
    topUps(count([monzo, { ...file, days: [first, last] }], { home: "GBP" })).map(([day]) => day);
  assert.deepEqual(lines("2026-09-08", "2026-09-11"), ["2026-09-08", "2026-09-14"]);
  assert.deepEqual(lines("2026-09-08", "2026-09-10"), ["2026-09-08"]);
  assert.deepEqual(lines("2026-09-11", "2026-09-30"), ["2026-09-08", "2026-09-14"]);
  assert.deepEqual(lines("2026-09-12", "2026-09-30"), ["2026-09-14"]);
  // With them each line has its purchase, whatever the days say.
  assert.deepEqual(lines("2026-09-12", "2026-09-30", paypal), ["2026-09-08", "2026-09-14", "2026-10-08"]);
});

// --- a monthly subscription paid through PayPal ---
for (const { home, bank, paypal, shorter, shop, price } of [
  { home: "GBP", bank: ["monzo.csv", "monzo.2.csv"], paypal: ["paypal-gb.csv", "paypal-gb.2.csv"], shorter: ["paypal-gb.csv"], shop: "Quarzfilm", price: 9.99 },
  // Lloyds books it as "PAYPAL PAYMENT" without the shop, on 9 November a day after PayPal.
  { home: "GBP", bank: ["lloyds.csv", "lloyds.2.csv"], paypal: ["paypal-gb.csv", "paypal-gb.2.csv"], shorter: ["paypal-gb.csv"], shop: "Tavrix Radio", price: 5.99 },
  // PayPal's US file ends in October.
  { home: "USD", bank: ["chase.csv", "chase.2.csv"], paypal: [], shorter: ["paypal-us.csv"], shop: "Quarzfilm", price: 11.99 },
  { home: "USD", bank: ["bofa.csv", "bofa.2.csv"], paypal: [], shorter: ["paypal-us.csv"], shop: "Tavrix Radio", price: 6.99 },
] as { home: Home; bank: string[]; paypal: string[]; shorter: string[]; shop: string; price: number }[]) {
  test(`a monthly ${price} ${home} through PayPal counts once a month with the bank's file, PayPal's or both (${bank[0]})`, async () => {
    const [banks, paypals, short] = [await all(...bank), await all(...paypal), await all(...shorter)];
    // The months in which it counts, and on whose row: every row of that price that is PayPal's line or the shop's purchase.
    const spent = (imports: Import[]) => counted(count(imports, { home }))
      .filter((t) => t.amount === -price && (t.id.startsWith("paypal") ? t.place === shop : isPaypalBankLine({ source: "bank", description: t.place })
        || imports.some((one) => one.rows.some((r) => r.id === t.id && isPaypalBankLine(r)))))
      .map((t) => `${t.date.slice(0, 7)} ${t.id.startsWith("paypal") ? "PayPal" : "bank"}`).sort();
    const on = (whose: string, ...keys: string[]) => keys.map((key) => `${key} ${whose}`);
    assert.deepEqual(spent(banks), on("bank", "2026-09", "2026-10", "2026-11"));
    assert.deepEqual(spent(short), on("PayPal", "2026-09", "2026-10"));
    if (paypals.length) {
      const three = on("PayPal", "2026-09", "2026-10", "2026-11");
      assert.deepEqual(spent(paypals), three);
      for (const imports of [[...banks, ...paypals], [...paypals, ...banks], [banks[0], paypals[0], banks[1], paypals[1]]]) assert.deepEqual(spent(imports), three);
    }
    // PayPal's file covers the first two months only: in the third the bank's line is the record.
    for (const imports of [[...banks, ...short], [...short, ...banks]]) {
      assert.deepEqual(spent(imports), [...on("PayPal", "2026-09", "2026-10"), ...on("bank", "2026-11")]);
    }
  });
}

// --- refunds, and a purchase in dollars from a pound balance ---
test("PayPal's refunds are money in and lower no spending; a purchase in dollars counts by its pound row", async () => {
  const paypal = await imported("paypal-gb.csv"), board = count([paypal], { home: "GBP" });
  const shown = (id: string) => { const t = row(board, `paypal-gb:${id}`)!; return [t.date, t.amount, t.uncountedCurrency ?? "GBP"]; };
  // The lamp for 38.00 with 12.00 back, the bowl for 16.50 with all of it back: both sides count, each on its day.
  assert.deepEqual(shown("QZGBZELV00000001P"), ["2026-09-14", -38, "GBP"]);
  assert.deepEqual(shown("QZGBZELV00000002R"), ["2026-09-22", 12, "GBP"]);
  assert.deepEqual(shown("QZGBKERA00000001P"), ["2026-10-05", -16.5, "GBP"]);
  assert.deepEqual(shown("QZGBKERA00000002R"), ["2026-10-07", 16.5, "GBP"]);
  // The game for 25.00 USD: its pound row is the spending, its two dollar rows are foreign; the same for the refund.
  for (const [purchase, leg, dollars, day, pounds] of [
    ["QZGBGAME00000001P", "QZGBGAME00000001C", "QZGBGAME00000001D", "2026-09-24", -20.15],
    ["QZGBGAME00000002R", "QZGBGAME00000002D", "QZGBGAME00000002C", "2026-10-20", 19.60],
  ] as const) {
    assert.deepEqual(shown(leg), [day, pounds, "GBP"]);
    assert.equal(row(board, `paypal-gb:${leg}`)!.categoryName, "Uncategorised", "left for the person to sort");
    assert.deepEqual(shown(purchase), [day, pounds < 0 ? -25 : 25, "USD"], "not folded into another amount");
    assert.deepEqual(shown(dollars), [day, pounds < 0 ? 25 : -25, "USD"]);
  }
  // Without the refunds the spending is the same, and income is lower by them: 12.00, and 16.50 + 19.60.
  const without = { ...paypal, rows: paypal.rows.filter((r) => !/0000000[23]R$|GAME00000002/.test(r.id)) };
  assert.equal(paypal.rows.length - without.rows.length, 5);
  assert.deepEqual(months(count([without], { home: "GBP" })), { "2026-09": [80, 1327.62], "2026-10": [0, 48.97] });
});

// --- known limits: what is counted wrong on purpose, so that a change shows ---
// Each names what triggers it. German texts under a EUR home give the same, as the rule is one for every home.
type Market = { home: Home; withdrawn: { bank: string; paypal: Record<string, string> }; line: (shop: string) => Partial<CaseRow>; missed: string[]; other: "EUR" | "USD"; payment: Record<string, string>; deposit: Record<string, string> };
const PAYMENT = { Type: "Express Checkout Payment" };
const MARKETS: Market[] = [
  { home: "GBP", withdrawn: { bank: "PAYPAL", paypal: { Type: "General Withdrawal" } }, line: (shop) => ({ description: `PAYPAL *${shop}   35300000001   GB` }), other: "USD",
    payment: PAYMENT, deposit: { Type: "General Card Deposit" },
    missed: ["PP*QUARZLADEN", "PYPL *QUARZLADEN", "CHECKCARD 0922 PAYPAL QUARZLADEN"] },
  { home: "USD", withdrawn: { bank: "PAYPAL DES:TRANSFER ID:0000001 INDN:SAM EXAMPLE CO ID:PAYPALSD11 PPD", paypal: { Type: "User Initiated Withdrawal" } }, line: (shop) => ({ description: `PAYPAL INST XFER ${shop} WEB ID: PAYPALSI77` }), other: "EUR",
    payment: PAYMENT, deposit: { Type: "Bank Deposit to PP Account" },
    missed: ["PP*QUARZLADEN", "PYPL *QUARZLADEN", "CHECKCARD 0922 PAYPAL QUARZLADEN"] },
  { home: "EUR", withdrawn: { bank: "PP.4711.PP ABBUCHUNG VOM PAYPAL-KONTO", paypal: { Typ: "Von Nutzer eingeleitete Abbuchung" } }, line: (shop) => ({ counterparty: "PayPal Europe S.a.r.l. et Cie S.C.A", description: `PP.4711.PP . Ihr Einkauf bei ${shop}` }), other: "USD",
    payment: { Typ: "PayPal Express-Zahlung" }, deposit: { Typ: "Bankgutschrift auf PayPal-Konto" },
    missed: ["PP.4711.PP . Ihr Einkauf bei Quarzladen", "Lastschrift PP*QUARZLADEN"] },
];
const bankRows = ({ home, line }: Market, ...rows: [day: string, amount: number, text?: string][]): Import =>
  ({ account: "bank", source: "bank", rows: rows.map(([date, amount, text], i) => ({ id: `bank:${i}`, externalId: `bank-${i}`, source: "bank" as const, account: "bank",
    date, amount, currency: home, counterparty: null, homeAtImport: home, ...(text === undefined ? line("QUARZLADEN") : { description: text }), } as CaseRow)) });
/** A purchase and the deposit that pays for it, per entry. */
const paypalRows = ({ home, payment, deposit }: Market, ...purchases: [day: string, amount: number, currency?: string][]): Import =>
  ({ account: "paypal", source: "paypal", rows: purchases.flatMap(([date, amount, currency = home], i) => ([["P", amount, "Quarzladen", payment], ["F", -amount, "", deposit]] as const)
    .map(([kind, sum, name, raw]) => ({ id: `paypal:${i}${kind}`, externalId: `QZ${i}${kind}`, source: "paypal" as const, account: "paypal", date, amount: sum, currency,
      counterparty: name || null, description: name || Object.values(raw)[0], raw, homeAtImport: home }))) });
/** The bank and PayPal of one person: 18.90 spent through PayPal, 50.00 received there, 45.00 of it moved to the bank. */
function withdrawal(market: Market, text = market.withdrawn.bank): { bank: Import; paypal: Import } {
  const paypal = paypalRows(market, ["2026-02-03", -18.90]), [model] = paypal.rows;
  const extra = (id: string, date: string, amount: number, name: string, raw: Record<string, string>): CaseRow =>
    ({ ...model, id: `paypal:${id}`, externalId: `QZ${id}`, date, amount, counterparty: name || null, description: name || Object.values(raw)[0], raw });
  paypal.rows.push(extra("in", "2026-02-05", 50, "Alex Example", market.payment), extra("out", "2026-02-09", -45, "", market.withdrawn.paypal));
  const bank = bankRows(market, ["2026-02-04", -18.90], ["2026-02-10", 45, text]);
  if (market.home === "EUR") bank.rows[1].counterparty = "PayPal Europe S.a.r.l. et Cie S.C.A";
  return { bank, paypal };
}
const spending = (imports: Import[], home: Home) => count(imports, { home }).total.expense;

// --- money in from PayPal, with PayPal's import switched on or off after the payments were sorted ---
// PayPal and the bank together: out 18.90; in 50.00, PayPal's row (the bank's 45.00 is the same money). The bank alone: out
// 18.90, in 45.00.
const totals = (board: Board) => [board.total.income, board.total.expense];
const MONEY_IN = "bank:1";

for (const market of MARKETS) {
  const { home } = market;
  test(`money in from PayPal follows PayPal's import in both directions (${home})`, () => {
    const { bank, paypal } = withdrawal(market);
    const both = count([bank, paypal], { home });
    assert.deepEqual([totals(both), row(both, MONEY_IN)!.categoryName], [[50, 18.90], OWN]);
    const off = count([bank, paypal], { home, off: [paypal] });
    assert.deepEqual([totals(off), row(off, MONEY_IN)!.categoryName], [[45, 18.90], "Uncategorised"]);
    assert.deepEqual(off.categoryChangedPaymentIds, ["bank:0", MONEY_IN]);
    // Sorted while PayPal's import was off, or into any category by a learned choice: on, the line is an own transfer.
    const stored = asSortedFrom([bank], home), learned = (p: SourcePayment) => p.id === MONEY_IN ? { ...p, category: SALARY, categorySource: "learned" } : p;
    for (const edit of [stored, learned]) {
      const on = count([bank, paypal], { home, edit });
      assert.deepEqual([totals(on), row(on, MONEY_IN)!.categoryName], [[50, 18.90], OWN]);
      assert.ok(on.categoryChangedPaymentIds!.includes(MONEY_IN));
      // "The bank paying PayPal" is said of money out only.
      assert.deepEqual(topUps(on), [["2026-02-04", -18.90]]);
    }
    assert.equal(row(count([bank, paypal], { home, off: [paypal], edit: learned }), MONEY_IN)!.categoryName, SALARY);
    // The accounts' changes add up to the same months, on and off.
    for (const board of [both, off]) assert.equal(board.accounts?.error, undefined);
  });

  test(`money from PayPal counts as the person or a receipt decided, beside PayPal's own row, and is named (${home})`, () => {
    const { bank, paypal } = withdrawal(market);
    const as = (category: string, categorySource: string | null) => (p: SourcePayment) => p.id === MONEY_IN ? { ...p, category, categorySource } : p;
    const unproven = { ...paypal, rows: paypal.rows.filter((r) => r.amount !== -45) };
    for (const source of ["manual", "single", "receipt"]) {
      // Without PayPal's withdrawal nothing says that it is the same money, and without its import there is no other row.
      for (const [imports, off, sums, named] of [[[bank, paypal], [], [95, 18.90], true], [[bank, unproven], [], [95, 18.90], undefined], [[bank, paypal], [paypal], [45, 18.90], undefined]] as
        [Import[], Import[], number[], boolean | undefined][]) {
        const board = count(imports, { home, off, edit: as(SALARY, source) }), line = row(board, MONEY_IN)!;
        assert.deepEqual([totals(board), line.categoryName, line.paypalMatched], [sums, SALARY, named], source);
      }
      const hidden = count([bank, paypal], { home, off: [paypal], edit: as(OWN, source) });
      assert.deepEqual([totals(hidden), hidden.categoryChangedPaymentIds], [[0, 18.90], ["bank:0"]], source);
    }
    // A learned category outside the totals stays, except in a pair.
    for (const [imports, off, category] of [[[bank, paypal], [], OWN], [[bank, unproven], [], SAVINGS], [[bank, paypal], [paypal], SAVINGS]] as [Import[], Import[], string][]) {
      const board = count(imports, { home, off, edit: as(SAVINGS, "learned") });
      assert.equal(row(board, MONEY_IN)!.categoryName, category);
      assert.equal(board.categoryChangedPaymentIds!.includes(MONEY_IN), category === OWN);
    }
  });

  test(`money in from PayPal that is an own transfer for another reason stays one without PayPal's file (${home})`, () => {
    const { bank, paypal } = withdrawal(market);
    const [purchase, incoming] = bank.rows, iban = "DE09000000000000000001";
    const other = (rows: Partial<CaseRow>[]): Import => ({ account: "other", source: "bank", rows: rows.map((r, i) =>
      ({ ...purchase, id: `other:${i}`, externalId: `other-${i}`, account: "other", counterparty: "Sam Example", description: "Card", ...r })) });
    // Both sides say that it is a move between own accounts; the bank's line names the other account's IBAN.
    const words = other([{ date: "2026-02-09", amount: -45, description: "own account" }]);
    const says: Import = { ...bank, rows: [purchase, { ...incoming, bookingText: "own account" }] };
    const byIban = other([{ date: "2026-02-20", amount: -3, accountIban: iban }]);
    const names: Import = { ...bank, rows: [purchase, { ...incoming, counterpartyIban: iban }] };
    for (const [side, peer, spent] of [[says, words, 18.90], [names, byIban, 21.90]] as const) {
      const board = count([side, peer, paypal], { home, off: [paypal] });
      assert.deepEqual([totals(board), row(board, MONEY_IN)!.categoryName], [[0, spent], OWN]);
    }
    // A row of the PayPal file that is off is no such reason, though its text says the same.
    const saysToo: Import = { ...paypal, rows: paypal.rows.map((r) => r.amount === -45 ? { ...r, description: "own account", raw: {} } : r) };
    assert.deepEqual(totals(count([says, saysToo], { home, off: [saysToo] })), [45, 18.90]);
  });

  test(`a payback in money from PayPal pauses while PayPal's file is on, and counts again when it is off (${home})`, () => {
    const { bank, paypal } = withdrawal(market);
    // The 45.00 pays back a dinner for 60.00: out 18.90 + 15.00, and nothing in.
    const dinner: Import = { ...bank, rows: [...bank.rows, { ...bank.rows[0], id: "bank:dinner", externalId: "dinner", date: "2026-02-08", amount: -60, counterparty: "Quarz Diner", description: "Quarz Diner" }] };
    const link = { payment: "bank:dinner", amount: 45 }, stored = asSortedFrom([dinner], home);
    const seen: SourcePayment[] = [];
    const linked = (sort: (p: SourcePayment) => SourcePayment) => (p: SourcePayment) => {
      const payment = { ...sort(p), ...(p.id === MONEY_IN ? { paysBack: [link] } : {}) };
      if (p.id === MONEY_IN) seen.push(payment);
      return payment;
    };
    for (const [sort, from] of [[stored, "sorted without PayPal"], [(p: SourcePayment) => p, "sorted with PayPal"]] as const) {
      const off = count([dinner, paypal], { home, off: [paypal], edit: linked(sort) });
      assert.deepEqual([totals(off), row(off, "bank:dinner")!.counted, row(off, "bank:dinner")!.paidBack], [[0, 33.90], -15, 45], from);
      assert.deepEqual([off.suspendedPaybacks, off.paybacksIgnored], [[], undefined], from);
      // On: PayPal's 50.00 is the money in, the dinner counts in full, and no payment carries the link's marks.
      const on = count([dinner, paypal], { home, edit: linked(sort) });
      assert.deepEqual(totals(on), [50, 78.90], from);
      assert.ok(on.transactions.every((t) => t.counted === undefined && !t.paidBackBy && !t.paysBack), from);
      const named = [...on.suspendedPaybacks ?? [], ...on.paybacksIgnored ?? []].map(({ from: payer, to }) => [payer, to]);
      assert.deepEqual(named, [[MONEY_IN, "bank:dinner"]], from);
    }
    // Paused while the stored category still counts; the stored link itself is never touched.
    const paused = count([dinner, paypal], { home, edit: linked(stored) });
    assert.deepEqual([paused.suspendedPaybacks, paused.paybacksIgnored], [[{ from: MONEY_IN, to: "bank:dinner" }], undefined]);
    assert.ok(seen.length > 0 && seen.every((p) => p.paysBack!.length === 1 && p.paysBack![0].payment === "bank:dinner" && p.paysBack![0].amount === 45));
  });
}

test("a pot named like PayPal and Trade Republic's interest never follow PayPal's import", async () => {
  // Monzo's 50.00 back from the pot on October's list, sorted as an own transfer with PayPal's file on.
  const monzo = await imported("monzo.csv", (text) => text.replaceAll(",Savings,", ",PayPal buffer,").replaceAll(",Holiday,", ",PayPal buffer,"));
  const paypal = await imported("paypal-gb.csv");
  assert.deepEqual(months(count([monzo, paypal], { home: "GBP", off: [paypal] })), ALONE["monzo.csv"]);
  const { bank, paypal: german } = withdrawal(MARKETS[2]);
  const interest = { datetime: "", date: "2026-02-10", account_type: "DEFAULT", category: "CASH", type: "INTEREST_PAYMENT", asset_class: "", name: "", symbol: "", shares: "", price: "", amount: "45.00", fee: "", tax: "", currency: "EUR", original_amount: "", original_currency: "", fx_rate: "", description: "", transaction_id: "", counterparty_name: "", counterparty_iban: "", payment_reference: "", mcc_code: "" };
  const row45 = { ...bank, rows: [bank.rows[0], { ...bank.rows[1], raw: interest }] };
  assert.deepEqual(totals(count([row45, german], { home: "EUR" })), [95, 18.90]);
});

test("known limit, hidden spending: a PayPal bank line within PayPal's days counts nowhere when PayPal's file lacks its purchase", async () => {
  // A filtered download: PayPal's UK file without the subscription's October rows. Monzo 826.49 - 9.99 = 816.50 and PayPal
  // 48.97 - 9.99 = 38.98 make 855.48 for October, 9.99 too little.
  const partial = await imported("paypal-gb.csv", (text) => text.split("\n").filter((line) => !line.includes("QZGBFILM00000002")).join("\n"));
  const board = count([await imported("monzo.csv"), partial], { home: "GBP" });
  assert.deepEqual(months(board)["2026-10"], [1295.80, 855.48]); // in: 1259.70 + 36.10
  assert.ok(topUps(board).some(([day]) => day === "2026-10-08"), "and the line says that PayPal has the purchase");
  // The same in the US: Chase 2481.44 and PayPal 22.97 - 11.99 = 10.98.
  const partialUs = await imported("paypal-us.csv", (text) => text.split("\n").filter((line) => !line.includes("QZUSFILM00000002")).join("\n"));
  assert.equal(months(count([await imported("chase.csv"), partialUs], { home: "USD" }))["2026-10"][1], 2492.42);
  // A second PayPal account that isn't imported: this bank pays 6.49 a month to it, on 8 September and 8 October.
  const second = months(count(await all("uk-month-names.csv", "paypal-gb.csv"), { home: "GBP" }));
  assert.equal(second["2026-09"][1], 2165.39); // 844.26 - 6.49 + 1327.62
  assert.equal(second["2026-10"][1], 838.77); // 796.29 - 6.49 + 48.97
  for (const market of MARKETS) {
    const bank = bankRows(market, ["2026-02-04", -18.90], ["2026-02-10", -25]);
    // 18.90 through PayPal, 4.00 later, and 25.00 that PayPal's file doesn't have: 22.90 counts, not 47.90.
    assert.equal(spending([bank, paypalRows(market, ["2026-02-03", -18.90], ["2026-02-20", -4])], market.home), 22.90, market.home);
    // Days that an import claims without rows for them hide the line just as well: 18.90 counts, not 43.90.
    const paypal = paypalRows(market, ["2026-02-03", -18.90]);
    assert.equal(spending([bank, paypal], market.home), 43.90);
    assert.equal(spending([bank, { ...paypal, days: ["2026-02-03", "2026-02-20"] }], market.home), 18.90);
  }
});

test("known limit, a missed text: a purchase counts twice when the bank writes PayPal in a form that isn't recognised", () => {
  for (const market of MARKETS) for (const text of [undefined, ...market.missed]) {
    const board = count([bankRows(market, ["2026-02-04", -18.90, text]), paypalRows(market, ["2026-02-03", -18.90])], { home: market.home });
    assert.equal(board.total.expense, text === undefined ? 18.90 : 37.80, `${market.home} ${text}`);
    assert.equal(topUps(board).length, text === undefined ? 1 : 0);
  }
});

test("late settlement: a purchase counts once when the bank books it up to ten days after PayPal's deposit, also after PayPal's last day", () => {
  for (const market of MARKETS) {
    const paypal = paypalRows(market, ["2026-02-03", -18.90]);
    for (const [day, expected] of [["2026-02-06", 18.90], ["2026-02-07", 18.90], ["2026-02-13", 18.90], ["2026-02-14", 37.80], ["2026-01-31", 18.90], ["2026-01-30", 37.80]] as const) {
      assert.equal(spending([bankRows(market, [day, -18.90]), paypal], market.home), expected, `${market.home} ${day}`);
    }
    // Known limit: without a deposit nothing ties the two together, and the line counts from the fourth day.
    const balance = { ...paypal, rows: paypal.rows.slice(0, 1) };
    for (const [day, expected] of [["2026-02-06", 18.90], ["2026-02-07", 37.80]] as const) {
      assert.equal(spending([bankRows(market, [day, -18.90]), balance], market.home), expected, `${market.home} ${day}, no deposit`);
    }
  }
});

test("the card bill pairs automatically, ordinary bank moves still count until sorted by hand", async () => {
  const own = CASE_CATEGORIES.find((c) => c.id === OWN_TRANSFERS)!.name;
  for (const { home, files, moves, before, after } of [
    // 200.00 from Monzo to Lloyds on 18 September and 19 October.
    { home: "GBP", files: ["monzo.csv", "lloyds.csv"], moves: /TO LLOYDS|FROM MONZO/,
      before: { "2026-09": [3645.49, 3268.61], "2026-10": [3624.70, 2449.73] }, // 1250.49 + 2395, 2113.63 + 1154.98; 1259.70 + 2365, 826.49 + 1623.24
      after: { "2026-09": [3445.49, 3068.61], "2026-10": [3424.70, 2249.73] } },
    // 300.00 from Chase to Bank of America in October, and the card's bill: 420.00 in September, 310.25 in October.
    { home: "USD", files: ["chase.csv", "chase-card.csv", "bofa.csv"], moves: /Online Transfer to BofA|JPMORGAN CHASE DES:EXT TRNSFR|Payment to Chase card|Payment Thank You/,
      // Both card payments already pair without any manual changes.
      before: { "2026-09": [4445, 4962], "2026-10": [11451.80, 3898.41] },
      after: { "2026-09": [4445, 4962], "2026-10": [11151.80, 3598.41] } }, // only the 300 bank transfer remains in October
  ] as { home: Home; files: string[]; moves: RegExp; before: object; after: object }[]) {
    const imports = await all(...files);
    const board = count(imports, { home });
    assert.deepEqual(months(board), before);
    assert.equal(counted(board).filter((t) => moves.test(t.place) || imports.some((one) => one.rows.some((r) => r.id === t.id && moves.test(r.description)))).length,
      home === "GBP" ? 4 : 2); // the four card rows are already out
    const edit = (payment: SourcePayment) => moves.test(payment.description) ? { ...payment, category: own, categorySource: "manual" } : payment;
    assert.deepEqual(months(count(imports, { home, edit })), after);
  }
});

test("known limit, a foreign purchase counted as zero: PayPal's row is in another currency and the bank's line is a top-up", () => {
  for (const market of MARKETS) {
    // 25.00 in the other currency, charged to a card in that currency: PayPal has no row in the home currency.
    const bank = bankRows(market, ["2026-02-04", -19.75]), paypal = paypalRows(market, ["2026-02-03", -25, market.other]);
    const board = count([bank, paypal], { home: market.home });
    assert.equal(board.total.expense, 0, market.home);
    assert.deepEqual(topUps(board), [["2026-02-04", -19.75]]);
    assert.equal(row(board, "paypal:0P")?.uncountedCurrency, market.other);
    assert.equal(spending([bank], market.home), 19.75, "without PayPal's file the bank's line counts");
  }
  // Paid from a euro balance under a GBP or USD home: PayPal's euro row replaces the purchase, which is foreign then.
  for (const market of MARKETS.slice(0, 2)) {
    const type = "General Currency Conversion", paypal = paypalRows(market, ["2026-02-03", -25]);
    const [purchase] = paypal.rows, leg = (id: string, amount: number, currency: string): CaseRow =>
      ({ ...purchase, id: `paypal:${id}`, externalId: id, amount, currency, counterparty: null, description: type, raw: { Type: type, "Reference Txn ID": purchase.externalId! } });
    const folded = { ...paypal, rows: [purchase, leg("home", 25, market.home), leg("euro", -28.60, "EUR")] };
    const board = count([bankRows(market, ["2026-02-04", -25]), folded], { home: market.home });
    assert.equal(board.total.expense, 0);
    assert.deepEqual([row(board, "paypal:0P")?.amount, row(board, "paypal:0P")?.uncountedCurrency], [-28.60, "EUR"]);
  }
});

test("known limit, PayPal types that no list knows: a review hold or an own conversion counts, and the file reports it", async () => {
  // Two more rows below the UK file: 30.00 held for review and 20.00 changed into dollars, both in October. Out:
  // 48.97 + 30.00 + 20.00.
  const add = (text: string) => {
    const bowl = text.split("\n").find((line) => line.includes("QZGBKERA00000001P"))!;
    const extra = (type: string, id: string, amount: string) => bowl.replace('"Quarzkeramik"', '""').replace("Express Checkout Payment", type).replace("QZGBKERA00000001P", id).replaceAll("-16.50", amount);
    return `${text.trimEnd()}\n${extra("Payment Review Hold", "QZHOLD", "-30.00")}\n${extra("User Initiated Currency Conversion", "QZCHANGE", "-20.00")}\n`;
  };
  assert.deepEqual(months(count([await imported("paypal-gb.csv", add)], { home: "GBP" })), { "2026-09": [92, 1327.62], "2026-10": [36.10, 98.97] });
  const text = add(decodeBankFile(new Uint8Array(await readFile(new URL("paypal-gb.csv", ukUsFolder)))));
  assert.deepEqual(readBankText(text, [], optionsOf("GBP")).paypalRows?.unknownTypes.map(({ type, total }) => [type, total]),
    [["Payment Review Hold", "-30.00"], ["User Initiated Currency Conversion", "-20.00"]]);
});

// --- a German ledger beside a UK file ---
// A current account with a friend's share of a shop, DKB's file, and PayPal's German file with a purchase for 27.50 USD paid
// with 25.00 EUR. The UK file is Monzo's, moved to the same weeks.
test("a UK file in a German ledger is foreign there and changes no German payment", async () => {
  const german = (name: string) => readFile(new URL(`fixtures/${name}`, import.meta.url), "utf8");
  const read = (text: string, account: string) => importOf(readBankText(text, [], optionsOf("EUR")), account, "EUR");
  const [header, ...rows] = (await german("paypal.csv")).trimEnd().split("\n");
  const paypal = read([`${header},Zugehöriger Transaktionscode`, ...rows.map((line) => `${line},`),
    '08.02.2026,Quarzladen,PayPal Express-Zahlung,USD,"-27,50","-27,50",FICTIONAL-USD,Debit,,',
    '08.02.2026,,Allgemeine Währungsumrechnung,EUR,"-25,00","-25,00",FICTIONAL-LEG-EUR,Debit,,FICTIONAL-USD',
    '08.02.2026,,Allgemeine Währungsumrechnung,USD,"27,50","27,50",FICTIONAL-LEG-USD,Credit,,FICTIONAL-USD',
    '08.02.2026,,Bankgutschrift auf PayPal-Konto,EUR,"25,00","25,00",FICTIONAL-FUND-2,Credit,,',
  ].join("\n"), "paypal");
  const giro: Import = { account: "giro", source: "bank", rows: GERMAN_LEDGER[0].payments.map((p) =>
    ({ ...p, account: "giro", date: p.date!, amount: p.amount!, currency: "EUR", description: p.description!, homeAtImport: "EUR" })) };
  const ledger = [giro, read(await german("banks/dkb.csv"), "dkb"), paypal];
  const monzo = await imported("monzo.csv", (text) => text.replaceAll("/09/2026", "/02/2026").replaceAll("/10/2026", "/03/2026"));
  const paysBack = new Map(GERMAN_LEDGER[0].payments.map((p) => [p.id, p.paysBack]));
  const edit = (payment: SourcePayment) => ({ ...payment, ...(paysBack.get(payment.id) ? { paysBack: paysBack.get(payment.id) } : {}) });
  const marks = (board: Board) => board.transactions.filter((t) => !t.id.startsWith("monzo:"))
    .map(({ id, amount, categoryName, paypalTopUp, counted: sum, paidBack, uncountedCurrency }) => ({ id, amount, categoryName, paypalTopUp, sum, paidBack, uncountedCurrency }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const alone = count(ledger, { home: "EUR", edit });
  // February. In: 2100 of salary, 1800 on DKB, 3.50 back from the bookshop; the friend's 30.00 comes off the shop. Out: the
  // shop 60 - 30, energy 80 and 36.40, rent 1080, PayPal's 18.90 and 25.00. March: salary, and 12.00 after PayPal's days.
  assert.deepEqual(months(alone), { "2026-02": [3903.50, 1270.30], "2026-03": [2100, 12] });
  assert.deepEqual(topUps(alone), [["2026-02-04", -18.90], ["2026-02-09", -25]]);
  assert.deepEqual(marks(alone).filter((t) => t.paidBack !== undefined || t.sum !== undefined).map(({ id, sum, paidBack }) => [id, sum, paidBack]),
    [["made-up/giro#2", -30, 30], ["made-up/giro#3", 0, undefined]]);
  const usd = alone.transactions.find((t) => t.id === "paypal:FICTIONAL-USD")!;
  assert.deepEqual([usd.amount, usd.uncountedCurrency], [-25, undefined], "the purchase in dollars counts at its euro cost");

  for (const homeAtImport of ["EUR", "GBP"]) for (const first of [true, false]) {
    const uk = { ...monzo, rows: monzo.rows.map((r) => ({ ...r, homeAtImport })) };
    const board = count(first ? [uk, ...ledger] : [...ledger, uk], { home: "EUR", edit });
    assert.deepEqual([marks(board), months(board)], [marks(alone), months(alone)]);
    const british = board.transactions.filter((t) => t.id.startsWith("monzo:"));
    assert.equal(british.length, monzo.rows.length);
    assert.ok(british.every((t) => t.uncountedCurrency === "GBP"));
  }
});

test("stored card bills follow both exports as they are switched off and on", async () => {
  const [bank, card] = await all("chase.csv", "chase-card.csv");
  const home = "USD";
  const bills = (board: Board) => counted(board).filter((t) => bank.rows.some((p) => p.id === t.id && /Payment to Chase card/.test(p.description)));
  assert.equal(bills(count([bank], { home })).length, 2);
  assert.equal(bills(count([bank, card], { home })).length, 0);
  // The remaining file now counts exactly as it did before the other file was imported.
  for (const [kept, omitted, text] of [[bank, card, /Payment to Chase card/], [card, bank, /Payment Thank You/]] as const) {
    const off = count([bank, card], { home, off: [omitted] });
    const changed = kept.rows.filter((p) => text.test(p.description)).map((p) => p.id).sort();
    assert.equal(changed.length, 2);
    assert.deepEqual(off.categoryChangedPaymentIds?.slice().sort(), changed);
    assert.deepEqual(months(off), months(count([kept], { home })));
    for (const id of changed) assert.equal(row(off, id)?.categoryName, "Uncategorised");
  }
  const edit = (p: SourcePayment) => /Payment to Chase card/.test(p.description) ? { ...p, category: null, categorySource: "manual" } : p;
  assert.equal(bills(count([bank, card], { home, edit })).length, 2);
});

test("only admitted card partners support a stored pair, with other transfer rules preserved", () => {
  const debit: CaseRow = { id: "bill", source: "bank", account: "bank", date: "2028-04-10",
    amount: -80, currency: "GBP", homeAtImport: "GBP", description: "Barclaycard payment" };
  const credit: CaseRow = { ...debit, id: "credit", account: "card", amount: 80, date: "2028-04-12", description: "Online payment" };
  const today = "2028-04-15";
  const stored = paypalInput([debit, credit], today, [], sortPayments);
  const view = (excludedPaymentIds: string[], cutoff = today, transactions = stored.transactions,
    transferContext = stored.phoneLedger!.transferContext) => buildDashboard(buildDashboardSource({
    ...stored, today: cutoff, homeCurrency: "GBP", transactions,
    phoneLedger: { ...stored.phoneLedger!, excludedPaymentIds, transferContext },
  }));
  for (const board of [view(["credit"]), view([], "2028-04-11")]) {
    assert.deepEqual(totals(board), [0, 80]);
    assert.deepEqual(board.categoryChangedPaymentIds, ["bill"]);
  }
  assert.deepEqual(totals(view(["bill"])), [80, 0]);
  assert.deepEqual(totals(view([])), [0, 0]);
  assert.deepEqual(view([]).categoryChangedPaymentIds, []);
  // Only a second credit in the current view can make the stored pair ambiguous.
  const extra = { ...credit, id: "extra", account: "other" };
  const context = [debit, credit, extra];
  const rows = [...stored.transactions, { ...stored.transactions[1], id: extra.id, externalId: extra.id, accountId: extra.account }];
  assert.deepEqual(view([], today, rows, context).categoryChangedPaymentIds, ["bill", "credit", "extra"]);
  assert.deepEqual(view(["extra"], today, rows, context).categoryChangedPaymentIds, []);
  const iban = "DE09000000000000000001";
  for (const evidence of [
    [{ ...debit, counterpartyIban: iban }, { ...credit, accountIban: iban }],
    [debit, credit].map((p) => ({ ...p, bookingText: "own account" })),
  ]) {
    for (const omitted of ["bill", "credit"]) {
      const board = view([omitted], today, stored.transactions, evidence);
      assert.deepEqual([totals(board), board.categoryChangedPaymentIds], [[0, 0], []]);
    }
  }
  for (const protectedId of ["bill", "credit"]) {
    const edited = stored.transactions.map((p) => p.id === protectedId ? { ...p, categorySource: "manual", category: SALARY } : p);
    const board = view([], today, edited);
    assert.equal(row(board, protectedId)?.categoryName, SALARY);
    assert.deepEqual(board.categoryChangedPaymentIds, [protectedId === "bill" ? "credit" : "bill"]);
  }
  const linked = stored.transactions.map((p) => p.id === "credit" ? { ...p, paysBack: [{ payment: "bill", amount: 30 }] } : p);
  const board = view([], today, linked);
  assert.deepEqual(board.categoryChangedPaymentIds, ["bill", "credit"]);
  assert.equal(row(board, "bill")?.paidBack, 30);
});
