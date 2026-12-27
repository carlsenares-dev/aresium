import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILT_IN_CATEGORIES, buildDashboard, buildDashboardSource, DEFAULT_CATEGORIES, learn, sortPayments,
  type Dashboard, type ImportSpan, type Learned, type SourceCategory, type SourcePayment, type SourceReceipt,
  type TransferPayment,
} from "./index.js";

const CATEGORIES = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES].map((c) => ({
  id: c.id, name: c.name.en, icon: "Tag", color: "#123456", excludeFromTotals: c.kind === "transfer",
})) satisfies SourceCategory[];

type Home = "EUR" | "GBP" | "USD";
type Row = TransferPayment & {
  id: string; date: string; amount: number; currency: Home; description: string; account: string; source: "bank";
  chosen?: string;
};

const pay = (home: Home, id: string, account: string, date: string, amount: number, description: string, fields: Partial<Row> = {}): Row => ({
  id, externalId: id, date, account, amount, description, source: "bank", currency: home, homeAtImport: home, ...fields,
});

const PLAIN = "Auszahlung girocard Nebelwerth";
const BANK = "Nebelblatt Bank";
const cashRow = (amount: number, fields: Partial<Row> = {}, home: Home = "EUR") =>
  pay(home, "bank-line", "giro", "2026-05-04", amount, PLAIN, { counterparty: BANK, ...fields });

const exampleFor = (row: Row, fields: Partial<Row> = {}): Row => ({
  ...row, id: "example", externalId: "example", account: "example-file", date: "2026-01-05", amount: -20,
  chosen: "cash", categorySource: "manual", ...fields,
});

const EXAMPLE_CASH = { id: "example", amount: 20, left: 20 };

const entry = (id: string, date: string, total: number, currency: Home = "EUR"): SourceReceipt => ({
  id, date, total, currency, method: "cash", category: "Groceries", shop: "Moorklee Markt", paymentId: null, kind: "manual",
});

type Board = { off?: string[]; categories?: typeof CATEGORIES; learned?: Learned };

function board(home: Home, rows: readonly Row[], receipts: SourceReceipt[], { off = [], categories = CATEGORIES, learned }: Board = {}) {
  const today = "2026-07-31";
  const importSpans: ImportSpan[] = [...new Set(rows.map((r) => r.account))].map((accountId) => {
    const dates = rows.filter((r) => r.account === accountId).map((r) => r.date).sort();
    return { accountId, source: "bank", firstDay: dates[0], lastDay: dates.at(-1)!, isIncluded: !off.includes(accountId) };
  });
  const sorted = sortPayments(rows, { categories, learned, phoneCoverage: { today, importSpans } });
  const transactions = rows.map((r, i): SourcePayment => ({
    id: r.id, externalId: r.externalId ?? r.id, accountId: r.account, date: r.date, amount: r.amount, currency: r.currency,
    description: r.description, counterparty: r.counterparty, paysBack: r.paysBack,
    category: categories.find((c) => c.id === (r.categorySource ? r.chosen : sorted[i].categoryId))?.name ?? null,
    categorySource: r.categorySource ?? sorted[i].source,
  }));
  return buildDashboard(buildDashboardSource({
    today, homeCurrency: home, categories, transactions, receipts,
    phoneLedger: {
      importSpans, accounts: [], transferContext: rows,
      excludedPaymentIds: rows.filter((r) => off.includes(r.account)).map((r) => r.id),
    },
  }));
}

function withdrawals(dashboard: Dashboard) {
  return dashboard.cash!.movements.filter((m) => m.kind === "withdrawal").map(({ id, amount, left }) => ({ id, amount, left }));
}

function mayCash(result: Dashboard) {
  return { spending: result.byMonth["2026-05"].expense, withdrawals: withdrawals(result), left: result.cash!.unaccounted };
}

function withCash(rows: [Row, ...Row[]], total: number, options?: Board) {
  const home = rows[0].currency;
  return mayCash(board(home, rows, [entry("market", "2026-05-06", total, home)], options));
}

test("later imports match a hand-chosen withdrawal despite case, numbers, dates, times and references", () => {
  const first = cashRow(-90, { id: "first", date: "2026-05-28", description: `${PLAIN} 72 28.05. 08:14 CODE7`,
    chosen: "cash", categorySource: "manual" });
  const learned = learn({}, first, "cash");
  const second = cashRow(-70, { id: "second", date: "2026-06-08", description: "AUSZAHLUNG GIROCARD REF8 NEBELWERTH 08.06. 11:41" });
  const third = cashRow(-55, { id: "third", date: "2026-07-08", description: "auszahlung girocard nebelwerth" });
  const entries = [
    entry("bread", "2026-05-29", 22), entry("flowers", "2026-06-01", 13), entry("books", "2026-06-09", 31),
    entry("fruit", "2026-07-01", 14), entry("tea", "2026-07-09", 19),
  ];
  const firstImport = board("EUR", [first], entries.slice(0, 2), { learned });
  assert.deepEqual(withdrawals(firstImport), [{ id: "first", amount: 90, left: 55 }]);
  assert.equal(firstImport.total.expense, 90);

  const after = board("EUR", [first, second, third], entries, { learned });
  for (const row of [second, third]) {
    assert.ok(after.transactions.find((t) => t.id === row.id)?.categoriesIn.includes("Cash withdrawals"), row.id);
  }
  assert.deepEqual({
    spending: ["2026-05", "2026-06", "2026-07"].map((month) => after.byMonth[month].expense),
    total: after.total.expense, withdrawals: withdrawals(after), left: after.cash!.unaccounted,
  }, {
    spending: [90 - 13, 70 - 14 + 13, 55 + 14], total: 215,
    withdrawals: [{ id: "first", amount: 90, left: 55 }, { id: "second", amount: 70, left: 25 }, { id: "third", amount: 55, left: 36 }],
    left: 116,
  });
});

test("a single choice can be the example and earlier withdrawals still cover cash up to what is left", () => {
  const taught = { chosen: "cash", categorySource: "learned" };
  const rows = [
    cashRow(-28, { ...taught, id: "later", date: "2026-05-20" }),
    cashRow(-35, { chosen: "cash", categorySource: "single", id: "first", date: "2026-05-05" }),
    cashRow(-50, { ...taught, id: "second", date: "2026-05-10" }),
  ];
  const result = board("EUR", rows, [entry("early", "2026-05-02", 9), entry("small", "2026-05-12", 26), entry("large", "2026-05-14", 70)]);
  assert.deepEqual(mayCash(result), {
    spending: 35 + 50 + 28 + 9 + 11,
    withdrawals: [{ id: "first", amount: 35, left: 0 }, { id: "second", amount: 50, left: 0 }, { id: "later", amount: 28, left: 28 }],
    left: 28,
  });
});

test("a taught withdrawal with an example covers a cash entry in euros, pounds and dollars at home", () => {
  const homes = [["EUR", PLAIN], ["GBP", "MOSSVALE HIGH STREET"], ["USD", "LANTERN HOLLOW SQUARE"]] as const;
  const shown = homes.map(([home, description]) => {
    const row = cashRow(-84.75, { description }, home);
    const example = exampleFor(row);
    return { home, ...withCash([row, example], 26.40, { learned: learn({}, example, "cash") }) };
  });
  assert.deepEqual(shown, homes.map(([home]) => ({
    home, spending: 84.75, withdrawals: [EXAMPLE_CASH, { id: "bank-line", amount: 84.75, left: 58.35 }], left: 78.35,
  })));
});

// Fictional branch and purchase, with a chain name the built-in shop list recognises.
const supermarket = cashRow(-68, { description: "Kartenzahlung Nebelwerth", counterparty: "REWE Markt" });

test("a taught purchase at a known supermarket stays a purchase even with a matching example", () => {
  const example = exampleFor(supermarket);
  const learned = learn({}, example, "cash");
  assert.deepEqual(sortPayments([supermarket], { categories: CATEGORIES }), [{ categoryId: "groceries", source: "starter" }]);
  assert.deepEqual(sortPayments([supermarket], { categories: CATEGORIES, learned }), [{ categoryId: "cash", source: "learned" }]);
  assert.deepEqual(withCash([supermarket, example], 17, { learned }), { spending: 85, withdrawals: [EXAMPLE_CASH], left: 20 });
});

test("withdrawal text still overrides a taught choice and a matching example cannot turn a fee or cash back into cash", () => {
  const withdrawal = cashRow(-94, { description: "Bargeldauszahlung Geldautomat Nebelwerth", chosen: "gifts", categorySource: "learned" });
  assert.deepEqual(withCash([withdrawal], 28), { spending: 94, withdrawals: [{ id: withdrawal.id, amount: 94, left: 66 }], left: 66 });

  for (const [description, amount] of [["Gebühr Geldautomat Nebelwerth", -7], ["63,00 davon Bargeldauszahlung 40,00", -63]] as const) {
    const row = cashRow(amount, { description, chosen: "cash", categorySource: "learned" });
    assert.deepEqual(withCash([row, exampleFor(row)], 24), { spending: -amount + 24, withdrawals: [], left: 0 }, description);
  }
});

test("the Cash page keeps a taught withdrawal when the person renames its category", () => {
  const row = cashRow(-76);
  const example = exampleFor(row);
  const categories = CATEGORIES.map((c) => c.id === "cash" ? { ...c, name: "My purse" } : c);
  assert.deepEqual(withCash([row, example], 29, { categories, learned: learn({}, example, "cash") }), {
    spending: 76, withdrawals: [EXAMPLE_CASH, { id: row.id, amount: 76, left: 47 }], left: 67,
  });
});

test("deleting Cash withdrawals takes a taught line out of the Cash page", () => {
  const row = cashRow(-91);
  const example = exampleFor(row);
  const learned = learn({}, example, "cash");
  const remaining = CATEGORIES.filter((c) => c.id !== "cash");
  assert.deepEqual(withCash([row, example], 21, { categories: remaining, learned }), { spending: 112, withdrawals: [], left: 0 });
  const replacement = CATEGORIES.map((c) => c.id === "cash" ? { ...c, id: "spare-purse" } : c);
  assert.deepEqual(withCash([row, { ...example, chosen: "spare-purse" }], 21, {
    categories: replacement, learned: learn({}, example, "spare-purse"),
  }), {
    spending: 112, withdrawals: [], left: 0,
  }, "a new category with the same name has a different id");
});

test("the list, a receipt, a taught choice of another category and money in give the Cash page no withdrawal", () => {
  for (const [categorySource, chosen, amount, spending] of [
    ["starter", "cash", -61, 84], ["receipt", "cash", -61, 84], ["learned", "gifts", -61, 84], ["learned", "cash", 61, 23],
  ] as const) {
    const row = cashRow(amount, { categorySource, chosen });
    assert.deepEqual(withCash([row, exampleFor(row)], 23), { spending, withdrawals: [EXAMPLE_CASH], left: 20 },
      `${categorySource}, ${chosen}, ${amount}`);
  }
});

test("a repayment still lowers spending on a taught withdrawal that covers a cash entry", () => {
  const row = cashRow(-97);
  const example = exampleFor(row);
  const repayment = pay("EUR", "share", "giro", "2026-05-08", 24, "Anteil", {
    counterparty: "Mira Nebelblatt", paysBack: [{ payment: row.id, amount: 24 }],
  });
  const result = board("EUR", [row, repayment, example], [entry("market", "2026-05-06", 18)], { learned: learn({}, example, "cash") });
  assert.equal(result.paybacksIgnored, undefined);
  assert.deepEqual({ income: result.byMonth["2026-05"].income, spending: result.byMonth["2026-05"].expense,
    withdrawals: withdrawals(result).map((m) => m.id) }, { income: 0, spending: 73, withdrawals: [example.id, row.id] });
});

test("an example in a file that is left out says nothing, and counts again with its file", () => {
  const row = cashRow(-88);
  const example = exampleFor(row, { date: "2026-05-01" });
  const learned = learn({}, example, "cash");
  assert.deepEqual(withCash([row, example], 33, { learned, off: [row.account, example.account] }), {
    spending: 33, withdrawals: [], left: 0,
  });
  assert.deepEqual(withCash([row, example], 33, { learned, off: [example.account] }), {
    spending: 121, withdrawals: [], left: 0,
  });
  assert.equal(withCash([row, example], 33, { learned }).withdrawals.length, 2);
});

test("one taught bank name covers the matching withdrawal and leaves its loan payment and fee in spending", () => {
  const example = cashRow(-30, { id: "example", date: "2026-05-01", chosen: "cash", categorySource: "manual" });
  const learned = learn({}, example, "cash");
  const repeat = cashRow(-80, { id: "repeat" });
  const loan = cashRow(-42, { id: "loan", date: "2026-05-05", description: "Darlehensrate Nebelwerth" });
  const fee = cashRow(-6, { id: "fee", date: "2026-05-06", description: "Monatliches Entgelt Nebelwerth" });
  const result = board("EUR", [example, repeat, loan, fee], [entry("market", "2026-05-07", 56)], { learned });
  for (const row of [repeat, loan, fee]) {
    assert.ok(result.transactions.find((t) => t.id === row.id)?.categoriesIn.includes("Cash withdrawals"), row.id);
  }
  assert.deepEqual(mayCash(result), {
    spending: 158, withdrawals: [{ id: example.id, amount: 30, left: 30 }, { id: repeat.id, amount: 80, left: 24 }], left: 54,
  });
});

test("a taught name needs the same machine words and the same counterparty as the hand-chosen payment", () => {
  const repeat = cashRow(-67);
  const example = exampleFor(repeat);
  const otherMachine = cashRow(-79, { id: "other-machine", description: "Auszahlung girocard Moorfenn" });
  const otherBank = cashRow(-53, { id: "other-bank", counterparty: "Wolkenzarge Bank" });
  const learned = learn(learn({}, example, "cash"), otherBank, "cash");
  const later = [repeat, otherMachine, otherBank] as const;
  assert.deepEqual(sortPayments(later, { categories: CATEGORIES, learned }), later.map(() => ({ categoryId: "cash", source: "learned" })));
  assert.deepEqual(withCash([...later, example], 24, { learned }), {
    spending: 199, withdrawals: [EXAMPLE_CASH, { id: repeat.id, amount: 67, left: 43 }], left: 63,
  });
});

test("deleting the hand-chosen example leaves the taught payment as spending and removes it from the Cash page", () => {
  const row = cashRow(-64, { chosen: "cash", categorySource: "learned" });
  const example = exampleFor(row);
  assert.deepEqual(withCash([row], 18), { spending: 82, withdrawals: [], left: 0 });
  for (const categorySource of ["learned", "starter", "receipt"]) {
    assert.deepEqual(withCash([row, { ...example, categorySource }], 18), { spending: 82, withdrawals: [], left: 0 }, categorySource);
  }
  assert.deepEqual(withCash([row, example], 18), {
    spending: 64, withdrawals: [EXAMPLE_CASH, { id: row.id, amount: 64, left: 46 }], left: 66,
  });
});

test("blank descriptions and descriptions made only of digit-bearing words cannot match an example", () => {
  for (const description of ["", "REF6 04.05. 12:45"]) {
    const row = cashRow(-62, { description, chosen: "cash", categorySource: "learned" });
    assert.deepEqual(withCash([row, exampleFor(row)], 16), { spending: 78, withdrawals: [EXAMPLE_CASH], left: 20 }, JSON.stringify(description));
  }
});
