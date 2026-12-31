// One movement of money that stands in two files, the bank's and PayPal's own. Worked out from the rows at every count, so
// changing a category never makes it count twice. The bank's line counts as it was sorted, unless one row of PayPal's file
// proves that it is the same money. Every doubt means no pair: then it counts, and `matched` names it.
//
// - A purchase and the bank's debit for it. The proof is PayPal's deposit row, money from the bank or a card: it names the
//   purchase it pays for, and the bank books its amount within SETTLEMENT_DAYS. The purchase counts, the debit doesn't.
// - A withdrawal and the bank's credit for it: both are a move between the person's own accounts. Only a credit that counts
//   nowhere anyway is in such a pair, because any other can be the only row of its income.
//
// Every debit, deposit, credit and withdrawal stands in one pair at most, over all files. Equal amounts without a deposit row
// prove nothing: a purchase from the balance and another person's debit can be equal by chance. Such a line only gets the
// answer of a looser comparison (`matched`), for a notice.
// Known limits (docs/odd-input.md has all of them):
// - Two people pay the same amount through PayPal within these days: the total is right as long as the purchase's own debit
//   is in an imported file and fits its deposit, though the pair can be the other person's line. Without that debit the other
//   person's line steps back, and one payment is missing from the totals until the person lets it count.
// - A collection that came back and was repeated under one deposit has one pair, so its other debit has none, and none of
//   the looser comparison either: the purchase it would fit is in a pair.
// - Of two conversion rows in the home currency for one purchase only the first is its cost.
import { currencyCode } from "./readers/compat/util.js";
import { isDecided } from "./category-source.js";
import { conversionPurchase, isPaypalCardFunding, isPaypalDepositType, isPaypalRefund, paypalReference, paypalStatus } from "./paypal.js";
import { dayOf, isPaypalBankLine, isPaypalDirectDebit, isPaypalWithdrawalRow, type TransferPayment } from "./sorting/transfers.js";

/** How many days after PayPal's row the bank books the same money at the latest. */
export const SETTLEMENT_DAYS = 10;
// The looser comparison: a debit from 3 days before the purchase to 45 days after it (Pay Later).
const LOOSE_DAYS = { before: 3, after: 45 };

export type PaypalPair = {
  /** The bank's line: a debit to PayPal, or a credit from it. */
  bank: string;
  /**
   * For a debit, the row of PayPal's file that counts: the purchase, or the conversion row that carries its cost. A purchase
   * paid by several deposits stands in a pair with each of their debits.
   */
  purchase?: string;
  /** For a credit, PayPal's withdrawal row. */
  withdrawal?: string;
  /** Neither side had another candidate, and no other debit for the same purchase was given another category. */
  unambiguous: boolean;
};

export type PaypalFileRow = TransferPayment & { id: string; amount: number; date: string };
export type PaypalFiles = {
  /** The rows of PayPal's files, and the lines of all other files that can be money to or from PayPal. */
  paypal: readonly PaypalFileRow[];
  bank: readonly PaypalFileRow[];
  /** PayPal's rows that count as money out, each with the amount and currency it counts with. */
  counted: readonly { id: string; amount: number; currency: string }[];
  /** The bank's PayPal lines on days that PayPal's files cover. */
  covered: ReadonlySet<string>;
  /** Whether a bank's line counts nowhere without a pair either: by its category, or as an unsorted line on a covered day. */
  idle: (id: string) => boolean;
  /** Rows that are in no pair, whatever the files say. */
  apart: (id: string) => boolean;
  /** The category that a person or a receipt gave a bank's line, if it counts. */
  chosen: (id: string) => string | undefined;
  /** The currency of a row that names none. */
  home: string;
};

/** An amount without its sign. `key` is the same for equal ones. */
type Money = { cents: number; currency: string; key: string };
type Entry = { row: PaypalFileRow; id: string; day: number; money: Money };
/** Money out of PayPal that counts, and the deposits that paid for it. */
type Purchase = Entry & { refund: boolean; deposits: Entry[]; interchangeable: boolean };

const inOrder = (a: { day: number; id: string }, b: { day: number; id: string }) =>
  a.day - b.day || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Pairs entries with candidates, each side in one pair at most, as many as possible. An entry that has a place never loses it
 * to a later one: it takes its first free candidate and moves to another one only to make room.
 */
export function matchUp<L, R extends object>(entries: readonly L[], candidates: (entry: L) => readonly R[]): ReadonlyMap<L, R> {
  const held = new Map<L, R>(), holder = new Map<R, L>();
  // What a search without a result has reached: none of it leads to a free candidate any more.
  const closed = new Set<R>();
  /** Finds a place for one more entry, breadth first over the entries that would have to move for it. */
  function add(added: L) {
    if (held.has(added)) return;
    const reachedFrom = new Map<R, L>(), queue = [added];
    for (const entry of queue) for (const candidate of candidates(entry)) {
      if (closed.has(candidate) || reachedFrom.has(candidate)) continue;
      reachedFrom.set(candidate, entry);
      const other = holder.get(candidate);
      if (other !== undefined) { queue.push(other); continue; }
      for (let free: R | undefined = candidate; free !== undefined;) {
        const mover: L = reachedFrom.get(free)!, given = held.get(mover);
        holder.set(free, mover);
        held.set(mover, free);
        free = given;
      }
      return;
    }
    for (const candidate of reachedFrom.keys()) closed.add(candidate);
  }
  for (const entry of entries) add(entry);
  return held;
}

function grouped<T, K>(list: readonly T[], keyOf: (one: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const one of list) {
    const key = keyOf(one), group = groups.get(key);
    if (group) group.push(one); else groups.set(key, [one]);
  }
  return groups;
}

/**
 * The pairs, and for the bank's lines that need the answer whether PayPal's files have a match for them: for debits true or
 * false, for a credit that counts beside a withdrawal of its amount true.
 */
export function pairPaypal(files: PaypalFiles) {
  // Internal only. A deposit used here cannot also reduce a card bill.
  const usedDeposits = new Set<string>(), loosePurchases = new Set<string>();
  const pairs: PaypalPair[] = [], matched = new Map<string, boolean>();
  if (!files.paypal.length) return { pairs, matched, usedDeposits, loosePurchases };
  const moneyOf = (amount: number, currency: string | null | undefined): Money => {
    const cents = Math.round(Math.abs(amount) * 100), code = currencyCode(currency) ?? files.home;
    return { cents, currency: code, key: cents + " " + code };
  };
  const entries = (rows: readonly PaypalFileRow[]): Entry[] => rows.map((row) =>
    ({ row, id: row.id, day: dayOf(row), money: moneyOf(row.amount, row.currency) })).sort(inOrder);
  const paypal = entries(files.paypal);
  // What the bank can have booked. A pending row often stays so in PayPal's file, and the bank's line of its amount in the days
  // after it is the proof. The status of a purchase isn't asked: it counts whatever that is.
  const booked = paypal.filter(({ row }) => paypalStatus(row) !== "other");
  const deposits = booked.filter(({ row }) => row.amount > 0 && isPaypalDepositType(row.raw));
  const withdrawals = booked.filter(({ row }) => row.amount < 0 && isPaypalWithdrawalRow(row));
  const purchases = purchasesOf(paypal, files.counted, moneyOf);
  assignDeposits(deposits, purchases);
  const paidWith = new Map(purchases.flatMap((purchase) =>
    depositsExceedCost(purchase) ? [] : purchase.deposits.map((deposit) => [deposit, purchase] as const)));

  const [depositAmounts, withdrawalAmounts] = [deposits, withdrawals].map((list) => new Set(list.map(({ money }) => money.key)));
  const lines = entries(files.bank.filter((row) => row.account && Number.isFinite(row.amount) && (files.covered.has(row.id)
    || (row.amount < 0 ? depositAmounts : withdrawalAmounts).has(moneyOf(row.amount, row.currency).key)) && isPaypalBankLine(row)));
  /** For each line the rows of its amount that the bank can have booked with it, the earliest first. */
  const fits = (own: readonly Entry[], others: readonly Entry[]) => {
    const onDay = grouped(others, (other) => other.day + " " + other.money.key);
    return new Map(own.map((line) => [line, Array.from({ length: SETTLEMENT_DAYS + 1 }, (_, i) =>
      onDay.get(line.day - SETTLEMENT_DAYS + i + " " + line.money.key) ?? []).flat()
      .filter((other) => other.row.account !== line.row.account)]));
  };

  const debits = lines.filter(({ row }) => row.amount < 0), near = fits(debits, deposits);
  const paidBy = new Map([...near].map(([line, own]) => {
    const isDirect = isPaypalDirectDebit(line.row);
    return [line, own.filter((deposit) => paidWith.has(deposit) && !(isDirect && isCardDeposit(deposit)))];
  }));
  const purchaseOf = (deposit: Entry) => paidWith.get(deposit)!;
  // Where lines compete, one that counts nowhere anyway goes first, so that no payment leaves the totals for it. That holds also
  // for one that takes no part: it gets no pair, but its deposit is no proof for another line. Then one that nobody sorted,
  // before the lines that a person or a receipt did.
  const rank = (line: Entry) => files.idle(line.id) ? 0 : isDecided(line.row.categorySource) ? 2 : 1;
  const inTurn = debits.filter((line) => files.idle(line.id) || !files.apart(line.id)).sort((a, b) => rank(a) - rank(b) || inOrder(a, b));
  const paid = matchUp(inTurn, (line) => paidBy.get(line)!);
  const clearDebit = clearPairs(debits, paidBy, paid, purchaseOf);
  const ofPurchase = grouped([...paid.keys()], (line) => purchaseOf(paid.get(line)!));
  for (const [purchase, own] of ofPurchase) {
    const chosen = new Set(own.flatMap((line) => files.chosen(line.id) ?? []));
    for (const line of own) {
      matched.set(line.id, true);
      if (files.apart(line.id)) continue;
      // The pair chooses one deposit. Any of its candidates could already have been paid here.
      for (const candidate of paidBy.get(line)!) usedDeposits.add(candidate.id);
      pairs.push({ bank: line.id, purchase: purchase.id, unambiguous: clearDebit(line) && !purchase.interchangeable && chosen.size <= 1 });
    }
  }

  // A credit pairs with a withdrawal only when it counts nowhere anyway: it can be the only row of an income, and PayPal's
  // file doesn't tell. One that counts keeps counting, and is named when a withdrawal is left for it.
  const credits = lines.filter(({ row }) => row.amount > 0), sent = fits(credits, withdrawals);
  const moves = new Set(credits.filter((line) => files.idle(line.id) && !files.apart(line.id)));
  const sentBy = new Map([...sent].map(([line, own]) => [line, moves.has(line) ? own.filter(({ id }) => !files.apart(id)) : own]));
  const arrived = matchUp([...moves, ...credits.filter((line) => !files.idle(line.id))], (line) => sentBy.get(line)!);
  const clearCredit = clearPairs(credits, sentBy, arrived, (withdrawal) => withdrawal);
  for (const [line, withdrawal] of arrived) {
    if (moves.has(line)) pairs.push({ bank: line.id, withdrawal: withdrawal.id, unambiguous: clearCredit(line) });
    else matched.set(line.id, true);
  }
  const place = new Map(lines.map((line, i) => [line.id, i]));
  pairs.sort((a, b) => place.get(a.bank)! - place.get(b.bank)!);

  // The looser comparison: every covered debit gets an answer, and another one when it fits a deposit. A purchase answers with
  // its deposits, or with its cost when none of them has a debit. An outgoing refund is no purchase.
  const asked = debits.filter((line) => !matched.has(line.id) && (files.covered.has(line.id) || near.get(line)!.length));
  const answered = new Set(paid.values());
  const byDeposit = looselyMatched(asked, purchases.flatMap((purchase) => purchase.deposits).filter((deposit) => !answered.has(deposit)));
  for (const deposit of byDeposit.values()) answered.add(deposit);
  const byCost = looselyMatched(asked.filter((line) => !byDeposit.has(line)),
    purchases.filter((purchase) => !purchase.refund && !purchase.deposits.some((deposit) => answered.has(deposit))));
  for (const deposit of answered) usedDeposits.add(deposit.id);
  for (const purchase of byCost.values()) loosePurchases.add(purchase.id);
  for (const line of asked) {
    const isMatched = byDeposit.has(line) || byCost.has(line);
    if (isMatched || files.covered.has(line.id)) matched.set(line.id, isMatched);
  }
  return { pairs, matched, usedDeposits, loosePurchases };
}

/**
 * Whether the pair of a line is the only one possible. `groupOf`: candidates that are the same amount of the same purchase are
 * as good as each other. A line with a repayment or cash still speaks against the other lines of its amount; one the person
 * set apart doesn't.
 */
function clearPairs(own: readonly Entry[], candidates: ReadonlyMap<Entry, readonly Entry[]>, found: { get(line: Entry): Entry | undefined },
  groupOf: (one: Entry) => object): (line: Entry) => boolean {
  const group = (line: Entry) => { const one = found.get(line); return one && groupOf(one); };
  const disputed = new Set<object>();
  for (const line of own) if (line.row.categorySource !== "apart") {
    for (const other of candidates.get(line)!) if (groupOf(other) !== group(line)) disputed.add(groupOf(other));
  }
  return (line) => !disputed.has(group(line)!) && candidates.get(line)!.every((other) => groupOf(other) === group(line));
}

const isCardDeposit = ({ row }: Entry) => isPaypalCardFunding({ description: row.description ?? "", raw: row.raw });

/** The purchases that count, by the rows of PayPal's file. */
function purchasesOf(paypal: readonly Entry[], counted: PaypalFiles["counted"],
  moneyOf: (amount: number, currency: string) => Money): Purchase[] {
  const amounts = new Map(counted.map((one) => [one.id, one]));
  const rows = new Map<string, Entry>();
  for (const entry of paypal) {
    const key = transactionKey(entry.row, entry.row.externalId);
    if (key && !rows.has(key) && conversionPurchase(entry.row) === undefined) rows.set(key, entry);
  }
  // A purchase in another currency that isn't folded counts by its conversion row in the home currency. A conversion row
  // whose purchase isn't in the file, or that names none, is a payment like any other.
  const converted = (entry: Entry) => rows.get(transactionKey(entry.row, conversionPurchase(entry.row)) ?? "");
  const purchases: Purchase[] = [], known = new Set<PaypalFileRow>();
  for (const byConversion of [false, true]) for (const entry of paypal) {
    const amount = amounts.get(entry.id), named = converted(entry), purchase = named ?? entry;
    if (!amount || (named !== undefined) !== byConversion || isPaypalWithdrawalRow(entry.row)) continue;
    if (purchase.row.amount >= 0 || known.has(purchase.row)) continue;
    known.add(purchase.row);
    const { row, day } = purchase;
    purchases.push({
      id: entry.id, row, day, money: moneyOf(amount.amount, amount.currency), deposits: [], interchangeable: false,
      refund: isPaypalRefund({ raw: row.raw, description: row.description ?? undefined }),
    });
  }
  return purchases;
}

/** PayPal's transaction codes are its account's own. */
const transactionKey = (row: PaypalFileRow, code: string | null | undefined) =>
  code ? JSON.stringify([row.account ?? "", code]) : undefined;

/**
 * Gives each deposit to the purchase it names, or without a reference to an equal purchase on its account and day that no
 * other deposit names.
 */
function assignDeposits(deposits: readonly Entry[], purchases: readonly Purchase[]) {
  const byCode = new Map(purchases.map((purchase) => [transactionKey(purchase.row, purchase.row.externalId), purchase]));
  const unnamed: Entry[] = [];
  for (const deposit of deposits) {
    const reference = paypalReference(deposit.row);
    if (reference === undefined) { unnamed.push(deposit); continue; }
    byCode.get(transactionKey(deposit.row, reference))?.deposits.push(deposit);
  }
  const slot = (one: Entry) => JSON.stringify([one.row.account ?? "", one.day, one.money.key]);
  const free = grouped(purchases.filter((purchase) => !purchase.deposits.length && !purchase.refund), slot);
  const equal = (deposit: Entry) => free.get(slot(deposit)) ?? [];
  // Where purchases are short, a deposit from the bank goes first: it fits every line of the bank, one from a card doesn't.
  const card = (deposit: Entry) => Number(isCardDeposit(deposit));
  for (const [deposit, purchase] of matchUp(unnamed.sort((a, b) => card(a) - card(b) || inOrder(a, b)), equal)) {
    purchase.deposits.push(deposit);
    purchase.interchangeable = equal(deposit).length > 1;
  }
}

/**
 * Several deposits of a purchase together cost more than it, by those in its own currency: a part was tried again, and nothing
 * says which of them the bank booked. A single one is the purchase's whatever its amount.
 */
const depositsExceedCost = ({ deposits, money: cost }: Purchase) => deposits.length > 1 && deposits.reduce((sum, { money }) =>
  money.currency === cost.currency ? sum + money.cents : sum, 0) > cost.cents;

/** For a notice only: rows of the same amount and currency around the debit's day, which may be of another payment. */
function looselyMatched(debits: readonly Entry[], evidence: readonly Entry[]): ReadonlyMap<Entry, Entry> {
  const asked = grouped(evidence, (one) => one.money.key);
  // Rank all possible matches together, so that a more distant line cannot take the only counterpart.
  const possible = debits.flatMap((line) => (asked.get(line.money.key) ?? []).flatMap((other) => {
    const lag = line.day - other.day;
    return other.row.account !== line.row.account && lag >= -LOOSE_DAYS.before && lag <= LOOSE_DAYS.after
      ? [{ line, other, distance: Math.abs(lag) }] : [];
  })).sort((a, b) => a.distance - b.distance || inOrder(a.line, b.line) || inOrder(a.other, b.other));
  const found = new Map<Entry, Entry>(), taken = new Set<Entry>();
  for (const { line, other } of possible) if (!found.has(line) && !taken.has(other)) {
    found.set(line, other);
    taken.add(other);
  }
  return found;
}
