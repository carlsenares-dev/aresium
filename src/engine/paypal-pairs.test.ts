// A payment through PayPal that stands in the bank's file and in PayPal's: which rows are a pair, and what counts. Every
// case is a small ledger with its sums worked out by hand: income/spending in euros unless a case says otherwise.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { buildDashboard, buildDashboardSource, buildLedgerDashboard, emptyLedgerSettings, OWN_TRANSFERS, sortPayments, validatePaybackLinks,
  type DashboardSourceInput, type SourceReceipt, type TransferPayment } from "./index.js";
import { matchUp, pairPaypal } from "./paypal-pairs.js";
import type { ImportSpan } from "./phone-ledger.js";
import { CASE_CATEGORIES, paypalInput, type CaseRow } from "./testing/currency-cases.js";

type Extra = Partial<Omit<TransferPayment, "currency" | "date" | "amount" | "description">>
  & { currency?: string; date?: string; amount?: number; description?: string } & { status?: string; category?: string | null; tags?: string[] };
type Payment = CaseRow & { category?: string | null; tags?: string[] };
const nameOf = (id: string) => CASE_CATEGORIES.find((c) => c.id === id)!.name;
const OWN = nameOf(OWN_TRANSFERS);

// --- Rows. Days are of March 2027 unless a full date is given. ---
const dateOf = (day: number | string) => typeof day === "string" ? day : new Date(Date.UTC(2027, 2, day)).toISOString().slice(0, 10);
const euros = (id: string, source: "bank" | "paypal", account: string, day: number | string, amount: number, description: string, extra: Extra): Payment =>
  ({ id, externalId: id, source, account, date: dateOf(day), amount, currency: "EUR", counterparty: null, description, ...extra });
/** The bank's debit to PayPal, or the credit from it. */
const bank = (id: string, day: number | string, amount: number, extra: Extra = {}) =>
  euros(id, "bank", "giro", day, amount, "PAYPAL *QUARZLADEN", extra);
const paypal = (id: string, type: string, day: number | string, amount: number, reference: string | undefined, { status = "Completed", ...extra }: Extra) =>
  euros(id, "paypal", "paypal", day, amount, type, { ...extra,
    raw: { Type: type, Status: status, "Transaction ID": id, ...(reference === undefined ? {} : { "Reference Txn ID": reference }) } });
const purchase = (id: string, day: number | string, amount: number, extra: Extra = {}) => paypal(id, "Express Checkout Payment", day, amount, undefined, extra);
const deposit = (id: string, day: number | string, amount: number, reference?: string, extra: Extra = {}) =>
  paypal(id, "Bank Deposit to PP Account", day, amount, reference, extra);
const cardDeposit = (id: string, day: number | string, amount: number, reference?: string) => paypal(id, "General Card Deposit", day, amount, reference, {});
const withdrawal = (id: string, day: number | string, amount: number, extra: Extra = {}) => paypal(id, "General Withdrawal", day, amount, undefined, extra);
const received = (id: string, day: number | string, amount: number, extra: Extra = {}) => paypal(id, "General Payment", day, amount, undefined, extra);
const conversion = (id: string, day: number | string, amount: number, currency: string, reference: string, extra: Extra = {}) =>
  paypal(id, "General Currency Conversion", day, amount, reference, { currency, ...extra });
const other = (id: string, day: number | string, amount: number, description: string, extra: Extra = {}) => euros(id, "bank", "giro", day, amount, description, extra);
/** Sorted by the person into a category that counts. */
const byHand = (category = "shopping", categorySource = "manual"): Extra => ({ category: nameOf(category), categorySource });

// --- The ledger ---
type Days = [first: number | string, last: number | string];
type Options = { off?: string[]; /** PayPal's files, where they aren't one from its first row to its last. */ days?: Days | Days[]; home?: string; receipts?: SourceReceipt[]; subtract?: boolean; today?: string };
function input(rows: readonly Payment[], { off = [], days, home, receipts, subtract, today = "2027-12-31" }: Options = {}): DashboardSourceInput {
  const spans = (["bank", "paypal"] as const).flatMap((source): ImportSpan[] => {
    const own = rows.filter((row) => row.source === source).map((row) => row.date).sort();
    const files = source === "paypal" && days ? (Array.isArray(days[0]) ? days as Days[] : [days as Days]) : [[own[0], own.at(-1)!] as Days];
    return own.length ? files.map(([first, last]) =>
      ({ accountId: source === "bank" ? "giro" : "paypal", source, firstDay: dateOf(first), lastDay: dateOf(last), isIncluded: true })) : [];
  });
  // The person's choices are laid over the engine's, as in the app's store.
  const sorted = paypalInput(rows, today, spans, sortPayments, { excludedPaymentIds: off, accounts: [{ id: "giro" }, { id: "paypal" }] });
  return { ...sorted, homeCurrency: home, receipts, subtractPaybacks: subtract, transactions: sorted.transactions.map((p, i) => {
    const { category, categorySource, tags, paysBack } = rows[i];
    return { ...p, ...(categorySource === undefined ? {} : { category: category ?? null, categorySource }), tags, paysBack };
  }) };
}
function count(rows: readonly Payment[], options: Options = {}) {
  const board = buildDashboard(buildDashboardSource(input(rows, options)));
  assert.equal(board.accounts?.error, undefined, "the accounts add up to the same months");
  // The rows' order makes no difference to the pairs or the sums.
  const backwards = buildDashboard(buildDashboardSource(input([...rows].reverse(), options)));
  assert.deepEqual([backwards.pairs, backwards.total.income, backwards.total.expense], [board.pairs, board.total.income, board.total.expense]);
  return board;
}
type Board = ReturnType<typeof count>;
const totals = (board: Board) => [board.total.income, board.total.expense];
const pairs = (board: Board) => board.pairs!.map((pair) => `${pair.bank}=${pair.purchase ?? pair.withdrawal}${pair.unambiguous ? "" : "?"}`);
const row = (board: Board, id: string) => board.transactions.find((t) => t.id === id)!;
const matched = (board: Board, id: string) => row(board, id).paypalMatched;
/** Sums and pairs in one line. */
const seen = (rows: readonly Payment[], options?: Options) => { const board = count(rows, options); return [...totals(board), ...pairs(board)]; };
/**
 * A known limit: money that counts in both files, though only `paid` was paid (income, spending). The lines have no pair, they
 * are named, and the sum is what the rows add up to anyway: the same as if PayPal had refused every deposit and withdrawal.
 */
function limit(rows: readonly Payment[], { counted, paid, named }: { counted: number[]; paid: number[]; named: string[] }, why?: string, options?: Options) {
  const board = count(rows, options);
  assert.deepEqual(totals(board), counted, why);
  assert.ok(counted.every((sum, i) => sum >= paid[i]), "more than was paid, never less");
  for (const id of named) assert.deepEqual([matched(board, id), board.pairs!.some((pair) => pair.bank === id)], [true, false], `${why}: ${id}`);
  const refused = rows.map((r) => r.source === "paypal" && /Deposit|Withdrawal/.test(r.description) ? { ...r, raw: { ...r.raw as object, Status: "Denied" } } : r);
  assert.deepEqual(totals(count(refused, options)), counted, why);
}

const BUY = [purchase("buy", 1, -10), deposit("in", 1, 10, "buy")];

// ---- What makes a pair ----

test("the purchase counts and the bank's debit doesn't, whoever sorted the debit", () => {
  for (const source of ["manual", "single", "receipt"]) {
    const board = count([...BUY, bank("line", 3, -10, byHand("clothes", source))]);
    assert.deepEqual([totals(board), pairs(board)], [[0, 10], ["line=buy"]], source);
    assert.deepEqual([row(board, "line").categoryName, row(board, "line").categoriesIn, row(board, "line").paypalTopUp, matched(board, "line")], [OWN, [], true, true]);
    assert.deepEqual(board.categoryChangedPaymentIds, ["line"]);
  }
  // Without a decision the line is an own transfer already.
  const sorted = count([...BUY, bank("line", 3, -10)]);
  assert.deepEqual([totals(sorted), pairs(sorted), sorted.categoryChangedPaymentIds], [[0, 10], ["line=buy"], []]);
  // A line the person keeps in Savings & investing is the purchase's money all the same.
  const savings = count([...BUY, bank("line", 3, -10, byHand("savings-investing"))]);
  assert.deepEqual([totals(savings), row(savings, "line").categoryName], [[0, 10], OWN]);
});

test("the bank books the deposit on its day or up to ten days later", () => {
  for (const [day, expected] of [[-1, 20], [0, 20], [1, 10], [4, 10], [5, 10], [11, 10], [12, 20]]) {
    assert.deepEqual(totals(count([...BUY, bank("line", day, -10, byHand())])), [0, expected], `day ${day}`);
  }
});

test("a debit after PayPal's last day is a pair too, sorted or not, and counts again without PayPal's file", () => {
  for (const extra of [{}, byHand(), byHand("gifts", "learned")]) {
    const rows = [...BUY, bank("line", 9, -10, extra)], board = count(rows);
    assert.deepEqual([totals(board), pairs(board), matched(board, "line"), row(board, "line").paypalTopUp], [[0, 10], ["line=buy"], true, true]);
    const off = count(rows, { off: ["buy", "in"], days: [40, 41] });
    assert.deepEqual([totals(off), pairs(off), row(off, "line").categoryName], [[0, 10], [], extra.category ?? "Uncategorised"]);
  }
});

test("without a deposit there is no pair: equal amounts are no proof", () => {
  // Paid from the balance; somebody else pays with this account as well.
  const board = count([purchase("buy", 1, -10), bank("line", 6, -10, byHand())], { days: [1, 6] });
  assert.deepEqual([totals(board), pairs(board), matched(board, "line")], [[0, 20], [], true]);
  // A month later nothing speaks for it but the days of a later file.
  const later = count([purchase("buy", "2027-10-01", -10), bank("line", "2027-11-02", -10, byHand()), received("small", "2027-11-03", 1)]);
  assert.deepEqual([totals(later), pairs(later)], [[1, 20], []]);
});

test("a deposit names its purchase, or stands for an equal one on its account and day", () => {
  const line = bank("line", 3, -6, byHand());
  assert.deepEqual(seen([purchase("buy", 1, -10), deposit("in", 1, 6, "buy"), line]), [0, 10, "line=buy"], "4 from the balance");
  assert.deepEqual(seen([purchase("buy", 1, -10), deposit("in", 1, 6), line]), [0, 16], "no reference and no equal purchase");
  assert.deepEqual(seen([purchase("buy", 1, -6), deposit("in", 1, 6), line]), [0, 6, "line=buy"]);
  assert.deepEqual(seen([purchase("buy", 2, -6), deposit("in", 1, 6), line]), [0, 12], "another day");
  assert.deepEqual(seen([purchase("buy", 1, -6, { account: "second" }), deposit("in", 1, 6), line]), [0, 12], "another account");
  assert.deepEqual(seen([purchase("buy", 1, -6), deposit("in", 1, 6, "elsewhere"), line]), [0, 12], "a reference to a row that isn't there");
  // Two equal purchases on one day and one deposit: one of them, nobody knows which.
  assert.deepEqual(seen([purchase("buy", 1, -6), purchase("again", 1, -6), deposit("in", 1, 6), line]), [0, 12, "line=again?"]);
  // A reference comes first: the other deposit is left with the other purchase.
  assert.deepEqual(seen([purchase("a", 1, -6), purchase("b", 1, -6), deposit("in", 1, 6), deposit("to-a", 1, 6, "a"), line, bank("next", 4, -6, byHand())]),
    [0, 12, "line=b?", "next=a?"]);
});

test("a deposit alone is no purchase: money moved to PayPal counts as the person sorted it", () => {
  const board = count([deposit("in", 1, 10), bank("line", 2, -10, byHand())]);
  assert.deepEqual([totals(board), pairs(board), matched(board, "line")], [[0, 10], [], false]);
  const unsorted = count([deposit("in", 1, 10), bank("line", 2, -10)]);
  assert.deepEqual([totals(unsorted), matched(unsorted, "line"), row(unsorted, "line").paypalTopUp], [[0, 0], false, true]);
});

test("a failed deposit pays for nothing, a pending one is a pair when the bank booked it", () => {
  const line = bank("line", 3, -10, byHand());
  const with_ = (status: string, bought = "Completed") => seen([purchase("buy", 1, -10, { status: bought }), deposit("in", 1, 10, "buy", { status }), line]);
  for (const status of ["Denied", "Failed", "Canceled", "Cancelled", "Reversed", "Removed", "Quarz", "Abgelehnt", "Storniert", "Rückgängig gemacht", "Entfernt"]) assert.deepEqual(with_(status), [0, 20], status);
  const paid = ["Completed", "Abgeschlossen", "", "Pending", " pending ", "Ausstehend", "Offen", "Wird bearbeitet", "In Bearbeitung"];
  for (const status of paid) assert.deepEqual(with_(status), [0, 10, "line=buy"], status);
  // The purchase counts whatever its own status is, so the bank's debit for it doesn't.
  for (const status of ["Pending", "Wird bearbeitet", "Refunded", "Partially Refunded", "Teilweise zurückgezahlt"]) for (const own of paid) {
    assert.deepEqual(with_(own, status), [0, 10, "line=buy"], `${status}, deposit ${own}`);
  }
  // The deposit that failed doesn't keep the second one from its purchase.
  assert.deepEqual(seen([purchase("buy", 1, -10), deposit("failed", 1, 10, "buy", { status: "Denied" }), deposit("in", 1, 10), line]), [0, 10, "line=buy"]);
});

test("a withdrawal that PayPal's file never finishes is a pair when the bank booked it", () => {
  const rows = (status: string, extra: Extra) => [received("sold", 1, 20, byHand("other-income")), withdrawal("out", 2, -20, { status }), bank("line", 4, 20, extra)];
  for (const [statuses, found, named] of [
    [["Completed", "", "Pending", "Ausstehend", "Wird bearbeitet", "In Bearbeitung"], ["line=out"], true], [["Denied", "Entfernt", "Removed", "Storniert", "Quarz"], [], undefined],
  ] as const) for (const status of statuses) {
    assert.deepEqual(seen(rows(status, {})), [20, 0, ...found], status);
    const income = count(rows(status, byHand("other-income")));
    assert.deepEqual([totals(income), pairs(income), matched(income, "line")], [[40, 0], [], named], status);
  }
});

test("a deposit from a card is never the account's own direct debit", () => {
  const card = [purchase("buy", 1, -10), cardDeposit("in", 1, 10, "buy")];
  for (const text of ["PAYPAL INST XFER QUARZLADEN WEB ID: PAYPALSI77", "PAYPALINST XFER", "PAYPAL DES:INST XFER ID:QUARZLADEN", "ORIG CO NAME:PAYPAL CO ENTRY DESCR:INST XFER",
    "PayPal Europe S.a.r.l. et Cie S.C.A", "PayPal (Europe) S.a.r.l. et Cie, S.C.A."]) {
    const line = bank("line", 3, -10, { ...byHand(), description: text });
    assert.deepEqual(seen([...card, line]), [0, 20], text);
    assert.deepEqual(seen([...BUY, line]), [0, 10, "line=buy"], text);
    // The card's own line, from another file, is the one.
    assert.deepEqual(seen([...card, line, bank("card", 4, -10, { ...byHand(), account: "card" })]), [0, 20, "card=buy"], text);
  }
  assert.deepEqual(seen([...card, bank("line", 3, -10, byHand())]), [0, 10, "line=buy"]);
});

test("a bank's type cell says direct debit where the text doesn't, but a card's own line stays a card's", () => {
  const card = [purchase("buy", 1, -10), cardDeposit("in", 1, 10, "buy")];
  const line = (text: Partial<Payment>) => bank("line", 3, -10, { ...byHand(), ...text } as Extra);
  const uk = { description: "PAYPAL PAYMENT" }, german = { counterparty: "PayPal", description: "Einkauf 1001" };
  const direct: [string, Partial<Payment>][] = [
    // The UK's text ends in the type, or the type stands in a column of its own, which only the row's cells keep.
    ["Barclays", { description: "PAYPAL PAYMENT 4QUARZFICT0001 DDR", raw: { Subcategory: "Direct Debit", Memo: "PAYPAL PAYMENT        \t4QUARZFICT0001 DDR" } }],
    ["its text alone", { description: "PAYPAL PAYMENT 4QUARZFICT0001 DDR" }],
    ["Lloyds", { ...uk, raw: { "Transaction Type": "DD", "Transaction Description": "PAYPAL PAYMENT" } }],
    ["a file with month names", { ...uk, raw: { "Transaction type": "Direct debit", Description: "PAYPAL PAYMENT" } }],
    ["NatWest", { ...uk, raw: { Type: "D/D" } }],
    ["Monzo", { counterparty: "PayPal", description: "PAYPAL PAYMENT", raw: { Type: "Direct Debit", Name: "PayPal" } }],
    ["an electronic cheque", { description: "PAYPAL DES:ECHECK ID:QUARZLADEN INDN:SAM EXAMPLE WEB" }],
    ["the same at another bank", { description: "PAYPAL QUARZLADEN ECHECK WEB ID: PAYPALEC88" }],
    ["N26", { ...german, raw: { Type: "Direct Debit" } }],
    ["Deutsche Bank", { ...german, raw: { Umsatzart: "SEPA-Lastschrift von" } }],
    ["its English file", { ...german, raw: { "Transaction Type": "SEPA-Direct Debit" } }],
    ["Volksbank", { ...german, raw: { Buchungstext: "Basislastschrift" } }],
    ["Sparkasse", { ...german, raw: { Buchungstext: "FOLGELASTSCHRIFT" } }],
    ["Consorsbank", { ...german, raw: { Buchungstext: "Lastschrift (Einzugsermächtigung)" } }],
    ["comdirect", { ...german, raw: { Vorgang: "Lastschrift / Belastung" } }],
    ["the type as the booking text", { ...german, bookingText: "SEPA-Lastschrift" }],
    ["MT940", { ...german, raw: { ":61:": "2703030303DR10,00NDDTNONREF", ":86:": "105?00FOLGELASTSCHRIFT?100931?20SVWZ+Einkauf 1001?32PayPal" } }],
    ["CAMT", { ...german, raw: { AddtlNtryInf: "SEPA-Lastschrift", BkTxCd: { Domn: { Cd: "PMNT", Fmly: { Cd: "RDDT", SubFmlyCd: "ESDD" } } } } }],
  ];
  for (const [name, text] of direct) {
    assert.deepEqual(seen([...card, line(text)]), [0, 20], name);
    assert.deepEqual(seen([...BUY, line(text)]), [0, 10, "line=buy"], `${name}, a deposit from the bank`);
  }
  const cards: [string, Partial<Payment>][] = [
    ["a debit card under Lastschrift", { description: "PAYPAL *QUARZLADEN", raw: { Buchungstext: "Lastschrift" } }],
    ["with PayPal as the payee", { counterparty: "PayPal", description: "PAYPAL *QUARZLADEN 35300000001", raw: { Umsatzart: "SEPA-Lastschrift" } }],
    ["the type before the text", { description: "Lastschrift PAYPAL *QUARZLADEN", raw: { Buchungstext: "Lastschrift PAYPAL *QUARZLADEN" } }],
    ["Monzo's card", { counterparty: "PayPal", description: "PAYPAL *QUARZLADEN   35300000001   GBR", raw: { Type: "Card payment" } }],
    ["a shop named like the type", { description: "PAYPAL *ECHECKLADEN", raw: { Type: "DEBIT_CARD" } }],
    ["no type at all", uk],
    ["a card payment", { ...uk, raw: { "Transaction Type": "DEB" } }],
  ];
  for (const [name, text] of cards) assert.deepEqual(seen([...card, line(text)]), [0, 10, "line=buy"], name);
});

test("known limit: a note that reads like a direct debit keeps a card's line from its deposit, and the line is named", () => {
  const card = [purchase("buy", 1, -9.99), cardDeposit("in", 1, 9.99, "buy")];
  const line = (note: string) => bank("line", 3, -9.99, { ...byHand(), counterparty: "PayPal", description: "PAYPAL PAYMENT 35300000001 GBR", raw: { Type: "Card payment", Name: "PayPal", Notes: note } });
  assert.deepEqual(seen([...card, line("")]), [0, 9.99, "line=buy"]);
  for (const note of ["DD", "Lastschrift storniert", "Direct debit next time"]) limit([...card, line(note)], { counted: [0, 19.98], paid: [0, 9.99], named: ["line"] }, note);
});

test("a direct debit in a bank's own file is no payment with a card", async () => {
  // Barclays' made-up file has a direct debit of 4.49 to PayPal on 8 October. The purchase was paid with a card.
  const file = JSON.parse(await readFile(new URL("./fixtures/uk-us/barclays-uk.csv.read.json", import.meta.url), "utf8"));
  const found: { bookingDate: string; amount: string; description: string; raw: unknown }[] = [];
  (function walk(value: unknown): void {
    if (!value || typeof value !== "object") return;
    if ("raw" in value && "bookingDate" in value) found.push(value as typeof found[number]); else Object.values(value).forEach(walk);
  })(file);
  const booked = found.find((t) => t.bookingDate.startsWith("2026-10-08") && t.amount === "-4.49")!;
  const line = bank("line", "2026-10-08", -4.49, { currency: "GBP", ...byHand(), description: booked.description, raw: booked.raw });
  const rows = [purchase("buy", "2026-10-08", -4.49, { currency: "GBP" }), { ...cardDeposit("in", "2026-10-08", 4.49, "buy"), currency: "GBP" }, line];
  assert.deepEqual(seen(rows, { home: "GBP" }), [0, 8.98]);
});

test("PayPal's German card deposit is no income, and makes a pair", () => {
  const raw = (type: string, id: string, more: Record<string, string> = {}) => ({ raw: { Typ: type, Status: "Abgeschlossen", Transaktionscode: id, ...more } });
  const german = [
    { ...purchase("buy", 1, -10), ...raw("PayPal Express-Zahlung", "buy") },
    { ...received("in", 1, 10), description: "Quarzladen", counterparty: "Quarzladen", ...raw("Allgemeine Gutschrift auf Kreditkarte", "in", { "Zugehöriger Transaktionscode": "buy" }) },
  ];
  assert.deepEqual(seen(german), [0, 10]);
  assert.deepEqual(seen([...german, bank("line", 3, -10, byHand())]), [0, 10, "line=buy"]);
  // The words in another cell or in the text are ordinary words.
  const note = { ...received("in", 1, 10), description: "Allgemeine Gutschrift auf Kreditkarte", ...raw("Allgemeine Zahlung", "in", { Betreff: "Allgemeine Gutschrift auf Kreditkarte" }) };
  assert.deepEqual(seen([german[0], note]), [10, 10]);
});

// ---- Which one, when several fit ----

test("every deposit, purchase and debit is used once", () => {
  const second = bank("second", 4, -10, byHand());
  assert.deepEqual(seen([...BUY, bank("first", 2, -10, byHand()), second]), [0, 20, "first=buy?"], "the earlier day");
  assert.deepEqual(seen([...BUY, bank("b", 2, -10, byHand()), bank("a", 2, -10, byHand())]), [0, 20, "a=buy?"], "then the id");
  // The unsorted one goes first. The other way round it would count nowhere, and the person's own payment neither.
  const board = count([...BUY, bank("theirs", 2, -10, byHand()), bank("mine", 3, -10)], { days: [1, 5] });
  assert.deepEqual([totals(board), pairs(board), matched(board, "theirs")], [[0, 20], ["mine=buy?"], false]);
  // Two purchases that the bank books the other way round.
  const two = count([...BUY, purchase("buy2", 2, -10), deposit("in2", 2, 10, "buy2"), bank("late", 5, -10, byHand("gifts")), bank("early", 3, -10, byHand("clothes"))]);
  assert.deepEqual([totals(two), pairs(two)], [[0, 20], ["early=buy?", "late=buy2?"]]);
});

test("where lines compete, the one that counts nowhere without a pair goes first", () => {
  for (const hidden of [OWN_TRANSFERS, "savings-investing"]) for (const day of [2, 3]) for (const [theirs, mine] of [["a", "b"], ["b", "a"]]) {
    // The purchase's own debit is out of the totals by hand. The other one is somebody else's.
    assert.deepEqual(seen([...BUY, bank(theirs, 2, -10, byHand()), bank(mine, day, -10, byHand(hidden))]), [0, 20, `${mine}=buy?`], `${hidden}, day ${day}, ${mine}`);
    const sold = [received("sold", 1, 20, byHand("other-income")), withdrawal("out", 1, -20)];
    const board = count([...sold, bank(theirs, 2, 20, byHand("other-income")), bank(mine, day, 20, byHand(hidden))]);
    assert.deepEqual([totals(board), pairs(board), matched(board, theirs)], [[40, 0], [`${mine}=out?`], undefined], `money in, ${hidden}, day ${day}, ${mine}`);
  }
  // Nobody sorted either debit. The one between PayPal's two files counts by itself, the one on a covered day doesn't.
  const files: Days[] = [[1, 9], [20, 25]], rows = [purchase("buy", 9, -10), deposit("in", 9, 10, "buy"), bank("between", 14, -10), bank("covered", 18, -10)];
  assert.deepEqual(seen(rows, { days: files }), [0, 20, "covered=buy?"]);
});

test("known limit: a debit that nobody sorted on PayPal's days counts nowhere without a pair, and the dashboard says that nothing matches it", () => {
  // Two people paid 10 each. With PayPal's file such a line is left out whether it has a purchase or not.
  const board = count([...BUY, bank("mine", 2, -10), bank("theirs", 3, -10)], { days: [1, 5] });
  assert.deepEqual([totals(board), pairs(board)], [[0, 10], ["mine=buy?"]]);
  assert.deepEqual([matched(board, "theirs"), row(board, "theirs").paypalTopUp], [false, true]);
  // Among the lines that count nowhere it makes no difference which one is in the pair.
  assert.deepEqual(seen([...BUY, bank("a", 2, -10, byHand("savings-investing")), bank("b", 2, -10)]), [0, 10, "a=buy?"]);
});

test("300 seeded households: of the lines of one amount, those without a purchase of their own count, and every credit that is income", () => {
  const random = randomFrom(20270311);
  const states: Extra[] = [{}, byHand("gifts", "learned"), byHand(), byHand("clothes", "single"), byHand("gifts", "receipt"), byHand("savings-investing"), byHand(OWN_TRANSFERS)];
  let short = 0;
  for (let round = 0; round < 300; round++) for (const sign of [-1, 1]) {
    const last = 6 + random(20), days = Array.from({ length: 1 + random(4) }, () => 1 + random(12));
    const lines = Array.from({ length: 1 + random(6) }, () => ({ day: 1 + random(26), extra: states[random(states.length)] }));
    const rows = [
      ...(sign > 0 ? [received("sold", 1, 10 * days.length, byHand("other-income"))] : []),
      ...days.flatMap((day, i) => sign < 0 ? [purchase(`p${i}`, day, -10), deposit(`d${i}`, day, 10, `p${i}`)] : [withdrawal(`w${i}`, day, -10)]),
      ...lines.map(({ day, extra }, i) => bank(`b${i}`, day, 10 * sign, extra)),
    ];
    const fits = (list: typeof lines) => most(list.map((line) => days.flatMap((day, i) => line.day >= day && line.day <= day + 10 ? [i] : [])));
    // Without a pair a line counts nowhere when its category is outside the totals, or when nobody sorted it on a covered day.
    const idle = lines.filter(({ day, extra }) => extra.category === OWN || extra.category === nameOf("savings-investing")
      || (day <= last + 3 && !["manual", "single", "receipt"].includes(extra.categorySource ?? "")));
    // Those take what they can. The other debits step back only for what is left: with n lines, m purchases and no more than m
    // idle lines that all fit, exactly n - m count. Every other credit keeps counting, and is named instead.
    const others = fits(lines) - fits(idle), counting = lines.length - idle.length - (sign < 0 ? others : 0);
    const board = count(rows, { days: [1, last] }), other = 10 * days.length;
    assert.deepEqual([board.total.income, board.total.expense, board.pairs!.length], sign < 0 ? [0, other + 10 * counting, fits(lines)] : [other + 10 * counting, 0, fits(idle)],
      `round ${round}, ${sign}: ${JSON.stringify({ last, days, lines })}`);
    if (sign > 0) assert.equal(board.transactions.filter((t) => t.paypalMatched !== undefined).length, others, `round ${round}, named`);
    if (idle.length && counting) short++;
  }
  assert.ok(short > 100);
});

test("a debit makes room for one that fits a single purchase only", () => {
  // The unsorted line of the 11th takes the first purchase, until the line of the 4th needs it.
  const rows = [...BUY, purchase("buy2", 5, -10), deposit("in2", 5, 10, "buy2"), bank("late", 11, -10), bank("early", 4, -10, byHand())];
  assert.deepEqual(seen(rows), [0, 20, "early=buy?", "late=buy2?"]);
});

test("a debit before the deposit stays without a match, and the dashboard says so", () => {
  // Three rows of one amount: the sorted debit is the purchase's. The unsorted one of February is on a covered day.
  const board = count([...BUY, bank("before", -1, -10), bank("line", 3, -10, byHand())], { days: [1, 5] });
  assert.deepEqual([totals(board), pairs(board)], [[0, 10], ["line=buy"]]);
  assert.deepEqual([matched(board, "before"), row(board, "before").paypalTopUp], [false, true]);
});

test("one purchase answers for one debit only, also when part of it came from the balance", () => {
  const rows = (...deposits: Payment[]) => [purchase("buy", 1, -10), ...deposits, bank("share", 2, -6, byHand()), bank("theirs", 3, -10, byHand())];
  const full = count(rows(deposit("in", 1, 6, "buy")));
  assert.deepEqual([totals(full), pairs(full), matched(full, "theirs")], [[0, 20], ["share=buy"], false]);
  const bare = count(rows());
  assert.deepEqual([totals(bare), pairs(bare), matched(bare, "share"), matched(bare, "theirs")], [[0, 26], [], false, true]);
});

test("a collection that came back and was repeated counts beside its purchase, and the money back doesn't", () => {
  const board = count([...BUY, bank("first", 2, -10), bank("back", 3, 10), bank("again", 4, -10, byHand())], { days: [1, 6] });
  assert.deepEqual([totals(board), pairs(board), matched(board, "again")], [[0, 20], ["first=buy?"], false], "and nothing names it");
});

test("of two equal monthly payments the one booked sixteen days later still counts besides its purchase", () => {
  const rows = [purchase("oct", "2027-10-01", -10), deposit("in-oct", "2027-10-01", 10, "oct"), purchase("nov", "2027-11-01", -10), deposit("in-nov", "2027-11-01", 10, "nov"),
    bank("one", "2027-11-02", -10, byHand()), bank("two", "2027-11-17", -10, byHand())];
  const board = count(rows, { days: ["2027-10-01", "2027-11-17"] });
  // The first purchase, 47 days before, is too far for the looser answer as well.
  assert.deepEqual([totals(board), pairs(board), matched(board, "two")], [[0, 30], ["one=nov"], false]);
});

test("equal monthly payments booked weeks later get no pair, only the looser answer", () => {
  const rows = [purchase("oct", "2027-10-01", -10), deposit("in-oct", "2027-10-01", 10, "oct"), purchase("nov", "2027-11-01", -10), deposit("in-nov", "2027-11-01", 10, "nov"),
    bank("one", "2027-11-14", -10, byHand()), bank("two", "2027-11-17", -10, byHand())];
  const board = count(rows, { days: ["2027-10-01", "2027-11-17"] });
  assert.deepEqual([totals(board), pairs(board), matched(board, "one"), matched(board, "two")], [[0, 40], [], true, false]);
  const nearer = count(rows.map((r) => r.id === "two" ? { ...r, date: "2027-11-15" } : r), { days: ["2027-10-01", "2027-11-17"] });
  assert.deepEqual([matched(nearer, "one"), matched(nearer, "two")], [true, true], "45 days after the first");
});

function randomFrom(seed: number) {
  let n = seed;
  return (limit: number) => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return Math.floor(n / 2 ** 32 * limit); };
}
/** The most lines that can have a counterpart, by trying everything. */
function most(debits: number[][], used = new Set<number>(), from = 0): number {
  if (from === debits.length) return 0;
  let best = most(debits, used, from + 1);
  for (const one of debits[from]) if (!used.has(one)) best = Math.max(best, 1 + most(debits, new Set([...used, one]), from + 1));
  return best;
}

test("500 seeded ledgers have as many pairs as possible, unsorted debits first, in any order of the rows", () => {
  const random = randomFrom(20270301);
  const some = <T>(length: number, make: (i: number) => T) => Array.from({ length }, (_, i) => make(i));
  let several = 0;
  for (let round = 0; round < 500; round++) {
    const days = some(1 + random(5), () => 1 + random(25)), lines = some(1 + random(6), () => ({ day: 1 + random(35), hand: random(2) === 1 }));
    const bought = days.flatMap((day, i) => [purchase(`p${i}`, day, -10), deposit(`d${i}`, day, 10, random(3) ? `p${i}` : undefined)]);
    const booked = lines.map(({ day, hand }, i) => bank(`b${i}`, day, -10, hand ? { categorySource: "manual" } : {}));
    const ask = (paypalRows: readonly Payment[], bankRows: readonly Payment[]) => pairPaypal({ paypal: paypalRows, bank: bankRows,
      counted: paypalRows.filter((p) => p.amount < 0), covered: new Set(), idle: () => false, apart: () => false, chosen: () => undefined, home: "EUR" }).pairs;
    const found = ask(bought, booked);
    const fits = (list: typeof lines) => list.map((line) => days.flatMap((day, i) => line.day >= day && line.day <= day + 10 ? [i] : []));
    assert.equal(found.length, most(fits(lines)), `round ${round}`);
    assert.equal(found.filter((pair) => !lines[Number(pair.bank.slice(1))].hand).length, most(fits(lines.filter((line) => !line.hand))), `round ${round}, unsorted`);
    assert.equal(new Set(found.map((pair) => pair.purchase)).size, found.length);
    for (const pair of found) assert.ok(fits([lines[Number(pair.bank.slice(1))]])[0].includes(Number(pair.purchase!.slice(1))));
    assert.deepEqual(ask([...bought].reverse(), [...booked].sort(() => random(3) - 1)), found);
    if (found.length > 1) several++;
  }
  assert.ok(several > 200);
});

test("a long run of equal payments is no problem", () => {
  // Every debit fits eleven deposits, and the last one, before all the others, makes each of them move by a day.
  const count = 1500, start = Date.UTC(2020, 0, 1), day = (i: number) => new Date(start + i * 864e5).toISOString().slice(0, 10);
  const paypalRows = Array.from({ length: count + 1 }, (_, i) => [purchase(`p${i}`, day(i), -1), deposit(`d${i}`, day(i), 1, `p${i}`)]).flat();
  const bankRows = [...Array.from({ length: count }, (_, i) => bank(`b${i}`, day(i + 1), -1)), bank("last", day(0), -1, { categorySource: "manual" })];
  const { pairs: found } = pairPaypal({ paypal: paypalRows, bank: bankRows, counted: paypalRows.filter((p) => p.amount < 0), covered: new Set(), idle: () => false, apart: () => false, chosen: () => undefined, home: "EUR" });
  assert.equal(found.length, count + 1);
});

test("a search that finds nothing is made once, however many equal payments there are", () => {
  // Every one of the 400 debits fits every one of the 300 deposits, so a hundred searches find nothing.
  const deposits = Array.from({ length: 300 }, (_, i) => ({ i })), entries = Array.from({ length: 400 }, (_, i) => ({ i }));
  let asked = 0;
  const held = matchUp(entries, () => { asked++; return deposits; });
  assert.deepEqual([...held.keys()], entries.slice(0, 300));
  assert.ok(asked <= 301 + 300 + 99, `${asked} lookups`);
});

test("1000 seeded searches find as many places as trying everything, and a later entry takes none from an earlier one", () => {
  const random = randomFrom(20270321);
  for (let round = 0; round < 1000; round++) {
    const deposits = Array.from({ length: 1 + random(5) }, (_, i) => ({ i }));
    const fits = Array.from({ length: 1 + random(6) }, () => deposits.filter(() => random(3) === 0));
    const held = matchUp(fits.map((_, entry) => entry), (entry) => fits[entry]);
    const best = (list: typeof fits) => most(list.map((one) => one.map(({ i }) => i)));
    fits.forEach((_, entry) => assert.equal(held.has(entry), best(fits.slice(0, entry + 1)) > best(fits.slice(0, entry)), `round ${round}`));
    for (const [entry, deposit] of held) assert.ok(fits[entry].includes(deposit));
    assert.equal(new Set(held.values()).size, held.size);
  }
});

// ---- The purchase has to count ----

test("a purchase outside the totals takes no debit with it", () => {
  for (const category of ["savings-investing", OWN_TRANSFERS]) {
    const board = count([purchase("buy", 1, -10, byHand(category)), deposit("in", 1, 10, "buy"), bank("line", 3, -10, byHand("groceries"))]);
    assert.deepEqual([totals(board), pairs(board), matched(board, "line"), row(board, "line").categoryName], [[0, 10], [], false, nameOf("groceries")]);
  }
  // Switched off, or with a day after today, it isn't there either.
  const rows = [...BUY, bank("line", 3, -10, byHand("groceries"))];
  assert.deepEqual(seen(rows, { off: ["buy"] }), [0, 10]);
  assert.deepEqual(seen(rows, { off: ["in"] }), [0, 20], "and without its deposit there is no proof");
  assert.deepEqual(seen([...BUY, bank("line", 3, -10, byHand())], { today: "2027-03-02" }), [0, 10]);
});

test("a conversion that brings money in is no purchase, so the debit counts when its purchase is out of the totals", () => {
  const usd = { currency: "USD" };
  const rows = [purchase("buy", 1, -25, { ...usd, ...byHand(OWN_TRANSFERS) }), conversion("usd", 1, 15, "USD", "buy", byHand("other-income")), conversion("gbp", 1, -12, "GBP", "buy"),
    deposit("in", 1, 10, "buy", usd), bank("line", 3, -10, { ...usd, ...byHand() })];
  assert.deepEqual(seen(rows, { home: "USD" }), [15, 10]);
});

test("a purchase in dollars counts once by its euro row, and the bank's line when the set is incomplete", () => {
  const set = [purchase("buy", 1, -100, { currency: "USD" }), conversion("usd", 1, 100, "USD", "buy"), conversion("eur", 1, -90, "EUR", "buy"), deposit("in", 1, 90, "buy")];
  assert.deepEqual(seen([...set, bank("line", 3, -90, byHand())]), [0, 90, "line=buy"]);
  assert.deepEqual(seen([...set.slice(0, 3), deposit("in", 1, 90), bank("line", 3, -90, byHand())]), [0, 90, "line=buy"], "a deposit without a reference");
  // A row of the conversion that is switched off: PayPal's file has no counted purchase any more.
  assert.deepEqual(seen([...set, bank("line", 3, -90, byHand())], { off: ["usd"] }), [0, 90]);
  const covered = count([...set, bank("line", 3, -90)], { off: ["usd"], days: [1, 5] });
  assert.deepEqual([totals(covered), matched(covered, "line")], [[0, 0], false], "counted nowhere, and named");
  // Counted in dollars nothing here counts, whoever sorted it.
  assert.deepEqual(seen([...set, bank("line", 3, -90, byHand())], { home: "USD" }), [0, 0]);
});

test("a purchase in dollars paid from pounds counts by its pound row, which is the pair's", () => {
  const pounds = { currency: "GBP" };
  const set = [purchase("buy", 1, -120, { currency: "USD" }), conversion("usd", 1, 120, "USD", "buy"), conversion("gbp", 1, -90, "GBP", "buy"), deposit("in", 1, 90, "buy", pounds)];
  const line = bank("line", 3, -90, { ...pounds, ...byHand() });
  assert.deepEqual(seen([...set, line], { home: "GBP" }), [0, 90, "line=gbp"]);
  assert.deepEqual(seen([...set.slice(0, 3), deposit("in", 1, 90, undefined, pounds), line], { home: "GBP" }), [0, 90, "line=gbp"], "a deposit without a reference");
  assert.deepEqual(seen([...set.map((r) => r.id === "gbp" ? { ...r, ...byHand("savings-investing") } : r), line], { home: "GBP" }), [0, 90], "that row is outside the totals");
});

test("a statement writes the type of a conversion row as its description, and the purchase counts once all the same", () => {
  /** The rows as a file with this heading has them; a statement has no status. */
  const under = (heading: string, rows: Payment[]) => rows.map((r): Payment => {
    if (r.source !== "paypal") return r;
    const { Type, Status, ...raw } = r.raw as Record<string, string>;
    return { ...r, raw: { [heading]: Type, ...raw } };
  });
  for (const heading of ["Beschreibung", "Description", "Typ", "Type"]) for (const [currency, home] of [["EUR", "EUR"], ["GBP", "GBP"]] as const) {
    const cost = { currency }, line = bank("line", 3, -90, { ...cost, ...byHand() });
    const set = (reference: string | undefined, paid: string | undefined) => [purchase("buy", 1, -100, { currency: "USD" }), conversion("usd", 1, 100, "USD", reference!), conversion("cost", 1, -90, currency, reference!), deposit("in", 1, 90, paid, cost)];
    const names = (rows: Payment[]) => { const [, spent, ...found] = seen(under(heading, rows), { home }); return [spent, found.length]; };
    assert.deepEqual(names([...set("buy", "buy"), line]), [90, 1], `${heading}, ${home}`);
    assert.deepEqual(names([...set("buy", undefined), line]), [90, 1], `${heading}, ${home}: a deposit without a reference`);
    // The row that carries the cost names no purchase, or one that isn't there: it counts as it is, and is the purchase.
    assert.deepEqual(names([...set(undefined, undefined), line]), [90, 1], `${heading}, ${home}: no references`);
    assert.deepEqual(names([...set("elsewhere", undefined), line]), [90, 1], `${heading}, ${home}: a reference to no row`);
    // Paid by two deposits, on days after PayPal's last one.
    const two = [...set("buy", "buy").slice(0, 3), deposit("one", 1, 50, "buy", cost), deposit("two", 1, 40, "buy", cost)];
    assert.deepEqual(names([...two, bank("a", 8, -50, { ...cost, ...byHand() }), bank("b", 9, -40, { ...cost, ...byHand() })]), [90, 2], `${heading}, ${home}: two deposits`);
  }
});

test("an outgoing refund that a deposit names is the bank's debit, one of an equal amount isn't", () => {
  const refund = paypal("refund", "Payment Refund", 1, -10, undefined, {}), line = bank("line", 3, -10, byHand());
  assert.deepEqual(seen([refund, deposit("in", 1, 10, "refund"), line]), [0, 10, "line=refund"]);
  assert.deepEqual(seen([refund, deposit("in", 1, 10), line]), [0, 20]);
});

test("a purchase paid by several deposits has a pair with each of their debits", () => {
  const buy = [purchase("buy", 1, -10), deposit("in", 1, 6, "buy"), cardDeposit("card", 1, 4, "buy")];
  const split = (six: Extra, four: Extra, options?: Options, day = 2) => count([...buy, bank("six", day, -6, six), bank("four", day + 1, -4, four)], options);
  // Sorted by hand or by a receipt, one of them, or none; on PayPal's days or after them.
  for (const day of [2, 8]) for (const [six, four, clear] of [
    [byHand(), byHand(), true], [byHand(), byHand("shopping", "receipt"), true], [byHand(), {}, true], [{}, byHand(), true], [{}, {}, true],
    [byHand(), byHand("savings-investing"), true], [byHand(), byHand("gifts", "learned"), true], [byHand(), byHand("gifts"), false],
  ] as [Extra, Extra, boolean][]) {
    const board = split(six, four, {}, day), mark = clear ? "" : "?", label = JSON.stringify([day, six, four]);
    assert.deepEqual([totals(board), pairs(board)], [[0, 10], [`six=buy${mark}`, `four=buy${mark}`]], label);
    for (const id of ["six", "four"]) assert.deepEqual([row(board, id).categoryName, row(board, id).paypalTopUp, matched(board, id)], [OWN, true, true], label);
  }
  // Without PayPal's file both debits count, and in Savings the purchase takes neither with it.
  assert.deepEqual(totals(split(byHand(), byHand(), { off: ["buy", "in", "card"], days: [40, 41] })), [0, 10]);
  assert.deepEqual(seen([purchase("buy", 1, -10, byHand("savings-investing")), ...buy.slice(1), bank("six", 2, -6, byHand()), bank("four", 3, -4, byHand())]), [0, 10]);
  // Two equal deposits: the two debits are both the purchase's, a third one is somebody's.
  const halves = [purchase("buy", 1, -10), deposit("one", 1, 5, "buy"), deposit("two", 1, 5, "buy"), bank("a", 2, -5, byHand()), bank("b", 3, -5, byHand())];
  assert.deepEqual(seen(halves), [0, 10, "a=buy", "b=buy"]);
  assert.deepEqual(seen([...halves, bank("c", 3, -5, byHand())]), [0, 15, "a=buy?", "b=buy?"]);
  // The second deposit is too late for either debit, so one of them is somebody else's.
  assert.deepEqual(seen(halves.map((r) => r.id === "two" ? { ...r, date: dateOf(20) } : r)), [0, 15, "a=buy?"]);
});

test("the rest from the balance has no debit", () => {
  const rows = [purchase("buy", 1, -10), deposit("in", 1, 6, "buy"), bank("six", 2, -6, byHand())];
  assert.deepEqual(seen(rows), [0, 10, "six=buy"]);
  assert.deepEqual(seen([...rows, bank("four", 3, -4, byHand())]), [0, 14, "six=buy"]);
});

/** A purchase of this amount on the first day, the deposits that name it, a day apart, and the bank's debits for some of them. */
type Paid = { cost: number; deposits: number[]; debits: number[] };
const paidBy = ({ cost, deposits, debits }: Paid) => [purchase("buy", 1, -cost), ...deposits.map((amount, i) => deposit(`in${i}`, Math.min(1 + i, 9), amount, "buy")),
  ...debits.map((amount, i) => bank(`b${i}`, 10, -amount, byHand()))];
function* ordersOf(list: readonly number[]): Generator<number[]> {
  if (!list.length) yield [];
  for (const one of new Set(list)) for (const rest of ordersOf(list.filter((_, i) => i !== list.indexOf(one)))) yield [one, ...rest];
}

test("each of several deposits proves a debit while together they cost no more than the purchase, in any order", () => {
  for (const [paid, spent, why] of [
    [{ cost: 10, deposits: [6, 4], debits: [6, 4] }, 10, "two parts"],
    [{ cost: 10, deposits: [6, 4], debits: [6] }, 10, "the other part's debit is in no file"],
    [{ cost: 10, deposits: [5, 3], debits: [5, 3] }, 10, "two parts, the rest from the balance"],
    [{ cost: 10, deposits: [5, 3], debits: [5, 3, 5] }, 15, "a third debit is another payment"],
    [{ cost: 78, deposits: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], debits: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }, 78, "twelve parts"],
    [{ cost: 10, deposits: [12], debits: [12] }, 10, "one deposit above the cost: the reference decides, and the rest stays in the balance"],
  ] as [Paid, number, string][]) {
    const orders = paid.deposits.length > 5 ? [paid.deposits, [...paid.deposits].reverse()] : ordersOf(paid.deposits);
    for (const deposits of orders) assert.deepEqual(totals(count(paidBy({ ...paid, deposits }))), [0, spent], `${why}: ${deposits}`);
  }
  // Without a reference a deposit is a whole purchase's or nobody's.
  assert.deepEqual(seen([purchase("buy", 1, -10), deposit("one", 1, 6), deposit("two", 1, 4), bank("six", 2, -6, byHand()), bank("four", 2, -4, byHand())]), [0, 20]);
});

test("known limit: a purchase whose deposits together cost more than it has no pair, and its debits are named", () => {
  // Something was tried again, and nothing in the file says which of them the bank booked. `spent` is what was paid.
  for (const [paid, spent, why] of [
    [{ cost: 10, deposits: [10, 10], debits: [10] }, 10, "the whole payment again"],
    [{ cost: 50, deposits: [20, 20, 30], debits: [20, 30] }, 50, "20 again"],
    [{ cost: 15, deposits: [5, 5, 5, 5], debits: [5, 5, 5] }, 15, "a third of it again"],
    [{ cost: 10, deposits: [10, 6], debits: [6] }, 10, "10 that nobody collected, then 6 and the balance"],
    [{ cost: 10, deposits: [10, 6, 4], debits: [6, 4] }, 10, "10 that nobody collected, then two parts"],
    [{ cost: 10, deposits: [4, 10], debits: [10] }, 10, "4 that nobody collected, then all of it"],
    [{ cost: 10, deposits: [6, 6], debits: [6, 6] }, 10, "12 moved to PayPal, 2 of it stay in the balance"],
    [{ cost: 10, deposits: [12, 12], debits: [12] }, 10, "more than the cost, again"],
  ] as [Paid, number, string][]) for (const deposits of ordersOf(paid.deposits)) {
    const both = paid.debits.reduce((sum, amount) => sum + amount, paid.cost);
    limit(paidBy({ ...paid, deposits }), { counted: [0, both], paid: [0, spent], named: paid.debits.map((_, i) => `b${i}`) }, `${why}: ${deposits}`);
  }
  // Nobody sorted the line: it counts nowhere on a covered day, as without its deposits.
  const again = [purchase("buy", 1, -10), deposit("came-back", 1, 10, "buy", { status: "Ausstehend" }), deposit("in", 4, 10, "buy")];
  const unsorted = count([...again, bank("line", 6, -10)]);
  assert.deepEqual([totals(unsorted), pairs(unsorted), matched(unsorted, "line")], [[0, 10], [], true]);
  // It is named after PayPal's last days too, where a line without any deposit gets no answer.
  const late = [...again, bank("line", 9, -10, byHand()), bank("bakery", 9, -3, byHand())];
  assert.equal(matched(count(late), "bakery"), undefined);
  limit(late, { counted: [0, 23], paid: [0, 13], named: ["line"] });
});

test("known limit: a deposit without a reference beside one that names the purchase proves nothing, and the debit is named", () => {
  const rows = [purchase("buy", 1, -10), deposit("vain", 1, 4, "buy", { status: "Wird bearbeitet" }), deposit("in", 1, 10), bank("line", 3, -10, byHand())];
  limit(rows, { counted: [0, 20], paid: [0, 10], named: ["line"] });
  // After PayPal's last days too.
  limit(rows.map((r) => r.id === "line" ? { ...r, date: dateOf(9) } : r), { counted: [0, 20], paid: [0, 10], named: ["line"] });
});

test("deposits that prove nothing take no debit of another purchase", () => {
  // Six were asked for in vain before the ten, so that purchase has no pair. The debit of six is the other purchase's.
  const six = [purchase("six", 1, -6), deposit("d6", 1, 6, "six"), bank("line6", 4, -6, byHand())];
  const ten = [purchase("ten", 2, -10), deposit("vain", 2, 6, "ten", { status: "Pending" }), deposit("d10", 3, 10, "ten"), bank("line10", 5, -10, byHand())];
  const board = count([...six, ...ten]);
  assert.deepEqual([totals(board), pairs(board), matched(board, "line10")], [[0, 26], ["line6=six"], true]);
});

test("a deposit in another currency proves its own debit and isn't held against the cost at home", () => {
  const set = [purchase("buy", 1, -120, { currency: "USD" }), conversion("usd", 1, 80, "USD", "buy"), conversion("eur", 1, -60, "EUR", "buy")];
  for (const ids of [["a", "z"], ["z", "a"]]) for (const extra of [byHand(), byHand("shopping", "receipt"), {}]) {
    const rows = [...set, deposit(ids[0], 1, 40, "buy", { currency: "USD" }), deposit(ids[1], 1, 60, "buy"), bank("dollars", 3, -40, { currency: "USD", ...byHand() }), bank("euros", 3, -60, extra)];
    const board = count(rows);
    assert.deepEqual([totals(board), pairs(board), matched(board, "euros")], [[0, 60], ["dollars=buy", "euros=buy"], true], JSON.stringify([ids, extra]));
    // The part at home was tried again: then the purchase has no pair at all.
    assert.deepEqual(seen([...rows, deposit("again", 2, 60, "buy")]), [0, extra.categorySource ? 120 : 60]);
  }
});

test("the deposits for a purchase in dollars are held against its cost in euros or pounds", () => {
  for (const currency of ["EUR", "GBP"]) {
    const home = { currency }, line = (id: string, amount: number) => bank(id, 3, amount, { ...home, ...byHand() });
    const set = [purchase("buy", 1, -120, { currency: "USD" }), conversion("usd", 1, 120, "USD", "buy"), conversion("cost", 1, -90, currency, "buy")];
    const counts = currency === "EUR" ? "buy" : "cost";
    assert.deepEqual(seen([...set, deposit("one", 1, 50, "buy", home), deposit("two", 1, 40, "buy", home), line("a", -50), line("b", -40)], { home: currency }),
      [0, 90, `a=${counts}`, `b=${counts}`]);
    assert.deepEqual(seen([...set, deposit("one", 1, 50, "buy", home), deposit("two", 1, 40.01, "buy", home), line("a", -50), line("b", -40.01)], { home: currency }),
      [0, 180.01], "a cent more than the cost");
  }
});

test("only the type of a row says that it is a deposit: a payment with those words in its note proves nothing", () => {
  // 10 bought from the balance, and another payment of 10 by the bank: 20.
  const note = (words: string, heading: string): Payment => {
    const row = received("in", 1, 10);
    return { ...row, description: words, raw: { ...row.raw as Record<string, string>, [heading]: words } };
  };
  for (const words of ["Bank Deposit to PP Account", "General Card Deposit", "Bankgutschrift auf PayPal-Konto"]) for (const heading of ["Note", "Subject", "Description"]) {
    const board = count([purchase("buy", 1, -10), note(words, heading), bank("line", 3, -10, byHand())]);
    assert.deepEqual([board.total.expense, pairs(board)], [20, []], `${words} under ${heading}`);
    // A damaged file whose type is blank or missing. Without that column a statement's description is the type.
    for (const type of heading === "Description" ? ["", " "] : ["", " ", undefined]) {
      const damaged = note(words, heading), board = count([purchase("buy", 1, -10), { ...damaged, raw: { ...damaged.raw as Record<string, string>, Type: type } }, bank("line", 3, -10, byHand())]);
      assert.deepEqual([board.total.expense, pairs(board)], [20, []], `${words} under ${heading}, type ${JSON.stringify(type)}`);
    }
  }
  assert.deepEqual(seen([purchase("buy", 1, -10), deposit("in", 1, 10), bank("line", 3, -10, byHand())]), [0, 10, "line=buy"], "a deposit by its type");
});

test("known limit: with another person's equal payment the total is right only while the purchase's own debit is imported", () => {
  const theirs = bank("theirs", 4, -10, byHand()), mine = bank("mine", 3, -10, byHand());
  assert.deepEqual(totals(count([...BUY, mine, theirs])), [0, 20]);
  // 20 was spent. The person lets the other line count.
  assert.deepEqual(seen([...BUY, theirs]), [0, 10, "theirs=buy"]);
  assert.deepEqual(totals(count([...BUY, { ...theirs, categorySource: "apart" }])), [0, 20]);
});

test("a late debit for the second deposit counts, and the looser answer names it", () => {
  const board = count([purchase("buy", 1, -10), deposit("in", 1, 6, "buy"), cardDeposit("card", 1, 4, "buy"), bank("six", 2, -6, byHand()), bank("four", 15, -4, byHand())], { days: [1, 20] });
  assert.deepEqual([totals(board), pairs(board), matched(board, "four")], [[0, 14], ["six=buy"], true]);
});

// ---- Lines that take no part ----

test("a line that the person lets count besides the purchase counts, and leaves the purchase to another one", () => {
  const apart = bank("line", 3, -10, byHand("gifts", "apart"));
  const board = count([...BUY, apart]);
  assert.deepEqual([totals(board), pairs(board), row(board, "line").categoryName, matched(board, "line")], [[0, 20], [], nameOf("gifts"), true]);
  assert.deepEqual(seen([...BUY, apart, bank("mine", 5, -10, byHand())]), [0, 20, "mine=buy"]);
  // On days that PayPal's file covers as well as after them.
  assert.deepEqual(totals(count([...BUY, bank("line", 9, -10, byHand("gifts", "apart"))])), [0, 20]);
  // Without PayPal's file it is an ordinary payment.
  assert.deepEqual(totals(count([...BUY, apart], { off: ["buy", "in"], days: [40, 41] })), [0, 10]);
});

test("a line with a repayment stays as it is, one on the purchase keeps working", () => {
  const friend = (payment: string, amount: number) => other("friend", 5, amount, "Alex Example", { paysBack: [{ payment, amount }] });
  const line = bank("line", 3, -10, byHand());
  const linked = count([...BUY, line, friend("line", 4)]);
  assert.deepEqual([totals(linked), pairs(linked), matched(linked, "line"), linked.suspendedPaybacks], [[0, 16], [], true, []]);
  assert.deepEqual(totals(count([...BUY, line, friend("line", 4)], { subtract: false })), [4, 20]);
  assert.deepEqual(totals(count([...BUY, line, friend("line", 10)])), [0, 10]);
  assert.deepEqual(validatePaybackLinks(input([...BUY, line, friend("line", 4)])), []);
  // Also after PayPal's last day, where no other line gets an answer.
  const late = count([...BUY, { ...line, date: dateOf(9) }, friend("line", 4)]);
  assert.deepEqual([totals(late), pairs(late), matched(late, "line")], [[0, 16], [], true]);
  // The friend's file is switched off: nothing is paid back in this view.
  assert.deepEqual(seen([...BUY, line, friend("line", 4)], { off: ["friend"] }), [0, 10, "line=buy"]);
  // Linked to PayPal's purchase.
  for (const [amount, spent] of [[4, 6], [10, 0]]) assert.deepEqual(seen([...BUY, line, friend("buy", amount)]), [0, spent, "line=buy"]);
});

test("a repayment link keeps a line out of its pair whether the counting uses it or not, except from PayPal's deposit", () => {
  const line = bank("line", 3, -10, byHand()), to = (payment: string, amount = 10) => ({ paysBack: [{ payment, amount }] });
  // PayPal's deposit from the card, linked while it still counted as income: it repays nothing.
  const german = { ...received("in", 1, 10), ...to("line"), raw: { Typ: "Allgemeine Gutschrift auf Kreditkarte", Status: "Abgeschlossen", Transaktionscode: "in", "Zugehöriger Transaktionscode": "buy" } };
  assert.deepEqual(seen([BUY[0], german, line]), [0, 10, "line=buy"]);
  // Money in that counts nowhere itself, that is in another currency, that comes after today, or that has nothing left for this line.
  const friend = (extra: Extra) => other("friend", 5, 10, "Alex Example", { ...to("line"), ...extra });
  for (const extra of [byHand("savings-investing"), byHand(OWN_TRANSFERS), { currency: "USD" }, { date: "2028-01-01" }, { paysBack: [{ payment: "dinner", amount: 10 }, { payment: "line", amount: 10 }] }]) {
    const dinner = extra.paysBack ? 0 : 10;
    limit([...BUY, line, friend(extra), other("dinner", 4, -10, "Quarz Diner")], { counted: [0, 20 + dinner], paid: [0, 10 + dinner], named: ["line"] }, JSON.stringify(extra));
  }
  // The line's own link, and one to PayPal's withdrawal or from the credit for it.
  const sold = received("sold", 1, 20, byHand("other-income")), credit = bank("credit", 3, 20, byHand("savings-investing"));
  assert.deepEqual(seen([sold, withdrawal("out", 2, -20), credit]), [20, 0, "credit=out"]);
  assert.deepEqual(seen([sold, withdrawal("out", 2, -20), { ...credit, ...to("dinner") }, other("dinner", 1, -10, "Quarz Diner")]), [20, 10]);
  assert.deepEqual(seen([sold, withdrawal("out", 2, -20), credit, other("friend", 4, 10, "Alex Example", to("out"))]), [30, 0]);
});

test("a line that counts nowhere and takes no part in a pair leaves its deposit to no other payment", () => {
  // The purchase's own debit, and somebody else's payment of the same amount. A friend paid 4 back for the own one, or a cash
  // entry of 4 names it, before PayPal's file came. With that file it counts nowhere, and 10 and 10 were spent.
  const own = (extra: Extra) => bank("own", 3, -10, extra), theirs = bank("theirs", 4, -10, byHand());
  const friend = other("friend", 5, 4, "Alex Example", { paysBack: [{ payment: "own", amount: 4 }] });
  const entry: SourceReceipt = { id: "market", date: dateOf(6), total: 4, currency: "EUR", method: "cash", category: nameOf("groceries"), shop: "Wochenmarkt", paymentId: null, kind: "manual", paidFrom: "own" };
  for (const extra of [{}, byHand("gifts", "learned"), byHand("savings-investing")]) {
    const linked = count([...BUY, own(extra), theirs, friend]), named = count([...BUY, own(extra), theirs], { receipts: [entry] });
    for (const [board, sums] of [[linked, [4, 20]], [named, [0, 24]]] as const) {
      assert.deepEqual([totals(board), pairs(board), matched(board, "own"), matched(board, "theirs")], [sums, [], true, false], JSON.stringify(extra));
    }
  }
});

test("a line that gives cash stays as it is", () => {
  const cash = (extra: Partial<SourceReceipt> = {}): SourceReceipt =>
    ({ id: "market", date: dateOf(6), total: 4, currency: "EUR", method: "cash", category: nameOf("groceries"), shop: "Wochenmarkt", paymentId: null, kind: "manual", ...extra });
  for (const source of ["manual", "single"]) {
    const board = count([...BUY, bank("line", 3, -10, byHand("cash", source))], { receipts: [cash()] });
    assert.deepEqual([totals(board), pairs(board), board.cash!.unaccounted, matched(board, "line")], [[0, 20], [], 6, true]);
  }
  // An entry that names the line keeps it out too, though it takes nothing from a line that gives no cash: 10 and 4 in cash were
  // paid. In Savings the line counts nowhere.
  const entry = (extra: Partial<SourceReceipt> = {}) => ({ receipts: [cash({ paidFrom: "line", ...extra })] });
  limit([...BUY, bank("line", 3, -10, byHand())], { counted: [0, 24], paid: [0, 14], named: ["line"] }, "an entry that takes nothing", entry());
  assert.deepEqual(seen([...BUY, bank("line", 3, -10, byHand("savings-investing"))], entry()), [0, 14]);
  // After PayPal's last day a line sorted by a taught name gives cash when it reads like one chosen by hand. 7 and 10 in cash,
  // and the purchase: the entry's 4 are a part of the cash.
  const taught = [...BUY, bank("line", 8, -10, byHand("cash", "learned")), bank("chosen", 1, -7, byHand("cash"))], late = { date: dateOf(9) };
  assert.deepEqual(seen(taught, entry(late)), [0, 27]);
  assert.deepEqual(seen(taught, { receipts: [cash(late)] }), [0, 17, "line=buy"], "no entry names it");
  // An entry in dollars, from before the line or after today takes nothing from it, and the line is out all the same.
  for (const [extra, spent] of [[{ ...late, currency: "USD" }, 27], [{ date: dateOf(7) }, 27], [{ date: "2028-01-01" }, 27]] as const) {
    assert.deepEqual(seen(taught, entry(extra)), [0, spent], JSON.stringify(extra));
  }
  // Two lines of one text on one day, and two entries: what each entry takes doesn't decide about the pair, so the order of the
  // rows doesn't either.
  const two = [...BUY, bank("chosen", 8, -7, byHand("cash")), bank("line", 8, -10, byHand("cash", "learned"))];
  const entries = { receipts: [cash({ id: "first", date: dateOf(9), total: 10 }), cash({ id: "second", date: dateOf(10), paidFrom: "line" })] };
  for (const rows of [two, [...two].reverse()]) assert.deepEqual(seen(rows, entries), [0, 27]);
  // A receipt of the purchase, joined to the bank's line, adds nothing.
  assert.deepEqual(seen([...BUY, bank("line", 3, -10, byHand("groceries", "receipt"))], { receipts: [cash({ method: "card", kind: "receipt", total: 10, paymentId: "line" })] }), [0, 10, "line=buy"]);
});

// ---- Money from PayPal to the bank ----

test("a withdrawal and a credit from PayPal that counts nowhere anyway are one move", () => {
  const sold = received("sold", 1, 20, byHand("other-income"));
  for (const paypalSide of [{}, byHand("shopping")]) for (const bankSide of [{}, byHand("gifts", "learned"), byHand("savings-investing"), byHand(OWN_TRANSFERS)]) {
    // Without a decision a line counts nowhere on PayPal's days only.
    for (const day of bankSide.categorySource === "manual" ? [2, 5, 12] : [2, 5]) {
      const board = count([sold, withdrawal("out", 2, -20, paypalSide), bank("line", day, 20, bankSide)]);
      assert.deepEqual([totals(board), pairs(board), row(board, "line").categoryName, row(board, "out").categoryName, matched(board, "line")],
        [[20, 0], ["line=out"], OWN, OWN, undefined], JSON.stringify([paypalSide, bankSide, day]));
    }
  }
  const rows = [sold, withdrawal("out", 2, -20), bank("line", 3, 20)];
  assert.deepEqual(seen(rows, { off: ["sold", "out"], days: [40, 41] }), [20, 0]);
  assert.deepEqual(seen(rows, { off: ["line"] }), [20, 0]);
});

test("known limit: a credit from PayPal that counts keeps counting beside the money that came in there, and is named", () => {
  const income = byHand("other-income"), sold = received("sold", 1, 50, income);
  for (const source of ["manual", "single", "receipt"]) {
    limit([sold, withdrawal("out", 2, -50), bank("line", 3, 50, byHand("other-income", source))], { counted: [100, 0], paid: [50, 0], named: ["line"] }, source);
  }
  // Nobody sorted it, but it counts after PayPal's last days.
  limit([sold, withdrawal("out", 2, -50), bank("line", 9, 50)], { counted: [100, 0], paid: [50, 0], named: ["line"] });
  // Two withdrawals that PayPal never finished, of which the bank booked one, and one that went through.
  const pending = { status: "Pending" };
  limit([received("sold", 1, 40, income), withdrawal("a", 2, -20, pending), withdrawal("b", 3, -20, pending), bank("x", 4, 20, income), withdrawal("c", 15, -20), bank("y", 16, 20, income)],
    { counted: [80, 0], paid: [40, 0], named: ["x", "y"] });
});

test("a credit from PayPal that is the only row of its income counts, and nothing takes it out of the totals", () => {
  const income = byHand("other-income"), out = withdrawal("out", 5, -20), line = bank("line", 6, 20, income);
  for (const [rows, expected, why] of [
    [[out, line], [20, 0], "the sale isn't in PayPal's file"],
    [[received("sold", 1, 20, byHand(OWN_TRANSFERS)), out, line], [20, 0], "the sale is out of the totals"],
    [[received("sold", 1, 20, { ...income, currency: "USD" }), out, line], [20, 0], "the sale is in dollars"],
    [[deposit("moved", 1, 20), out, line], [20, 0], "money the person had moved to PayPal"],
    // A friend paid a dinner back at PayPal, and that money was spent there. What was withdrawn is another sale's.
    [[other("dinner", 1, -20, "Quarz Diner"), received("friend", 2, 20, { paysBack: [{ payment: "dinner", amount: 20 }] }), purchase("buy", 3, -20), out, line], [20, 20], "a repayment is no income"],
  ] as [Payment[], unknown[], string][]) {
    const board = count(rows);
    // It can't be told from a sale that counts twice, so it is named like one.
    assert.deepEqual([totals(board), pairs(board), matched(board, "line")], [expected, [], true], why);
  }
});

test("a credit is no withdrawal without one of its amount in the ten days before", () => {
  const sold = received("sold", 1, 100, byHand("other-income")), line = (extra: Extra) => bank("line", 13, 20, extra);
  for (const [out, why] of [[withdrawal("out", 2, -20), "eleven days"], [withdrawal("out", 14, -20), "later"], [withdrawal("out", 12, -21), "a fee inside"],
    [withdrawal("out", 12, -20, { status: "Denied" }), "denied"],
    [withdrawal("out", 12, -20, { currency: "USD" }), "dollars"], [paypal("out", "Payment Refund", 12, 20, undefined, {}), "a refund at both places"]] as const) {
    const refund = why.startsWith("a refund") ? 20 : 0;
    const board = count([sold, out, line(byHand("other-income"))]);
    assert.deepEqual([totals(board), matched(board, "line")], [[120 + refund, 0], undefined], why);
    assert.deepEqual(seen([sold, out, line(byHand("savings-investing"))]), [100 + refund, 0], why);
  }
  // Somebody else's money of the same amount.
  const alex = count([sold, withdrawal("out", 12, -20), other("alex", 13, 20, "Alex Example")]);
  assert.deepEqual([totals(alex), pairs(alex), matched(alex, "alex")], [[120, 0], [], undefined]);
});

test("a withdrawal names one credit, and a credit that counts nowhere comes first", () => {
  const sold = received("sold", 1, 40, byHand("other-income")), a = withdrawal("a", 1, -20), b = withdrawal("b", 3, -20);
  const lines = (...extras: Extra[]) => extras.map((extra, i) => bank("xyz"[i], [2, 4, 5][i], 20, extra)), income = byHand("other-income");
  const named = (board: Board) => ["x", "y", "z"].map((id) => matched(board, id));
  const three = count([sold, a, b, ...lines(income, income, income)]);
  assert.deepEqual([totals(three), pairs(three), named(three)], [[100, 0], [], [true, true, undefined]]);
  const hidden = count([sold, a, b, ...lines(income, income, byHand("savings-investing"))]);
  assert.deepEqual([totals(hidden), pairs(hidden), named(hidden)], [[80, 0], ["z=b?"], [true, undefined, undefined]]);
  // One that the person lets count besides PayPal's row, or that repays something, is named all the same.
  const apart = count([sold, b, bank("x", 4, 20, byHand("other-income", "apart"))]);
  assert.deepEqual([totals(apart), pairs(apart), matched(apart, "x")], [[60, 0], [], true]);
  const linked = count([sold, b, bank("x", 4, 20, { ...income, paysBack: [{ payment: "dinner", amount: 4 }] }), other("dinner", 2, -10, "Quarz Diner")]);
  assert.deepEqual([totals(linked), pairs(linked), matched(linked, "x")], [[56, 6], [], true]);
});

// ---- No pair without a proof, and no payment leaves the totals ----

const WAITING = ["Completed", "Completed", "", "Pending", "Ausstehend", "Wird bearbeitet"], REFUSED = ["Denied", "Reversed", "Storniert"];
/** A deposit in PayPal's file, whom it names, and the bank's own debit for it, when that is in a file. */
type Funding = { row: Payment; names?: string; isCard: boolean; isLive: boolean; line?: Payment };
type Household = {
  rows: Payment[]; options: Options; bought: { row: Payment; counts: boolean }[]; deposits: Funding[]; lines: Payment[]; withdrawals: Payment[]; credits: Payment[];
  /** What a friend paid back, by the line it was linked to, and the lines a cash entry names. */
  repaid: Map<string, number>; paidFrom: Set<string>;
};
const DIRECT_DEBIT = "PayPal Europe S.a.r.l. et Cie S.C.A";

/** Purchases of a few equal amounts in one month, paid and sorted in every way there is, with other people's payments between them. */
function household(random: (limit: number) => number): Household {
  const pick = <T>(list: readonly T[]) => list[random(list.length)];
  const states: Extra[] = [{}, {}, byHand("gifts", "learned"), byHand(), byHand(), byHand("clothes", "single"), byHand("gifts", "receipt"),
    byHand("savings-investing"), byHand(OWN_TRANSFERS), byHand("cash"), byHand("gifts", "apart")];
  const all: Household = { rows: [], options: {}, bought: [], deposits: [], lines: [], withdrawals: [], credits: [], repaid: new Map(), paidFrom: new Set() };
  const debit = (day: number, amount: number, isDirect: boolean) => {
    const line = bank(`line${all.lines.length}`, day, -amount, { ...pick(states), ...(isDirect ? { description: DIRECT_DEBIT } : {}) });
    all.lines.push(line);
    return line;
  };
  for (let i = 0, count = 1 + random(4); i < count; i++) {
    const cost = pick([10, 10, 6]), day = 1 + random(14), counts = random(6) > 0, id = `p${i}`;
    all.bought.push({ row: purchase(id, day, -cost, counts ? {} : byHand(pick(["savings-investing", OWN_TRANSFERS]))), counts });
    /** A deposit; `vain`: one that no bank ever booked. */
    const pay = (amount: number, names: string | undefined, { vain = false, refused = false } = {}) => {
      const on = names === undefined ? day : day + random(3), isCard = random(3) === 0, key = `d${all.deposits.length}`;
      const row = paypal(key, isCard ? "General Card Deposit" : "Bank Deposit to PP Account", on, amount, names, { status: refused ? pick(REFUSED) : vain ? "Pending" : pick(WAITING) });
      const isBooked = !vain && !refused && random(6) > 0;
      all.deposits.push({ row, names, isCard, isLive: !refused, ...(isBooked ? { line: debit(on + pick([0, 1, 2, 3, 5, 8, 10, 10, 11, 13, -1]), amount, !isCard && random(2) === 0) } : {}) });
    };
    pick([
      () => pay(cost, id), () => pay(cost, id), () => pay(cost, undefined), () => pay(cost - 4, id), () => pay(cost + 2, id), () => {},
      () => { pay(cost - 4, id); pay(4, id); },
      () => { pay(cost, id, { vain: true }); pay(cost, id); },
      () => { pay(4, id, { vain: true }); pay(cost, undefined); },
      () => { pay(cost, id, { refused: true }); pay(cost, undefined); },
      () => { pay(cost, id, { refused: true }); pay(cost, id); },
      () => pay(cost, "elsewhere"),
    ])();
  }
  for (let i = random(4); i > 0; i--) debit(1 + random(26), pick([10, 10, 6, 4]), random(3) === 0);
  for (let i = random(3); i > 0; i--) {
    const day = 1 + random(14);
    all.withdrawals.push(withdrawal(`w${i}`, day, -10, { status: pick([...WAITING, ...REFUSED]) }));
    if (random(4)) all.credits.push(bank(`c${i}`, day + random(12), 10, pick(states.filter((one) => one.category !== nameOf("cash")))));
  }
  const friends = all.lines.flatMap((line, i) => {
    if (random(6)) return [];
    all.repaid.set(line.id, 3);
    return [other(`friend${i}`, 27, 3, "Alex Example", { paysBack: [{ payment: line.id, amount: 3 }] })];
  });
  const receipts = all.lines.flatMap((line, i): SourceReceipt[] => {
    if (random(8)) return [];
    all.paidFrom.add(line.id);
    return [{ id: `entry${i}`, date: dateOf(28), total: 2, currency: "EUR", method: "cash", category: nameOf("groceries"), shop: "Wochenmarkt", paymentId: null, kind: "manual", paidFrom: line.id }];
  });
  all.rows = [...all.bought.map(({ row }) => row), ...all.deposits.map(({ row }) => row), received("sold", 1, 40, byHand("other-income")), ...all.withdrawals, ...all.lines, ...all.credits, ...friends];
  all.options = { receipts, days: [1, 1 + random(24)] };
  return all;
}
const dayIn = (row: { date: string }) => Math.round((Date.parse(row.date) - Date.UTC(2027, 1, 28)) / 864e5);
/** Booked with this row of PayPal's: its amount, on its day or up to ten days after it. */
const isBookedWith = (line: Payment, row: Payment) => line.amount === -row.amount && dayIn(line) >= dayIn(row) && dayIn(line) <= dayIn(row) + 10;
const isHidden = (row: Payment) => [OWN, nameOf("savings-investing")].includes(row.category ?? "");
/** Whether a line of the bank counts as it was sorted: a decision stands, and anything else counts outside PayPal's days only. */
function countsAsSorted(line: Payment, { options }: Household) {
  const [first, last] = options.days as [number, number];
  if (["manual", "single", "apart", "receipt"].includes(line.categorySource ?? "")) return !isHidden(line);
  return dayIn(line) < first - 3 || dayIn(line) > last + 3;
}
/** The deposits that prove a debit, each with the purchases it can stand for: read from the rows, by the rules in docs/odd-input.md. */
function proofs({ bought, deposits }: Household) {
  const live = deposits.filter(({ isLive }) => isLive);
  return live.flatMap((deposit) => {
    const purchases = bought.filter(({ row, counts }) => {
      const naming = live.filter(({ names }) => names === row.id);
      if (!counts) return false;
      if (deposit.names === undefined) return !naming.length && deposit.row.amount === -row.amount && deposit.row.date === row.date;
      return deposit.names === row.id && (naming.length === 1 || naming.reduce((sum, one) => sum + one.row.amount, 0) <= -row.amount);
    });
    return purchases.length ? [{ ...deposit, purchases: purchases.map(({ row }) => row.id) }] : [];
  });
}
const isCounted = (board: Board, id: string) => { const { categoriesIn, incomeBuckets } = row(board, id); return categoriesIn.length + incomeBuckets.length > 0; };

test("1000 seeded households: no line of the bank leaves the totals without a deposit of its own that a counted purchase was paid with", () => {
  const random = randomFrom(20270401);
  let left = 0, several = 0;
  for (let round = 0; round < 1000; round++) {
    const all = household(random), board = count(all.rows, all.options), proven = proofs(all);
    const why = `round ${round}: ${JSON.stringify([all.options, pairs(board), all.rows.map((r) => [r.id, dayIn(r), r.amount, r.category, r.categorySource, (r.raw as Record<string, string>)?.["Reference Txn ID"]])])}`;
    const bills = board.pairs!.filter((pair) => pair.purchase !== undefined), paired = new Set(board.pairs!.map((pair) => pair.bank));
    // Each debit has its own deposit: as many lines find one, each a different one, as there are pairs.
    const candidates = bills.map((pair) => {
      const line = all.lines.find((one) => one.id === pair.bank)!;
      assert.ok(line.categorySource !== "apart" && line.category !== nameOf("cash") && !all.repaid.has(line.id) && !all.paidFrom.has(line.id), why);
      return proven.flatMap((deposit, i) => deposit.purchases.includes(pair.purchase!) && isBookedWith(line, deposit.row)
        && !(deposit.isCard && line.description === DIRECT_DEBIT) ? [i] : []);
    });
    assert.equal(most(candidates), bills.length, why);
    // A credit is in a pair only when it counts nowhere by itself.
    for (const pair of board.pairs!) if (pair.withdrawal !== undefined) {
      const line = all.credits.find((one) => one.id === pair.bank)!, sent = all.withdrawals.find((one) => one.id === pair.withdrawal)!;
      assert.ok(isBookedWith(line, sent) && !REFUSED.includes((sent.raw as { Status: string }).Status) && !countsAsSorted(line, all), why);
    }
    // Every other line counts exactly as it was sorted.
    for (const line of [...all.lines, ...all.credits]) {
      assert.equal(isCounted(board, line.id), !paired.has(line.id) && countsAsSorted(line, all), `${line.id}, ${why}`);
      if (paired.has(line.id) && countsAsSorted(line, all)) left++;
    }
    if (bills.length > 1) several++;
  }
  assert.ok(left > 300 && several > 100, `${left}, ${several}`);
});

test("1000 seeded households: the spending is never below what was paid, except for a purchase whose own debit isn't there", () => {
  const random = randomFrom(20270411);
  let safe = 0, short = 0;
  for (let round = 0; round < 1000; round++) {
    const all = household(random), board = count(all.rows, all.options);
    const cents = (id: string) => { const t = row(board, id); return isCounted(board, id) ? Math.round(-(t.counted ?? t.amount) * 100) : 0; };
    const spent = [...all.bought.map(({ row: { id } }) => id), ...all.lines.map(({ id }) => id)].reduce((sum, id) => sum + cents(id), 0);
    // Paid: every purchase that counts, and every debit that is nobody's deposit and counts as it was sorted, less what friends
    // paid back for a line that counts.
    const own = new Set(all.deposits.flatMap(({ line }) => line ? [line.id] : []));
    const paid = 100 * (all.bought.reduce((sum, one) => sum + (one.counts ? -one.row.amount : 0), 0)
      + all.lines.reduce((sum, line) => sum + (countsAsSorted(line, all) ? (own.has(line.id) ? 0 : -line.amount) - (all.repaid.get(line.id) ?? 0) : 0), 0));
    // The known limit: a deposit whose own debit is in no file, came too late or was never collected, and doesn't count by itself.
    const missing = 100 * proofs(all).reduce((sum, { row: deposit, line }) =>
      sum + (line && (isBookedWith(line, deposit) || countsAsSorted(line, all)) ? 0 : deposit.amount), 0);
    assert.ok(spent >= paid - missing, `round ${round}: ${JSON.stringify([spent, paid, missing, all.options, pairs(board), all.rows.map((r) => [r.id, dayIn(r), r.amount, r.category, r.categorySource, r.paysBack])])}`);
    if (!missing && board.pairs!.length) safe++;
    if (spent < paid) short++;
  }
  assert.ok(safe > 250 && short > 5, `${safe}, ${short}`);
});

// ---- Everything else beside a pair ----

test("balances and monthly changes keep both bookings across the end of a month", () => {
  const rows = [purchase("buy", "2027-03-31", -10), deposit("in", "2027-03-31", 10, "buy"), bank("line", "2027-04-02", -10, byHand())];
  const given = input(rows, { today: "2027-04-30" });
  const board = buildDashboard(buildDashboardSource({ ...given, phoneLedger: { ...given.phoneLedger!,
    accounts: [{ id: "giro", typedBalance: { day: "2027-04-02", cents: 9000, currency: "EUR" } }, { id: "paypal", typedBalance: { day: "2027-03-31", cents: 2000, currency: "EUR" } }] } }));
  assert.deepEqual([board.overview.expense, board.accounts!.error], [[10, 0], undefined]);
  const [march, april] = ["2027-03", "2027-04"].map((key) => board.accounts!.months[key]);
  assert.deepEqual([march.bookedChangeCents, march.resultCents, march.ownTransfersCents], [0, -1000, 1000]);
  assert.deepEqual([april.bookedChangeCents, april.resultCents, april.ownTransfersCents, april.savingsAndInvestingCents], [-1000, 0, -1000, 0]);
  const at = (month: typeof april, id: string) => { const account = month.rows.find((r) => r.accountId === id)!; return [account.balanceCents, account.changeCents]; };
  assert.deepEqual([at(april, "giro"), at(april, "paypal"), april.totalCents], [[9000, -1000], [2000, 0], 11000]);
  assert.deepEqual(board.accounts!.transfersByMonth["2027-04"].map((t) => [t.paymentId, t.cents, t.kind]), [["line", -1000, "ownTransfers"]]);
});

test("categories, tags, averages and fixed costs follow the purchase alone", () => {
  const months = ["2027-01", "2027-02", "2027-03", "2027-04"];
  const rows = months.flatMap((month, i) => [
    purchase(`buy${i}`, `${month}-05`, -10, { ...byHand("subscriptions"), counterparty: "Quarzfilm" }), deposit(`in${i}`, `${month}-05`, 10, `buy${i}`),
    bank(`line${i}`, `${month}-07`, -10, { ...byHand("subscriptions"), tags: [nameOf("gifts")] }),
  ]);
  const today = "2027-05-01", given = input(rows, { today });
  const board = buildLedgerDashboard(buildDashboardSource(given), rows.map((r) => ({ ...r })), emptyLedgerSettings(), today);
  assert.deepEqual([board.total.expense, board.overview.expense], [40, [10, 10, 10, 10]]);
  assert.deepEqual(board.total.categories, [{ name: nameOf("subscriptions"), total: 40 }], "nothing under the line's extra category");
  assert.equal(board.monthlyAverage.expenses?.amount, 10);
  assert.deepEqual([board.fixedCosts.expenses.monthlyTotal, board.fixedCosts.expenses.running.length], [10, 1]);
  assert.equal(board.transactions.find((t) => t.id === "line0")!.paybackEligible, false);
  assert.equal(board.transactions.find((t) => t.id === "buy0")!.paybackEligible, true);
});
