import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDashboard, buildDashboardSource, buildLedgerDashboard, selectionSummary, sortPayments, type DashboardSourceInput } from "./index.js";
import type { ImportSpan } from "./phone-ledger.js";
import { CASE_CATEGORIES, paypalInput, type CaseRow } from "./testing/currency-cases.js";
import { statements, truth, type Event, type Home } from "./testing/household.js";

const oct = "2025-10-03", nov = "2025-11-05", dec = "2025-12-01", jan = "2026-01-05";
const later = (day: string, n: number) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const purchase = (item = "Books", day = oct, cents = 1000, bill = "Bill"): Event =>
  ({ item, day, cents: -cents, way: "paypalCard", bill });
const other = (item = "Bill", day = nov, cents = 49000): Event => ({ item, day, cents: -cents, way: "bank" });
const homeRows = (home: Home = "EUR", events = [purchase(), other()]): CaseRow[] => statements(events, home);
function line(id: string, date: string, amount: number, currency: Home, description: string, account = "bank"): CaseRow {
  return { id, externalId: id, date, amount, description, currency, account, homeAtImport: currency, source: "bank" };
}
const span = (accountId: string, firstDay: string, lastDay: string, isIncluded = true): ImportSpan =>
  ({ accountId, firstDay, lastDay, isIncluded, source: accountId === "paypal" ? "paypal" : "bank" });
type Setup = {
  spans?: ImportSpan[]; off?: string[]; manual?: Record<string, string | null>;
};
function ledger(rows: CaseRow[], home: Home, { spans, off = [], manual = {} }: Setup = {}) {
  const accounts = [...new Set(rows.map((r) => r.account!))].map((id) => ({ id }));
  const start = rows.map((r) => r.date).sort()[0];
  const imports = spans ?? accounts.map(({ id }) => {
    const days = rows.filter((r) => r.account === id).map((r) => r.date).sort();
    return span(id, id === "paypal" ? days[0] : start, days.at(-1)!, !off.includes(id));
  });
  const excludedPaymentIds = rows.filter((r) => off.includes(r.account!) || off.includes(r.id)).map((r) => r.id);
  const input = paypalInput(rows, "2026-12-31", imports, sortPayments, { accounts, excludedPaymentIds });
  input.homeCurrency = home;
  for (const row of input.transactions) if (Object.hasOwn(manual, row.id)) {
    row.category = manual[row.id];
    row.categorySource = row.category ? "manual" : "left";
  }
  return input;
}
function board(input: DashboardSourceInput, cardPurchasesPaidFrom?: string) {
  const settings = { ...input, cardPurchasesPaidFrom };
  return buildDashboard(buildDashboardSource(settings));
}
function orders<T>(items: T[]): T[][] {
  return items.length ? items.flatMap((first, i) => orders(items.filter((_, j) => i !== j)).map((rest) => [first, ...rest])) : [[]];
}

function check(name: string, home: Home, rows: CaseRow[], before: number[], after = before, options: Setup = {},
  months = ["2025-10", "2025-11", "2025-12"]) {
  test(name, () => {
    const original = ledger(rows, home, options);
    const files = original.phoneLedger!.importSpans.map((span) => ({ span, rows: rows.filter((r) =>
      r.account === span.accountId && r.date >= span.firstDay && r.date <= span.lastDay) }));
    assert.equal(files.flatMap((file) => file.rows).length, rows.length);
    const summary = (input: DashboardSourceInput, answer?: string) => {
      const result = board(input, answer);
      assert.deepEqual(months.slice(0, before.length).map((m) => result.byMonth[m]?.expense ?? 0),
        answer ? after : before, answer ?? "unanswered");
      assert.equal(result.accounts?.error, undefined);
      return { possible: result.paypalCard, out: result.total.expense, income: result.total.income,
        bills: Object.fromEntries(result.transactions.filter((p) => p.cardPurchases).map((p) => [p.id, [p.counted, p.cardPurchases]])) };
    };
    const counted = summary(original, "bank"), full = summary(original);
    const read = (batch: typeof files) => ledger(batch.flatMap((f) => f.rows), home,
      { ...options, spans: batch.map((f) => f.span) });
    for (const order of orders(files)) {
      // Count as each file arrives, both before and after the answer. Neither count may change a later import.
      const arrived: typeof files = [];
      for (const file of order) {
        arrived.push(file);
        if (arrived.length === files.length) break;
        const partial = read(arrived);
        board(partial);
        board(partial, "bank");
      }
      const input = read(arrived);
      assert.deepEqual(summary(input), full);
      assert.deepEqual(summary(input, "bank"), counted);
      assert.deepEqual(summary(JSON.parse(JSON.stringify(input)), "bank"), counted);
      for (const file of order) {
        const ledger = input.phoneLedger!;
        const switched = { ...input, phoneLedger: { ...ledger,
          importSpans: ledger.importSpans.map((span) => span === file.span ? { ...span, isIncluded: false } : span),
          excludedPaymentIds: [...ledger.excludedPaymentIds, ...file.rows.map((r) => r.id)] } };
        const off = board(switched, "bank");
        assert.ok(!off.transactions.some((p) => file.rows.some((r) => r.id === p.id)));
        assert.deepEqual(summary(input, "bank"), counted);
        const kept = order.filter((f) => f !== file);
        const deleted = board(read(kept), "bank");
        assert.ok(!deleted.transactions.some((p) => file.rows.some((r) => r.id === p.id)));
        assert.deepEqual(summary(read([...kept, file]), "bank"), counted);
      }
    }
  });
}
const own = CASE_CATEGORIES.find((c) => c.id === "own-transfers")!.name;
const shopping = CASE_CATEGORIES.find((c) => c.id === "shopping")!.name;
for (const home of ["EUR", "GBP", "USD"] as const) {
  check(home + " card purchase", home, homeRows(home), [10, 500], [10, 490]);
  const start = home === "EUR" ? 14 : 21;
  for (const n of [start - 1, start, 62, 63]) {
    const day = later(oct, n);
    const expenses = (bill: number) => ["2025-10", "2025-11", "2025-12"].map((m, i) =>
      (i === 0 ? 10 : 0) + (day.startsWith(m) ? bill : 0));
    check(home + " day " + n, home, homeRows(home, [purchase(), other("Bill", day)]), expenses(500),
      expenses(n >= start && n <= 62 ? 490 : 500));
  }
  if (home !== "EUR") {
    const rows = [...homeRows(home), line("debit", oct, -10, home, "PAYPAL *BOOKS", "card"),
      line("rest", oct, -490, home, "Goods", "card"), line("credit", nov, 500, home, "Payment Thank You", "card")];
    check(home + " card file included", home, rows, [500, 0]);
    test(home + " settlement is not income", () => assert.equal(board(ledger(rows, home), "bank").total.income, 0));
  }
}
for (const category of [shopping, null]) check("bill filed under " + category, "EUR", homeRows(), [10, 500], [10, 490],
  { manual: { "Bill/bank": category } });
check("part paid from the balance", "EUR", homeRows("EUR", [{ ...purchase(), cents: -2500, cardCents: 1500 }, other("Bill", nov, 48500)]),
  [25, 500], [25, 485]);
check("dollar purchase", "EUR", homeRows("EUR", [{ ...purchase(), cents: -1040, dollars: -1200 }, other("Bill", nov, 48960)]),
  [10.4, 500], [10.4, 489.6]);
check("one deposit fills two bills", "EUR", homeRows("EUR", [purchase("A", "2025-10-01", 600, "First"),
  purchase("B", "2025-10-02"), other("First", "2025-11-20", 0), other("Bill", "2025-10-20", 0)]), [26, 6], [16, 0]);
check("no room for the rest", "EUR", homeRows("EUR", [purchase(), other("Bill", nov, -400)]), [10, 6], [10, 0]);
const moved = { manual: { "Bill/bank": own } };
const neighbour = line("next", later(nov, 7), -450, "EUR", "KK-Abrechnung");
check("bill moved out", "EUR", [...homeRows(), neighbour], [10, 450], undefined, moved);
check("a later purchase has its own window", "EUR", [...homeRows("EUR", [purchase(), other(), purchase("C", "2025-11-15", 2000, "C2"),
  other("C2", "2025-12-15", 48000)]), neighbour], [10, 470, 500], [10, 470, 480], moved);
check("debit card paired", "EUR", [...homeRows(), line("paired", oct, -10, "EUR", "PAYPAL *SHOP")], [10, 500]);
check("refund", "EUR", homeRows("EUR", [purchase(), other(), { item: "Refund", day: nov, way: "refund", cents: 1000,
  refundOf: "Books" }]), [10, 500]);
for (const change of [{ Status: "Pending" }, { Status: "" }, { "Reference Txn ID": "" }, { Type: "", Note: "General Card Deposit" }]) {
  const rows = homeRows();
  Object.assign(rows[1].raw as object, change);
  check("deposit " + JSON.stringify(change), "EUR", rows, [10, 500]);
}
check("monthly files", "EUR", homeRows(), [10, 500], [10, 490], { spans: [span("paypal", oct, oct),
  span("bank", "2025-10-02", "2025-10-27"), span("bank", "2025-11-02", "2025-11-27")] });
check("missing month", "EUR", homeRows("EUR", [purchase(), other("Bill", dec)]), [10, 0, 500], undefined,
  { spans: [span("paypal", oct, oct), span("bank", oct, "2025-10-27"), span("bank", dec, dec)] });
check("separate monthly direct debits", "EUR", [...homeRows(), line("dd1", later(oct, 7), -7, "EUR", "PayPal Europe"),
  line("dd2", nov, -7, "EUR", "PayPal Europe")], [17, 507], [17, 497]);
for (const off of ["bank", "paypal"] as const) {
  const events = [purchase(), other()];
  const expected = ["2025-10", "2025-11"].map((month) =>
    truth(events, off).reduce((sum, e) => sum - (e.month === month ? e.cents : 0), 0) / 100);
  check("left out " + off, "EUR", homeRows("EUR", events), expected, undefined, { off: [off] });
}

const winter = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04"];
const pounds = (name: string, rows: CaseRow[], before: number[], after = before, setup?: Setup) =>
  check(name, "GBP", rows, before, after, setup, winter);
const uk = (n = 35) => homeRows("GBP", [purchase("Books", dec), other("Bill", later(dec, n))]);
const bill = (n: number, amount = 100, account = "bank") => line("second", later(dec, n), -amount, "GBP", "Barclaycard payment", account);
const separate = [...uk(), bill(21, 100, "second")];
pounds("two paying accounts", separate, [110, 500], [110, 490]);
pounds("paying account left out", separate, [110, 0], undefined, { off: ["bank"] });
pounds("paying account ends early", [...uk().slice(0, 2), bill(21, 100, "second"), line("last", "2025-12-23", 2, "GBP", "Gift")], [110, 0]);
pounds("two cards paid together", [...uk(), bill(21)], [110, 500], [100, 500]);
for (const n of [13, 20, 27, 63, 99]) {
  pounds("card statement starts late, day " + n, [...uk(n), bill(21),
    line("other", dec, -490, "GBP", "Goods", "card"), line("credit", later(dec, n), 500, "GBP", "Payment Thank You", "card")],
    [600, 0, 0, 0, 0]);
}
pounds("early bill out by hand", [...uk(13), bill(33, 600)], [10, 600], undefined, moved);
for (const hasBill of [true, false]) {
  const rows = [...uk(50), bill(33)];
  if (!hasBill) rows[2].description = "Goods";
  pounds("omitted file, contains bill " + hasBill, rows, [10, 100], undefined, {
    off: ["Bill/bank"], spans: [span("paypal", dec, dec), span("bank", dec, jan), span("bank", later(dec, 50), later(dec, 50), false)],
  });
}
for (const n of [0, 11]) pounds("combined line after " + n, [...homeRows("GBP", [purchase("Books", dec), purchase("More", dec, 500),
  other("Bill", jan, 48500)]), bill(28), line("combined", later(dec, n), -15, "GBP", "PAYPAL *COMBINED", "card"),
  line("other", dec, -485, "GBP", "Goods", "card"), line("credit", jan, 500, "GBP", "Payment Thank You", "card")], [600, 0], undefined,
  { spans: [span("paypal", dec, later(dec, 11)), span("bank", dec, jan), span("card", dec, jan)] });

const paypalCredit = homeRows("GBP", [purchase("A", dec, 30000), purchase("B", dec, 18000), other("Bill", later(dec, 27), 0),
  { item: "Small", day: later(dec, 28), cents: -500, way: "balance" }]);
Object.assign(paypalCredit[4], { description: "PAYPAL CREDIT CARD PAYMENT", raw: { Type: "Direct Debit" } });
pounds("PayPal's own card bill already left the totals", [...paypalCredit, bill(33, 600)], [485, 600]);

const early = homeRows("GBP", [purchase("Books", "2025-09-29"), other("Bill", "2025-09-30", 0)]);
early[1].date = "2025-10-01";
check("excluded bill between purchase and deposit", "GBP", [...early, line("next", nov, -100, "GBP", "Barclaycard payment")],
  [10, 0, 100], undefined, moved, ["2025-09", "2025-10", "2025-11"]);

test("the possible deductions are independent of the answer", () => {
  const input = ledger(separate, "GBP");
  const unanswered = board(input);
  assert.deepEqual(unanswered.paypalCard, [
    { account: "bank", purchases: 1, cents: 1000, bill: { payment: "Bill/bank", day: jan, cents: 50000 } },
    { account: "second", purchases: 1, cents: 1000, bill: { payment: "second", day: later(dec, 21), cents: 10000 } },
  ]);
  for (const id of ["unknown", "paypal"]) assert.deepEqual(board(input, id), unanswered);
  for (const id of ["bank", "second"]) {
    const answered = board(input, id);
    assert.deepEqual(answered.paypalCard, unanswered.paypalCard);
    assert.deepEqual(answered.pairs, unanswered.pairs);
    assert.deepEqual(answered.accounts!.absolutePoints, unanswered.accounts!.absolutePoints);
    assert.deepEqual(answered.accounts!.changePoints, unanswered.accounts!.changePoints);
    assert.deepEqual(answered.transactions.filter((p) => p.cardPurchases).map((p) => p.id), [id === "bank" ? "Bill/bank" : "second"]);
  }
});

test("booked and counted through category, name, selection, average and reconciliation", () => {
  const input = ledger(homeRows(), "EUR", { manual: { "Bill/bank": shopping } });
  for (const subtractPaybacks of [true, false]) {
    const source = buildDashboardSource({ ...input, subtractPaybacks, cardPurchasesPaidFrom: "bank" });
    const result = buildLedgerDashboard(source, [...input.transactions]);
    const bill = result.transactions.find((t) => t.id === "Bill/bank")!;
    assert.deepEqual([bill.amount, bill.counted, bill.categoryName], [-500, -490, shopping]);
    assert.deepEqual(bill.cardPurchases, [{ payment: "Books/payment", cents: 1000 }]);
    assert.equal(bill.paidBack, undefined);
    assert.equal(result.spend[shopping].months[1], 490);
    assert.equal(result.nameGroups[bill.nameKey!].moneyOut, 490);
    assert.equal(result.summedLists[JSON.stringify([shopping, "2025-11", "spend"])][0].amount, -490);
    assert.equal(selectionSummary(result.transactions, [bill.id]).total, 490);
    assert.equal(result.monthlyAverage.expenses?.amount, 250);
    const month = result.accounts!.months["2025-11"];
    assert.deepEqual([month.bookedChangeCents, month.resultCents, month.paypalCardAdjustmentCents, month.paybackAdjustmentCents],
      [-50000, -49000, -1000, 0]);
    assert.equal(result.accounts!.months["2025-10"].paypalCardAdjustmentCents, undefined);
  }
});

test("parts on one bill are grouped by counted purchase and a zero remainder survives", () => {
  const rows = homeRows("EUR", [purchase("A", oct, 600), purchase("B", oct, 1000), other("Bill", nov, -600)]);
  rows[1].amount = 2;
  rows.push({ ...rows[1], id: "extra", externalId: "A2", amount: 4 }, line("later", later(nov, 1), -6, "EUR", "KKABR"));
  const result = board(ledger(rows, "EUR"), "bank");
  assert.deepEqual(result.transactions.filter((p) => p.cardPurchases).map((p) => [p.counted, p.cardPurchases]), [
    [0, [{ payment: "A/payment", cents: 600 }, { payment: "B/payment", cents: 400 }]],
    [0, [{ payment: "B/payment", cents: 600 }]],
  ]);
  assert.deepEqual(result.paypalCard, [{ account: "bank", purchases: 2, cents: 1600,
    bill: { payment: "later", day: later(nov, 1), cents: 600 } }]);
  assert.equal(result.accounts!.months["2025-11"].paypalCardAdjustmentCents, -1600);
  assert.equal(result.total.expense, 16);
});

test("a left-out booking breaks coverage, a deleted one inside one file and balance gaps do not", () => {
  for (const reason of ["deletedBooking", "leftOutBooking", "leftOutBalance", "unreliableStatement"] as const) {
    const input = ledger(homeRows(), "EUR");
    input.phoneLedger!.balanceBreaks = [{ reason, accountId: "bank", firstDay: "2025-11-01", lastDay: "2025-11-02" }];
    // One file has all the days, so a deleted booking on them is back or was never missing. One left out still is.
    assert.equal(board(input, "bank").total.expense, reason === "leftOutBooking" ? 510 : 500);
  }
  for (const gap of [7, 8]) {
    const input = ledger(homeRows(), "EUR", { spans: [span("bank", oct, oct), span("bank", later(oct, gap + 1), nov),
      span("paypal", oct, oct)] });
    assert.equal(board(input, "bank").total.expense, gap === 7 ? 500 : 510);
  }
});

test("a missing bill may reduce a neighbour until the missing file arrives", () => {
  const incomplete = [...uk().slice(0, 2), bill(21)];
  assert.equal(board(ledger(incomplete, "GBP"), "bank").total.expense, 100);
  assert.equal(board(ledger([...uk(), bill(21)], "GBP"), "bank").total.expense, 600);
  for (const n of [100, 101]) {
    const input = ledger(incomplete, "GBP");
    const day = later(dec, n);
    input.phoneLedger!.importSpans = [...input.phoneLedger!.importSpans, span("bank", day, day, false)];
    assert.equal(board(input, "bank").total.expense, n === 100 ? 110 : 100);
  }
});

test("the bank's and PayPal's own ids settle ties after a new import", () => {
  const rows = homeRows("EUR", [purchase("B", oct, 700), purchase("A", oct, 300), other("Bill", nov, -500)]);
  rows.push(line("AAA", nov, -5, "EUR", "Kartenabrechnung"));
  const parts = (rows: CaseRow[]) => {
    const result = board(ledger(rows, "EUR"), "bank");
    const code = (id: string) => rows.find((r) => r.id === id)!.externalId;
    return Object.fromEntries(result.transactions.filter((p) => p.cardPurchases)
      .map((p) => [code(p.id), p.cardPurchases!.map((part) => [code(part.payment), part.cents])]));
  };
  const expected = { AAA: [["A/payment", 300], ["B/payment", 200]], "Bill/bank": [["B/payment", 500]] };
  assert.deepEqual(parts(rows), expected);
  assert.deepEqual(parts(rows.reverse().map((r, i) => ({ ...r, id: "new" + i }))), expected);
});

test("stored doubts survive exclusion and both repayment settings", () => {
  const fx = () => homeRows("EUR", [{ ...purchase(), dollars: -1200 }, other()]);
  const rows = fx();
  const refused = (input: DashboardSourceInput) => {
    for (const subtractPaybacks of [false, true]) assert.equal(board({ ...input, subtractPaybacks }, "bank").paypalCard, undefined);
  };
  for (const target of rows) {
    const input = ledger(rows, "EUR");
    input.transactions.find((p) => p.id === target.id)!.paysBack = [{ payment: "gone", amount: 1 }];
    refused(input);
    const omitted = ledger(rows, "EUR");
    omitted.phoneLedger!.transferContext = [...omitted.phoneLedger!.transferContext,
      { id: "omitted", paysBack: [{ payment: target.id, amount: 1 }] }];
    refused(omitted);
  }
  for (const index of [0, 1, 2]) {
    refused(ledger(rows.filter((_, i) => i !== index), "EUR"));
    refused(ledger([...rows, { ...rows[index], id: "duplicate" }], "EUR", { off: ["duplicate"] }));
  }
  const reversal = { ...rows[0], amount: 10, id: "reversal", externalId: "reversal",
    raw: { Type: "Payment Reversal", "Reference Txn ID": "Books/payment" } };
  refused(ledger([...rows, reversal], "EUR", { off: ["reversal"] }));
  const excess = homeRows();
  excess[1].amount = 10.01;
  refused(ledger(excess, "EUR"));
  refused(ledger([...rows, { ...rows[3], id: "again", amount: 0.01 }], "EUR"));
  refused(ledger(rows, "EUR", { manual: { "Books/payment": own } }));
  refused(ledger(rows, "EUR", { manual: { "Bill/bank": CASE_CATEGORIES.find((c) => c.id === "cash")!.name } }));
  refused({ ...ledger(rows, "EUR"), receipts: [{ id: "cash", method: "cash", date: nov, total: 10, currency: "EUR",
    category: null, paymentId: null, shop: null, paidFrom: "Bill/bank" }] });
});

test("German deposit type, loose matches and combined payments on another account", () => {
  const rows = homeRows();
  rows[1].raw = { Typ: "Allgemeine Gutschrift auf Kreditkarte", Status: "Abgeschlossen",
    "Zugehöriger Transaktionscode": "Books/payment" };
  assert.equal(board(ledger(rows, "EUR"), "bank").total.expense, 500);
  for (const n of [-4, -3, 45, 46]) {
    const input = ledger([...rows, line("unknown", later(oct, n), -77, "EUR", "PAYPAL *GROUP", "second")], "EUR");
    assert.equal(!!board(input, "bank").paypalCard, n === -4 || n === 46);
  }
  for (const amount of [-10, -15]) {
    const split = homeRows("EUR", [{ ...purchase(), cents: -1500, cardCents: 1000 }, other()]);
    const input = ledger([...split, line("debit", oct, amount, "EUR", "PayPal Europe")], "EUR");
    const result = board(input, "bank");
    assert.equal(result.transactions.find((p) => p.id === "debit")!.paypalMatched, true);
    assert.equal(result.paypalCard, undefined);
  }
});

test("the home conversion row can be the counted purchase", () => {
  const rows = homeRows("GBP", [{ ...purchase(), dollars: -1200 }, other()]);
  const result = board(ledger(rows, "GBP"), "bank");
  assert.deepEqual(result.transactions.find((p) => p.id === "Bill/bank")!.cardPurchases,
    [{ payment: "Books/exchange-out", cents: 1000 }]);
  assert.equal(result.total.expense, 500);
});

// Receipts decide which charges belong to each card. Only the statements combine them into bills.
function makeHousehold(seed: number, months: number, cards: number, home: Home) {
  let state = seed;
  const random = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 4294967296 * n);
  };
  const events: Event[] = [];
  const due = new Map<string, string>();
  for (let m = 1; m <= months; m++) {
    const start = "2025-" + String(m).padStart(2, "0") + "-01";
    for (let c = 0; c < cards; c++) {
      const id = "Card " + c + " bill " + m;
      const day = later(start, 35 + random(18));
      due.set(id, day);
      events.push(other(id, day, 1 + random(45000)));
      const count = 2 + random(5);
      for (let i = 0; i < count; i++) {
        const cents = 1 + random(30000);
        const item = purchase(id + " shop " + i, later(start, random(15)), cents, id);
        item.cardCents = random(3) ? cents : 1 + random(cents);
        events.push(item);
      }
    }
    events.push(other("Separate " + m, later(start, 24), 1 + random(25000)));
  }
  const rows = statements(events, home).map((row) => row.id.startsWith("Separate ")
    ? line(row.id, row.date, row.amount, home, home === "EUR" ? "KKABR" : "Barclaycard payment", "second") : row);
  return { rows, events, due, random };
}

function household(seed: number, months: number, cards: number, home: Home) {
  const { rows, events, due, random } = makeHousehold(seed, months, cards, home);
  const input = ledger(rows, home);
  // Spending and outstanding charges can only change on booking days.
  const days = [...new Set(events.map((e) => e.day))].sort();
  for (const today of months === 12 ? days : [days[random(days.length)], days.at(-1)!]) {
    const booked = events.filter((e) => e.day <= today);
    const receipts = truth(booked).reduce((sum, e) => sum - e.cents, 0);
    const open = booked.reduce((sum, e) => sum + (e.bill && due.get(e.bill)! > today ? e.cardCents! : 0), 0);
    const result = board({ ...input, today }, "bank");
    const spending = Math.round(result.total.expense * 100);
    const label = JSON.stringify({ seed, home, cards, today, spending, receipts, open });
    assert.ok(spending >= receipts - open, label);
    if (!open) assert.equal(spending, receipts, label);
    assert.equal(result.accounts?.error, undefined, label);
    assert.ok(!result.transactions.some((r) => r.id.startsWith("Separate ") && r.cardPurchases), label);
  }
}
for (const cards of [1, 2]) test("a year with " + cards + " card(s) and a second paying account", () => {
  household(8141 + cards, 12, cards, "GBP");
});
test("180 households balance to the cent once every bill has arrived", () => {
  for (let i = 0; i < 180; i++) household(19511 + i, 1 + i % 4, 1 + i % 2, (["EUR", "USD", "GBP"] as const)[i % 3]);
});

test("fixed costs follow the remainder even when the booked bills vary", () => {
  const events = [10, 47, 21, 33, 99, 67].flatMap((amount, i) => {
    const day = "2025-0" + (i + 1) + "-01", id = "Card" + i;
    return [purchase("Shop" + i, day, 100 * amount, id), other(id, later(day, 24), 7500)];
  });
  const input = ledger(homeRows("EUR", events), "EUR");
  const source = buildDashboardSource({ ...input, cardPurchasesPaidFrom: "bank" });
  const result = buildLedgerDashboard(source, [...input.transactions]);
  assert.equal(result.fixedCosts.expenses.monthlyCents, 7500);
});

test("monthly PayPal direct debits do not rule out the purchases on a card", () => {
  const months = ["2025-01", "2025-02", "2025-03"];
  const events = months.flatMap((m) => [purchase("Shop" + m, m + "-03", 1000, m), other(m, m + "-25")]);
  const rows = [...homeRows("EUR", events), ...months.map((m) => line("dd" + m, m + "-17", -7, "EUR", "PayPal Europe"))];
  const result = board(ledger(rows, "EUR"), "bank");
  assert.equal(result.paypalCard?.[0].purchases, 3);
  assert.equal(result.paypalCard?.[0].cents, 3000);
});

test("an excluded payer can still name a bill in the stored payments", () => {
  const input = ledger([...homeRows(), line("giver", nov, 10, "EUR", "Gift", "second")], "EUR", { off: ["second"] });
  input.transactions.at(-1)!.paysBack = [{ payment: "Bill/bank", amount: 10 }];
  assert.equal(board(input, "bank").paypalCard, undefined);
});

test("only the chosen account's coverage matters, even with no categories", () => {
  const input = ledger(separate, "GBP", { off: ["second"] });
  const result = board({ ...input, categories: [] }, "bank");
  assert.equal(result.total.expense, 500);
  assert.deepEqual(result.paypalCard?.map((row) => row.account), ["bank"]);
});

const earlierBill = line("neighbour", "2025-11-01", -450, "EUR", "Kartenabrechnung");
test("a deleted bill after the neighbour still blocks the deduction", () => {
  const input = ledger([...homeRows().slice(0, 2), earlierBill], "EUR");
  input.phoneLedger!.balanceBreaks = [{ accountId: "bank", reason: "deletedBooking", firstDay: nov, lastDay: nov }];
  assert.equal(board(input).total.expense, 460);
  assert.equal(board(input, "bank").total.expense, 460);
});

for (const description of ["Kreditkartenabrechnung 11/26 inkl. Zinsen 0,00", "Kreditkarte Abrechnung", "Ausgleich Visa"]) {
  const rows = homeRows();
  rows[2].description = description;
  check("excluded card bill blocks a neighbour: " + description, "EUR", [...rows, earlierBill], [10, 450], undefined, moved);
}

check("a combined VISA DEBIT PAYPAL EUROPE line can look like a direct debit", "EUR", [
  ...homeRows("EUR", [purchase(), purchase("Pens", oct, 500)]),
  line("combined", oct, -15, "EUR", "VISA DEBIT PAYPAL EUROPE"), earlierBill,
], [15, 450]);

for (const Status of ["Denied", "Pending"]) {
  const rows = homeRows();
  const id = "first-attempt";
  rows.splice(1, 0, { ...rows[1], id, externalId: id, raw: { ...rows[1].raw as object, "Transaction ID": id, Status } });
  check(Status + " deposit followed by a completed deposit", "EUR", rows, [10, 500], [10, 490]);
}

test("money in that names either conversion row can be money back", () => {
  const events = [{ ...purchase(), dollars: -1200 }, other()];
  for (const reference of ["Books/exchange-in", "Books/exchange-out"]) {
    const rows = homeRows("EUR", events);
    rows.push({ ...rows[0], id: "back", externalId: "back", amount: 1, currency: "EUR", date: dec,
      raw: { Type: "General Payment", "Reference Txn ID": reference } });
    assert.equal(board(ledger(rows, "EUR"), "bank").total.expense, 510, reference);
  }
});

test("a refund without a reference needs the purchase currency, amount and day range", () => {
  const counts = (days: number, cents: number, currency = "EUR") => {
    const rows = homeRows("EUR", [purchase(), other(), { item: "Return", way: "refund", day: later(oct, days), cents }]);
    rows.at(-1)!.currency = currency;
    return board(ledger(rows, "EUR"), "bank").total.expense;
  };
  assert.deepEqual([counts(-1, 1000), counts(0, 1000), counts(180, 1), counts(181, 1000), counts(5, 1001), counts(5, 1000, "USD")],
    [500, 510, 510, 500, 500, 500]);
});

test("one included file must cover the entire deleted stretch, even with no days between files", () => {
  const input = ledger(homeRows(), "EUR", { spans: [span("bank", oct, "2025-10-31"), span("bank", "2025-11-01", nov),
    span("paypal", oct, oct)] });
  input.phoneLedger!.balanceBreaks = [{ accountId: "bank", reason: "deletedBooking", firstDay: "2025-10-31", lastDay: "2025-11-01" }];
  assert.equal(board(input, "bank").total.expense, 510);
  input.phoneLedger!.importSpans = [...input.phoneLedger!.importSpans, span("bank", oct, nov)];
  assert.equal(board(input, "bank").total.expense, 500);
});

// A debit card purchase has its own bank line instead of a later bill.
function debitPurchase(home: Home, month: string, type = "VISA Debit"): CaseRow[] {
  const item = "Lark Paper " + month;
  const paypal = homeRows(home, [{ item, day: month + "-08", cents: -2000, way: "paypalCard" }]);
  const bank = line(item + "/bank", month + "-10", -20, home, "PAYPAL *LARK PAPER");
  return [...paypal, { ...bank, raw: { Type: type } }];
}

for (const home of ["EUR", "GBP", "USD"] as const) {
  check(home + " debit card pair beside a credit card purchase", home,
    [...homeRows(home), ...debitPurchase(home, "2025-10")], [30, 500], [30, 490]);

  for (const cards of [1, 2]) test(home + " monthly debit card pairs beside " + cards + " credit card(s)", (t) => {
    const { rows, events } = makeHousehold(8141 + cards, 12, cards, home);
    const debits = Array.from({ length: 12 }, (_, i) => debitPurchase(home, "2025-" + String(i + 1).padStart(2, "0")));
    const result = board(ledger([...rows, ...debits.flat()], home), "bank");
    assert.equal(result.pairs?.length, 12);
    const expected = new Set(events.filter((e) => e.bill).map((e) => e.item + "/payment"));
    const adjusted = new Set(result.transactions.flatMap((r) => r.cardPurchases?.map((p) => p.payment) ?? []));
    t.diagnostic(adjusted.size + " of " + expected.size + " credit card purchases took part");
    assert.deepEqual(adjusted, expected);
    assert.equal(Math.round(result.total.expense * 100), truth(events).reduce((sum, e) => sum - e.cents, 12 * 2000));
  });
}

// Even without the word "Debit", the pair explains this line.
check("a paired PayPal line with a card company name", "EUR",
  [...homeRows(), ...debitPurchase("EUR", "2025-10", "VISA")], [30, 500], [30, 490]);

for (const [home, type] of [
  ["GBP", "Card payment"], ["EUR", "VISA Debitkartenumsatz"], ["EUR", "Debit Mastercard"],
  ["EUR", "Kartenzahlung Debitkarte"], ["EUR", "VISA Debit"], ["GBP", "Mastercard debit card"],
] as const) {
  const extra = line("top-up", "2025-10-20", -50, home, home === "GBP" ? type : "Northbank top-up");
  const rows = [...homeRows(home), { ...extra, counterparty: "Northbank top-up", raw: { Type: type } }];
  check("top-up excluded by hand, by " + type, home, rows, [10, 500], undefined, { manual: { "top-up": own } });
  // The words matter only when the app sorted it, and debit card words are no bill then.
  const sorted = ledger(rows, home, { manual: { "top-up": own } });
  sorted.transactions.find((p) => p.id === "top-up")!.categorySource = "starter";
  test("top-up excluded by the app, by " + type, () => assert.equal(board(sorted, "bank").total.expense, 500));
}

for (const [description, type, currency] of [
  ["AMERICAN EXPRESS", "Direct Debit", "GBP"], ["Barclaycard payment", "", "GBP"],
  ["CREDIT CARD PAYMENT", "", "GBP"], ["PAYPAL CREDIT CARD PAYMENT", "", "GBP"],
  ["CREDIT CARD PAYMENT", "", "USD"],
] as const) {
  const rows = homeRows("GBP");
  Object.assign(rows[2], { description, raw: { Type: type }, currency });
  const next = line("next", later(nov, 7), -450, "GBP", "Barclaycard payment");
  check("excluded bill blocks a neighbour: " + description + " " + currency, "GBP", [...rows, next], [10, 450], undefined, moved);
}

check("a bill paid with a debit card is reduced like any other", "GBP", [
  ...homeRows("GBP"), { ...line("first", "2025-10-28", -50, "GBP", "AMERICAN EXPRESS"), raw: { Type: "Debit card" } },
], [60, 500], [50, 500]);

// A bill whose words run over two fields, with an empty one between them.
test("empty fields don't separate the words of a bill", () => {
  const rows = homeRows();
  Object.assign(rows[2], { counterparty: "Ausgleich", description: "", bookingText: "Kreditkarte" });
  assert.equal(board(ledger(rows, "EUR"), "bank").total.expense, 500);
});

// Many banks write "Debit" or "ACH_DEBIT" for all money going out. That says nothing about a debit card.
for (const home of ["GBP", "USD"] as const) for (const type of ["Debit", "DEBIT", "ACH_DEBIT", "Direct Debit", ""]) {
  const rows = homeRows(home);
  Object.assign(rows[2], { description: "AMERICAN EXPRESS PAYMENT", raw: { Type: type } });
  check(home + " bill with the type " + JSON.stringify(type), home, rows, [10, 500], [10, 490]);
  const next = line("next", later(nov, 7), -450, home, "Barclaycard payment");
  check(home + " excluded bill with the type " + JSON.stringify(type) + " blocks a neighbour", home, [...rows, next],
    [10, 450], undefined, moved);
}

// A bill can be paid with a debit card too. Out of the totals, it still stops the deduction.
for (const type of ["Debit card", "VISA Debit", "DEBIT_CARD"]) {
  const rows = homeRows("GBP");
  Object.assign(rows[2], { description: "AMERICAN EXPRESS PAYMENT", raw: { Type: type } });
  check("bill paid by " + type, "GBP", rows, [10, 500], [10, 490]);
  check("excluded bill paid by " + type + " blocks a neighbour", "GBP",
    [...rows, line("next", later(nov, 7), -450, "GBP", "Barclaycard payment")], [10, 450], undefined, moved);
}

test("the starter list and an IBAN pair can explain transfers without card or savings words", () => {
  const rows = homeRows("EUR", [purchase(), other(), { item: "Move", way: "iban", day: later(oct, 8), cents: -5000 }]);
  rows.find((r) => r.id === "Move/bank")!.description = "UEBERWEISUNG ROBIN QUARZ";
  const input = ledger([...rows, line("investment", nov, -150, "EUR", "Sparplan")], "EUR");
  const byId = (id: string) => input.transactions.find((r) => r.id === id)!;
  assert.equal(byId("Move/bank").categorySource, "structural");
  assert.equal(byId("investment").categorySource, "starter");
  assert.equal(byId("investment").category, CASE_CATEGORIES.find((c) => c.id === "savings-investing")!.name);
  assert.equal(board(input, "bank").total.expense, 500);
});

test("hand-sorted groceries still count beside the smaller bill", () => {
  const input = ledger([...homeRows(), line("market", nov, -50, "EUR", "UEBERWEISUNG ROBIN QUARZ")], "EUR",
    { manual: { market: CASE_CATEGORIES.find((c) => c.id === "groceries")!.name } });
  assert.equal(board(input, "bank").total.expense, 550);
});

function withoutCash(input: DashboardSourceInput, omitNulls: boolean): DashboardSourceInput {
  const data = { ...input, categories: input.categories.filter((c) => c.id !== "cash") };
  return omitNulls ? JSON.parse(JSON.stringify(data, (_, value) => value === null ? undefined : value)) : data;
}

for (const state of ["omitted", "null", "sorted"]) test("no cash category, bill category " + state, () => {
  const data = ledger(homeRows(), "EUR", { manual: { "Bill/bank": state === "sorted" ? shopping : null } });
  const input = withoutCash(data, state !== "null");
  const bill = input.transactions.find((r) => r.id === "Bill/bank")!;
  assert.equal(Object.hasOwn(bill, "category"), state !== "omitted");
  const answered = board(input, "bank");
  assert.equal(answered.total.expense, 500);
  assert.equal(answered.transactions.find((r) => r.id === bill.id)!.counted, -490);
  assert.equal(board(input).paypalCard?.[0].cents, 1000);
});

test("180 households with missing fields and no cash category", () => {
  for (let i = 0; i < 180; i++) {
    const home = (["EUR", "USD", "GBP"] as const)[i % 3];
    const { rows, events } = makeHousehold(19511 + i, 1 + i % 4, 1 + i % 2, home);
    const input = withoutCash(ledger(rows, home), true);
    const receipts = truth(events).reduce((sum, e) => sum - e.cents, 0);
    assert.equal(Math.round(board(input, "bank").total.expense * 100), receipts, "seed " + (19511 + i));
  }
});
