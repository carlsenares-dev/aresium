// PayPal's own export, as the dashboard counts it. Two rules, used by buildDashboardSource (./source.ts).
//
// Bank funding: "Bankgutschrift auf PayPal-Konto" is the bank paying for a PayPal purchase (money moving
// bank → PayPal), not income. The real expense is the separate PayPal payment row, so these funding rows are left
// out of every dashboard figure. English exports name them differently (ENGLISH_FUNDING below).
//
// Foreign currency: PayPal pays a purchase in a foreign currency with three rows, linked by the purchase's
// transaction code:
//   the purchase                       USD −100.00   (Typ "PayPal Express-Zahlung", Transaktionscode X)
//   a conversion into that currency    USD +100.00   (Typ "Allgemeine Währungsumrechnung", related code X)
//   a conversion out of euros          EUR  −90.00   (same type, related code X)
// The dashboard counts the purchase at its euro cost (keeping its category, tags and place) and leaves both
// conversion rows out. If the euro row is missing, the rows stay visible with their original amounts
// and the code is reported. The non-euro amounts do not enter the dashboard's totals.
// The matching is the same whatever the dashboard's home currency: only the rows' own codes decide it. What follows
// counts each row in the home currency only, so under a home other than EUR the folded purchase (a EUR row) counts
// nowhere, and an unmatched set's rows count where they are in the home currency.

import { isEuro } from "./readers/compat/util.js";
import { homeCents } from "./phone-ledger.js";

// PayPal uses several full labels for bank and card deposits across export formats.
// The transaction event codes are T0300–T0303 and T0700–T0701.
// https://developer.paypal.com/docs/transaction-search/transaction-event-codes/
const ENGLISH_FUNDING = new Set([
  "bank deposit to pp account",
  "bank deposit to pp account (obselete)", // PayPal's spelling (hledger's rules for its 2018 download)
  "general card deposit",
  "general credit card deposit",
  "bank deposit to paypal account",
  "paypal balance manager funding of paypal account",
  "ach funding for funds recovery from account balance",
  "electronic funds transfer funding",
  "credit card deposit for negative paypal account balance",
]);
const plain = (value: unknown) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLowerCase() : "");

/**
 * A PayPal row funded from the person's bank account or card: "Bankgutschrift auf PayPal-Konto" in its text or
 * original row, or one of PayPal's English names for it as its text or as a value of its original row.
 */
export function isPaypalBankFunding(t: { description: string; raw?: unknown }): boolean {
  const hay = (t.description + " " + JSON.stringify(t.raw ?? "")).toLowerCase();
  if (hay.includes("bankgutschrift auf paypal")) return true;
  const values = t.raw && typeof t.raw === "object" ? Object.values(t.raw as Record<string, unknown>) : [];
  return [t.description, ...values].some((value) => ENGLISH_FUNDING.has(plain(value)));
}

// PayPal's T0400 (General withdrawal — bank account) and T0403 (Manual withdrawal, user-initiated):
// https://developer.paypal.com/docs/transaction-search/transaction-event-codes/.
// Activity exports also call the latter "User Initiated Withdrawal". T0401 auto-sweep and T0402 Hyperwallet
// are not user-initiated bank withdrawals; neither are ATM/card withdrawals or withdrawal fees.
// PayPal writes T0400 with a dash or a colon ("General withdrawal: bank account"), and in downloads also as "General
// Withdrawal" alone. A withdrawal to anything else says so after those words.
const BANK_WITHDRAWALS = new Set([
  "von nutzer eingeleitete abbuchung", "user initiated withdrawal", "manual withdrawal", "general withdrawal bank account",
  "general withdrawal",
]);

/** Money moving from PayPal to the person's bank, regardless of the export's status or amount sign. */
export function isPaypalBankWithdrawal(t: { description: string; raw?: unknown }): boolean {
  return [t.description, field(t.raw, ["Typ", "Type", "Beschreibung", "Description"])].some((value) =>
    BANK_WITHDRAWALS.has(plain(value).replace(/[–—:]/gu, "-").replace(/\s*-\s*/gu, " ")));
}

const CONVERSION_TYPES = new Set(["Allgemeine Währungsumrechnung", "General Currency Conversion"]);
const TYPE_KEYS = ["Typ", "Type"];
const RELATED_KEYS = ["Zugehöriger Transaktionscode", "Reference Txn ID"];

// A seller's outgoing refund also has a negative amount. Only the counterpart check needs this distinction.
const REFUNDS = new Set([
  "refund", "payment refund", "mass payment refund", "payment refund referenced to an authorization transaction",
  "reversal", "payment reversal", "mass payment reversal", "reversal of debit card transaction", "non-reference credit payment",
  "rückzahlung", "rückerstattung", "rückbuchung", "stornierung",
]);
export function isPaypalRefund(row: { raw?: unknown; description?: string }): boolean {
  const type = field(row.raw, TYPE_KEYS) ?? field(row.raw, ["Beschreibung", "Description"]) ?? row.description;
  return REFUNDS.has(plain(type));
}

/**
 * The currency a conversion set is folded into: the euro row. A constant, not the home currency, so matching (and the
 * own-transfer rule that uses it) depends only on the rows' own codes; the folded purchase counts only under a EUR home.
 */
export const FOLD_CURRENCY = "EUR";

type Row = { externalId: string | null; currency: string; amount: unknown; raw?: unknown };
type ConversionRow = { externalId?: string | null; currency?: string | null; amount?: unknown; raw?: unknown };

function field(raw: unknown, keys: string[]): string | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  for (const key of keys) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/** One of the two rows by which PayPal pays a purchase in another currency. */
export const isPaypalConversion = (row: { raw?: unknown }): boolean => CONVERSION_TYPES.has(field(row.raw, TYPE_KEYS) ?? "");

/** The transaction a PayPal funding or conversion row refers to, within its own account. */
export const paypalReference = (row: { raw?: unknown }): string | undefined => field(row.raw, RELATED_KEYS);

/** The purchase a currency conversion row names (its related transaction code); undefined for any other row. */
export const conversionReference = (row: { raw?: unknown }): string | undefined =>
  isPaypalConversion(row) ? paypalReference(row) : undefined;

function conversionPlan<T extends ConversionRow>(rows: readonly T[], scope: (row: T) => string = () => "") {
  const key = (row: T, id: string) => JSON.stringify([scope(row), id]);
  const eurLegByPurchase = new Map<string, T>();
  const conversionsByPurchase = new Map<string, T[]>();
  for (const row of rows) {
    if (!isPaypalConversion(row)) continue;
    const reference = field(row.raw, RELATED_KEYS);
    if (!reference) continue;
    const purchase = key(row, reference);
    conversionsByPurchase.set(purchase, [...(conversionsByPurchase.get(purchase) ?? []), row]);
    if (isEuro(row.currency)) eurLegByPurchase.set(purchase, row);
  }

  const dropped = new Set<T>();
  const replaced = new Map<T, T>();
  const sets = new Map<T, { eurLeg: T; legs: T[] }>();
  const unmatched: string[] = [];
  for (const row of rows) {
    if (isEuro(row.currency) || isPaypalConversion(row) || !row.externalId) continue;
    const purchase = key(row, row.externalId);
    const eurLeg = eurLegByPurchase.get(purchase);
    if (!eurLeg) { unmatched.push(row.externalId); continue; }
    replaced.set(row, { ...row, amount: eurLeg.amount, currency: FOLD_CURRENCY });
    const legs = conversionsByPurchase.get(purchase)!;
    sets.set(row, { eurLeg, legs });
    for (const conversion of legs) dropped.add(conversion);
  }
  return { dropped, replaced, unmatched, sets };
}

/** The conversion rows the dashboard leaves out, also used by sorting's own-transfer rule. */
export function paypalConversionRows<T extends ConversionRow>(rows: readonly T[], scope?: (row: T) => string): ReadonlySet<T> {
  return conversionPlan(rows, scope).dropped;
}

export function foldPaypalConversions<T extends Row>(rows: T[]): { rows: T[]; unmatched: string[] } {
  const { dropped, replaced, unmatched } = conversionPlan(rows);
  return {
    rows: rows.filter((row) => !dropped.has(row)).map((row) => replaced.get(row) ?? row),
    unmatched,
  };
}

/** Match stored FX references first, then use only admitted amounts. A split set supplies no counted purchase. */
export function foldPhonePaypal<T extends Row & { id: string; amount: number }>(
  admitted: readonly T[], context: readonly (ConversionRow & { id: string })[],
  scope: (id: string) => string,
): { rows: T[]; timing: { row: T; cents: number }[]; splitPurchaseIds: string[] } {
  const booked = new Map(admitted.map((row) => [row.id, row]));
  const { dropped, sets } = conversionPlan(context, (row) => scope(row.id));
  const conversionIds = new Set([...dropped].map((row) => row.id));
  const byPurchase = new Map([...sets].map(([row, set]) => [row.id, set]));
  const timing: { row: T; cents: number }[] = [];
  const rows: T[] = [];
  const splitPurchaseIds: string[] = [];
  for (const row of admitted) {
    if (conversionIds.has(row.id)) {
      if (isEuro(row.currency)) timing.push({ row, cents: homeCents(row.amount) });
      continue;
    }
    const set = byPurchase.get(row.id);
    const eur = set && booked.get(set.eurLeg.id);
    if (eur && set.legs.every((leg) => booked.has(leg.id))) {
      rows.push({ ...row, amount: eur.amount, currency: FOLD_CURRENCY });
      timing.push({ row, cents: -homeCents(eur.amount) });
    } else {
      rows.push(row);
      if (set) splitPurchaseIds.push(row.id);
    }
  }
  return { rows, timing, splitPurchaseIds };
}
