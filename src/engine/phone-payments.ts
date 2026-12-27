import { isPaypalBankFunding, foldPhonePaypal } from "./paypal.js";
import { bookingDay, type PhoneLedger } from "./phone-ledger.js";
import { cardBillSide, coveredPaypalLines, isPaypalBankLine, OWN_TRANSFERS, resolveTransfers, type TransferPayment } from "./sorting/transfers.js";
import { tradeRepublicCategory, tradeRepublicRow } from "./sorting/trade-republic.js";
import type { SourceCategory, SourcePayment } from "./source.js";

const protectedSources = new Set(["manual", "single", "receipt"]);

// A stored category is from the last sorting, when other imports may have been on. Recheck PayPal coverage and
// stored card pairs for the current view. An independent transfer rule can still support either kind of row.
export function phonePayments(
  originals: readonly SourcePayment[], categories: readonly SourceCategory[], today: string, ledger: PhoneLedger,
) {
  const admitted = originals.filter((p) => bookingDay(p) <= today);
  const context = new Map<string, TransferPayment & { id: string }>(ledger.transferContext.map((p) => [p.id, p]));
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
  const categoryChangedPaymentIds: string[] = [];
  const effective = admitted.map((p) => {
    const row = context.get(p.id)!;
    if ((!reconsider.has(p.id) && !coveredLines.has(p.id)) || protectedSources.has(p.categorySource ?? "")) return p;
    const bankRow = tradeRepublicRow(row.raw);
    // Trade Republic's own rows name what they are; interest it pays is never money from PayPal.
    if (tradeRepublicCategory(bankRow) && (bankRow?.type !== "INTEREST_PAYMENT" || p.amount > 0)) return p;
    if (p.category !== own && p.category != null && transfers.has(p.category)) return p;
    let category = p.category;
    if (own !== undefined && coveredLines.has(p.id)) category = own;
    else if (reconsider.has(p.id) && !supportedTransfers.has(p.id)) category = null;
    if (category === p.category) return p;
    categoryChangedPaymentIds.push(p.id);
    return { ...p, category };
  });
  // Only money out: the bank paying PayPal for a purchase.
  const effectiveTopUps = new Set(effective.filter((p) => p.amount < 0 && p.category === own && coveredLines.has(p.id)).map((p) => p.id));
  const fundingIds = new Set(evidence.filter((p) => p.source !== "bank"
    && isPaypalBankFunding({ description: p.description ?? "", raw: p.raw })).map((p) => p.id));
  const funding = effective.filter((p) => fundingIds.has(p.id));
  const folded = foldPhonePaypal(
    effective.filter((p) => !fundingIds.has(p.id)),
    evidence.filter((p) => !fundingIds.has(p.id)),
    (id) => context.get(id)?.account ?? "",
  );
  return { admitted, funding, ...folded, categoryChangedPaymentIds, effectiveTopUps };
}
