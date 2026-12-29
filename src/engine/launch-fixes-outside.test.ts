// Small rules for reading files, sorting and counting payments, and reading receipts, tested from outside: a whole
// made-up file in and its payments out, payments in and their categories and month sums out, a receipt's lines in and
// its date and total out. Every expected value follows from the rule and from adding up the made-up amounts.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILT_IN_CATEGORIES, buildDashboard, buildDashboardSource, DEFAULT_CATEGORIES, findLocalPlace, learn, OWN_TRANSFERS, ownTransfers,
  paypalTopUps, readBankFile, readingsOfUnknownFile, readReceipt, sortPayments,
  type BankFile, type CsvLayout, type FileReading, type LocalPlacesData, type PaymentLink, type ReaderOptions, type SourceCategory,
  type SourcePayment, type SourceReceipt, type TransferPayment,
} from "./index.js";
import type { ImportSpan } from "./phone-ledger.js";
import { paypalAnswers } from "./testing/paypal-answers.js";

// ── Helpers ───────────────────────────────────────────────────────────────────────────────────────────────

const USD: ReaderOptions = { defaultCurrency: "USD", hints: { dateOrder: "mdy", decimalMark: "." } };
const GBP: ReaderOptions = { defaultCurrency: "GBP", hints: { dateOrder: "dmy", decimalMark: "." } };
const EUR: ReaderOptions = { defaultCurrency: "EUR", hints: { dateOrder: "dmy", decimalMark: "," } };

const bytes = (...lines: string[]) => new TextEncoder().encode(lines.join("\n") + "\n");
const offered = (file: Uint8Array, options: ReaderOptions) => readingsOfUnknownFile(file, [], options);
/** The file as it is imported after "Yes" to a reading; without one, to the first. */
const read = (file: Uint8Array, options: ReaderOptions, reading: FileReading | undefined = offered(file, options)[0]): BankFile =>
  readBankFile(file, reading ? [reading.layout] : [], options);
const amounts = (file: BankFile) => file.transactions.map((t) => Number(t.amount));
const days = (file: BankFile) => file.transactions.map((t) => t.bookingDate.slice(0, 10));
const reasons = (readings: FileReading[]) => readings.map((r) => r.reason);

/** A made-up German IBAN with correct check digits. */
function iban(n: number): string {
  const account = String(n).padStart(18, "0");
  const check = 98n - BigInt(`${account}131400`) % 97n;
  return `DE${String(check).padStart(2, "0")}${account}`;
}

const ALL = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES];
const nameOf = (id: string | null) => ALL.find((c) => c.id === id)?.name.en ?? null;
const CATEGORIES: SourceCategory[] = ALL.map((c) => ({
  id: c.id, name: c.name.en, icon: "Tag", color: "#123456", excludeFromTotals: c.kind === "transfer",
}));

type Home = "EUR" | "GBP" | "USD";
type Row = TransferPayment & { id: string; date: string; amount: number; currency: string; description: string; account: string;
  source: "bank" | "paypal"; /** The category the person chose, with `categorySource`. */ chosen?: string; paysBack?: PaymentLink[] };

/** A bank payment as the readers give it, imported under `home`. */
const pay = (home: Home, id: string, account: string, date: string, amount: number, description: string, fields: Partial<Row> = {}): Row => ({
  id, externalId: id, source: "bank", account, date, amount, currency: home, description, homeAtImport: home, ...fields,
});

type Board = { off?: string[]; receipts?: SourceReceipt[]; categories?: SourceCategory[]; spans?: ImportSpan[]; today?: string };
/** All payments sorted together, stored, and counted as the phone does it. `off` are the accounts whose files are left out. */
function board(home: Home, rows: readonly Row[], { off = [], receipts, categories = CATEGORIES, spans, today = "2026-12-31" }: Board = {}) {
  const imports = (included: (account: string) => boolean): ImportSpan[] => spans ?? [...new Set(rows.map((r) => r.account))].map((account) => {
    const own = rows.filter((r) => r.account === account), dates = own.map((r) => r.date).sort();
    return { accountId: account, source: own[0].source, firstDay: dates[0], lastDay: dates.at(-1)!, isIncluded: included(account) };
  });
  const sorted = sortPayments(rows, { categories: ALL, phoneCoverage: { today, importSpans: imports(() => true) } });
  const named = (id: string | null) => categories.find((c) => c.id === id)?.name ?? null;
  const transactions = rows.map((r, i): SourcePayment => ({
    id: r.id, externalId: r.externalId ?? r.id, accountId: r.account, date: r.date, amount: r.amount, currency: r.currency,
    description: r.description, counterparty: r.counterparty, raw: r.raw, paysBack: r.paysBack,
    category: named(r.categorySource ? r.chosen ?? null : sorted[i].categoryId), categorySource: r.categorySource ?? sorted[i].source,
  }));
  return buildDashboard(buildDashboardSource({
    today, homeCurrency: home, categories, transactions, receipts,
    phoneLedger: {
      importSpans: imports((account) => !off.includes(account)), accounts: [], transferContext: rows,
      excludedPaymentIds: rows.filter((r) => off.includes(r.account)).map((r) => r.id),
    },
  }));
}
const sums = (home: Home, rows: readonly Row[], more: Board = {}) => {
  const { total } = board(home, rows, more);
  return { in: total.income, out: total.expense };
};
/** Each payment's category id when all are sorted together, the same in both orders. */
function sortedIds(rows: readonly Row[]): Record<string, string | null> {
  const ids = (list: readonly Row[]) => {
    const result = sortPayments(list, { categories: ALL });
    return Object.fromEntries(list.map((r, i) => [r.id, result[i].categoryId] as const).sort(([a], [b]) => a < b ? -1 : 1));
  };
  const forwards = ids(rows);
  assert.deepEqual(ids([...rows].reverse()), forwards, "the order of the payments makes no difference");
  return forwards;
}
/** The category of one payment on its own. */
const sortOne = (payment: TransferPayment) => sortPayments([payment], { categories: ALL })[0].categoryId;

// ── DR and CR ─────────────────────────────────────────────────────────────────────────────────────────────

test("DR is money out and CR money in, for dollars and pounds", () => {
  for (const [options, date] of [[USD, (d: number) => `01/${d}/2026`], [GBP, (d: number) => `${d}/01/2026`]] as const) {
    const rows = [[13, "Quarzmart", "DR", "45.20"], [14, "Lumen Rentals", "DR", "150.00"], [15, "Funken Works", "CR", "2100.00"], [16, "Quarz Cafe", "DR", "8.40"]] as const;
    const file = bytes("Date,Description,DR/CR,Amount", ...rows.map(([d, text, mark, amount]) => [date(d), text, mark, amount].join()));
    const first = offered(file, options)[0];
    assert.deepEqual(first.preview.map((t) => Number(t.amount)), [-45.2, -150, 2100, -8.4].slice(0, first.preview.length), "the window shows the direction");
    assert.deepEqual(amounts(read(file, options)), [-45.2, -150, 2100, -8.4]);
    // With the balance beside them: 1000 - 45.20 = 954.80, - 150 = 804.80, + 2100 = 2904.80, - 8.40 = 2896.40.
    const balances = ["954.80", "804.80", "2904.80", "2896.40"];
    const withBalance = bytes("Date,Description,DR/CR,Amount,Balance", ...rows.map(([d, text, mark, amount], i) => [date(d), text, mark, amount, balances[i]].join()));
    assert.deepEqual(amounts(read(withBalance, options)), [-45.2, -150, 2100, -8.4]);
  }
});

test("a file whose first payments are all DR still reads its CR rows as money in", () => {
  const file = bytes("Date,Description,Type,Amount", "02/13/2026,Quarzmart,DR,12.00", "02/14/2026,Quarz Cafe,DR,3.50",
    "02/15/2026,Lumen Rentals,DR,700.00", "02/16/2026,Funken Works,CR,1500.00");
  assert.deepEqual(amounts(read(file, USD)), [-12, -3.5, -700, 1500]);
});

test("the direction words that were known before read as they did", () => {
  for (const [out, income] of [["Debit", "Credit"], ["D", "C"], ["DB", "CR"]]) {
    const file = bytes("Date,Description,Debit/Credit,Amount", `01/13/2026,Quarzmart,${out},45.20`, `01/14/2026,Funken Works,${income},2100.00`, `01/15/2026,Quarz Cafe,${out},8.40`);
    assert.deepEqual(amounts(read(file, USD)), [-45.2, 2100, -8.4], out);
  }
  const german = bytes("Buchungstag;Empfänger;Verwendungszweck;Betrag;Soll/Haben", "13.01.2026;Quarzmarkt;Einkauf;45,20;S", "14.01.2026;Funkenwerk;Lohn;2100,00;H", "15.01.2026;Quarzcafe;Kaffee;8,40;S");
  assert.deepEqual(amounts(read(german, EUR)), [-45.2, 2100, -8.4]);
});

test("in a euro file DR stays an unknown word: no reading turns only some of the amounts", () => {
  const file = bytes("Date;Description;DR/CR;Amount", "13.01.2026;Quarzmarkt;DR;45,20", "14.01.2026;Lumen Wohnen;DR;150,00", "15.01.2026;Funkenwerk;CR;2100,00", "16.01.2026;Quarzcafe;DR;8,40");
  const readings = offered(file, EUR);
  assert.ok(readings.length > 0);
  for (const reading of readings) assert.equal(new Set(amounts(read(file, EUR, reading)).map(Math.sign)).size, 1, String(reading.reason));
});

// ── Card files with positive purchases ────────────────────────────────────────────────────────────────────

// Purchases on the 13th to the 20th: the dates read only one way.
const CARD_ROWS = [["01/13/2026", "01/15/2026", "QUARZMART 0042", "25.10", "Merchandise"], ["01/16/2026", "01/18/2026", "LUMEN FUEL", "40.00", "Gasoline"],
  ["01/19/2026", "01/20/2026", "INTERNET PAYMENT - THANK YOU", "-300.00", "Payments and Credits"], ["01/20/2026", "01/22/2026", "QUARZ CAFE", "6.75", "Restaurants"]];
const CARD_DAYS = ["2026-01-13", "2026-01-16", "2026-01-19", "2026-01-20"];

test("a card file with positive purchases is offered the other way round, on its transaction days", () => {
  const file = bytes("Trans. Date,Post Date,Description,Amount,Category", ...CARD_ROWS.map((r) => r.join()));
  const readings = offered(file, USD);
  assert.ok(readings.length <= 4);
  assert.deepEqual(reasons(readings).slice(0, 2), [null, "invertSign"], "the guess, then the reversed direction");
  assert.deepEqual(amounts(read(file, USD, readings[0])), [25.1, 40, -300, 6.75]);
  const reversed = read(file, USD, readings[1]);
  assert.deepEqual(amounts(reversed), [-25.1, -40, 300, -6.75]);
  for (const one of [read(file, USD), reversed]) {
    assert.deepEqual(days(one), CARD_DAYS);
    assert.deepEqual(one.transactions.map((t) => t.valueDate?.slice(0, 10)), ["2026-01-15", "2026-01-18", "2026-01-20", "2026-01-22"]);
  }
});

test("the transaction day is the payment's day also when the posting column stands first", () => {
  for (const [posted, traded] of [["Post Date", "Trans. Date"], ["Posting Date", "Trans. Date"], ["Post Date", "Transaction Date"], ["Posting Date", "Transaction Date"]]) {
    const file = bytes(`${posted},${traded},Description,Amount,Category`, ...CARD_ROWS.map(([trans, post, ...rest]) => [post, trans, ...rest].join()));
    const reversed = offered(file, USD).find((r) => r.reason === "invertSign");
    assert.ok(reversed, `${posted}, ${traded}`);
    assert.deepEqual(days(read(file, USD)), CARD_DAYS, `${posted}, ${traded}`);
    assert.deepEqual(days(read(file, USD, reversed)), CARD_DAYS);
    assert.deepEqual(amounts(read(file, USD, reversed)), [-25.1, -40, 300, -6.75]);
  }
});

test("days that read both ways: the other date order comes before the reversed direction, and both are there", () => {
  for (const [options, expected] of [[USD, ["2026-02-03", "2026-02-05", "2026-02-09"]], [GBP, ["2026-03-02", "2026-05-02", "2026-09-02"]]] as const) {
    const file = bytes("Trans. Date,Post Date,Description,Amount,Category", "02/03/2026,02/04/2026,QUARZMART 0042,25.10,Merchandise",
      "02/05/2026,02/06/2026,LUMEN FUEL,40.00,Gasoline", "02/09/2026,02/10/2026,PAYMENT THANK YOU,-65.10,Payments");
    const readings = offered(file, options);
    assert.ok(readings.length <= 4);
    assert.deepEqual(reasons(readings).slice(0, 3), [null, "dateFormat", "invertSign"], options.defaultCurrency);
    assert.deepEqual(days(read(file, options, readings[2])), expected);
    assert.deepEqual(amounts(read(file, options, readings[2])), [-25.1, -40, 65.1]);
  }
});

test("the four places in their order: the guess, an open date order, an open number format, the reversed direction", () => {
  // "1,250" is 1250, or 1.25 with a decimal comma; no other amount decides it.
  const rows = (...dates: [string, string][]) => bytes("Trans. Date,Post Date,Description,Amount (USD),Category", `${dates[0].join()},QUARZMART 0042,12,Merchandise`,
    `${dates[1].join()},LUMEN TRAVEL,"1,250",Travel`, `${dates[2].join()},QUARZ STUDIO,40,Services`);
  const open = rows(["02/03/2026", "02/04/2026"], ["02/05/2026", "02/06/2026"], ["02/09/2026", "02/10/2026"]), readings = offered(open, USD);
  assert.deepEqual(reasons(readings), [null, "dateFormat", "numberFormat", "invertSign"]);
  assert.deepEqual(amounts(read(open, USD, readings[3])), [-12, -1250, -40]);
  assert.deepEqual(days(read(open, USD, readings[3])), ["2026-02-03", "2026-02-05", "2026-02-09"]);
  // Days above 12 settle the date order, and the others move up.
  const clear = rows(["02/13/2026", "02/14/2026"], ["02/15/2026", "02/16/2026"], ["02/19/2026", "02/20/2026"]);
  assert.deepEqual(reasons(offered(clear, USD)).slice(0, 3), [null, "numberFormat", "invertSign"]);
});

test("the reversed direction is not offered where the file itself says the direction", () => {
  const marked = bytes("Trans. Date,Description,DR/CR,Amount", "01/13/2026,QUARZMART,DR,25.10", "01/16/2026,FUNKEN WORKS,CR,900.00", "01/19/2026,QUARZ CAFE,DR,6.75");
  const twoColumns = bytes("Trans. Date,Description,Debit,Credit", "01/13/2026,QUARZMART,25.10,", "01/16/2026,FUNKEN WORKS,,900.00", "01/19/2026,QUARZ CAFE,6.75,");
  // 500 - 25.10 = 474.90, + 900 = 1374.90, - 6.75 = 1368.15.
  const withBalance = bytes("Trans. Date,Description,Amount,Balance", "01/13/2026,QUARZMART,-25.10,474.90", "01/16/2026,FUNKEN WORKS,900.00,1374.90", "01/19/2026,QUARZ CAFE,-6.75,1368.15");
  for (const file of [marked, twoColumns, withBalance]) {
    const readings = offered(file, USD);
    assert.ok(!reasons(readings).includes("invertSign"), reasons(readings).join());
    assert.deepEqual(amounts(read(file, USD)), [-25.1, 900, -6.75]);
  }
});

test("ordinary card and bank files keep their first reading", () => {
  const card = bytes("Transaction Date,Post Date,Description,Category,Type,Amount,Memo", "01/13/2026,01/15/2026,QUARZMART,Shopping,Sale,-25.10,",
    "01/16/2026,01/17/2026,LUMEN FUEL,Gas,Sale,-40.00,", "01/19/2026,01/19/2026,Payment Thank You-Mobile,,Payment,300.00,");
  assert.deepEqual([days(read(card, USD)), amounts(read(card, USD))], [["2026-01-13", "2026-01-16", "2026-01-19"], [-25.1, -40, 300]]);
  // With no other day in the file, the posting day is the payment's day.
  const checking = bytes("Posting Date,Description,Amount", "01/13/2026,QUARZMART,-25.10", "01/16/2026,FUNKEN WORKS PAYROLL,900.00", "01/20/2026,LUMEN FUEL,-40.00");
  assert.deepEqual([days(read(checking, USD)), amounts(read(checking, USD))], [["2026-01-13", "2026-01-16", "2026-01-20"], [-25.1, 900, -40]]);
  const german = bytes("Buchungstag;Empfänger;Verwendungszweck;Betrag", "13.01.2026;Quarzmarkt;Einkauf;-25,10", "16.01.2026;Funkenwerk;Lohn;900,00", "19.01.2026;Quarzcafe;Kaffee;-6,75");
  assert.deepEqual([days(read(german, EUR)), amounts(read(german, EUR))], [["2026-01-13", "2026-01-16", "2026-01-19"], [-25.1, 900, -6.75]]);
});

// ── PayPal's German statement file ────────────────────────────────────────────────────────────────────────

const quoted = (cells: readonly string[]) => cells.map((cell) => `"${cell}"`).join();
/** PayPal's statement file: the type stands under `heading`. Rows: code, type, currency, amount, name, the code it belongs to. */
type StatementRow = [code: string, type: string, currency: string, amount: string, name?: string, belongsTo?: string];
const statement = (heading: string, rows: readonly StatementRow[]) => bytes(
  quoted(["Datum", "Uhrzeit", "Zeitzone", heading, "Währung", "Brutto", "Entgelt", "Netto", "Guthaben", "Transaktionscode", "Absender E-Mail-Adresse", "Name", "Name der Bank",
    "Bankkonto", "Versand- und Bearbeitungsgebühr", "Umsatzsteuer", "Rechnungsnummer", "Zugehöriger Transaktionscode"]),
  ...rows.map(([code, type, currency, amount, name = "", belongsTo = ""]) => quoted(["14.02.2026", "10:00:00", "Europe/Berlin", type, currency, amount, "0,00", amount, "0,00", code, "", name, "",
    "", "0,00", "0,00", "", belongsTo])));
const STATEMENT: StatementRow[] = [
  ["QZ-HOLD", "Allgemeine Einbehaltung", "EUR", "-20,00", "Quarzladen"], ["QZ-BUY", "Allgemeine Zahlung", "EUR", "-20,00", "Quarzladen"],
  ["QZ-RELEASE", "Rückbuchung allgemeiner Einbehaltung", "EUR", "20,00", "Quarzladen"], ["QZ-REFUND", "Rückzahlung", "EUR", "5,00", "Quarzladen", "QZ-BUY"],
  ["QZ-DOLLAR", "Allgemeine Zahlung", "USD", "-100,00", "Lumen Tools"], ["QZ-CONV-IN", "Allgemeine Währungsumrechnung", "USD", "100,00", "", "QZ-DOLLAR"],
  ["QZ-CONV-OUT", "Allgemeine Währungsumrechnung", "EUR", "-90,00", "", "QZ-DOLLAR"],
];
const codes = (file: BankFile) => file.transactions.map((t) => t.externalId).sort();

test("in PayPal's German statement a hold and its release go; purchase, refund and both conversion rows stay", () => {
  for (const heading of ["Beschreibung", "Description"]) for (const hold of ["Allgemeine Einbehaltung", "Einbehaltung für offene Autorisierung"]) for (const options of [EUR, GBP]) {
    const rows = STATEMENT.map((r): StatementRow => r[0] === "QZ-HOLD" ? ["QZ-HOLD", hold, r[2], r[3], r[4]] : r);
    for (const list of [rows, [...rows].reverse()]) {
      const file = readBankFile(statement(heading, list), [], options);
      assert.equal(file.format, "paypal");
      assert.deepEqual(codes(file), ["QZ-BUY", "QZ-CONV-IN", "QZ-CONV-OUT", "QZ-DOLLAR", "QZ-REFUND"], `${heading}, ${hold}`);
    }
  }
});

test("under Typ neither half of the general hold's pair stays alone", () => {
  assert.deepEqual(codes(readBankFile(statement("Typ", STATEMENT), [], EUR)), ["QZ-BUY", "QZ-CONV-IN", "QZ-CONV-OUT", "QZ-DOLLAR", "QZ-REFUND"]);
});

test("the statement counts the purchases once: 20 and 90 out, the refund of 5 in", () => {
  const file = readBankFile(statement("Beschreibung", STATEMENT), [], EUR);
  const rows = file.transactions.map((t): Row => ({ ...pay("EUR", t.externalId, "paypal", t.bookingDate.slice(0, 10), Number(t.amount), t.description ?? ""),
    source: "paypal", currency: t.currency, counterparty: t.counterparty, raw: t.raw }));
  assert.deepEqual(sums("EUR", rows), { in: 5, out: 110 });
});

test("a statement without holds keeps every row, whatever a name says", () => {
  const rows: StatementRow[] = [["QZ-1", "Allgemeine Zahlung", "EUR", "-18,90", "Einbehaltung Buchladen"], ["QZ-2", "Rückzahlung", "EUR", "3,50", "Quarzladen"], ["QZ-3", "Handyzahlung", "EUR", "-7,00", "Lumen Fest"]];
  assert.deepEqual(codes(readBankFile(statement("Beschreibung", rows), [], EUR)), ["QZ-1", "QZ-2", "QZ-3"]);
});

test("beside a Type or Typ column a free text never leaves a row out", () => {
  const activity = (type: string, text: string) => bytes(quoted(["Date", "Time", "TimeZone", "Name", "Type", "Status", "Currency", "Gross", "Fee", "Net", "Transaction ID", "Reference Txn ID", "Balance Impact", "Description"]),
    quoted(["2/14/2026", "10:00:00", "Europe/Berlin", "Quarz Shop", type, "Completed", "EUR", "-12.00", "0.00", "-12.00", "QZ-A", "", "Debit", text]),
    quoted(["2/15/2026", "10:00:00", "Europe/Berlin", "Lumen Shop", "Express Checkout Payment", "Completed", "EUR", "-8.00", "0.00", "-8.00", "QZ-B", "", "Debit", "Lamp"]));
  for (const type of ["", "Express Checkout Payment"]) for (const text of ["General Account Hold", "Allgemeine Einbehaltung", "Account Hold for Open Authorization"]) {
    assert.deepEqual(codes(readBankFile(activity(type, text), [], EUR)), ["QZ-A", "QZ-B"], `${type || "blank"}: ${text}`);
  }
  const german = bytes(quoted(["Datum", "Name", "Typ", "Beschreibung", "Währung", "Brutto", "Netto", "Transaktionscode"]),
    quoted(["14.02.2026", "Quarzladen", "", "Allgemeine Einbehaltung", "EUR", "-12,00", "-12,00", "QZ-A"]), quoted(["15.02.2026", "Lumenladen", "Allgemeine Zahlung", "Einbehaltung für offene Autorisierung", "EUR", "-8,00", "-8,00", "QZ-B"]));
  assert.deepEqual(codes(readBankFile(german, [], EUR)), ["QZ-A", "QZ-B"]);
});

// ── Monzo's export with a balance ─────────────────────────────────────────────────────────────────────────

const MONZO_18 = ["Transaction ID", "Date", "Time", "Type", "Name", "Emoji", "Category", "Amount", "Currency", "Local amount", "Local currency", "Notes and #tags",
  "Address", "Receipt", "Description", "Category split", "Money Out", "Money In"];
const MONZO_20 = [...MONZO_18, "Balance", "Balance currency"];
const MONZO_ROWS: [type: string, name: string, amount: string][] = [["Pot transfer", "Holiday jar", "-250.00"], ["Card payment", "Quarz Books", "-12.40"], ["Pot transfer", "Holiday jar", "80.00"], ["Faster payment", "Robin Lumen", "-30.00"]];
function monzo(columns: readonly string[], rows = MONZO_ROWS): Uint8Array {
  let balance = 1000;
  return bytes(columns.join(), ...rows.map(([type, name, amount], i) => {
    balance += Number(amount);
    const cells: Record<string, string> = { "Transaction ID": `tx_0000Quarz${i}`, Date: `${13 + i}/03/2026`, Time: "12:30:00", Type: type, Name: name, Category: "General", Amount: amount, Currency: "GBP",
      "Local amount": amount, "Local currency": "GBP", Description: name, "Money Out": amount.startsWith("-") ? amount : "", "Money In": amount.startsWith("-") ? "" : amount,
      Balance: balance.toFixed(2), "Balance currency": "GBP" };
    return columns.map((column) => cells[column] ?? "").join();
  }));
}
const monzoRows = (columns: readonly string[], home: Home = "GBP") => read(monzo(columns), GBP).transactions.map((t) =>
  pay(home, t.externalId, "monzo", t.bookingDate.slice(0, 10), Number(t.amount), t.description ?? "", { currency: t.currency, counterparty: t.counterparty, raw: t.raw }));

test("Monzo's pot transfers leave the totals in the export with 18 columns and in the one with a balance", () => {
  for (const columns of [MONZO_18, MONZO_20]) {
    const rows = monzoRows(columns);
    assert.deepEqual(rows.map((r) => r.amount), [-250, -12.4, 80, -30]);
    assert.deepEqual(rows.map((r) => sortOne(r) === OWN_TRANSFERS), [true, false, true, false], `${columns.length} columns`);
    assert.deepEqual(sums("GBP", rows), { in: 0, out: 42.4 }, `${columns.length} columns`); // 12.40 + 30.00
  }
});

test("other columns prove nothing: 15, one of the two balance columns, or one more", () => {
  const fifteen = MONZO_18.filter((column) => !["Category split", "Money Out", "Money In"].includes(column));
  for (const columns of [fifteen, [...MONZO_18, "Balance"], [...MONZO_18, "Balance currency"], [...MONZO_20, "Pot"], [...MONZO_18, "Balance", "Pot"]]) {
    const pots = monzoRows(columns).filter((r) => (r.raw as Record<string, string>).Type === "Pot transfer");
    assert.equal(pots.length, 2);
    for (const pot of pots) assert.equal(sortOne(pot), null, `${columns.length} columns, the last one ${columns.at(-1)}`);
  }
});

test("a pot transfer imported under euros stays as it was", () => {
  for (const row of monzoRows(MONZO_20, "EUR").filter((r) => (r.raw as Record<string, string>).Type === "Pot transfer")) assert.notEqual(sortOne(row), OWN_TRANSFERS);
});

// ── The other side's IBAN ─────────────────────────────────────────────────────────────────────────────────

const CURRENT = iban(4711), SAVINGS = iban(4712), THIRD = iban(4713);
const PARTNER_HEADINGS = ["Partner IBAN", "IBAN Partner", "IBAN Empfänger", "IBAN Zahlungsempfänger", "IBAN Zahlungsbeteiligter", "IBAN Auftraggeber", "IBAN Begünstigter", "IBAN Gegenkonto",
  "Payee IBAN", "Counterparty IBAN", "Beneficiary IBAN", "Partner-IBAN", "Empfänger-IBAN"];
const savingsFile = (heading: string, partners: readonly string[] = [CURRENT, CURRENT, CURRENT]) => bytes(`Buchungstag;Name;${heading};Verwendungszweck;Betrag`,
  `13.01.2026;Kim Quarz;${partners[0]};Sparen Januar;200,00`, `13.02.2026;Kim Quarz;${partners[1]};Sparen Februar;200,00`, `16.02.2026;Kim Quarz;${partners[2]};Reparatur;-50,00`);

test("an IBAN column named after the other side is never the person's own account, however often it repeats", () => {
  for (const heading of PARTNER_HEADINGS) {
    const file = savingsFile(heading);
    for (const reading of offered(file, EUR)) assert.equal(reading.layout.columns.accountIban, undefined, `${heading}, ${reading.reason}`);
    const result = read(file, EUR);
    assert.equal(result.account?.iban, undefined, heading);
    assert.deepEqual(result.transactions.map((t) => t.counterpartyIban), [CURRENT, CURRENT, CURRENT], heading);
    assert.deepEqual(amounts(result), [200, 200, -50], heading);
  }
});

test("the same in a file in pounds", () => {
  const file = bytes("Date,Payee,Payee IBAN,Reference,Amount", ...["13/01/2026", "13/02/2026", "16/02/2026"].map((date, i) => `${date},Kim Quarz,${CURRENT},Saving ${i},${["200.00", "200.00", "-50.00"][i]}`));
  const result = read(file, GBP);
  assert.deepEqual([result.account?.iban, result.transactions.map((t) => t.counterpartyIban), amounts(result)], [undefined, [CURRENT, CURRENT, CURRENT], [200, 200, -50]]);
});

test("several partners read as before, and a column of the person's own IBAN stays their account", () => {
  const several = read(savingsFile("Partner IBAN", [CURRENT, THIRD, CURRENT]), EUR);
  assert.deepEqual([several.account?.iban, several.transactions.map((t) => t.counterpartyIban)], [undefined, [CURRENT, THIRD, CURRENT]]);
  for (const heading of ["IBAN Auftragskonto", "IBAN"]) {
    const own = read(savingsFile(heading, [SAVINGS, SAVINGS, SAVINGS]), EUR);
    assert.equal(own.account?.iban, SAVINGS, heading);
    assert.deepEqual(own.transactions.map((t) => t.counterpartyIban), [undefined, undefined, undefined], heading);
  }
});

test("a saved layout keeps what it says; the corrected guess gives new files other ids than the wrong one did", () => {
  const file = savingsFile("Partner IBAN"), guess = offered(file, EUR)[0].layout;
  const { iban: column, ...columns } = guess.columns;
  assert.equal(column, 2);
  const saved: CsvLayout = { ...guess, columns: { ...columns, accountIban: 2 } };
  const old = readBankFile(file, [saved], EUR), fresh = readBankFile(file, [guess], EUR);
  assert.equal(old.account?.iban, CURRENT);
  assert.deepEqual(old.transactions.map((t) => t.counterpartyIban), [undefined, undefined, undefined]);
  const ids = new Set(old.transactions.map((t) => t.externalId));
  assert.equal(ids.size, 3);
  for (const t of fresh.transactions) assert.ok(!ids.has(t.externalId), "another id");
});

test("a savings account whose only partner is the current account: moving money counts nowhere", () => {
  const savings = read(savingsFile("Partner IBAN"), EUR);
  const rows = [
    ...savings.transactions.map((t, i) => pay("EUR", `savings-${i}`, "savings", t.bookingDate.slice(0, 10), Number(t.amount), t.description ?? "", { counterparty: t.counterparty, counterpartyIban: t.counterpartyIban, accountIban: savings.account?.iban })),
    ...([["2026-01-13", -200, "Rücklage Januar"], ["2026-02-13", -200, "Rücklage Februar"], ["2026-02-16", 50, "Zurück"]] as const).map(([date, amount, text], i) =>
      pay("EUR", `current-${i}`, "current", date, amount, text, { counterparty: "Kim Quarz", accountIban: CURRENT })),
    pay("EUR", "books", "current", "2026-02-17", -15, "Quarz Lesestube", { counterparty: "Quarz Lesestube", accountIban: CURRENT }),
  ];
  assert.deepEqual(sums("EUR", rows), { in: 0, out: 15 });
  assert.deepEqual(sums("EUR", [...rows].reverse()), { in: 0, out: 15 });
});

// ── Paying the card's bill ────────────────────────────────────────────────────────────────────────────────

const PAIR = { bill: OWN_TRANSFERS, credit: OWN_TRANSFERS };
type Side = [text: string, fields?: Partial<Row>];
/** A bill of 500 paid by the bank and the card's credit two days later. */
const billAndCredit = (bill: Side, credit: Side, home: Home = "USD") => [
  pay(home, "bill", "checking", "2026-10-19", -500, bill[0], bill[1]), pay(home, "credit", "card", "2026-10-21", 500, credit[0], credit[1]),
];
const CHASE_BILL = "Payment to Chase card ending in 0000 10/19", THANKS = "Payment Thank You-Mobile";
const leaves = (rows: readonly Row[]) => Object.entries(sortedIds(rows)).filter(([, id]) => id === OWN_TRANSFERS).map(([id]) => id);

test("a card bill with both files in leaves the totals as one pair, each side naming the other", () => {
  const rows = [
    pay("USD", "salary", "checking", "2026-10-15", 2000, "FUNKEN WORKS PAYROLL"), pay("USD", "quarz", "card", "2026-10-05", -180, "QUARZWARE 0042"), pay("USD", "lumen", "card", "2026-10-09", -320, "LUMENWARE 0077"),
    ...billAndCredit([CHASE_BILL], [THANKS]),
  ];
  for (const list of [rows, [...rows].reverse()]) {
    const transfers = ownTransfers(list), at = (id: string) => list.findIndex((r) => r.id === id);
    assert.deepEqual(transfers[at("bill")], { rule: "accounts", pairedWith: at("credit") });
    assert.deepEqual(transfers[at("credit")], { rule: "accounts", pairedWith: at("bill") });
    assert.equal(transfers.filter(Boolean).length, 2);
    assert.deepEqual(sums("USD", list), { in: 2000, out: 500 }); // the purchases, 180 + 320
  }
});

test("the ways banks write a card payment", () => {
  for (const text of ["CHASE CARD AUTOPAY", "CREDIT CARD BILL 0000", "CAPITAL ONE CRCARDPMT 3XX1", CHASE_BILL, "AMERICAN EXPRESS ACH PMT M0000", "AMEX EPAYMENT ACH PMT", "BARCLAYCARD PAYMENT",
    "CAPITAL ONE AUTOPAY PYMT", "CHASE CARD BILL PAY", "CITI AUTOPAY PAYMENT 0001", "CITICARD PAYMENT", "DISCOVER E-PAYMENT 0000", "DISCOVER EPAY", "APPLECARD GSBANK PAYMENT 0000000", "APPLE CARD PAYMENT",
    "SYNCHRONY BANK PAYMENT", "COMENITY PAYMENT", "MBNA PAYMENT"]) {
    assert.deepEqual(sortedIds(billAndCredit([text], [THANKS])), PAIR, text);
  }
  for (const text of ["PAYMENT - THANK YOU", "AUTOMATIC PAYMENT - THANK YOU", "AUTOMATIC PAYMENT", "AUTOPAY 0000 PMT", "CAPITAL ONE MOBILE PYMT", "ONLINE PAYMENT 0000", "INTERNET PAYMENT", "DIRECT DEBIT PAYMENT",
    "PAYMENT BY DIRECT DEBIT", "PAYMENT RECEIVED", "ACH DEPOSIT INTERNET TRANSFER FROM ACCOUNT ENDING IN 0000"]) {
    assert.deepEqual(sortedIds(billAndCredit([CHASE_BILL], [text])), PAIR, text);
  }
  assert.deepEqual(sortedIds(billAndCredit(["BARCLAYCARD PAYMENT"], ["PAYMENT, THANK YOU"], "GBP")), PAIR, "in pounds");
  // The words may stand in the name instead of the text.
  assert.deepEqual(sortedIds(billAndCredit(["0419", { counterparty: "American Express Payment" }], ["Ref 0419", { counterparty: "Payment received - thank you" }])), PAIR);
});

test("five days apart, before or after, still pair, also over the end of a month; six days don't", () => {
  for (const [out, back, paired] of [["2026-10-30", "2026-11-04", true], ["2026-11-04", "2026-10-30", true], ["2026-10-30", "2026-10-30", true], ["2026-10-30", "2026-11-05", false], ["2026-11-05", "2026-10-30", false]] as const) {
    const rows = [pay("USD", "bill", "checking", out, -500, CHASE_BILL), pay("USD", "credit", "card", back, 500, THANKS)];
    assert.deepEqual(leaves(rows), paired ? ["bill", "credit"] : [], `${out}, ${back}`);
    assert.deepEqual(sums("USD", rows), paired ? { in: 0, out: 0 } : { in: 500, out: 500 });
  }
});

test("without the card's file the bill counts, and without the bank's file the card's credit does", () => {
  const [bill, credit] = billAndCredit([CHASE_BILL], [THANKS]), purchase = pay("USD", "quarz", "card", "2026-10-05", -500, "QUARZWARE 0042");
  assert.deepEqual(sums("USD", [bill]), { in: 0, out: 500 });
  assert.deepEqual(sums("USD", [purchase, credit]), { in: 500, out: 500 });
  assert.deepEqual(leaves([bill, purchase]), []);
});

test("the pair follows the files that are switched on, without sorting again", () => {
  const rows = [...billAndCredit([CHASE_BILL], [THANKS]), pay("USD", "quarz", "card", "2026-10-05", -420, "QUARZWARE 0042"), pay("USD", "lumen", "card", "2026-10-09", -80, "LUMENWARE 0077")];
  for (const list of [rows, [...rows].reverse()]) {
    assert.deepEqual(sums("USD", list), { in: 0, out: 500 }, "both on: the purchases");
    assert.deepEqual(sums("USD", list, { off: ["card"] }), { in: 0, out: 500 }, "the card's file left out: the bill is their only trace");
    assert.deepEqual(sums("USD", list, { off: ["checking"] }), { in: 500, out: 500 }, "the bank's file left out: the credit counts as on its own");
    assert.deepEqual(sums("USD", list), { in: 0, out: 500 }, "both on again");
  }
});

test("a stored pair ends when another card's file, switched on later, brings a second possible partner", () => {
  const stored = { categorySource: "structural", chosen: OWN_TRANSFERS };
  const rows = [...billAndCredit([CHASE_BILL, stored], [THANKS, stored]), pay("USD", "other", "card-b", "2026-10-20", 500, THANKS)];
  for (const list of [rows, [...rows].reverse()]) {
    assert.deepEqual(sums("USD", list), { in: 1000, out: 500 }, "with two partners nothing is paired");
    assert.deepEqual(sums("USD", list, { off: ["card-b"] }), { in: 0, out: 0 }, "with the other card's file left out the pair holds");
  }
});

test("a person's incoming payment beside an equal card bill keeps counting", () => {
  for (const text of ["Faster payment thank you for January invoice", "Automatic payment January lessons", "Online payment tuition Robin", "Automatic payment rent room 2", "Payment received thank you wages week 4", "Robin Quarz lamp share", "Payment from Robin Quarz"]) {
    const rows = [pay("GBP", "bill", "checking", "2026-01-19", -80, "BARCLAYCARD PAYMENT"), pay("GBP", "credit", "second", "2026-01-20", 80, text)];
    assert.deepEqual(leaves(rows), [], text);
    assert.deepEqual(sums("GBP", rows), { in: 80, out: 80 }, text);
  }
});

test("both rows on one account never pair", () => {
  const rows = [pay("USD", "bill", "checking", "2026-10-19", -100, "Citi payment"), pay("USD", "credit", "checking", "2026-10-20", 100, "Online payment")];
  assert.deepEqual(leaves(rows), []);
  assert.deepEqual(sums("USD", rows), { in: 100, out: 100 });
});

test("money coming back to a card is no bill payment: the word in its text or in the bank's own type column", () => {
  for (const word of ["refund", "return", "reversal", "adjustment", "reward", "cashback", "cash back", "interest", "fee", "loan", "mortgage"]) {
    assert.deepEqual(leaves(billAndCredit([CHASE_BILL], [`Payment thank you ${word}`])), [], word);
    assert.deepEqual(leaves(billAndCredit([CHASE_BILL], [`${word.toUpperCase()} ONLINE PAYMENT`])), [], word);
    assert.deepEqual(leaves(billAndCredit([CHASE_BILL], [THANKS, { raw: { "Transaction Date": "10/21/2026", Description: THANKS, Type: word, Amount: "500.00" } }])), [], `${word} as the type`);
  }
  assert.deepEqual(leaves(billAndCredit([CHASE_BILL], ["QUARZWARE 0042"])), [], "a shop's credit without a payment's words");
  // The type column of an ordinary bill payment is no obstacle.
  assert.deepEqual(sortedIds(billAndCredit([CHASE_BILL], [THANKS, { raw: { "Transaction Date": "10/21/2026", Description: THANKS, Type: "Payment", Amount: "500.00" } }])), PAIR);
});

test("a loan, a mortgage, or a shop that only sounds like a card is no bill", () => {
  for (const text of ["CAPITAL ONE AUTO LOAN PAYMENT", "CITI MORTGAGE PAYMENT", "CREDIT CARD CONSOLIDATION LOAN", "CITIZENS GAS PAYMENT", "DISCOVERY PLUS PAYMENT", "DISCOVER QUARZ MUSEUM", "PURCHASE CARD ENDING IN 0000 QUARZWARE",
    "PAYMENT TO QUARZ GARDENS", "CHECK 1042"]) {
    const rows = billAndCredit([text], [THANKS]);
    assert.deepEqual(leaves(rows), [], text);
    assert.deepEqual(sums("USD", rows), { in: 500, out: 500 }, text);
  }
});

test("with two possible partners nothing is paired", () => {
  const bill = (id: string, date: string) => pay("USD", id, "checking", date, -100, CHASE_BILL), credit = (id: string, account: string, date: string) => pay("USD", id, account, date, 100, THANKS);
  for (const [what, rows, expected] of [
    ["two equal bills in one week", [bill("b1", "2026-10-05"), bill("b2", "2026-10-06"), credit("c1", "card-a", "2026-10-07"), credit("c2", "card-b", "2026-10-08")], { in: 200, out: 200 }],
    ["two bills, one credit", [bill("b1", "2026-10-05"), bill("b2", "2026-10-06"), credit("c1", "card-a", "2026-10-07")], { in: 100, out: 200 }],
    ["one bill, two credits", [bill("b1", "2026-10-05"), credit("c1", "card-a", "2026-10-07"), credit("c2", "card-b", "2026-10-08")], { in: 200, out: 100 }],
    // The second bill is four days after the first credit, so both sides in the middle have two partners.
    ["a chain", [bill("b1", "2026-10-01"), credit("c1", "card-a", "2026-10-02"), bill("b2", "2026-10-06"), credit("c2", "card-a", "2026-10-07")], { in: 200, out: 200 }],
  ] as const) {
    assert.deepEqual(leaves(rows), [], what);
    assert.deepEqual(sums("USD", rows), expected, what);
  }
  const months = [bill("b1", "2026-10-05"), credit("c1", "card-a", "2026-10-06"), bill("b2", "2026-11-05"), credit("c2", "card-a", "2026-11-06")];
  assert.deepEqual(leaves(months), ["b1", "b2", "c1", "c2"], "equal bills a month apart each have one partner");
});

test("other amounts, other currencies and euros don't pair", () => {
  const [bill, credit] = billAndCredit([CHASE_BILL], [THANKS]);
  for (const [what, rows] of [
    ["a cent more", [bill, { ...credit, amount: 500.01 }]], ["another currency", [bill, { ...credit, currency: "GBP" }]], ["both in euros", [{ ...bill, currency: "EUR" }, { ...credit, currency: "EUR" }]],
    ["imported under euros", billAndCredit([CHASE_BILL], [THANKS], "EUR")], ["one side imported under euros", [bill, { ...credit, homeAtImport: "EUR" }]],
    ["one side without a home", [{ ...bill, homeAtImport: undefined }, credit]],
  ] as [string, Row[]][]) assert.deepEqual(leaves(rows), [], what);
  assert.deepEqual(sums("EUR", billAndCredit([CHASE_BILL], [THANKS], "EUR")), { in: 500, out: 500 });
});

test("pairs by IBAN go first and leave the card bill its one partner", () => {
  const rows = [
    pay("GBP", "to-second", "checking", "2026-03-10", -100, "CREDIT CARD PAYMENT", { accountIban: CURRENT, counterpartyIban: SAVINGS }),
    pay("GBP", "from-first", "second", "2026-03-10", 100, "PAYMENT RECEIVED THANK YOU", { accountIban: SAVINGS, counterpartyIban: CURRENT }),
    pay("GBP", "bill", "checking", "2026-03-11", -100, "BARCLAYCARD PAYMENT", { accountIban: CURRENT }), pay("GBP", "credit", "card", "2026-03-12", 100, "PAYMENT, THANK YOU"),
  ];
  for (const list of [rows, [...rows].reverse()]) {
    const partner = Object.fromEntries(ownTransfers(list).map((t, i) => [list[i].id, t && "pairedWith" in t ? list[t.pairedWith].id : null]));
    assert.deepEqual(partner, { "to-second": "from-first", "from-first": "to-second", bill: "credit", credit: "bill" });
  }
});

test("a learned rule for either name doesn't break up the pair, as with every pair of accounts", () => {
  const rows = billAndCredit([CHASE_BILL], [THANKS]), learned = learn(learn({}, rows[0], "shopping"), rows[1], "other-income");
  assert.deepEqual(sortPayments(rows, { categories: ALL, learned }).map((r) => r.categoryId), [OWN_TRANSFERS, OWN_TRANSFERS]);
  assert.deepEqual(sortPayments(rows.slice(0, 1), { categories: ALL, learned }).map((r) => r.categoryId), ["shopping"], "alone the rule decides");
});

test("a side sorted by hand or with a repayment link is left alone, and then the other side is no pair either", () => {
  const purchase = pay("USD", "quarz", "card", "2026-10-05", -500, "QUARZWARE 0042");
  const friend = pay("USD", "friend", "checking", "2026-10-22", 200, "Robin Quarz lamp share", { paysBack: [{ payment: "bill", amount: 200 }] });
  for (const categorySource of ["manual", "single", "apart"]) {
    const chosen = { categorySource, chosen: "shopping" };
    const byHand = billAndCredit([CHASE_BILL, chosen], [THANKS]);
    assert.deepEqual(leaves(byHand), [], `the bill, ${categorySource}`);
    assert.deepEqual(sums("USD", byHand), { in: 500, out: 500 });
    assert.deepEqual(leaves(billAndCredit([CHASE_BILL], [THANKS, chosen])), [], `the credit, ${categorySource}`);
  }
  assert.deepEqual(leaves([purchase, ...billAndCredit([CHASE_BILL], [THANKS, { paysBack: [{ payment: "quarz", amount: 500 }] }])]), [], "the credit pays something back");
  assert.deepEqual(leaves([friend, ...billAndCredit([CHASE_BILL], [THANKS])]), [], "somebody pays part of the bill back");
});

// ── Savings, loans, fees and income ───────────────────────────────────────────────────────────────────────

type Line = [who: string, text: string, amount: number];
const euro = ([who, text, amount]: Line, id = "p", date = "2026-05-04") => pay("EUR", id, "giro", date, amount, text, { counterparty: who });
const SAVINGS_LIST = "savings-investing";

test("a loan payment at a Bausparkasse has no category and counts", () => {
  const loans: Line[] = [["Bausparkasse Schwäbisch Hall AG", "Darlehensrate 05/2026 Zins und Tilgung", -870], ["Wüstenrot Bausparkasse AG", "Annuitaet Darlehen 4711", -650], ["Wüstenrot Bausparkasse AG", "Annuität Mai", -650],
    ["Bausparkasse Schwäbisch Hall AG", "Vorausdarlehen Zinsen Mai", -310], ["Bausparkasse Schwäbisch Hall AG", "Tilgungsrate Mai", -240], ["Bausparkasse Schwäbisch Hall AG", "Tilgung Vertrag 4711", -240]];
  for (const line of loans) {
    assert.equal(sortOne(euro(line)), null, line.join());
    assert.deepEqual(sums("EUR", [euro(line)]), { in: 0, out: -line[2] }, line.join());
  }
});

test("no later automatic step sorts the loan payment, and the person's own choice is learned as usual", () => {
  const loan = euro(["Bausparkasse Quarzhain", "Darlehensrate Mai", -870]);
  const localPlaces: LocalPlacesData = { version: 1, attribution: "test", source: "fictional", dataDate: "2026-01-01", categories: ["eating-out"], towns: ["quarzhain"], rows: [["bausparkasse quarzhain", 0, []]] };
  assert.equal(findLocalPlace(loan, localPlaces)?.categoryId, "eating-out", "the list of places does hold the name");
  assert.deepEqual(sortPayments([loan], { categories: ALL, localPlaces }), [{ categoryId: null, source: null }]);
  assert.deepEqual(sortPayments([loan], { categories: ALL, localPlaces, learned: learn({}, loan, "rent") }), [{ categoryId: "rent", source: "learned" }]);
});

test("a fee at a Bausparkasse or broker is a fee", () => {
  for (const line of [["BHW Bausparkasse AG", "Jahresentgelt 2026", -12], ["Wüstenrot Bausparkasse AG", "Kontogebuehr", -9.6], ["Scalable Capital", "Gebuehr Mai", -4.99], ["Scalable Capital", "Gebühr Mai", -4.99], ["Lumenbank", "Kontofuehrungsentgelt Tagesgeld", -3]] as Line[]) {
    assert.equal(sortOne(euro(line)), "fees", line.join());
    assert.deepEqual(sums("EUR", [euro(line)]), { in: 0, out: -line[2] });
  }
});

test("interest, dividends and distributions are income", () => {
  for (const line of [["Lumenbank", "Zinsgutschrift Tagesgeld", 10], ["Union Investment", "Ausschuettung UniQuarz", 20], ["Union Investment", "Ausschüttung UniQuarz", 20], ["Deka Investment", "Ertragsausschüttung", 15],
    ["Lumenbank", "Dividende Vanguard FTSE All-World ETF", 30], ["Lumenbank", "Wertpapierertrag ISHARES CORE ETF", 8], ["Lumenbank", "Habenzinsen Tagesgeld", 4], ["Lumenbank", "Ertragsgutschrift ISHARES CORE ETF", 6]] as Line[]) {
    assert.equal(sortOne(euro(line)), "interest-dividends", line.join());
    assert.deepEqual(sums("EUR", [euro(line)]), { in: line[2], out: 0 });
  }
});

test("saving, buying, selling and payouts stay under Savings & investing and out of the totals", () => {
  for (const line of [
    ["Bausparkasse Schwäbisch Hall AG", "Sparbeitrag Mai inkl. Kontogebuehr", -100], ["Bausparkasse Schwäbisch Hall AG", "Vertrag 123 Rate November", -100], ["Bausparkasse Schwäbisch Hall AG", "Tilgungsersatz Vertrag 123", -150],
    ["Bausparkasse Schwäbisch Hall AG", "Spar- und Tilgungsbeitrag", -150], ["Bausparkasse Schwäbisch Hall AG", "Sparrate zum Darlehen 4711", -80], ["Bausparkasse Schwäbisch Hall AG", "Auszahlung Darlehen", 50000],
    ["Union Investment", "Kauf UniQuarz 500,00 Gebuehr 4,90", -500], ["Scalable Capital", "Sparplan ohne Gebuehr", -50], ["Lumenbank", "Tagesgeld Ruecklage Kreditrate", -300],
    ["Lumenbank", "Festgeld Faelligkeit Rueckzahlung inkl. Zinsertrag", 1034.5], ["Bausparkasse Schwäbisch Hall AG", "Auszahlung Bausparvertrag inkl. Habenzinsen", 15000],
    ["Union Investment", "Verkauf Fonds inkl. Ausschuettung", 2400], ["Bausparkasse Schwäbisch Hall AG", "Zuteilung Guthaben und Habenzinsen", 12000], ["Bausparkasse Schwäbisch Hall AG", "Zinsgutschrift Bausparvertrag", 41],
    ["Union Investment", "Ausschüttung Kapitalrückfluss", 700], ["Union Investment", "Ausschuettung Kapitalrueckzahlung", 700], ["Lumenbank", "Sparbuch Zinsgutschrift", 3.2],
  ] as Line[]) {
    assert.equal(sortOne(euro(line)), SAVINGS_LIST, line.join());
    assert.deepEqual(sums("EUR", [euro(line)]), { in: 0, out: 0 }, line.join());
  }
  // A move between the person's own accounts leaves the totals under either name.
  assert.deepEqual(sums("EUR", [euro(["Lumenbank", "Umbuchung Tagesgeld fuer Darlehen", -400])]), { in: 0, out: 0 });
});

test("payments that were right before stay as they were", () => {
  assert.equal(sortOne(euro(["LBS Süd", "Darlehensrate Mai", -500])), null);
  assert.equal(sortOne(euro(["Lumenbank", "Darlehensrate Mai Zins und Tilgung", -500])), null);
  assert.equal(sortOne(euro(["Lumenbank", "Kontofuehrungsentgelt", -4])), "fees");
  assert.equal(sortOne(euro(["Lumenbank", "Zinsertrag", 5])), "interest-dividends");
});

test("a month with a loan, saving, a fee and interest adds up", () => {
  const rows = ([["Funkenwerk", "Gehalt Mai", 2500], ["Bausparkasse Schwäbisch Hall AG", "Darlehensrate Zins und Tilgung", -870], ["Bausparkasse Schwäbisch Hall AG", "Sparbeitrag Mai", -100],
    ["BHW Bausparkasse AG", "Jahresentgelt", -12], ["Lumenbank", "Zinsgutschrift Tagesgeld", 10]] as Line[]).map((line, i) => euro(line, `p${i}`));
  assert.deepEqual(sums("EUR", rows), { in: 2510, out: 882 }); // 2500 + 10; 870 + 12
});

// ── Cash ──────────────────────────────────────────────────────────────────────────────────────────────────

const entry = (id: string, total: number, date = "2026-05-06", currency: Home = "EUR"): SourceReceipt =>
  ({ id, date, total, currency, method: "cash", category: nameOf("groceries"), shop: "Wochenmarkt", paymentId: null, kind: "manual" });
/** What the month's spending is with this payment and 30 spent in cash two days later, and whether the Cash page has it as a withdrawal. */
function withCash(row: Row, home: Home, total = 30, more: Board = {}) {
  const result = board(home, [row], { ...more, receipts: [entry("cash-entry", total, "2026-05-06", home)] });
  return { out: result.total.expense, withdrawal: result.cash!.movements.some((m) => m.id === row.id && m.kind === "withdrawal") };
}
type CashLine = [home: Home, text: string, who?: string];
const cashRow = ([home, text, who]: CashLine, amount = -100, fields: Partial<Row> = {}) => pay(home, "p", "giro", "2026-05-04", amount, text, { counterparty: who ?? null, ...fields });

test("a withdrawal is one, whichever shop the machine stands in, and cash spent from it counts once", () => {
  for (const line of [["EUR", "Bargeldauszahlung EDEKA MARKT"], ["EUR", "Bargeldauszahlung VISA Card ALDI SUED", "ING"], ["EUR", "Bargeldabhebung", "Shell Deutschland"], ["EUR", "Geldautomat REWE Quarzhausen"],
    ["EUR", "05.11/12.34UHR MUSTERSTADT", "GA NR00001234 BLZ12345678 0"], ["GBP", "ATM WITHDRAWAL LIDL QUARZFORD"], ["USD", "ATM WITHDRAWAL SHELL 0042"], ["GBP", "CASH WITHDRAWAL TESCO 1234"], ["GBP", "LNK TESCO EXPRESS"],
    ["GBP", "CASHPOINT SAINSBURYS"], ["GBP", "LINK CASHPOINT"], ["EUR", "Bargeldauszahlung 100,00 inkl. Entgelt 5,00"], ["USD", "ATM WITHDRAWAL 100.00 FEE 3.00"], ["USD", "ATM WITHDRAWAL FEE FREE BANK"]] as CashLine[]) {
    assert.equal(sortOne(cashRow(line)), "cash", line.join());
    assert.deepEqual(withCash(cashRow(line), line[0]), { out: 100, withdrawal: true }, line.join());
  }
});

test("a machine's fee is a fee and no cash: 5 for the fee and 8 spent from elsewhere", () => {
  for (const line of [["USD", "NON-CHASE ATM FEE-WITH"], ["USD", "ATM SURCHARGE 0042"], ["USD", "ATM WITHDRAWAL FEE"], ["EUR", "Entgelt für Abhebung am Geldautomat"], ["EUR", "Gebühr Geldautomat"], ["EUR", "Gebuehr Bargeldauszahlung"],
    ["EUR", "Kontoführungsentgelt inkl. Geldautomat"]] as CashLine[]) {
    assert.equal(sortOne(cashRow(line, -5)), "fees", line.join());
    assert.deepEqual(withCash(cashRow(line, -5), line[0], 8), { out: 13, withdrawal: false }, line.join());
  }
});

test("a purchase that names cash back keeps its shop and is no withdrawal", () => {
  for (const line of [["EUR", "62,00 davon Bargeldauszahlung 50,00", "LIDL"], ["GBP", "TESCO STORES 1234 CASH BACK 50.00"], ["USD", "KROGER 0042 PURCHASE W/CASH BACK 50.00"]] as CashLine[]) {
    assert.equal(sortOne(cashRow(line, -62)), "groceries", line.join());
    assert.deepEqual(withCash(cashRow(line, -62), line[0]), { out: 92, withdrawal: false }, line.join());
  }
});

test("the short names of the list work as before, and look-alikes are no withdrawals", () => {
  for (const line of [["EUR", "Abhebung 04.05."], ["EUR", "ATM Quarzhausen"]] as CashLine[]) {
    assert.equal(sortOne(cashRow(line)), "cash", line.join());
    assert.deepEqual(withCash(cashRow(line), line[0]), { out: 100, withdrawal: true }, line.join());
  }
  for (const [line, category] of [[["EUR", "Einkauf 0042", "EDEKA MARKT"], "groceries"], [["GBP", "TESCO STORES 1234 LNK 99"], "groceries"], [["EUR", "GA NR12 BLZ1234"], null], [["EUR", "Kartenzahlung Quarzladen"], null]] as [CashLine, string | null][]) {
    assert.equal(sortOne(cashRow(line)), category, line.join());
    assert.deepEqual(withCash(cashRow(line), line[0]), { out: 130, withdrawal: false }, line.join());
  }
});

test("cash paid in is no withdrawal", () => {
  const row = cashRow(["EUR", "Bargeldeinzahlung Geldautomat"], 100);
  assert.deepEqual(withCash(row, "EUR"), { out: 30, withdrawal: false });
});

const PLAIN: CashLine = ["EUR", "Auszahlung girocard 0042"];
test("a payment the person put under Cash withdrawals pays for cash entries", () => {
  for (const categorySource of ["manual", "single", "apart"]) {
    assert.deepEqual(withCash(cashRow(PLAIN, -100, { categorySource, chosen: "cash" }), "EUR"), { out: 100, withdrawal: true }, categorySource);
    assert.deepEqual(withCash(cashRow(["GBP", "QUARZFORD HIGH ST 0042"], -100, { categorySource, chosen: "cash" }), "GBP"), { out: 100, withdrawal: true }, categorySource);
  }
  // The category is known by its id, whatever the person calls it.
  const renamed = CATEGORIES.map((c) => c.id === "cash" ? { ...c, name: "Purse" } : c);
  assert.deepEqual(withCash(cashRow(PLAIN, -100, { categorySource: "manual", chosen: "cash" }), "EUR", 30, { categories: renamed }), { out: 100, withdrawal: true });
});

test("a rule's or the list's choice, another category, or money in makes no withdrawal", () => {
  assert.deepEqual(withCash(cashRow(PLAIN), "EUR"), { out: 130, withdrawal: false });
  for (const categorySource of ["learned", "starter", "receipt"]) assert.deepEqual(withCash(cashRow(PLAIN, -100, { categorySource, chosen: "cash" }), "EUR"), { out: 130, withdrawal: false }, categorySource);
  assert.deepEqual(withCash(cashRow(PLAIN, -100, { categorySource: "manual", chosen: "gifts" }), "EUR"), { out: 130, withdrawal: false });
  assert.deepEqual(withCash(cashRow(PLAIN, 100, { categorySource: "manual", chosen: "cash" }), "EUR"), { out: 30, withdrawal: false });
});

test("the text decides over the category: a withdrawal under any category, never a fee or a purchase with cash back", () => {
  const byHand = (line: CashLine, amount: number, chosen: string) => cashRow(line, amount, { categorySource: "manual", chosen });
  assert.deepEqual(withCash(byHand(["EUR", "Bargeldauszahlung EDEKA MARKT"], -100, "groceries"), "EUR"), { out: 100, withdrawal: true });
  assert.deepEqual(withCash(byHand(["EUR", "Gebühr Geldautomat"], -5, "cash"), "EUR", 8), { out: 13, withdrawal: false });
  assert.deepEqual(withCash(byHand(["EUR", "62,00 davon Bargeldauszahlung 50,00", "LIDL"], -62, "cash"), "EUR"), { out: 92, withdrawal: false });
});

test("a repayment link to a payment put under Cash withdrawals stays valid", () => {
  const paid = cashRow(PLAIN, -100, { categorySource: "manual", chosen: "cash" });
  const back = pay("EUR", "back", "giro", "2026-05-08", 40, "Anteil", { counterparty: "Robin Quarz", paysBack: [{ payment: "p", amount: 40 }] });
  const result = board("EUR", [paid, back], { receipts: [] });
  assert.equal(result.paybacksIgnored, undefined);
  assert.deepEqual([result.total.income, result.total.expense], [0, 60]);
  // A payment whose text says withdrawal can't be paid back, as before.
  const machine = board("EUR", [cashRow(["EUR", "Bargeldauszahlung Geldautomat"]), back], { receipts: [] });
  assert.deepEqual(machine.paybacksIgnored, [{ from: "back", to: "p", reason: "target-withdrawal" }]);
});

// ── Wages from a shop ─────────────────────────────────────────────────────────────────────────────────────

const shopPay = (home: Home, amount: number, text: string) => sortOne(pay(home, "p", "checking", "2026-05-28", amount, text));

test("wages from a shop are salary, for dollars and pounds", () => {
  for (const [home, text] of [["GBP", "MCDONALDS RESTAURANTS WAGES"], ["USD", "STARBUCKS CORP PAYROLL 0042"], ["GBP", "GREGGS SALARY MAY"], ["USD", "WALMART PAYROLL"], ["GBP", "TESCO STORES WAGES"]] as const) assert.equal(shopPay(home, 1180, text), "salary", text);
});

test("a shop's refund, a purchase, a bare direct deposit and euro statements are no wages", () => {
  for (const [bad, word] of [["REFUND", "PAYROLL"], ["REIMBURSEMENT", "PAYROLL"], ["RETURN", "PAYROLL"], ["REVERSAL", "WAGES"]]) assert.equal(shopPay("USD", 12, `STARBUCKS ${word} ${bad}`), "coffee-snacks", bad);
  assert.equal(shopPay("USD", -12, "STARBUCKS PAYROLL CARD 0042"), "coffee-snacks");
  assert.equal(shopPay("GBP", -8, "MCDONALDS WAGES"), "eating-out");
  assert.equal(shopPay("USD", 12, "STARBUCKS STORE 0042"), "coffee-snacks");
  assert.notEqual(shopPay("USD", 900, "STARBUCKS DIRECT DEP"), "salary");
  assert.equal(shopPay("EUR", 1180, "MCDONALDS RESTAURANTS WAGES"), "eating-out");
  assert.equal(shopPay("EUR", 900, "STARBUCKS CORP PAYROLL 0042"), "coffee-snacks");
});

// ── Names ─────────────────────────────────────────────────────────────────────────────────────────────────

test("the power company, the health insurer, pay at pump and the subway's fare gates have their categories", () => {
  for (const [home, text, category] of [["USD", "PEPCO PAYMENTUS BILL PAY", "utilities"], ["USD", "PEPCO PAYMENT 0042", "utilities"], ["USD", "HUMANA INC PREMIUM", "insurance"], ["USD", "HUMANA INSURANCE 0042", "insurance"], ["GBP", "TESCO PAY AT PUMP 1234", "car-fuel"],
    ["USD", "MTA*NYCT PAYGO", "bus-train"]] as const) assert.equal(shopPay(home, -42, text), category, text);
});

test("the shops of the same or similar names stay what they were", () => {
  for (const [home, text, category] of [["EUR", "PEPCO 12 WARSZAWA", "shopping"], ["GBP", "TESCO STORES 1234", "groceries"], ["USD", "SUBWAY 0042 QUARZTOWN", "eating-out"]] as const) assert.equal(shopPay(home, -42, text), category, text);
});

// ── Receipts: dates in dollars ────────────────────────────────────────────────────────────────────────────

/** A receipt's lines as the phone sends them, under a home currency or without one. */
const slip = (home: Home | undefined, lines: readonly string[], registerCodes: string[] = []) => readReceipt({
  observations: ["Quarz Market", ...lines].map((text, i) => ({ text, x: 0.05, y: 0.05 + i * 0.03, width: 0.9, height: 0.02 })), codes: registerCodes, ...(home ? { assumedCurrency: home } : {}),
});
const dateOf = (home: Home | undefined, ...lines: string[]) => { const r = slip(home, lines); return [r.date, r.sure.date]; };
const JANUARY_4 = ["2027-01-04", false], APRIL_1 = ["2027-04-01", false];

test("an American's receipt without a currency reads the month first, still marked as not sure", () => {
  for (const total of ["TOTAL 5.84", "TOTAL $5.84", "TOTAL USD 5.84"]) for (const date of ["01/04/27", "01/04/2027"]) {
    assert.deepEqual(dateOf("USD", "MILK 2.50", "BREAD 3.34", total, "VISA 5.84", `${date} 10:22`), JANUARY_4, `${total}, ${date}`);
  }
  // Dollars only from the prices above the total.
  assert.deepEqual(dateOf("USD", "MILK $2.50", "BREAD $3.34", "TOTAL 5.84", "01/04/27 10:22"), JANUARY_4);
  // "ALL" is a word here, not a currency.
  assert.deepEqual(dateOf("USD", "MILK 2.50", "TOTAL 2.50", "ALL SALES FINAL", "01/04/27 10:22"), JANUARY_4);
});

test("another currency anywhere on the slip keeps the day first", () => {
  for (const other of ["TEA £3.50", "TEA GBP 3.50", "TEA €3.50", "TEA EUR 3.50", "TEA CAD 3.50", "TEA CHF 3.50"]) assert.deepEqual(dateOf("USD", other, "TOTAL 3.50", "01/04/27 10:22"), APRIL_1, other);
  for (const total of ["TOTAL £3.50", "TOTAL EUR 3.50"]) assert.deepEqual(dateOf("USD", total, "01/04/27 10:22"), APRIL_1, total);
});

test("receipts in pounds and euros, and dates that read one way, stay as they were", () => {
  for (const home of ["GBP", "EUR", undefined] as const) {
    assert.deepEqual(dateOf(home, "MILK 2.50", "TOTAL 2.50", "01/04/27 10:22"), APRIL_1, home);
    assert.deepEqual(dateOf(home, "MILK 2.50", "TOTAL 2.50", "14/01/27 10:22"), ["2027-01-14", true], home);
  }
  assert.deepEqual(dateOf("USD", "MILK 2.50", "TOTAL 2.50", "01/14/27 10:22"), ["2027-01-14", true]);
  assert.deepEqual(dateOf("USD", "MILK 2.50", "TOTAL 2.50", "14/01/27 10:22"), ["2027-01-14", true]);
});

// ── Receipts: cash against the total ──────────────────────────────────────────────────────────────────────

const PATHS = ["EUR", "GBP", "USD", undefined] as const;
const totalOf = (home: Home | undefined, lines: readonly string[], registerCodes?: string[]) => { const r = slip(home, lines, registerCodes); return [r.total, r.sure.total]; };

test("cash that differs from the total, with no change printed, marks the total and leaves its value", () => {
  for (const [lines, total] of [
    [["SUMME 60,00", "Gutschein 50,00", "BAR 10,00"], 60], [["SUMME 34,00", "Trinkgeld 4,00", "Bar 38,00"], 34], [["TOTAL 20.00", "GIFT CARD 15.00", "CASH 5.00"], 20], [["SUMME 18,00", "BAR 20,00"], 18],
  ] as [string[], number][]) for (const home of PATHS) assert.deepEqual(totalOf(home, lines), [total, false], `${home}: ${lines.join(" / ")}`);
  assert.deepEqual(totalOf("GBP", ["NET TOTAL £20.00", "TOTAL INC VAT £24.00", "Cash £24.00"]), [20, false]);
});

test("cash that fits, cash with its change, and cards stay sure", () => {
  for (const [lines, total] of [[["SUMME 18,00", "BAR 18,00"], 18], [["SUMME 18,00", "BAR 20,00", "Rückgeld 2,00"], 18], [["TOTAL 18.00", "CASH 20.00", "CHANGE 2.00"], 18], [["TOTAL 18.00", "VISA 18.00"], 18], [["CASHIER 12", "TOTAL 18.00", "VISA 18.00"], 18]] as [string[], number][]) {
    for (const home of PATHS) assert.deepEqual(totalOf(home, lines), [total, true], `${home}: ${lines.join(" / ")}`);
  }
});

// ── Receipts: the register's code ─────────────────────────────────────────────────────────────────────────

/** A register's code; its times are UTC, so 09:01 is 10:01 in Germany in January. */
const registerCode = (gross: string, paid = `${gross}:Bar`) =>
  `V0;QUARZ-1;Kassenbeleg-V1;Beleg^${gross}_0.00_0.00_0.00_0.00^${paid};1;2;2027-01-05T09:00:00.000Z;2027-01-05T09:01:00.000Z;ecdsa-plain-SHA256;unixTime;U0lH;S0VZ`;

test("a register code's total stays sure whatever cash is printed", () => {
  for (const home of PATHS) assert.deepEqual(totalOf(home, ["SUMME 34,00", "BAR 40,00", "05.01.2027 10:01"], [registerCode("34.00")]), [34, true], home);
});

test("a register code of zero or less keeps its date and gives no total", () => {
  for (const home of PATHS) for (const gross of ["-29.99", "0.00"]) for (const lines of [["Retoure Lampe -29,99", "SUMME -29,99", "BAR -29,99"], ["Retoure Lampe 29,99", "SUMME 29,99", "BAR 29,99"], ["Retoure"]]) {
    const reading = slip(home, lines, [registerCode(gross)]), what = `${home}, ${gross}: ${lines.join(" / ")}`;
    assert.deepEqual([reading.total, reading.sure.total], [null, false], what);
    assert.deepEqual([reading.from, reading.date], ["code", "2027-01-05"], what);
  }
});

test("an ordinary register code still wins over the printed total", () => {
  for (const home of PATHS) {
    const reading = slip(home, ["SUMME 28,99", "BAR 28,99"], [registerCode("29.99")]);
    assert.deepEqual([reading.total, reading.sure.total, reading.currency, reading.date, reading.from], [29.99, true, "EUR", "2027-01-05", "code"], home);
  }
});

// ── Bank lines to PayPal without a counterpart ────────────────────────────────────────────────────────────

const toPaypal = (id: string, date: string, amount: number, fields: Partial<Row> = {}) =>
  pay("EUR", id, "giro", date, amount, "PP.1001.PP . Ihr Einkauf", { counterparty: "PayPal Europe S.a.r.l. et Cie S.C.A", ...fields });
const onPaypal = (id: string, date: string, amount: number, fields: Partial<Row> = {}) =>
  pay("EUR", id, "paypal", date, amount, "Quarz Shop", { source: "paypal", counterparty: "Quarz Shop", raw: { Type: "Express Checkout Payment", "Transaction ID": id }, ...fields });
const funding = (id: string, date: string, amount: number, purchase: string) => onPaypal(id, date, amount,
  { counterparty: null, description: "Bank Deposit to PP Account", raw: { Type: "Bank Deposit to PP Account", "Transaction ID": id, "Reference Txn ID": purchase } });
const conversionRow = (id: string, date: string, amount: number, currency: string, purchase: string) => onPaypal(id, date, amount,
  { currency, counterparty: null, description: "General Currency Conversion", raw: { Type: "General Currency Conversion", "Transaction ID": id, "Reference Txn ID": purchase } });

/** The answer for each bank line, the same in both orders. PayPal's file covers March to June unless a case says otherwise. */
function answers(rows: readonly Row[], span: Partial<ImportSpan> = {}): Record<string, string> {
  const coverage = { today: "2026-12-31", importSpans: [{ accountId: "paypal", source: "paypal", firstDay: "2026-03-01", lastDay: "2026-06-30", isIncluded: true, ...span } as ImportSpan] };
  const ask = (list: readonly Row[]) => {
    const before = structuredClone(list), result = paypalAnswers(list, coverage.importSpans, coverage.today), topUps = paypalTopUps(list, coverage);
    assert.deepEqual(list, before, "the payments are not changed");
    assert.equal(result.length, list.length);
    assert.deepEqual(result.map((answer) => answer !== "notCovered"), topUps, "an answer exactly for the lines that are left out");
    list.forEach((r, i) => { if (r.source === "paypal") assert.equal(result[i], "notCovered", r.id); });
    return Object.fromEntries(list.map((r, i) => [r.id, result[i]] as const).filter((_, i) => list[i].source === "bank").sort(([a], [b]) => a < b ? -1 : 1));
  };
  const forwards = ask(rows);
  assert.deepEqual(ask([...rows].reverse()), forwards, "the order of the payments makes no difference");
  return forwards;
}

test("PayPal lines: an ordinary debit has its funding row or its purchase", () => {
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -80), funding("fund", "2026-03-10", 80, "buy"), toPaypal("line", "2026-03-12", -80)]), { line: "matched" });
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -80), toPaypal("line", "2026-03-12", -80)]), { line: "matched" });
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -80), funding("fund", "2026-03-10", 50, "buy"), toPaypal("line", "2026-03-12", -50)]), { line: "matched" }, "30 from the balance, 50 from the bank");
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -80), toPaypal("line", "2026-03-12", -50)]), { line: "unmatched" }, "the same without a funding row");
});

test("PayPal lines: somebody else's debits have no counterpart", () => {
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -80), toPaypal("mine", "2026-03-12", -80), toPaypal("theirs", "2026-03-12", -47)]), { mine: "matched", theirs: "unmatched" });
  // The same amount twice: my purchase stands for one line only, also when it has a funding row.
  const twice = [toPaypal("early", "2026-03-11", -12.99), toPaypal("late", "2026-03-20", -12.99)];
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -12.99), ...twice]), { early: "matched", late: "unmatched" }, "the nearest day first");
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -12.99), funding("fund", "2026-03-10", 12.99, "buy"), ...twice]), { early: "matched", late: "unmatched" });
  // Two purchases, one with a funding row: the funding row stands for one line, the other purchase for the other.
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -12.99), funding("fund", "2026-03-10", 12.99, "buy"), onPaypal("second", "2026-03-19", -12.99), ...twice]), { early: "matched", late: "matched" });
});

test("PayPal lines: the edge days of a file", () => {
  assert.deepEqual(answers([onPaypal("first", "2026-03-04", -10), toPaypal("before", "2026-03-02", -49), onPaypal("last", "2026-06-28", -26), toPaypal("after", "2026-06-30", -75)]), { after: "unmatched", before: "unmatched" });
});

test("PayPal lines: from 45 days before the line to 3 days after", () => {
  for (const [bought, debited, answer] of [["2026-04-01", "2026-05-01", "matched"], ["2026-04-01", "2026-05-16", "matched"], ["2026-04-01", "2026-05-17", "unmatched"], ["2026-04-04", "2026-04-01", "matched"], ["2026-04-05", "2026-04-01", "unmatched"]]) {
    assert.deepEqual(answers([onPaypal("buy", bought, -83), toPaypal("line", debited, -83)]), { line: answer }, `${bought}, ${debited}`);
  }
});

test("PayPal lines: purchases in another currency", () => {
  const converted = [onPaypal("buy", "2026-03-10", -80, { currency: "USD" }), conversionRow("in", "2026-03-10", 80, "USD", "buy"), conversionRow("out", "2026-03-10", -70, "EUR", "buy")];
  assert.deepEqual(answers([...converted, toPaypal("line", "2026-03-12", -70)]), { line: "matched" }, "PayPal converts: its euro amount is the purchase's");
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -25, { currency: "USD" }), toPaypal("line", "2026-03-12", -19.75)]), { line: "unmatched" }, "the bank converts");
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -25, { currency: "USD" }), toPaypal("line", "2026-03-12", -25)]), { line: "unmatched" }, "the same number in another currency");
});

test("PayPal lines: three instalments don't match the one purchase", () => {
  assert.deepEqual(answers([onPaypal("buy", "2026-03-10", -90), toPaypal("one", "2026-03-12", -30), toPaypal("two", "2026-04-12", -30), toPaypal("three", "2026-05-12", -30)]), { one: "unmatched", three: "unmatched", two: "unmatched" });
});

test("PayPal lines: a refund PayPal sends out is no counterpart, and neither is a withdrawal or money received", () => {
  for (const raw of [{ Type: "Payment Refund", "Transaction ID": "refund" }, { Typ: "Rückzahlung", Transaktionscode: "refund" }]) {
    assert.deepEqual(answers([onPaypal("refund", "2026-03-10", -25, { raw }), toPaypal("line", "2026-03-12", -25)]), { line: "unmatched" }, JSON.stringify(raw));
  }
  const withdrawal = onPaypal("withdrawal", "2026-03-10", -25, { counterparty: null, description: "User Initiated Withdrawal", raw: { Type: "User Initiated Withdrawal", "Transaction ID": "withdrawal" } });
  assert.deepEqual(answers([withdrawal, toPaypal("line", "2026-03-12", -25)]), { line: "unmatched" });
  assert.deepEqual(answers([onPaypal("received", "2026-03-10", 25, { raw: { Type: "General Payment", "Transaction ID": "received" } }), toPaypal("line", "2026-03-12", -25)]), { line: "unmatched" });
});

test("PayPal lines: nothing is said about lines that aren't left out", () => {
  const buy = onPaypal("buy", "2026-03-10", -80);
  assert.deepEqual(answers([buy, toPaypal("winter", "2026-01-12", -80), toPaypal("incoming", "2026-03-12", 80), pay("EUR", "shop", "giro", "2026-03-12", -80, "Kartenzahlung", { counterparty: "Quarz Shop" })]),
    { incoming: "notCovered", shop: "notCovered", winter: "notCovered" });
  assert.deepEqual(answers([buy, toPaypal("line", "2026-03-12", -80)], { isIncluded: false }), { line: "notCovered" }, "PayPal's file is switched off");
  assert.deepEqual(paypalAnswers([]), []);
});

test("PayPal lines: the answers change no sum", () => {
  const rows = [onPaypal("buy", "2026-03-10", -80), toPaypal("mine", "2026-03-12", -80), toPaypal("theirs", "2026-03-11", -47), pay("EUR", "shop", "giro", "2026-03-12", -15, "Quarz Lesestube", { counterparty: "Quarz Lesestube" })];
  const spans: ImportSpan[] = [{ accountId: "paypal", source: "paypal", firstDay: "2026-03-01", lastDay: "2026-03-31", isIncluded: true }, { accountId: "giro", source: "bank", firstDay: "2026-03-01", lastDay: "2026-03-31", isIncluded: true }];
  const before = sums("EUR", rows, { spans });
  paypalAnswers(rows, spans, "2026-12-31");
  assert.deepEqual(before, { in: 0, out: 95 }, "the covered lines stay out: 80 + 15");
  assert.deepEqual(sums("EUR", rows, { spans }), before);
});
