// Made-up statements of people who pay at PayPal by card while only the card's bill stands in their bank's file, and the
// dashboard as the phone builds it from the imports. The tests write down what every line is; nothing here asks the engine
// what counts. Amounts are whole cents of the home currency.
import assert from "node:assert/strict";
import {
  BUILT_IN_CATEGORIES, buildDashboard, buildDashboardSource, DEFAULT_CATEGORIES, OWN_TRANSFERS, sortPayments,
  type BalanceBreak, type Dashboard, type DashboardSourceInput, type ImportSpan, type SourceCategory, type SourceReceipt,
  type TransferPayment,
} from "../index.js";

export type Home = "EUR" | "GBP" | "USD";
export const HOMES = ["EUR", "GBP", "USD"] as const;

/** One line of a statement. `code` is the file's own id, and account and code together are the payment. */
export type Booking = {
  account: string; code: string; day: string; cents: number; text: string; name?: string | null; bookingText?: string;
  currency?: string; source?: "paypal"; raw?: Record<string, string>; homeAtImport?: string;
  /** What the person or a receipt decided: a category's id and its source. Without a source: manual. */
  chosen?: string; chosenBy?: string;
  /** Repayments of other payments, named by account and code. */
  paysBack?: { payment: string; cents: number }[];
};
export type Import = { bookings: Booking[]; off?: boolean };

const ALL = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES];
/** The person's list: the built-in categories and two of their own, one of which leaves the totals. */
export const CATEGORIES: SourceCategory[] = [
  ...ALL.map((c) => ({ id: c.id, name: c.name.en, icon: "Tag", color: "#123456", excludeFromTotals: c.kind === "transfer" })),
  { id: "own-cards", name: "My cards", icon: "Tag", color: "#123456", excludeFromTotals: false },
  { id: "own-pots", name: "My pots", icon: "Tag", color: "#123456", excludeFromTotals: true },
];
export const categoryName = (id: string | null) => CATEGORIES.find((c) => c.id === id)?.name ?? null;
export const keyOf = (b: Pick<Booking, "account" | "code">) => b.account + "/" + b.code;

export const addDays = (day: string, days: number) =>
  new Date(Date.parse(day + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000;

// ---- PayPal's file ----

const decimal = (cents: number, comma: boolean) => (cents / 100).toFixed(2).replace(".", comma ? "," : ".");
const TYPES = {
  en: { purchase: "Express Checkout Payment", card: "General Card Deposit", bank: "Bank Deposit to PayPal Account",
    conversion: "General Currency Conversion", refund: "Payment Refund", done: "Completed", waiting: "Pending" },
  de: { purchase: "PayPal Express-Zahlung", card: "Allgemeine Gutschrift auf Kreditkarte", bank: "Bankgutschrift auf PayPal-Konto",
    conversion: "Allgemeine Währungsumrechnung", refund: "Rückzahlung", done: "Abgeschlossen", waiting: "Ausstehend" },
} as const;
export type Language = keyof typeof TYPES;
export const wordsOf = (language: Language) => TYPES[language];

type PaypalRow = { code: string; day: string; cents: number; type: string; name?: string; reference?: string; status?: string;
  currency?: string; account?: string; note?: string };
/** A row of PayPal's file, with the cells that its English or German download has. */
export function paypalRow(home: Home, row: PaypalRow, language: Language = home === "EUR" ? "de" : "en"): Booking {
  const { code, day, cents, type, name = "", reference = "", status = TYPES[language].done, currency = home, account = "pp", note } = row;
  const [y, m, d] = day.split("-"), de = language === "de", amount = decimal(cents, de);
  const raw: Record<string, string> = de
    ? { Datum: `${d}.${m}.${y}`, Uhrzeit: "10:00:00", Zeitzone: "CET", Name: name, Typ: type, Status: status, Währung: currency,
      Brutto: amount, Gebühr: "0,00", Netto: amount, Transaktionscode: code, "Zugehöriger Transaktionscode": reference,
      ...(note === undefined ? {} : { Hinweis: note }) }
    : { Date: `${d}/${m}/${y}`, Time: "10:00:00", TimeZone: "GMT", Name: name, Type: type, Status: status, Currency: currency,
      Gross: amount, Fee: "0.00", Net: amount, "Transaction ID": code, "Reference Txn ID": reference,
      ...(note === undefined ? {} : { Note: note }) };
  return { account, code, day, cents, currency, source: "paypal", text: name || type, name: name || null, raw };
}

export type Purchase = {
  code: string; day: string; cents: number; shop?: string; account?: string; language?: Language;
  /** What the card paid, all of it by default; several deposits as a list. 0: no deposit from a card. */
  card?: number | number[];
  /** What the bank account paid by direct debit. */
  bank?: number;
  cardDay?: string; status?: string; cardStatus?: string; cardType?: string; reference?: string | null;
  /** The purchase's price in dollars (in euros for a home in dollars): PayPal converts it. */
  foreign?: number;
};
/** A purchase in PayPal's file with its deposits: `<code>` the purchase, `<code>-card` (`-card2` …), `<code>-bank`, and for a
 *  converted one `<code>-in` and `<code>-out`, the row that carries its cost. */
export function purchase(home: Home, p: Purchase): Booking[] {
  const language = p.language ?? (home === "EUR" ? "de" : "en"), type = TYPES[language], { code, day, account } = p;
  const row = (one: Omit<PaypalRow, "account">) => paypalRow(home, { account, ...one }, language);
  const other = home === "USD" ? "EUR" : "USD", reference = p.reference === null ? undefined : p.reference ?? code;
  const parts = [p.card ?? p.cents - (p.bank ?? 0)].flat().filter((cents) => cents > 0);
  return [
    ...(p.foreign === undefined
      ? [row({ code, day, cents: -p.cents, type: type.purchase, name: p.shop ?? "Lanternfen", status: p.status })]
      : [row({ code, day, cents: -p.foreign, currency: other, type: type.purchase, name: p.shop ?? "Lanternfen", status: p.status }),
        row({ code: code + "-in", day, cents: p.foreign, currency: other, type: type.conversion, reference: code }),
        row({ code: code + "-out", day, cents: -p.cents, type: type.conversion, reference: code })]),
    ...parts.map((cents, i) => row({ code: code + "-card" + (i ? i + 1 : ""), day: p.cardDay ?? day, cents, type: p.cardType ?? type.card,
      reference, status: p.cardStatus })),
    ...(p.bank ? [row({ code: code + "-bank", day, cents: p.bank, type: type.bank, reference })] : []),
  ];
}
/** The row of a purchase that counts. */
export const countedRow = (p: { code: string; foreign?: number; account?: string }, home: Home) =>
  (p.account ?? "pp") + "/" + p.code + (p.foreign !== undefined && home !== "EUR" ? "-out" : "");

// ---- The bank's file ----

/** A bill's text that is known in each home. */
export const BILL: Record<Home, string> = { EUR: "Kreditkartenabrechnung", GBP: "Barclaycard payment", USD: "Payment to Chase card" };
export const bill = (home: Home, code: string, day: string, cents: number, more: Partial<Booking> = {}): Booking =>
  ({ account: "giro", code, day, cents: -cents, text: BILL[home], ...more });
export const line = (account: string, code: string, day: string, cents: number, text: string, more: Partial<Booking> = {}): Booking =>
  ({ account, code, day, cents, text, ...more });
/** Wages: money in on the days where a file has to begin and end. They are no spending. */
export const wages = (account: string, ...days: string[]): Booking[] =>
  days.map((day) => line(account, "wages-" + day, day, 200_000, "Gehalt Fernspire Werke"));
/** A file of the bank from one day to another, with wages on both. */
export const bankFile = (account: string, from: string, to: string, ...bookings: Booking[]): Import =>
  ({ bookings: [...wages(account, from, to), ...bookings] });
export const paypalFile = (...bookings: Booking[][]): Import => ({ bookings: bookings.flat() });

// ---- The phone ----

export type View = {
  home: Home; today?: string; answer?: string;
  /** Days of deleted bookings that the phone remembers. */
  deleted?: { account: string; firstDay: string; lastDay: string }[];
  breaks?: BalanceBreak[];
  receipts?: SourceReceipt[]; subtractPaybacks?: boolean; categories?: SourceCategory[];
  /** The app's id of a payment, by account and code. */
  ids?: (key: string) => string;
  /** Sort as if every import were on, as when an import is left out later. */
  sortedWithAll?: boolean;
  /** Give bookings of left-out imports as transactions too, beside their exclusion. */
  omittedToo?: boolean;
};

/** The dashboard's input: all stored bookings sorted together, those of included imports as payments, the others as evidence. */
export function phoneInput(imports: readonly Import[], view: View): DashboardSourceInput {
  const { home, today = "2027-12-31", ids = (key: string) => key, categories = CATEGORIES } = view;
  const stored = new Map<string, Booking>(), on = new Set<string>();
  for (const file of imports) for (const booking of file.bookings) {
    const key = keyOf(booking);
    if (!stored.has(key)) stored.set(key, booking);
    if (!file.off) on.add(key);
  }
  const spans = imports.flatMap((file): ImportSpan[] => {
    if (!file.bookings.length) return [];
    const days = file.bookings.map((b) => b.day).sort(), [{ account, source }] = file.bookings;
    return [{ accountId: account, source: source ?? "bank", firstDay: days[0], lastDay: days.at(-1)!, isIncluded: !file.off }];
  });
  const rows = [...stored.values()];
  const evidence = rows.map((b): TransferPayment & { id: string; date: string; amount: number; currency: string; description: string } => ({
    id: ids(keyOf(b)), externalId: b.code, account: b.account, source: b.source ?? "bank", date: b.day, amount: b.cents / 100,
    currency: b.currency ?? home, description: b.text, counterparty: b.name ?? null, bookingText: b.bookingText,
    homeAtImport: b.homeAtImport ?? home, raw: b.raw, categorySource: b.chosen === undefined ? undefined : b.chosenBy ?? "manual",
    ...(b.paysBack ? { paysBack: b.paysBack.map((link) => ({ payment: ids(link.payment), amount: link.cents / 100 })) } : {}),
  }));
  const sorted = sortPayments(evidence, { categories: categories.map((c) => ({ id: c.id! })), phoneCoverage: { today,
    importSpans: view.sortedWithAll ? spans.map((span) => ({ ...span, isIncluded: true })) : spans } });
  const name = (id: string | null) => categories.find((c) => c.id === id)?.name ?? null;
  const transactions = rows.flatMap((b, i) => {
    if (!on.has(keyOf(b)) && !view.omittedToo) return [];
    const { id, externalId, date, amount, currency, description, counterparty, raw, paysBack } = evidence[i];
    return [{ id, externalId: externalId!, accountId: b.account, date, amount, currency, description, counterparty, raw, paysBack,
      category: name(b.chosen ?? sorted[i].categoryId), categorySource: b.chosen === undefined ? sorted[i].source : b.chosenBy ?? "manual" }];
  });
  const omitted = rows.filter((b) => !on.has(keyOf(b)));
  return {
    today, homeCurrency: home, categories, transactions, receipts: view.receipts,
    ...(view.subtractPaybacks === undefined ? {} : { subtractPaybacks: view.subtractPaybacks }),
    ...(view.answer === undefined ? {} : { cardPurchasesPaidFrom: view.answer }),
    phoneLedger: {
      importSpans: spans, excludedPaymentIds: omitted.map((b) => ids(keyOf(b))),
      // The phone hands over the original row only once: with the payment, or here for a payment that is left out.
      transferContext: evidence.map(({ raw, ...row }, i) => ({ ...row, categorySource: transactionsSource(sorted[i], rows[i]),
        ...(on.has(keyOf(rows[i])) ? {} : { raw }) })),
      accounts: [...new Set(rows.map((b) => b.account))].map((id) => ({ id })),
      balanceBreaks: [
        ...omitted.map((b) => ({ accountId: b.account, firstDay: b.day, lastDay: b.day, reason: "leftOutBooking" as const })),
        ...(view.deleted ?? []).map(({ account, ...days }) => ({ accountId: account, ...days, reason: "deletedBooking" as const })),
        ...(view.breaks ?? []),
      ],
    },
  };
}
const transactionsSource = (sorted: { source: string | null }, b: Booking) => b.chosen === undefined ? sorted.source : b.chosenBy ?? "manual";

export const cents = (amount: number) => Math.round(amount * 100);
type Txn = Dashboard["transactions"][number];
export const countedCents = (t: Txn) => cents(t.counted ?? t.amount) || 0;
const counts = (t: Txn) => t.categoriesIn.length > 0 || t.incomeBuckets.length > 0;

/** What a dashboard says, by account and code instead of the app's ids. */
export type Result = {
  /** Spending and income per month with any, in cents. */
  out: Record<string, number>; in: Record<string, number>;
  /** Spending less income over all months. */
  net: number;
  /** The bills that count smaller: what they count, and which purchases are taken off. */
  bills: Record<string, { counted: number; parts: Record<string, number> }>;
  /** What could be taken off per account, with the latest bill. */
  offer: Record<string, { purchases: number; cents: number; bill: string; day: string; booked: number }>;
  board: Dashboard;
};

/** Counts the imports once, and checks that the parts of the dashboard agree with each other. */
export function look(imports: readonly Import[], view: View): Result {
  const { ids = (key: string) => key } = view;
  const input = phoneInput(imports, view), board = buildDashboard(buildDashboardSource(input));
  const keys = new Map(imports.flatMap((file) => file.bookings.map((b) => [ids(keyOf(b)), keyOf(b)] as const)));
  const key = (id: string) => keys.get(id) ?? assert.fail("no payment has the id " + id);
  agrees(board, view.answer);
  const result: Result = { out: {}, in: {}, net: cents(board.total.expense) - cents(board.total.income), bills: {}, offer: {}, board };
  for (const [month, { expense, income }] of Object.entries(board.byMonth)) {
    if (cents(expense)) result.out[month] = cents(expense);
    if (cents(income)) result.in[month] = cents(income);
  }
  const byId = new Map(board.transactions.map((t) => [t.id, t]));
  const account = new Map(input.transactions.map((p) => [p.id, p.accountId]));
  const taken = new Map<string, number>();
  for (const t of board.transactions) if (t.cardPurchases) {
    assert.equal(account.get(t.id), view.answer, `${key(t.id)} is on an account that isn't the answer`);
    const parts: Record<string, number> = {};
    for (const { payment, cents: part } of t.cardPurchases) {
      assert.ok(Number.isSafeInteger(part) && part > 0, `${part} is no positive number of cents`);
      assert.ok(!(key(payment) in parts), "a purchase stands twice on one bill");
      parts[key(payment)] = part;
      taken.set(payment, (taken.get(payment) ?? 0) + part);
    }
    assert.ok(t.amount < 0 && counts(t), `${key(t.id)} is no debit that counts`);
    assert.equal(countedCents(t) - cents(t.amount), Object.values(parts).reduce((a, b) => a + b, 0), `${key(t.id)}: counted and its parts`);
    assert.ok(countedCents(t) <= 0, `${key(t.id)} counts as money in`);
    result.bills[key(t.id)] = { counted: 0 - countedCents(t), parts };
  }
  for (const [id, total] of taken) {
    const bought = byId.get(id)!;
    assert.ok(counts(bought) && bought.amount < 0, `${key(id)} is taken off a bill and doesn't count itself`);
    assert.ok(total <= -cents(bought.amount), `${key(id)} is taken off with more than it cost`);
  }
  for (const one of board.paypalCard ?? []) {
    result.offer[one.account] = { purchases: one.purchases, cents: one.cents, bill: key(one.bill.payment), day: one.bill.day,
      booked: Math.abs(one.bill.cents) };
  }
  return result;
}

/** Every total is the sum of the same payments: month, category, day, all time and the accounts' month. */
function agrees(board: Dashboard, answer?: string) {
  assert.equal(board.accounts?.error, undefined, "the accounts' month doesn't add up");
  const months = new Map<string, { out: number; in: number; categories: Map<string, number>; off: number }>();
  for (const t of board.transactions) {
    const month = months.get(t.month) ?? { out: 0, in: 0, categories: new Map(), off: 0 };
    months.set(t.month, month);
    if (t.categoriesIn.length) {
      month.out -= countedCents(t);
      month.categories.set(t.categoryName, (month.categories.get(t.categoryName) ?? 0) - countedCents(t));
    } else if (t.incomeBuckets.length) month.in += countedCents(t);
    if (t.cardPurchases) month.off += cents(t.amount) - countedCents(t);
  }
  let out = 0, income = 0;
  for (const [key, data] of Object.entries(board.byMonth)) {
    const month = months.get(key) ?? { out: 0, in: 0, categories: new Map<string, number>(), off: 0 };
    assert.deepEqual([cents(data.expense), cents(data.income)], [month.out, month.in], key + ": spending and income");
    assert.equal(data.dayExpense.reduce((sum, n) => sum + cents(n), 0), month.out, key + ": the days");
    assert.deepEqual(Object.fromEntries(data.categories.map((c) => [c.name, cents(c.total)])),
      Object.fromEntries([...month.categories].filter(([, total]) => total > 0)), key + ": the categories");
    assert.equal(board.accounts!.months[key]?.paypalCardAdjustmentCents ?? 0, month.off, key + ": booked less counted in the accounts' month");
    out += month.out; income += month.in;
  }
  assert.deepEqual([cents(board.total.expense), cents(board.total.income)], [out, income], "all time");
  if (answer === undefined) assert.ok(!board.transactions.some((t) => t.cardPurchases), "nothing is taken off without an answer");
}

/**
 * The same imports without an answer and with this one. Besides the bills on the account of the answer nothing may differ, and
 * what each account is offered is what it gets as the answer.
 */
export function both(imports: readonly Import[], view: Omit<View, "answer">, answer = "giro"): { today: Result; answered: Result } {
  const today = look(imports, view), answered = look(imports, { ...view, answer });
  const without = ({ transactions, ...t }: Result["board"]) => ({ offer: t.paypalCard, pairs: t.pairs, accounts: t.accounts?.latest,
    balance: t.overview.balance, months: t.months, changed: t.categoryChangedPaymentIds,
    transactions: transactions.map(({ counted, cardPurchases, ...rest }) => cardPurchases ? rest : { ...rest, counted }) });
  const plain = JSON.parse(JSON.stringify(without(today.board))), given = JSON.parse(JSON.stringify(without(answered.board)));
  assert.deepEqual(given, plain, "the answer changes more than the bills");
  const accounts = new Set(imports.flatMap((file) => file.bookings.filter((b) => !b.source).map((b) => b.account)));
  for (const account of accounts) {
    const result = account === answer ? answered : look(imports, { ...view, answer: account });
    const bills = Object.entries(result.bills);
    if (!bills.length) { assert.equal(today.offer[account], undefined, account + " is offered something it doesn't get"); continue; }
    const offer = today.offer[account] ?? assert.fail(account + " gets something it isn't offered");
    const rows = new Map(imports.flatMap((file) => file.bookings.map((b) => [keyOf(b), b] as const)));
    assert.equal(offer.purchases, new Set(bills.flatMap(([, { parts }]) => Object.keys(parts))).size, "the number of purchases");
    assert.equal(offer.cents, bills.flatMap(([, { parts }]) => Object.values(parts)).reduce((a, b) => a + b, 0), "the sum taken off");
    const last = bills.map(([key]) => rows.get(key)!.day).sort().at(-1);
    assert.ok(offer.bill in result.bills && rows.get(offer.bill)!.day === last && offer.day === last, "the latest bill that gets smaller");
    assert.equal(offer.booked, -rows.get(offer.bill)!.cents, "the latest bill's booked amount");
  }
  assert.ok(Object.keys(today.offer).every((account) => accounts.has(account)), "PayPal's own account is offered");
  return { today, answered };
}

export { OWN_TRANSFERS };

/** Numbers from a fixed seed (mulberry32). */
export function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const whole = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  return {
    chance: (share: number) => next() < share, whole,
    pick: <T>(list: readonly T[]): T => list[whole(0, list.length - 1)],
    shuffled: <T>(list: readonly T[]): T[] => {
      const copy = [...list];
      for (let i = copy.length - 1; i > 0; i--) { const j = whole(0, i); [copy[i], copy[j]] = [copy[j], copy[i]]; }
      return copy;
    },
  };
}
