import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDashboard, buildDashboardSource, learn, sortPayments, type DashboardSourceInput, type Learned, type SourcePayment } from "./index.js";
import type { ImportSpan } from "./phone-ledger.js";
import { CASE_CATEGORIES, paypalInput } from "./testing/currency-cases.js";
import { counterpart, statements, truth, type Entry, type Event, type File, type Home, type Row, type Way } from "./testing/household.js";

const states = ["none", "engine", "learned", "manual", "single", "receipt", "left"] as const;
const engine = ["engine"] as const;
type State = typeof states[number] | "own-transfers" | "savings-investing";
type Choices = { bank: State; other: State };
type Scenario = { home: Home; events: Event[]; order: File[]; choices: Map<Event, Choices> };
const explicit = (s?: string | null) => s === "manual" || s === "single" || s === "receipt";
const hidden = (s: State) => s === "own-transfers" || s === "savings-investing";
const category = (id: string) => CASE_CATEGORIES.find((c) => c.id === id)!.name;
const ordinary = (amount: number) => amount < 0 ? "shopping" : "other-income";

function edited(p: SourcePayment, state: State): SourcePayment {
  if (state === "engine") return p;
  if (state === "none" || state === "left") return { ...p, category: null, categorySource: state };
  if (hidden(state)) return { ...p, category: category(state), categorySource: "manual" };
  return { ...p, category: category(ordinary(p.amount)), categorySource: state };
}

// Import one statement at a time. Sorting sees the previous choices, including
// protected sources on a possible card partner, and only the spans present so far.
function importFiles({ home, events, order, choices }: Scenario) {
  const files = statements(events, home);
  const rows: Row[] = [], spans: ImportSpan[] = [];
  const stored = new Map<string, SourcePayment>();
  const lastCategory = new Map<string, string>();
  let learned: Learned = {};
  let input: DashboardSourceInput;
  for (const accountId of order) {
    const incoming = files.filter((r) => r.account === accountId);
    const days = incoming.map((r) => r.date).sort();
    spans.push({ accountId, firstDay: days[0], lastDay: days.at(-1)!, isIncluded: true,
      source: accountId === "paypal" ? "paypal" : "bank" });
    rows.push(...incoming);
    const context = rows.map(({ event, ...r }) => ({ ...r, categorySource: stored.get(r.id)?.categorySource }));
    input = paypalInput(context, "2026-04-30", spans, (payments, options) => sortPayments(payments, { ...options, learned }),
      { accounts: spans.map((s) => ({ id: s.accountId })) });
    input.homeCurrency = home;
    for (const [i, p] of input.transactions.entries()) {
      const row = rows[i], previous = stored.get(p.id);
      if (previous) {
        if (explicit(previous.categorySource) || (previous.categorySource === "left" && p.category == null)) continue;
        if (row.account === "bank" && previous.categorySource !== "structural") {
          lastCategory.set(p.id, previous.category ?? "Uncategorised");
        }
        stored.set(p.id, p);
        continue;
      }
      const pair = choices.get(row.event)!;
      const state = accountId === "bank" ? pair.bank : pair.other;
      const saved = edited(p, state);
      stored.set(p.id, saved);
      if (state === "learned") learned = learn(learned, row, ordinary(p.amount));
    }
  }

  // Also exercise every stored combination after the last sort. A new
  // structural result may have replaced a learned or empty choice on arrival.
  const arrived = [...stored.values()];
  const saved = arrived.map((p, i) => {
    const pair = choices.get(rows[i].event)!;
    return edited(p, rows[i].account === "bank" ? pair.bank : pair.other);
  });
  const changed = saved.some((p, i) => p.category !== arrived[i].category || p.categorySource !== arrived[i].categorySource);
  const snapshots = new Map(changed ? [["import", arrived], ["stored", saved]] : [["both", saved]]);
  return { input: input!, snapshots, lastCategory };
}

type Totals = Map<string, [income: number, expense: number]>;
function monthly(entries: Entry[]): Totals {
  const totals: Totals = new Map();
  for (const { month, cents } of entries) {
    const pair = totals.get(month) ?? [0, 0];
    pair[cents > 0 ? 0 : 1] += Math.abs(cents);
    totals.set(month, pair);
  }
  return totals;
}
const money = (cents: number) => (cents / 100).toFixed(2);
const cents = (amount: number) => Math.round(amount * 100);

function check(board: ReturnType<typeof buildDashboard>, expected: Entry[], bankBefore: Map<string, string>) {
  const problems: string[] = [];
  const wanted = monthly(expected);
  const actual: Totals = new Map(board.months.map(({ key }, i) =>
    [key, [cents(board.overview.income[i]), cents(board.overview.expense[i])]]));
  const months = [...new Set([...wanted.keys(), ...actual.keys()])].sort();
  const totals = (map: Totals) => months.map((key) => key + " " + (map.get(key) ?? [0, 0]).map(money).join("/")).join(", ");
  const mismatch = months.some((key) => {
    const [income, spending] = wanted.get(key) ?? [0, 0];
    const pair = actual.get(key);
    return !pair || income !== pair[0] || spending !== pair[1];
  });

  // Consume a multiset. Even opposite errors on equal purchases cannot cancel.
  const missing = [...expected];
  const extra: string[] = [];
  for (const t of board.transactions) {
    if (!t.categoriesIn.length && !t.incomeBuckets.length) continue;
    const index = missing.findIndex((e) => e.id === t.id && e.month === t.month && e.cents === cents(t.counted ?? t.amount));
    if (index < 0) extra.push(t.id);
    else missing.splice(index, 1);
    const was = bankBefore.get(t.id);
    if (was && index >= 0 && t.categoryName !== was) problems.push(t.id + " was " + was + ", now " + t.categoryName);
  }
  if (extra.length) problems.push("extra " + extra.join(", "));
  if (missing.length) problems.push("missing " + missing.map((e) => e.id).join(", "));
  if (!board.accounts || board.accounts.error) problems.push("accounts " + JSON.stringify(board.accounts?.error ?? "missing"));
  if (mismatch || problems.length) return ["true " + totals(wanted), "counted " + totals(actual), ...problems].join(" | ");
}

/** `allCategories`: also ask for the category of a line that sorting has replaced since. */
function exercise(scenario: Scenario, allCategories = false) {
  const { input, snapshots, lastCategory } = importFiles(scenario);
  const { events, order, choices } = scenario;
  const failures = new Map<string, string[]>();
  for (const [stage, transactions] of snapshots) {
    const ledger = input.phoneLedger!;
    // The category a bank line has to come back with. Sorting replaces the stored one of a line nobody decided when it
    // turns out to be an own transfer, so only the test that asks for it finds the most recent one before that.
    const bankBefore = new Map(transactions.filter((p) => p.accountId === "bank"
      && (allCategories || p.categorySource !== "structural")).map((p) =>
      [p.id, (p.categorySource === "structural" ? lastCategory.get(p.id) : p.category) ?? "Uncategorised"]));
    const view = (phase: string, off?: File) => {
      const board = buildDashboard(buildDashboardSource({
        ...input, transactions, phoneLedger: { ...ledger,
          importSpans: ledger.importSpans.map((s) => ({ ...s, isIncluded: s.accountId !== off })),
          excludedPaymentIds: transactions.filter((p) => p.accountId === off).map((p) => p.id),
        },
      }));
      const visible = events.filter((e) => {
        const { bank, other } = choices.get(e)!;
        if (e.way === "unmatched" && off !== "paypal") return explicit(bank);
        return !hidden(e.way === "bank" || off === counterpart(e) ? bank : other);
      });
      const restore = new Map<string, string>();
      if (off) for (const e of visible) {
        const id = e.item + "/bank";
        const was = bankBefore.get(id);
        if (counterpart(e) === off && was) restore.set(id, was);
      }
      const problem = check(board, truth(visible, off), restore);
      if (problem) failures.set(problem, [...(failures.get(problem) ?? []), stage + " " + phase]);
    };
    view("on");
    for (const file of order) if (file !== "bank") {
      view(file + " off", file);
      view(file + " back");
    }
  }
  return [...failures].map(([message, phases]) => phases.join(", ") + " | " + message);
}

const event = (item: string, way: Way, cents: number, day = "2026-03-10", booked?: string): Event =>
  ({ item, way, cents, day, booked });
const filesOf = (events: Event[], home: Home) => [...new Set(statements(events, home).map((r) => r.account))];
const pair = ({ bank, other }: Choices) => bank + "/" + other;
const legend = "States are bank/other. Monthly amounts are income/spending.\n" +
  "import = sort again on arrival, stored = set both states after sorting, both = identical results.";

function matrix(name: string, home: Home, events: Event[], bankStates: readonly State[] = states, otherStates: readonly State[] = states,
  options: { todo?: string; allCategories?: boolean } = {}) {
  test(name + " (" + home + ")", options.todo ? { todo: options.todo } : {}, () => {
    const files = filesOf(events, home);
    const orders = files.length > 1 ? [files, [...files].reverse()] : [files];
    const failures = new Map<string, string[]>();
    for (const order of orders) for (const bank of bankStates) for (const other of otherStates) {
      const choices = new Map(events.map((e) => [e, { bank, other }]));
      for (const problem of exercise({ events, home, order, choices }, options.allCategories)) {
        const key = order.join(" then ") + " | " + problem;
        failures.set(key, [...(failures.get(key) ?? []), pair({ bank, other })]);
      }
    }
    if (failures.size) assert.fail([name, legend, ...[...failures].map(([problem, states]) =>
      problem + "\n  " + states.join(", "))].join("\n"));
  });
}

matrix("Bank purchase and wages", "EUR", [event("Paint", "bank", -1350), event("Wages", "bank", 95000)], states, ["none"]);
matrix("PayPal funding with reference", "EUR", [event("Lamp", "funded", -1890)]);
matrix("PayPal funding without reference", "EUR", [event("Vase", "noReference", -1210)]);
matrix("PayPal balance", "EUR", [event("Brush", "balance", -450)], ["none"]);
matrix("PayPal dollars converted to euros", "EUR", [event("Print", "dollars", -2000)]);
// A refund without a repayment link is income on the day it arrives.
matrix("PayPal refund to balance", "EUR", [event("Bowl", "funded", -2400),
  { ...event("Bowl refund", "refund", 800, "2026-04-04"), refundOf: "Bowl" }]);
// Money from PayPal steps back only where it counts nowhere anyway: the bank's credit can be the only row of an income.
const WITHDRAWN = [event("Book sale", "withdrawn", 3200, "2026-03-15", "2026-03-16")];
matrix("PayPal proceeds withdrawn, the bank's credit not sorted by the person", "EUR", WITHDRAWN, states.filter((s) => !explicit(s)));
matrix("PayPal proceeds withdrawn", "EUR", WITHDRAWN, states.filter(explicit), states, { todo: "Today the bank's credit counts"
  + " beside the sale in PayPal's file when the person or a receipt sorted it. The dashboard names it." });
matrix("Equal PayPal purchases", "EUR", [event("Cup", "funded", -750),
  event("Plate", "noReference", -750, "2026-03-13")]);
matrix("PayPal debit next month", "EUR", [event("Tiles", "funded", -4130, "2026-03-31", "2026-04-02")]);
matrix("The category of a line without a decision, after PayPal's file is switched off", "EUR", [event("Shade", "funded", -3150)],
  ["learned"], engine, { allCategories: true, todo: "Today the line counts again without the category it was taught:"
    + " sorting replaced that one when PayPal's file came." });
// Between two banks and between a bank and a card, the engine's own sorting counts the money once.
const MOVE = [event("Reserve", "iban", -6700)];
matrix("Move by IBAN, sorted by the engine", "EUR", MOVE, engine, engine);
matrix("Move by IBAN", "EUR", MOVE, states, states, { todo: "Today a side with a category from anywhere else counts:"
  + " the move is spending, income or both." });
for (const home of ["GBP", "USD"] as const) {
  for (const way of ["ukCard", "usCard"] as const) {
    const bill = [event("Shelves", way, -8200, "2026-03-08", "2026-03-27")];
    matrix(way + " bill, sorted by the engine", home, bill, engine, engine);
    matrix(way + " bill", home, bill, states, states, { todo: "Today a side with a category from anywhere else counts:"
      + " the bill is spending beside the card's purchases, income or both." });
  }
}
matrix("Inside PayPal's days with no counterpart", "EUR", [
  event("Paper", "balance", -210, "2026-03-08"), event("Ink", "unmatched", -1410), event("Glue", "balance", -340, "2026-03-12"),
], states, ["engine"]);
matrix("Deliberately excluded spending", "EUR", [event("Rug", "bank", -4400),
  event("Mat", "funded", -1260)], ["own-transfers", "savings-investing"], ["engine", "own-transfers", "savings-investing"]);
matrix("PayPal purchase deliberately excluded", "EUR", [event("Frame", "funded", -960)],
  ["engine"], ["own-transfers", "savings-investing"]);

const seed = 739241;
const goods = "Lamp Mug Pillow Blanket Rug Cup Desk Vase Chair Plate Bowl Fork Tray Towel Mat Pot Shelf Pan Jar Book Basket Brush Print Frame Clock".split(" ");
function households() {
  let n = seed;
  const random = (limit: number) => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return Math.floor(n / 2 ** 32 * limit);
  };
  const pick = <T>(list: readonly T[]) => list[random(list.length)];
  return Array.from({ length: 200 }, (): Scenario => {
    const home = pick(["EUR", "GBP", "USD"] as const);
    const ways: Way[] = ["bank", "funded", "noReference", "balance", "refund", "withdrawn", "iban"];
    if (home === "EUR") ways.push("dollars");
    else ways.push("ukCard", "usCard");
    const events = Array.from({ length: 5 + random(21) }, (_, i) => {
      const way = pick(ways);
      const income = way === "refund" || way === "withdrawn" || (way === "bank" && random(3) === 0);
      const amount = (100 + random(9900)) * (income ? 1 : -1);
      const month = pick(["03", "04"]);
      const day = "2026-" + month + "-" + String(1 + random(24)).padStart(2, "0");
      const item = goods[i];
      if ((way === "funded" || way === "noReference") && random(4) === 0) {
        return event(item, way, amount, "2026-03-31", "2026-04-01");
      }
      return event(item, way, amount, day, way === "ukCard" || way === "usCard" ? "2026-" + month + "-28" : undefined);
    });
    const order = filesOf(events, home);
    for (let i = order.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const choices = new Map(events.map((e): [Event, Choices] => {
      const chosen: Choices = { bank: pick(states), other: pick(states) };
      // Money from PayPal counts once while nobody sorted the bank's credit.
      if (e.way === "withdrawn" && explicit(chosen.bank)) chosen.bank = "engine";
      // A move by IBAN and a card bill count once as the engine sorts them (the tests above say what else happens).
      return [e, e.way === "iban" || e.way === "ukCard" || e.way === "usCard" ? { bank: "engine", other: "engine" } : chosen];
    }));
    return { events, home, choices, order };
  });
}

test("200 seeded households count each event once", () => {
  const failed: { index: number; scenario: Scenario; problems: string[] }[] = [];
  for (const [index, scenario] of households().entries()) {
    const problems = exercise(scenario);
    if (problems.length) failed.push({ index, scenario, problems });
  }
  if (!failed.length) return;
  failed.sort((a, b) => a.scenario.events.length - b.scenario.events.length);
  const { index, scenario } = failed[0];
  const summary = (s: Scenario) => s.home + " " + s.order.join(" then ");
  const details = (s: Scenario) => s.events.map((e) =>
    [e.item, e.way, e.day, e.booked ?? "", money(e.cents), pair(s.choices.get(e)!)].join(" ")).join("\n");
  // Keep the smallest generated failure and also try removing events from it.
  // Preserve the order, prices and states, dropping a file only with its last row.
  let reduced = scenario;
  for (const event of scenario.events) {
    if (reduced.events.length === 1) break;
    const events = reduced.events.filter((e) => e !== event);
    const files = filesOf(events, scenario.home);
    const candidate = { ...scenario, events, order: scenario.order.filter((file) => files.includes(file)) };
    if (exercise(candidate).length) reduced = candidate;
  }
  assert.fail([
    "Seed " + seed + ", " + failed.length + "/200 failed. " + legend,
    "Smallest failing household #" + index + " " + summary(scenario), details(scenario),
    "Reduced example " + summary(reduced), details(reduced), ...exercise(reduced),
    ...failed.map(({ index, scenario, problems }) => "#" + index + " " + summary(scenario) + " " +
      scenario.events.map((e) => e.item + ":" + e.way + "=" + pair(scenario.choices.get(e)!)).join(" ") + "\n" + problems.join("\n")),
  ].join("\n"));
});
