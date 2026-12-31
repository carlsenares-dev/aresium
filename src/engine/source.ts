// Prepare dashboard input from ledger rows using the supplied dates and categories.
import type { Category, Month, PaybackIgnored, PaymentLink } from "./counting.js";
import type { DashboardSource, SourceTxn } from "./dashboard.js";
import { foldPaypalConversions, isPaypalBankFunding } from "./paypal.js";
import { daysInMonth, parseDay } from "./dates.js";
import { cashView, countReceipts, withReceiptRows, type ReceiptRow } from "./receipts/count.js";
import { countPaybacks } from "./paybacks.js";
import { accountBalanceSeries } from "./balances.js";
import { accountsTimeline, projectAccounts } from "./accounts.js";
import { bookingDay, homeCents, type PhoneLedger } from "./phone-ledger.js";
import { phonePayments } from "./phone-payments.js";
import { reconcileMonths } from "./reconciliation.js";
import { currencyCode, isHome } from "./readers/compat/util.js";
import { DEFAULT_HOME_CURRENCY, homeCurrency } from "./currencies.js";

/** One stored payment, as plain JSON. */
export type SourcePayment = {
  /** The stored payment's id; the dashboard's transactions carry it. */
  id: string;
  /** The export's own id; PayPal's currency conversions name their purchase by it. */
  externalId: string;
  /** Payments without an account id share one account. */
  accountId?: string | null;
  /** Ascending statement order for bookings on one account and day. */
  statementOrder?: number | null;
  /** Booking date: `YYYY-MM-DD`, or a UTC ISO timestamp (its first ten characters are the day). */
  date: string;
  /** Negative = money out, in `currency`. */
  amount: number;
  /** ISO currency code; an omitted one means the home currency. */
  currency: string;
  /** The account's balance after this payment, when the export gives one (banks do, PayPal does not). */
  balance?: number | null;
  description: string;
  counterparty?: string | null;
  city?: string | null;
  /** The export's original row (PayPal's conversion and funding rows are recognised by it). */
  raw?: unknown;
  /** The category's name (one of `categories`), or null while it has none. */
  category: string | null;
  categorySource?: string | null;
  /** Names of the extra ("Add") categories it is also listed under; its amount is never counted twice. */
  tags?: string[];
  /** Hand-made links from money in to stored money out, in the home currency (positive, whole hundredths). */
  paysBack?: PaymentLink[];
};

/** A category on the person's list, with its look. */
export type SourceCategory = {
  id?: string;
  name: string; icon: string; color: string; excludeFromTotals: boolean;
  /** Its home side for category choices; without it the category's net decides. Ignored for transfers. */
  side?: "spend" | "income";
  /** Also offered for the other direction of money. Ignored for transfers (already offered both ways). */
  otherSide?: boolean;
};

/** A stored receipt or cash entry typed in by hand, as plain JSON. */
export type SourceReceipt = {
  id: string;
  /** The purchase day, `YYYY-MM-DD`. */
  date: string;
  /**
   * The amount paid, in `currency`; it counts only in the home currency. A cash receipt in another currency arrives
   * with its amount in the home currency from the app.
   */
  total: number;
  currency: string;
  method: "card" | "cash";
  /** The category's name (one of `categories`), or null while it has none. */
  category: string | null;
  shop: string | null;
  /** The bank payment it is joined to; null while it has none. */
  paymentId: string | null;
  /**
   * "out" (the default): money spent. "in": cash received (a gift, money from selling something), only with
   * `method: "cash"`; it counts as money in and is a source of cash, like a withdrawal.
   */
  direction?: "out" | "in" | null;
  /** "receipt" (the default): read from a receipt. "manual": typed in by hand. Used for display labels. */
  kind?: "receipt" | "manual" | null;
  /**
   * Cash out only: the source it was paid from, a withdrawal's payment id or a cash-received entry's id; null or left
   * out: automatic. An id that names no source is ignored (./receipts/count.ts).
   */
  paidFrom?: string | null;
};

export type DashboardSourceInput = {
  transactions: readonly SourcePayment[];
  categories: readonly SourceCategory[];
  /** Today's calendar day as `YYYY-MM-DD`: the current month is partial and counts up to this day. */
  today: string;
  /**
   * Receipts and cash entries (./receipts/count.ts says how they count). Without them nothing changes;
   * with them (also none) the source gets the Cash page (`cash`) and its withdrawals are marked `cashWithdrawal`.
   */
  receipts?: readonly SourceReceipt[];
  /** False: linked paybacks stay linked but come off no total; both payments count as booked. Default true. */
  subtractPaybacks?: boolean;
  /** All cards used at PayPal are paid from this account and none of their statements are imported. */
  cardPurchasesPaidFrom?: string;
  phoneLedger?: PhoneLedger;
  /**
   * The currency the dashboard counts in, one of HOME_CURRENCIES (default EUR). Payments, receipts, links and typed
   * balances in another currency count nowhere and are listed with `uncountedCurrency`; nothing is converted.
   * An explicit home also excludes accounts with foreign bookings from the balance series without a phone ledger.
   */
  homeCurrency?: string;
};

/** The entry for payments without a category. Used by both source and counting functions. */
export const UNCATEGORISED: Readonly<Category> = Object.freeze({ name: "Uncategorised", icon: "CircleHelp", color: "#767b80", kind: "spend" });
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

// A stable booking-date sort preserves the original order of same-day rows.
const byDate = (a: SourcePayment, b: SourcePayment) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

function checked(transactions: readonly SourcePayment[]): SourcePayment[] {
  for (const p of transactions) {
    if (!parseDay(p.date)) throw new Error(`Payment ${p.id}: the date is not an ISO date (YYYY-MM-DD)`);
    if (typeof p.amount !== "number" || !Number.isFinite(p.amount)) throw new Error(`Payment ${p.id}: the amount is not a number`);
  }
  return [...transactions].sort(byDate);
}

// What the dashboard counts: PayPal's bank-funding rows left out, foreign-currency purchases at their euro cost
// (./paypal.ts; a folded purchase is a EUR row, so it counts only under a EUR home).
const counted = (ordered: SourcePayment[]) => foldPaypalConversions(ordered.filter((p) => !isPaypalBankFunding(p)));
// What the phone ledger's payments need besides the ledger.
const phoneOptions = (input: DashboardSourceInput, home: string) => ({
  home, receipts: input.receipts ?? [], allPayments: input.transactions, cardPurchasesPaidFrom: input.cardPurchasesPaidFrom,
});
// The code of a payment that is not in the home currency; undefined for one that counts.
const foreignCurrency = (p: SourcePayment, home: string) => isHome(p.currency, home) ? undefined : currencyCode(p.currency);

/** PayPal purchases in a foreign currency that have no euro conversion row (their export ids), for a warning. */
export function unmatchedPaypalConversions(transactions: readonly SourcePayment[]): string[] {
  return counted(checked(transactions)).unmatched;
}

/** Report diagnostics for the entire ledger with all imports included. */
export function validatePaybackLinks(input: DashboardSourceInput): PaybackIgnored[] {
  const home = homeCurrency(input.homeCurrency);
  const ordered = checked(input.transactions);
  const ledger = input.phoneLedger;
  const stored = ledger ? phonePayments(ordered, input.categories, "9999-12-31", {
    ...ledger, excludedPaymentIds: [], importSpans: ledger.importSpans.map((span) => ({ ...span, isIncluded: true })),
  }, phoneOptions(input, home)).rows : counted(ordered).rows;
  return countPaybacks(ordered, stored, input.categories, home, false).ignored;
}

export function buildDashboardSource(input: DashboardSourceInput): DashboardSource {
  const today = parseDay(input.today);
  if (!today) throw new Error("today is not an ISO date (YYYY-MM-DD)");
  const home = homeCurrency(input.homeCurrency);
  const ledger = input.phoneLedger;
  const excluded = new Set(ledger?.excludedPaymentIds);
  const originals = ledger ? input.transactions.filter((p) => !excluded.has(p.id)) : input.transactions;
  const ordered = checked(originals);
  const cutoff = input.today.slice(0, 10);
  const phone = ledger && phonePayments(ordered, input.categories, cutoff, ledger, phoneOptions(input, home));
  const stored = phone ? phone.rows : counted(ordered).rows;
  const paybacks = countPaybacks(originals, stored, input.categories, home, input.subtractPaybacks !== false,
    phone && ledger ? {
      absent: new Set([...excluded, ...ordered.filter((p) => bookingDay(p) > cutoff).map((p) => p.id)]),
      reclassified: new Set(phone.categoryChangedPaymentIds),
      splitFx: new Set(phone.splitPurchaseIds),
      omittedPayers: ledger.transferContext.filter((p) => excluded.has(p.id) && p.paysBack?.length),
    } : undefined);
  const storedPayments = new Set(stored);
  // A bill with a repayment link never takes part. Each payment has at most one adjustment.
  const cards = phone?.cards;
  const marks = (p: SourcePayment) => storedPayments.has(p) ? cards?.marks.get(p.id) ?? paybacks.marks.get(p.id) : undefined;
  // Count receipts and cash entries when supplied.
  const fromReceipts = input.receipts
    ? countReceipts(stored.filter((p) => foreignCurrency(p, home) === undefined), input.receipts,
      new Set((phone?.admitted ?? originals).map((p) => p.id)),
      phone ? { today: cutoff, excludedPaymentIds: excluded } : undefined, home,
      input.categories.find((category) => category.id === "cash")?.name)
    : null;
  const payments: ReceiptRow[] = fromReceipts?.rows.length ? withReceiptRows(stored, fromReceipts.rows) : stored;

  // A payment counts under its category; with none (or a name not on the list) it is "Uncategorised".
  const known = new Set(input.categories.map((c) => c.name));
  const nameOf = (category: string | null | undefined) => (category != null && known.has(category) ? category : null);
  const categoryOf = (p: SourcePayment) => nameOf(p.category);

  // --- per-category net, to classify income vs spend (transfer = excludeFromTotals) ---
  const net = new Map<string, number>();
  let hasUncategorised = false;
  for (const p of payments) {
    const category = categoryOf(p);
    if (category === null) hasUncategorised = true;
    if (foreignCurrency(p, home) !== undefined) continue;
    const name = category ?? UNCATEGORISED.name;
    const amount = marks(p)?.counted ?? p.amount;
    // A zero-cent net must stay zero, independent of stored row order.
    net.set(name, (net.get(name) ?? 0) + Math.round(amount * 100));
  }
  const categories: Category[] = input.categories.map((c) => ({
    name: c.name, icon: c.icon, color: c.color,
    kind: c.excludeFromTotals ? "transfer" : c.side ?? ((net.get(c.name) ?? 0) > 0 ? "income" : "spend"),
    ...(c.otherSide && !c.excludeFromTotals ? { otherSide: true as const } : {}),
  }));
  if (hasUncategorised && !known.has(UNCATEGORISED.name)) categories.push({ ...UNCATEGORISED });

  // --- transactions in the flat shape the dashboard expects ---
  const transactions: SourceTxn[] = payments.map((p) => ({
    id: p.id,
    date: p.date.slice(0, 10),
    amount: phone && isHome(p.currency, home) ? homeCents(p.amount) / 100 : p.amount,
    categoryName: categoryOf(p) ?? UNCATEGORISED.name,
    tags: [...(p.tags ?? [])], // extra ("Add") categories: shown there, never re-summed into totals
    place: p.counterparty || p.description,
    city: p.city ?? "",
    ...(foreignCurrency(p, home) !== undefined ? { uncountedCurrency: foreignCurrency(p, home) } : {}),
    ...(storedPayments.has(p) && phone?.effectiveTopUps.has(p.id) ? { paypalTopUp: true as const } : {}),
    ...(storedPayments.has(p) && phone?.paypalMatched.has(p.id) ? { paypalMatched: phone.paypalMatched.get(p.id) } : {}),
    // Add receipt marks when receipt data is supplied.
    ...(p.receiptId !== undefined ? { receiptId: p.receiptId } : {}),
    ...(p.provisional ? { provisional: true } : {}),
    ...(p.coveredBy ? { coveredBy: [...p.coveredBy] } : {}),
    ...(fromReceipts?.withdrawals.has(p) ? { cashWithdrawal: true } : {}),
    // Apply only to stored payments, even if a receipt happens to have the same id.
    ...marks(p),
  }));

  // --- month list spanning the data range; the current month is partial ---
  const months: Month[] = [];
  const spans = ledger?.importSpans.filter((span) => span.firstDay <= cutoff) ?? [];
  const countedMonths = new Set(phone ? transactions.flatMap((row) =>
    row.uncountedCurrency === undefined ? [row.date.slice(0, 7)] : []) : []);
  const barMonthKeys: string[] = [];
  const boundaryDays = phone ? [
    ...payments.map(bookingDay), ...phone.admitted.map(bookingDay),
    ...spans.flatMap((span) => [span.firstDay, span.lastDay > cutoff ? cutoff : span.lastDay]),
  ].sort() : [];
  const firstDay = phone ? boundaryDays[0] : payments[0]?.date;
  const lastDay = phone ? boundaryDays.at(-1) : payments.at(-1)?.date;
  if (firstDay && lastDay) {
    const first = parseDay(firstDay)!;
    const last = parseDay(lastDay)!;
    let y = first.y, m = first.m - 1; // m: 0–11 from here on, as in Month
    while (y < last.y || (y === last.y && m <= last.m - 1)) {
      const isCurrent = y === today.y && m === today.m - 1;
      const key = `${y}-${pad(m + 1)}`;
      const covering = spans.filter((span) => span.firstDay.slice(0, 7) <= key && span.lastDay.slice(0, 7) >= key);
      const included = covering.some((span) => span.isIncluded);
      const leftOut = covering.length > 0 && !included;
      if (phone && (included || (!leftOut && countedMonths.has(key)))) barMonthKeys.push(key);
      months.push({
        key,
        label: `${MONTH_ABBR[m]} ${y}`,
        short: MONTH_ABBR[m],
        year: y, month: m,
        days: isCurrent ? today.d : daysInMonth(y, m + 1),
        partial: isCurrent,
        ...(phone ? { coverage: leftOut ? "leftOut" as const : "normal" as const } : {}),
      });
      m++; if (m > 11) { m = 0; y++; }
    }
  }

  // Balances use original bookings, before funding, currency, receipt or spending adjustments.
  let balances;
  if (phone && ledger) {
    const timeline = accountsTimeline(phone.admitted, ledger, months, cutoff, home);
    const { reconciliation, transfersByMonth } = reconcileMonths(timeline.months, phone.admitted, stored,
      transactions, input.categories, phone.funding, phone.timing, home);
    balances = projectAccounts(phone.admitted, ledger, months, timeline, cutoff, reconciliation, transfersByMonth, home);
  } else {
    balances = accountBalanceSeries(input.transactions, months, input.homeCurrency == null ? undefined : home);
  }

  return {
    categories, months, transactions, ...balances,
    ...(home !== DEFAULT_HOME_CURRENCY ? { homeCurrency: home } : {}),
    ...(home !== DEFAULT_HOME_CURRENCY && phone?.splitPurchaseIds.length ? { splitPaypalPurchaseIds: phone.splitPurchaseIds } : {}),
    ...(cards?.paypalCard.length ? { paypalCard: cards.paypalCard } : {}),
    ...(phone ? { barMonthKeys, categoryChangedPaymentIds: phone.categoryChangedPaymentIds, pairs: phone.pairs,
      suspendedPaybacks: paybacks.suspended } : {}),
    databaseCategoryNames: input.categories.map((c) => c.name),
    // The Cash page: a view, counted nowhere.
    ...(fromReceipts ? { cash: cashView(fromReceipts, (category) => nameOf(category) ?? UNCATEGORISED.name) } : {}),
    ...(paybacks.ignored.length ? { paybacksIgnored: paybacks.ignored } : {}),
  };
}
