// Made-up inputs for counting in a home currency, shared by the tests and scripts/engine-parity.ts: PayPal purchases
// paid from a balance in another currency, and bank files whose currency evidence disagrees.
import { strToU8, zipSync } from "fflate";
import { BUILT_IN_CATEGORIES, DEFAULT_CATEGORIES } from "../categories.js";
import type { ImportSpan, PhoneAccount } from "../phone-ledger.js";
import type { DashboardSourceInput, SourceCategory, SourcePayment } from "../source.js";
import type { SortResult } from "../sorting/sort.js";
import type { TransferPayment } from "../sorting/transfers.js";

/** A payment as the tests write it: its sorting fields and its id. */
export type CaseRow = TransferPayment & { id: string; date: string; amount: number; currency: string; description: string };

/** The categories the cases sort into, with the dashboard's look. */
export const CASE_CATEGORIES: SourceCategory[] = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES].map((c) => ({
  id: c.id, name: c.name.en, icon: "Tag", color: "#123456", excludeFromTotals: c.kind === "transfer",
}));

const balanceBooking = (id: string, currency: string, balance: number | null): SourcePayment => ({
  id, externalId: id, accountId: id, date: "2026-03-01",
  amount: -10, currency, balance, description: "Quarzmarkt", category: null,
});
const gbpBalance = balanceBooking("gbp", "GBP", 100);
const eurBalance = balanceBooking("eur", "EUR", 900);
const balanceInput = (transactions: SourcePayment[]): DashboardSourceInput =>
  ({ today: "2026-03-02", categories: CASE_CATEGORIES, transactions });

export const fallbackBalanceCases = {
  separate: balanceInput([gbpBalance, eurBalance]),
  mixed: balanceInput([gbpBalance, eurBalance, {
    ...balanceBooking("foreign-booking", "EUR", 500), accountId: gbpBalance.accountId, date: "2026-03-02",
  }]),
  noEligibleBalance: balanceInput([
    { ...gbpBalance, balance: null }, { ...eurBalance, balance: null }, balanceBooking("usd", "USD", 500),
  ]),
};

const conversion = (purchase: string) => ({ Type: "General Currency Conversion", "Reference Txn ID": purchase });

const paypal = (id: string, date: string, amount: number, currency: string, counterparty: string,
  raw: Record<string, string> = { Type: "Express Checkout Payment", "Transaction ID": id }): CaseRow =>
  ({ id, externalId: id, source: "paypal", account: "paypal", date, amount, currency, counterparty, description: counterparty, raw });

const convert = (id: string, date: string, amount: number, currency: string, purchase: string): CaseRow =>
  ({ ...paypal(id, date, amount, currency, "", conversion(purchase)), counterparty: null, description: "General Currency Conversion" });

/** A bank debit to PayPal (a top-up when it falls within PayPal's imported days). */
export const bankToPaypal = (id: string, date: string, amount: number, currency: string): CaseRow => ({
  id, externalId: id, source: "bank", account: "giro", date, amount, currency, counterparty: "PayPal Europe",
  description: "PP.1001.PP . Ihr Einkauf bei Zelvorn Versand",
});

/** A $120.00 purchase paid from a GBP balance: not matched (no EUR row), as every purchase without one. */
export const usdFromGbp = (date = "2026-03-10"): CaseRow[] => [
  paypal("usd-purchase", date, -120, "USD", "Zelvorn Versand"),
  convert("usd-in", date, 120, "USD", "usd-purchase"),
  convert("gbp-out", date, -90, "GBP", "usd-purchase"),
];

/** A €100.00 purchase paid from a GBP balance: a EUR purchase is never matched. */
export const eurFromGbp = (date = "2026-03-10"): CaseRow[] => [
  paypal("eur-purchase", date, -100, "EUR", "Tavrix Hofladen"),
  convert("eur-in", date, 100, "EUR", "eur-purchase"),
  convert("gbp-out", date, -85, "GBP", "eur-purchase"),
];

/** A $24.00 purchase paid from a EUR balance (€20.01): the set the fold replaces by its EUR row. */
export const usdFromEur = (date = "2026-03-10", eurDate = date): CaseRow[] => [
  paypal("usd-purchase", date, -24, "USD", "Kivdorn Textil"),
  convert("eur-out", eurDate, -20.01, "EUR", "usd-purchase"),
  convert("usd-in", eurDate, 24, "USD", "usd-purchase"),
];

/** A £50.00 purchase paid from a EUR balance (€58.00). */
export const gbpFromEur = (date = "2026-03-10", eurDate = date): CaseRow[] => [
  paypal("gbp-purchase", date, -50, "GBP", "Lumen Druckhaus"),
  convert("eur-out", eurDate, -58, "EUR", "gbp-purchase"),
  convert("gbp-in", eurDate, 50, "GBP", "gbp-purchase"),
];

/** PayPal's imported days, from `firstDay` to `lastDay`. */
export const paypalSpan = (firstDay: string, lastDay: string): ImportSpan =>
  ({ accountId: "paypal", source: "paypal", firstDay, lastDay, isIncluded: true });

/**
 * The dashboard input of `rows` as the app builds it: sorted by `sort` (the engine's sortPayments, passed in so the
 * caller decides which engine sorts), every row stored and admitted, and PayPal's imported days `spans`.
 */
export function paypalInput(
  rows: readonly CaseRow[], today: string, spans: readonly ImportSpan[],
  sort: (payments: readonly TransferPayment[], options: { categories: readonly { id: string }[];
    phoneCoverage?: { today: string; importSpans: readonly ImportSpan[] } }) => SortResult[],
  extra: { excludedPaymentIds?: string[]; accounts?: PhoneAccount[] } = {},
): DashboardSourceInput {
  const phoneCoverage = { today, importSpans: spans };
  const sorted = sort(rows, { categories: CASE_CATEGORIES.map((c) => ({ id: c.id! })), phoneCoverage });
  const nameOf = (id: string | null) => CASE_CATEGORIES.find((c) => c.id === id)?.name ?? null;
  const transactions: SourcePayment[] = rows.map((row, i) => ({
    id: row.id, externalId: row.externalId ?? row.id, accountId: row.account, date: row.date, amount: row.amount,
    currency: row.currency, description: row.description, counterparty: row.counterparty, raw: row.raw,
    category: nameOf(sorted[i].categoryId), categorySource: sorted[i].source,
  }));
  return {
    today, categories: CASE_CATEGORIES, transactions,
    phoneLedger: {
      importSpans: spans, excludedPaymentIds: extra.excludedPaymentIds ?? [], accounts: extra.accounts ?? [],
      transferContext: rows.map((row) => ({ ...row })),
    },
  };
}

// ---- Bank files whose currency evidence disagrees, read without and with options ----

const header = "Buchungstag;Valutadatum;Name Zahlungsbeteiligter;Verwendungszweck;Betrag;Währung";

/** A CSV with a currency column in USD, EUR rows, blank cells before and after the stated ones, and amount signs. */
export const MIXED_CURRENCY_CSV = [
  "Date,Description,Amount (USD),Currency",
  "02/03/2026,Zelvorn Versand,-10.00,",
  "03/03/2026,Tavrix Hofladen,-20.00,EUR",
  "04/03/2026,Kivdorn Textil,-30.00,",
  "05/03/2026,Lumen Druckhaus,£-40.00,",
  "06/03/2026,Funkental Hörbuch,-50.00,USD",
].join("\n");

/** Two statements of one account (a made-up IBAN) that overlap in one payment. */
export const OVERLAPPING_CSVS = [
  [
    "IBAN Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;Verwendungszweck;Betrag;Währung",
    "DE02120300000000202051;02.03.2026;02.03.2026;Quarzmarkt;Einkauf 1001;-12,00;EUR",
    "DE02120300000000202051;03.03.2026;03.03.2026;Tavrix Hofladen;Einkauf 1002;-24,00;EUR",
  ].join("\n"),
  [
    "IBAN Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;Verwendungszweck;Betrag;Währung",
    "DE02120300000000202051;03.03.2026;03.03.2026;Tavrix Hofladen;Einkauf 1002;-24,00;EUR",
    "DE02120300000000202051;04.03.2026;04.03.2026;Lumen Druckhaus;Einkauf 1003;-36,00;EUR",
  ].join("\n"),
];

/** A ZIP of `files` (name → text). */
export const zipOf = (files: Record<string, string | Uint8Array>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, file]) => [name, typeof file === "string" ? strToU8(file) : file])));

/** A PayPal activity export (English) of rows: [date, type, name, currency, amount, transaction id, reference]. */
export function paypalCsv(rows: readonly (readonly [string, string, string, string, string, string, string])[]): string {
  return [
    "Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID,Reference Txn ID",
    ...rows.map(([date, type, name, currency, amount, id, reference]) =>
      `"${date}","10:00:00","CET","${name}","${type}","Completed","${currency}","${amount}","0.00","${amount}","${id}","${reference}"`),
  ].join("\n");
}

/** PayPal exports with conversion sets funded from a EUR balance and from a GBP balance. */
export const PAYPAL_CSVS = {
  eurFunded: paypalCsv([
    ["03/02/2026", "Express Checkout Payment", "Kivdorn Textil", "USD", "-24.00", "QZ1001", ""],
    ["03/02/2026", "General Currency Conversion", "", "EUR", "-20.01", "QZ1002", "QZ1001"],
    ["03/02/2026", "General Currency Conversion", "", "USD", "24.00", "QZ1003", "QZ1001"],
    ["03/04/2026", "Express Checkout Payment", "Tavrix Hofladen", "EUR", "-15.00", "QZ1004", ""],
  ]),
  gbpFunded: paypalCsv([
    ["03/02/2026", "Express Checkout Payment", "Zelvorn Versand", "USD", "-120.00", "QZ2001", ""],
    ["03/02/2026", "General Currency Conversion", "", "USD", "120.00", "QZ2002", "QZ2001"],
    ["03/02/2026", "General Currency Conversion", "", "GBP", "-90.00", "QZ2003", "QZ2001"],
    ["03/04/2026", "Express Checkout Payment", "Lumen Druckhaus", "GBP", "-12.00", "QZ2004", ""],
  ]),
};

/** A bank CSV in today's format whose rows state currencies in several places at once. */
export const CONFLICTING_CSV = [
  header.replace("Betrag", "Betrag (EUR)"),
  "02.03.2026;02.03.2026;Quarzmarkt;Einkauf 1001;-12,00;GBP",
  "03.03.2026;03.03.2026;Tavrix Hofladen;Einkauf 1002;£-24,00;",
  "04.03.2026;04.03.2026;Lumen Druckhaus;Einkauf 1003;-36,00;",
].join("\n");
