import { chosenByHand, isDecided } from "./category-source.js";
import { completedCardDeposit, isPaypalBankFunding, foldPhonePaypal } from "./paypal.js";
import { paypalCardBills } from "./paypal-card.js";
import { pairPaypal, type PaypalFileRow, type PaypalPair } from "./paypal-pairs.js";
import { bookingDay, homeCents, type PhoneLedger } from "./phone-ledger.js";
import { isHome } from "./readers/compat/util.js";
import { cardBillSide, coveredPaypalLines, isPaypalBankLine, OWN_TRANSFERS, resolveTransfers } from "./sorting/transfers.js";
import { tradeRepublicCategory, tradeRepublicRow } from "./sorting/trade-republic.js";
import type { SourceCategory, SourcePayment, SourceReceipt } from "./source.js";

/** What decides, besides the payments, how they count. `receipts`: with the cash entries, which can name their source. */
type Counting = {
  cardPurchasesPaidFrom?: string; home: string; receipts: readonly SourceReceipt[];
  /** A repayment can come from an excluded row. */
  allPayments: readonly SourcePayment[];
};

// Trade Republic's own rows name what they are; interest it pays is never money from PayPal.
function namesItself(raw: unknown, amount: number): boolean {
  const row = tradeRepublicRow(raw);
  return !!tradeRepublicCategory(row) && (row?.type !== "INTEREST_PAYMENT" || amount > 0);
}

/**
 * The ledger's payments as they count: a stored category is from the last sorting, when other imports may have been on, so
 * PayPal coverage and stored card pairs are rechecked for the current view. An independent transfer rule can still support
 * either kind of row. The bank's half of a pair with PayPal's file becomes an own transfer whatever its category is.
 */
export function phonePayments(
  originals: readonly SourcePayment[], categories: readonly SourceCategory[], today: string, ledger: PhoneLedger,
  { home, receipts, allPayments, cardPurchasesPaidFrom }: Counting,
) {
  const admitted = originals.filter((p) => bookingDay(p) <= today);
  const context = new Map<string, PhoneLedger["transferContext"][number]>(ledger.transferContext.map((p) => [p.id, p]));
  for (const p of originals) {
    const evidence = context.get(p.id);
    context.set(p.id, {
      ...evidence, id: p.id, account: p.accountId ?? evidence?.account, amount: p.amount, currency: p.currency,
      date: p.date, raw: p.raw ?? evidence?.raw, externalId: p.externalId, description: p.description,
      counterparty: p.counterparty, categorySource: p.categorySource, paysBack: p.paysBack,
    });
  }
  const evidence = [...context.values()];
  const coverage = { today, importSpans: ledger.importSpans };
  const coveredLines = new Set<string>();
  coveredPaypalLines(evidence, coverage).forEach((covered, i) => { if (covered) coveredLines.add(evidence[i].id); });
  const own = categories.find((c) => c.id === OWN_TRANSFERS && c.excludeFromTotals)?.name;
  const transfers = new Set(categories.filter((c) => c.excludeFromTotals).map((c) => c.name));
  const supportedTransfers = new Set<string>();
  const reconsider = new Set<string>();
  for (const p of admitted) {
    if (own === undefined || p.category !== own || p.categorySource !== "structural" || coveredLines.has(p.id)) continue;
    const row = context.get(p.id)!;
    if (isPaypalBankLine(row) || cardBillSide(row)) reconsider.add(p.id);
  }
  if (reconsider.size) {
    const admittedIds = new Set(admitted.map((p) => p.id));
    resolveTransfers(evidence, coverage, admittedIds).forEach((rule, i) => { if (rule) supportedTransfers.add(evidence[i].id); });
  }
  const effective = admitted.map((p) => {
    if ((!reconsider.has(p.id) && !coveredLines.has(p.id)) || isDecided(p.categorySource)) return p;
    if (namesItself(context.get(p.id)!.raw, p.amount)) return p;
    if (p.category !== own && p.category != null && transfers.has(p.category)) return p;
    let category = p.category;
    if (own !== undefined && coveredLines.has(p.id)) category = own;
    else if (reconsider.has(p.id) && !supportedTransfers.has(p.id)) category = null;
    return category === p.category ? p : { ...p, category };
  });
  const fundingIds = new Set(evidence.filter((p) => p.source !== "bank"
    && isPaypalBankFunding({ description: p.description ?? "", raw: p.raw })).map((p) => p.id));
  const funding = effective.filter((p) => fundingIds.has(p.id));
  const { rows: folded, ...conversions } = foldPhonePaypal(
    effective.filter((p) => !fundingIds.has(p.id)),
    evidence.filter((p) => !fundingIds.has(p.id)),
    (id) => context.get(id)?.account ?? "",
  );

  // The pairs need the purchases as they count, so they come after the fold. No pair takes a purchase out of the totals.
  const counts = (p: SourcePayment) => isHome(p.currency, home) && homeCents(p.amount) !== 0
    && !(p.category != null && transfers.has(p.category));
  const chosen = new Map(admitted.flatMap((p) => isDecided(p.categorySource) && p.category != null && !transfers.has(p.category)
    ? [[p.id, p.category] as const] : []));
  const countable = new Set(effective.filter(counts).map((p) => p.id));
  const files = admittedFiles(admitted, context);
  const hasCard = files.paypal.some((r) => r.amount > 0 && completedCardDeposit(r.raw));
  const paired = !files.paypal.length || (own === undefined && !hasCard) ? undefined : pairPaypal({
    ...files, covered: coveredLines, home,
    counted: folded.filter((p) => p.amount < 0 && context.get(p.id)!.source === "paypal" && counts(p)),
    apart: standsApart(originals, fundingIds, categories, receipts),
    idle: (id) => !countable.has(id), chosen: (id) => chosen.get(id),
  });
  const { pairs, matched } = own !== undefined && paired ? paired : { pairs: [], matched: new Map<string, boolean>() };
  const moved = new Set(pairs.flatMap((pair) => [pair.bank, ...(pair.withdrawal === undefined ? [] : [pair.withdrawal])]));
  const ownMove = (p: SourcePayment) => moved.has(p.id) && own !== undefined && p.category !== own ? { ...p, category: own } : p;
  const counted = effective.map(ownMove);
  const debits = new Set(pairs.flatMap((pair) => pair.purchase === undefined ? [] : [pair.bank]));
  const rows = folded.map(ownMove);
  const cards = hasCard && paired ? paypalCardBills({
    ...files, home, ledger, receipts, paired, allPayments, stored: evidence, cash: categories.find((c) => c.id === "cash")?.name,
    // By any source but the app's own rules, so an unknown one counts as the person's.
    movedByPerson: new Set(admitted.filter((p) => p.category != null && transfers.has(p.category)
      && p.categorySource !== "starter" && p.categorySource !== "structural").map((p) => p.id)),
    counting: new Map(rows.filter(counts).map((p) => [p.id, p])),
  }, cardPurchasesPaidFrom) : undefined;
  return {
    admitted, funding, rows, cards, ...conversions, pairs, paypalMatched: matched,
    categoryChangedPaymentIds: admitted.flatMap((p, i) => counted[i].category === p.category ? [] : [p.id]),
    // Only money out: the bank paying PayPal for a purchase.
    effectiveTopUps: new Set(counted.filter((p) => p.amount < 0 && p.category === own
      && (coveredLines.has(p.id) || debits.has(p.id))).map((p) => p.id)),
  };
}

/** The admitted rows by the files they are from, as `pairPaypal` reads them. */
function admittedFiles(admitted: readonly SourcePayment[], context: ReadonlyMap<string, PhoneLedger["transferContext"][number]>) {
  // The context's rows have their amount and date from the payments themselves.
  const rows = admitted.map((p) => context.get(p.id) as PaypalFileRow);
  return {
    paypal: rows.filter((row) => row.source === "paypal"),
    bank: rows.filter((row) => row.source !== "paypal" && !namesItself(row.raw, row.amount)),
  };
}

/**
 * The rows that take no part in a pair, so that they count as they are: one the person lets count besides PayPal's purchase,
 * one under Cash by hand or named by a cash entry, and one with a repayment link or that a link names. Only what is stored
 * decides, not whether the counting uses the link or the entry: that can depend on the other rows. A link from PayPal's own
 * deposit is none, as that is the same money again.
 */
function standsApart(
  payments: readonly SourcePayment[], fundingIds: ReadonlySet<string>, categories: readonly SourceCategory[],
  receipts: readonly SourceReceipt[],
) {
  const cash = categories.find((c) => c.id === "cash")?.name;
  const apart = new Set(receipts.flatMap((r) => r.paidFrom ?? []));
  for (const p of payments) {
    const givesCash = cash !== undefined && p.category === cash && chosenByHand(p.categorySource);
    if (p.categorySource === "apart" || givesCash || p.paysBack?.length) apart.add(p.id);
    if (!fundingIds.has(p.id)) for (const { payment } of p.paysBack ?? []) apart.add(payment);
  }
  return (id: string) => apart.has(id);
}
