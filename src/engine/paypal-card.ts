import { englishCardBill, euroCardBill, namesCard, namesCardBill, saysCardBill } from "./card-words.js";
import {
  completedCardDeposit, completedStatus, conversionPurchase, isPaypalConversion, isPaypalDepositType,
  isPaypalRefund, paypalReference, receivedPaypalPayment,
} from "./paypal.js";
import type { pairPaypal, PaypalFileRow } from "./paypal-pairs.js";
import { bookingDay, homeCents, type PhoneLedger } from "./phone-ledger.js";
import { currencyCode, isHome } from "./readers/compat/util.js";
import { isCashWithdrawal } from "./receipts/count.js";
import { dayOf, isPaypalBankLine, isPaypalDirectDebit, isPaypalWithdrawalRow } from "./sorting/transfers.js";
import type { SourcePayment, SourceReceipt } from "./source.js";

type Stored = PhoneLedger["transferContext"][number];
type Pairs = ReturnType<typeof pairPaypal>;
type Evidence = {
  home: string; ledger: PhoneLedger; receipts: readonly SourceReceipt[]; cash?: string;
  stored: readonly Stored[]; paypal: readonly PaypalFileRow[]; bank: readonly PaypalFileRow[]; paired: Pairs;
  allPayments: readonly SourcePayment[]; counting: ReadonlyMap<string, SourcePayment>; movedByPerson: ReadonlySet<string>;
};
export type CardPurchase = { payment: string; cents: number };
export type PaypalCard = { account: string; purchases: number; cents: number; bill: CardPurchase & { day: string } };
type Deposit = { day: number; code: string; start: number; cents: number; payment: string };
type Bill = { day: number; code: string; row: SourcePayment; left: number; parts: Map<string, number> };
type Span = { start: number; end: number };
const dated = ({ firstDay, lastDay }: { firstDay: string; lastDay: string }): Span =>
  ({ start: dayOf({ date: firstDay }), end: dayOf({ date: lastDay }) });
const inOrder = (a: { day: number; code: string }, b: { day: number; code: string }) =>
  a.day - b.day || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

function joined(spans: Span[]) {
  const result: Span[] = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && span.start - last.end - 1 <= 7) last.end = Math.max(last.end, span.end);
    else result.push(span);
  }
  return result;
}

const amount = (row: Stored) => homeCents(row.amount ?? NaN);

/** Require a complete conversion even where the ordinary fold could use just the euro leg. */
function costOf(purchase: Stored, related: Stored[], admitted: Set<string>, linked: Set<string>, { home, counting }: Evidence) {
  if (!admitted.has(purchase.id) || linked.has(purchase.id) || !(amount(purchase) < 0) || isPaypalRefund(purchase)
    || isPaypalWithdrawalRow(purchase) || isPaypalConversion(purchase) || isPaypalDepositType(purchase.raw)) return;
  const conversions = related.filter((r) => conversionPurchase(r) !== undefined);
  const own = counting.get(purchase.id);
  let cost = own;
  if (isHome(purchase.currency, home)) {
    if (conversions.length) return;
  } else {
    if (conversions.length !== 2 || conversions.some((r) => linked.has(r.id) || !admitted.has(r.id))) return;
    const incoming = conversions.find((r) => currencyCode(r.currency) === currencyCode(purchase.currency));
    const outgoing = conversions.find((r) => isHome(r.currency, home));
    if (!incoming || amount(incoming) !== -amount(purchase) || !outgoing || !(amount(outgoing) < 0)) return;
    const leg = counting.get(outgoing.id);
    if (!!own === !!leg) return;
    cost = own ?? leg;
    if (!cost || homeCents(cost.amount) !== amount(outgoing)) return;
  }
  if (!cost || cost.amount >= 0) return;
  const deposits = related.filter((r) => isPaypalDepositType(r.raw) && completedStatus(r.raw) && amount(r) > 0);
  const sums = new Map<string, number>();
  for (const row of deposits) {
    const code = currencyCode(row.currency) ?? home;
    const sum = (sums.get(code) ?? 0) + amount(row);
    const limit = code === home ? -homeCents(cost.amount)
      : code === currencyCode(purchase.currency) ? -amount(purchase) : 0;
    if (sum > limit) return;
    sums.set(code, sum);
  }
  return cost;
}

const key = (row: Stored, id: string) => JSON.stringify([row.account, id]);

/** PayPal can send money back under many different names. A reference is enough,
 * even when it points at a funding or conversion row rather than the purchase. */
function moneyBack(stored: readonly Stored[], originals: ReadonlyMap<string, Stored | null>, home: string) {
  const named = new Set<string>();
  // For unexplained credits, the smallest one on a day suffices.
  const unnamed = new Map<string, Map<number, number>>();
  const currency = (row: Stored) => key(row, currencyCode(row.currency) ?? home);
  for (const row of stored) {
    if (!(amount(row) > 0) || isPaypalDepositType(row.raw) || conversionPurchase(row) !== undefined) continue;
    const ref = paypalReference(row), target = ref && originals.get(key(row, ref));
    if (ref && target && ((amount(target) < 0 && !isPaypalWithdrawalRow(target)) || isPaypalDepositType(target.raw)
      || conversionPurchase(target) !== undefined)) {
      named.add(key(row, ref));
    }
    else if (!receivedPaypalPayment(row.raw)) {
      const code = currency(row), day = dayOf(row);
      const days = unnamed.get(code) ?? new Map<number, number>();
      days.set(day, Math.min(days.get(day) ?? Infinity, amount(row)));
      unnamed.set(code, days);
    }
  }
  const returned = (row: Stored) => !!row.externalId && named.has(key(row, row.externalId));
  return (purchase: Stored, related: Stored[]) => {
    if (returned(purchase) || related.some(returned)) return true;
    const days = unnamed.get(currency(purchase));
    if (!days) return false;
    const start = dayOf(purchase), cost = -amount(purchase);
    for (let d = start; d <= start + 180; d++) if ((days.get(d) ?? Infinity) <= cost) return true;
    return false;
  };
}

function depositsOf(input: Evidence, linked: Set<string>, pairedBank: Set<string>) {
  const { home, stored, paypal, paired } = input;
  const admitted = new Set(paypal.map((r) => r.id));
  const originals = new Map<string, Stored | null>(), related = new Map<string, Stored[]>();
  const cardDays = new Set(input.bank.filter((row) => row.amount < 0 && !pairedBank.has(row.id)
    && isPaypalBankLine(row) && (!isPaypalDirectDebit(row) || namesCard(row))).map(dayOf));
  const activity = stored.filter((row) => row.source === "paypal");
  for (const row of activity) {
    if (row.externalId) {
      const id = key(row, row.externalId);
      originals.set(id, originals.has(id) ? null : row);
    }
    const ref = paypalReference(row);
    if (!ref || (!isPaypalDepositType(row.raw) && !conversionPurchase(row))) continue;
    const id = key(row, ref);
    const group = related.get(id);
    if (group) group.push(row); else related.set(id, [row]);
  }
  const cameBack = moneyBack(activity, originals, home);
  const eligible: Deposit[] = [];
  for (const [id, group] of related) {
    const purchase = originals.get(id);
    if (!purchase || cameBack(purchase, group)) continue;
    const cost = costOf(purchase, group, admitted, linked, input);
    if (!cost || paired.loosePurchases.has(cost.id)) continue;
    for (const row of group) {
      if (!row.externalId || !admitted.has(row.id) || paired.usedDeposits.has(row.id) || linked.has(row.id)
        || !completedCardDeposit(row.raw) || !isHome(row.currency, home) || !(amount(row) > 0)) continue;
      const day = dayOf(row);
      let doubt = false;
      for (let d = day - 3; d <= day + 45; d++) if (cardDays.has(d)) { doubt = true; break; }
      if (!doubt) eligible.push({ day, start: Math.min(day, dayOf(purchase)), code: row.externalId,
        cents: amount(row), payment: cost.id });
    }
  }
  return eligible.sort(inOrder);
}

// With the right account, the purchase's own bill is on it.
// - Included and counted: the money comes off that bill or a neighbour. The sum is right.
// - Outside the totals by hand or as PayPal's own card: the wider check below stops the deduction.
// - Paired with a card file: the answer no longer holds. A recognised bill stops it too.
// - Left out: even a file with no recognisable bill stops it.
// - Not imported yet: the sum can be low by that purchase until the bill arrives.
function allocate(deposits: Deposit[], bills: Bill[], coverage: Span[], blocked: Span[], minimum: number) {
  bills.sort(inOrder);
  let first = 0;
  for (const deposit of deposits) {
    if (blocked.some((s) => s.end >= deposit.start && s.start <= deposit.day + 100)) continue;
    const span = coverage.find((s) => s.start <= deposit.day && s.end >= deposit.day);
    if (!span) continue;
    while (first < bills.length && (!bills[first].left || bills[first].day < deposit.day + minimum)) first++;
    let remaining = deposit.cents;
    for (let i = first; i < bills.length && remaining; i++) {
      const bill = bills[i];
      if (bill.day > deposit.day + 62 || bill.day > span.end) break;
      const cents = Math.min(remaining, bill.left);
      if (!cents) continue;
      bill.parts.set(deposit.payment, (bill.parts.get(deposit.payment) ?? 0) + cents);
      bill.left -= cents;
      remaining -= cents;
    }
  }
  return bills.filter((b) => b.parts.size);
}

/** Only a counted bill in the home currency may be reduced. */
function eligibleBill(evidence: Stored, row: SourcePayment, home: string, cash: string | undefined, cashSources: Set<string>) {
  if ((cash !== undefined && row.category === cash) || cashSources.has(row.id)) return false;
  const bill = home === "EUR" ? euroCardBill(evidence) && !isPaypalBankLine(evidence) : englishCardBill(evidence);
  return bill && !isCashWithdrawal(row);
}

/** Whether a debit outside the totals can be the bill that holds the purchase. No words clear one that the person moved
 * out: any word can stand on a bill, and the rest would then come off another one without a sign. Only PayPal's own
 * collection is no bill, unless PayPal's file has that day and no match for it (it can be the bill of PayPal's card). */
function canBeBill(row: Stored, { movedByPerson, paired }: Evidence) {
  if (namesCardBill(row)) return true;
  const collected = isPaypalBankLine(row) && isPaypalDirectDebit(row) && !namesCard(row) && paired.matched.get(row.id) !== false;
  return movedByPerson.has(row.id) && !collected;
}

/** Keep all reasons to block a deduction on the same timeline, in any currency. */
function billsByAccount(input: Evidence, linked: Set<string>, pairedBank: Set<string>) {
  const { home, ledger, stored, counting, receipts, cash } = input;
  const cashSources = new Set(receipts.flatMap((r) => r.paidFrom ?? []));
  const accounts = new Map<string, { bills: Bill[]; blocked: Span[]; spans: Span[] }>();
  for (const span of ledger.importSpans) if (span.source === "bank") {
    if (!accounts.has(span.accountId)) accounts.set(span.accountId, { bills: [], blocked: [], spans: [] });
    const account = accounts.get(span.accountId)!;
    (span.isIncluded ? account.spans : account.blocked).push(dated(span));
  }
  for (const span of ledger.importSpans) if (span.source === "paypal") accounts.delete(span.accountId);
  for (const row of input.paypal) if (row.account) accounts.delete(row.account);
  // Check each file before joining spans. Two adjacent files cannot prove a deleted file is back.
  for (const gap of ledger.balanceBreaks ?? []) {
    const account = accounts.get(gap.accountId);
    if (!account || (gap.reason !== "leftOutBooking" && gap.reason !== "deletedBooking")) continue;
    const missing = dated(gap);
    if (gap.reason === "deletedBooking" && account.spans.some((s) => s.start <= missing.start && s.end >= missing.end)) continue;
    account.blocked.push(missing);
  }
  for (const account of accounts.values()) {
    account.spans = joined(account.spans);
    for (let i = 1; i < account.spans.length; i++) {
      account.blocked.push({ start: account.spans[i - 1].end + 1, end: account.spans[i].start - 1 });
    }
  }
  for (const evidence of stored) {
    const account = evidence.account && accounts.get(evidence.account);
    if (!account || evidence.source === "paypal" || !(amount(evidence) < 0)) continue;
    // A PayPal pair already explains this debit, including any card name in its booking type. A line that says it is a
    // bill can be the one of PayPal's own card, which only happens to have a purchase's amount.
    if (pairedBank.has(evidence.id) && !saysCardBill(evidence)) continue;
    const day = dayOf(evidence), row = counting.get(evidence.id);
    // A linked debit that still counts is never reduced, and stops nothing: what it holds is in the totals.
    if (!row) {
      if (canBeBill(evidence, input)) account.blocked.push({ start: day, end: day });
    } else if (!linked.has(evidence.id) && eligibleBill(evidence, row, home, cash, cashSources)) {
      account.bills.push({ day, code: row.externalId, row, left: -homeCents(row.amount), parts: new Map() });
    }
  }
  return accounts;
}

/** Try each account independently for the question. Only the answer changes the count. */
export function paypalCardBills(input: Evidence, answer?: string) {
  const { home, ledger, paired } = input;
  const linked = new Set<string>();
  for (const rows of [input.allPayments, ledger.transferContext]) for (const row of rows) for (const link of row.paysBack ?? []) {
    linked.add(row.id);
    linked.add(link.payment);
  }
  const pairedBank = new Set(paired.pairs.map((pair) => pair.bank));
  const deposits = depositsOf(input, linked, pairedBank);
  if (!deposits.length) return;
  const accounts = billsByAccount(input, linked, pairedBank);
  const marks = new Map<string, { counted: number; cardPurchases: CardPurchase[] }>();
  const paypalCard: PaypalCard[] = [];
  for (const account of [...accounts.keys()].sort()) {
    const { bills, spans, blocked } = accounts.get(account)!;
    if (!bills.length) continue;
    const adjusted = allocate(deposits, bills, spans, blocked, home === "EUR" ? 14 : 21);
    const latest = adjusted.at(-1)?.row;
    if (!latest) continue;
    let cents = 0;
    const purchases = new Set<string>();
    for (const { parts, row, left } of adjusted) {
      for (const [payment, part] of parts) {
        purchases.add(payment);
        cents += part;
      }
      if (account === answer) marks.set(row.id, { counted: left ? -left / 100 : 0,
        cardPurchases: [...parts].map(([payment, cents]) => ({ payment, cents })) });
    }
    paypalCard.push({ account, purchases: purchases.size, cents,
      bill: { payment: latest.id, day: bookingDay(latest), cents: -homeCents(latest.amount) } });
  }
  return { marks, paypalCard };
}
