import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { foldPaypalConversions, isPaypalBankFunding, isPaypalBankWithdrawal, isPaypalCardFunding, paypalStatus } from "./paypal.js";
import { readBankText } from "./readers/read.js";
import { ownTransfers } from "./sorting/transfers.js";
import type { BankTxn } from "./readers/types.js";
import { buildDashboardSource, type SourcePayment } from "./source.js";

type R = { externalId: string | null; currency: string; amount: number; raw: Record<string, string>; place?: string; category?: string };
const purchase = (id: string, ccy: string, amount: number, extra: Partial<R> = {}): R =>
  ({ externalId: id, currency: ccy, amount, raw: { Typ: "PayPal Express-Zahlung" }, place: "Shop", category: "Household", ...extra });
const conversion = (id: string, related: string, ccy: string, amount: number, keys = { type: "Typ", related: "Zugehöriger Transaktionscode" }): R =>
  ({ externalId: id, currency: ccy, amount, raw: { [keys.type]: keys.type === "Typ" ? "Allgemeine Währungsumrechnung" : "General Currency Conversion", [keys.related]: related } });

test("a dollar purchase is counted at its euro cost and both conversion rows drop out", () => {
  const rows = [purchase("X", "USD", -100), conversion("C1", "X", "USD", 100), conversion("C2", "X", "EUR", -90)];
  const { rows: out, unmatched } = foldPaypalConversions(rows);
  assert.deepEqual(out.map((r) => [r.externalId, r.currency, r.amount, r.category]), [["X", "EUR", -90, "Household"]]);
  assert.deepEqual(unmatched, []);
});

test("without a euro conversion row the purchase stays as it is and is reported", () => {
  const rows = [purchase("Y", "USD", -10), conversion("C3", "Y", "USD", 10)];
  const { rows: out, unmatched } = foldPaypalConversions(rows);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((r) => r.currency), ["USD", "USD"]);
  assert.deepEqual(unmatched, ["Y"]);
});

test("euro purchases and unrelated rows are untouched, order is kept", () => {
  const rows = [purchase("E1", "EUR", -5), purchase("X", "USD", -20.00), conversion("C1", "X", "USD", 20.00),
    conversion("C2", "X", "EUR", -18.00), purchase("E2", "EUR", -3)];
  const { rows: out } = foldPaypalConversions(rows);
  assert.deepEqual(out.map((r) => [r.externalId, r.amount]), [["E1", -5], ["X", -18.00], ["E2", -3]]);
});

test("English PayPal exports (Type / Reference Txn ID) work the same", () => {
  const en = { type: "Type", related: "Reference Txn ID" };
  const rows = [purchase("X", "USD", -50.00, { raw: { Type: "Express Checkout Payment" } }),
    conversion("C1", "X", "USD", 50.00, en), conversion("C2", "X", "EUR", -45.00, en)];
  assert.deepEqual(foldPaypalConversions(rows).rows.map((r) => [r.currency, r.amount]), [["EUR", -45.00]]);
});

test("a foreign-currency refund takes its positive euro leg", () => {
  const rows = [purchase("R", "USD", 20, { raw: { Typ: "Rückzahlung" } }), conversion("C1", "R", "USD", -20), conversion("C2", "R", "EUR", 18.00)];
  assert.deepEqual(foldPaypalConversions(rows).rows.map((r) => [r.currency, r.amount]), [["EUR", 18.00]]);
});

test("bank funding rows are found by their text or their original row; purchases and bank lines are not", () => {
  assert.equal(isPaypalBankFunding({ description: "Bankgutschrift auf PayPal-Konto" }), true);
  assert.equal(isPaypalBankFunding({ description: "Märchenladen", raw: { Typ: "Bankgutschrift auf PayPal-Konto" } }), true);
  assert.equal(isPaypalBankFunding({ description: "BANKGUTSCHRIFT AUF PAYPAL-KONTO" }), true);
  for (const t of [
    { description: "Märchenladen", raw: { Typ: "Allgemeine Zahlung" } },
    { description: "PayPal Europe S.a.r.l. et Cie S.C.A", raw: null },
    { description: "Fiktivbüro" },
  ]) assert.equal(isPaypalBankFunding(t), false, t.description);
});

test("English exports' funding rows are left out too: bank and card deposits, by their type or description", () => {
  for (const t of [
    { description: "Bank Deposit to PP Account " }, // PayPal's activity download pads it with a space
    { description: "Fiktiv Online Shop", raw: { Type: "General Card Deposit" } }, // PayPal filled in the shop
    { description: "PayPal", raw: { Description: "General Credit Card Deposit" } }, // the statement-style export
    { description: "general  card deposit" },
    { description: "Fiktiv Online Shop", raw: { Type: "Bank deposit to PayPal account" } }, // PayPal's event code names
    { description: "Fiktiv Online Shop", raw: { Type: "Electronic funds transfer funding" } },
    { description: "Fiktiv Online Shop", raw: { Type: "Bank Deposit to PP Account (Obselete)" } }, // spelled as published
    { description: "Fiktiv Online Shop", raw: { Type: "Credit card deposit for negative PayPal account balance" } },
  ]) assert.equal(isPaypalBankFunding(t), true, JSON.stringify(t));
  for (const t of [
    { description: "Fiktiv Online Shop", raw: { Type: "Express Checkout Payment" } },
    { description: "Fiktiv Online Shop", raw: { Type: "General Withdrawal - Bank Account" } }, // money out to the bank
    { description: "Fiktiv Online Shop", raw: { Type: "Payment Refund" } },
    { description: "Fiktiv Online Shop", raw: { Type: "Bank Deposit to PP Account (Pending)" } }, // only the published label
    { description: "Thanks for the general card deposit tip", raw: { Subject: "About the bank deposit to PP account" } },
  ]) assert.equal(isPaypalBankFunding(t), false, JSON.stringify(t));
});

test("PayPal's German name for a deposit from a card is known by the type of the row only", () => {
  const type = "Allgemeine Gutschrift auf Kreditkarte";
  for (const raw of [{ Typ: type }, { Type: ` ${type.toUpperCase()} ` }, { Beschreibung: type }]) {
    const row = { description: "Quarzladen", raw };
    assert.deepEqual([isPaypalBankFunding(row), isPaypalCardFunding(row)], [true, true], JSON.stringify(raw));
  }
  for (const row of [
    { description: type }, { description: type, raw: { Typ: "Allgemeine Zahlung" } }, { description: type, raw: { Typ: "" } },
    { description: "Quarzladen", raw: { Typ: "Allgemeine Zahlung", Betreff: type, Hinweis: type } },
    { description: "Quarzladen", raw: { Typ: "", Beschreibung: type } },
    { description: "Quarzladen", raw: { Typ: `${type} 0042` } }, { description: "Quarzladen", raw: { Typ: "Allgemeine Gutschrift" } },
  ]) assert.deepEqual([isPaypalBankFunding(row), isPaypalCardFunding(row)], [false, false], JSON.stringify(row));
});

test("a deposit from a card is told from one from the bank", () => {
  for (const type of ["General Card Deposit", "General Credit Card Deposit"]) {
    assert.deepEqual([isPaypalBankFunding({ description: type }), isPaypalCardFunding({ description: "", raw: { Type: type } })], [true, true], type);
  }
  for (const type of ["Bankgutschrift auf PayPal-Konto", "Bank Deposit to PP Account", "Bank Deposit to PayPal Account"]) {
    assert.deepEqual([isPaypalBankFunding({ description: type }), isPaypalCardFunding({ description: type, raw: { Type: type } })], [true, false], type);
  }
});

test("the status of a row: finished, still pending, or neither", () => {
  for (const Status of ["Completed", "Abgeschlossen", " COMPLETED ", ""]) assert.equal(paypalStatus({ raw: { Status } }), "completed", Status);
  for (const raw of [undefined, null, {}]) assert.equal(paypalStatus({ raw }), "completed", "a statement has no status");
  for (const Status of ["Pending", "Ausstehend", "Offen", "Wird bearbeitet", "In Bearbeitung"]) assert.equal(paypalStatus({ raw: { Status } }), "pending", Status);
  for (const Status of ["Denied", "Reversed", "Canceled", "Storniert", "Entfernt", "Quarz"]) assert.equal(paypalStatus({ raw: { Status } }), "other", Status);
});

test("bank withdrawals match PayPal's full German and English type names, never fees or other withdrawals", () => {
  for (const type of ["Von Nutzer eingeleitete Abbuchung", "User Initiated Withdrawal", "User-Initiated Withdrawal",
    "Manual Withdrawal", "General Withdrawal - Bank Account", "General withdrawal — bank account",
    "General withdrawal: bank account", "General Withdrawal"]) {
    assert.equal(isPaypalBankWithdrawal({ description: `  ${type.toUpperCase()}  ` }), true, type);
    for (const key of ["Typ", "Type", "Beschreibung", "Description"]) {
      assert.equal(isPaypalBankWithdrawal({ description: "PayPal", raw: { [key]: type, Status: "Removed" } }), true, `${key}: ${type}`);
    }
    assert.equal(isPaypalBankFunding({ description: type }), false, type);
  }
  for (const type of ["Fee for foreign ACH withdrawal", "General non-payment-related fee", "Fee for WorldLink check withdrawal",
    "PayPal debit card withdrawal to ATM", "General credit card withdrawal", "General withdrawal to non-bank institution",
    "General withdrawal: credit card", "Withdrawal to Hyperwallet", "Auto-sweep", "General withdrawal fee", "General withdrawals", "Rückbuchung von ACH-Gutschrift", "Manual Withdrawal Fee",
    "Regarding User Initiated Withdrawal", "User Initiated Withdrawal Example Shop"]) {
    assert.equal(isPaypalBankWithdrawal({ description: type, raw: { Type: type } }), false, type);
  }
  assert.equal(isPaypalBankWithdrawal({ description: "Unrelated", raw: { Subject: "User Initiated Withdrawal" } }), false);
  assert.equal(isPaypalBankWithdrawal({ description: "Unrelated", raw: { Type: "Express Checkout Payment", Description: "General Withdrawal" } }), false, "the type decides where there is one");
});

// The readers' PayPal rows as the dashboard's input (no categories: only which rows count matters here).
const fixtureText = (name: string) => readFile(new URL(`fixtures/${name}`, import.meta.url), "utf8");
const asPayments = (rows: BankTxn[]): SourcePayment[] => rows.map((t) => ({
  id: t.externalId, externalId: t.externalId, date: t.bookingDate, amount: Number(t.amount), currency: t.currency,
  description: t.description, counterparty: t.counterparty, raw: t.raw, category: null,
}));
const counted = (rows: BankTxn[]) =>
  buildDashboardSource({ transactions: asPayments(rows), categories: [], today: "2026-02-28" }).transactions.map((t) => [t.id, t.amount]);

test("German and English PayPal funding rows are excluded from income", async () => {
  // The German phrase appears in both activity and statement files.
  const germanFunding = (t: { description: string; raw?: unknown }) =>
    (t.description + " " + JSON.stringify(t.raw ?? "")).toLowerCase().includes("bankgutschrift auf paypal");
  const activity = readBankText(await fixtureText("paypal.csv")).transactions;
  // The statement-style export, with a funding row added in its own wording.
  const statement = readBankText((await fixtureText("banks/paypal-statement-de.csv")).trimEnd() + "\n" +
    '"05.02.2025","11:00:00","Europe/Berlin","Bankgutschrift auf PayPal-Konto","EUR","18,90","0,00","18,90","0,00","FICTIONAL-DE-3","","Fiktiv Onlineshop","Fiktive Volksbank eG","0011","0,00","0,00","",""\n').transactions;
  for (const rows of [activity, statement]) {
    assert.deepEqual(rows.map((t) => isPaypalBankFunding(t)), rows.map(germanFunding));
    assert.ok(rows.some(germanFunding), "the fixture has a funding row");
  }
  assert.deepEqual(counted(activity), [["FICTIONAL-PAY-1", -18.9], ["FICTIONAL-REFUND", 3.5]]);
  assert.deepEqual(counted(statement), [["FICTIONAL-DE-1", -18.9], ["FICTIONAL-DE-2", 3.5]]);
  // The English funding label also identifies a transfer.
  const english = readBankText(await fixtureText("banks/paypal-activity-en.csv")).transactions;
  assert.deepEqual(english.map(germanFunding), [false, false]);
  assert.deepEqual(counted(english), [["FICTIONAL-EN-1", -18.9]]);
});

test("a deposit and a withdrawal under their other published labels count in no total", async () => {
  const text = (await fixtureText("uk-us/paypal-gb.csv"))
    .replaceAll("Bank Deposit to PP Account", "Bank Deposit to PP Account (Obselete)").replaceAll("User Initiated Withdrawal", "General withdrawal: bank account");
  const rows = (file: string) => {
    const { transactions } = readBankText(file, [], { defaultCurrency: "GBP" });
    const { transactions: left } = buildDashboardSource({ transactions: asPayments(transactions), categories: [], today: "2026-11-30", homeCurrency: "GBP" });
    const withdrawal = transactions.find((t) => t.externalId === "QZGBBANK00000001W")!;
    assert.deepEqual(ownTransfers([{ ...withdrawal, source: "paypal", account: "paypal", date: withdrawal.bookingDate, amount: Number(withdrawal.amount) }]),
      [{ rule: "paypal" }], "the withdrawal is an own transfer");
    return left.map((t) => t.id);
  };
  const original = rows(await fixtureText("uk-us/paypal-gb.csv"));
  assert.ok(!original.includes("QZGBZELV00000001F") && original.includes("QZGBZELV00000001P"), "the purchase counts, its deposit doesn't");
  assert.deepEqual(rows(text), original);
});
