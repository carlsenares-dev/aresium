// Own transfers: money that only moves between the person's own accounts. They go to the built-in category
// "own-transfers", so nothing is counted twice. Structural rules look at the person's payments together rather
// than at one payment's text:
//
// 1. PayPal. A person who imports both their bank's and their PayPal export sees each PayPal purchase twice: in the
//    PayPal export with the shop, and on the bank as the money moving into PayPal ("PayPal Europe S.a.r.l. et Cie
//    S.C.A … Ihr Einkauf bei <shop>"). Only bank lines within the dates covered by PayPal rows (plus 3 days for bank
//    settlement) are own transfers. Outside that range the bank line is the only record of the purchase and is left
//    to the other rules. PayPal's own funding rows ("Bankgutschrift auf PayPal-Konto", "Bank Deposit to PP Account", "General Card Deposit": the
//    same money arriving in PayPal, see ../paypal.ts) are own transfers too; the dashboard leaves them out.
//    Its currency-conversion rows are own transfers exactly when the dashboard folds them into the purchase.
//    `coveredPaypalLines` covers both directions. `paypalTopUps` gives only debits. A covered debit can lack a
//    corresponding PayPal row, which `paypalTopUpMatches` checks separately for display.
// 2. Between accounts. Opposite payments of the same amount (and currency) on different accounts, at most 3 days apart,
//    are the two sides of one transfer, but only with proof that the money stayed with the person: one side's
//    `counterpartyIban` is the other side's account IBAN, or both sides' texts say so themselves ("Umbuchung",
//    "Übertrag", "Eigenübertrag", "Kontoübertrag", "eigenes Konto", "own account"). Equal amounts alone are not enough:
//    a 20.00 purchase and a friend paying back 20.00 the next day on another account are not a transfer, and calling
//    them one would hide real spending and income (precision first). A row's own IBAN as the other side says nothing.
//    Each payment pairs at most once: first pairs where both name each other, then the rest, each by closest date
//    and list order. A card bill can pair within five days after these matches, with unique evidence on both sides.
//    Pairs and PayPal rules take precedence over learned choices.
// 3. Money in from the IBAN of another imported account, also without its other side, yields to learned choices.
//    Never money out: that line may be the only record of the spending (a card bill before the card's file starts,
//    rent paid to a joint account).
// 4. Monzo's pots (`isPotTransfer`). Monzo books money moved into or out of a pot as a row of type "Pot transfer"; the
//    pot has no export of its own, so the row has no other side, and the money stays with the person. Read from that
//    column of Monzo's export only (its 18 columns, optionally with both balance columns), and only for payments imported under a GBP or
//    USD home (./scope.ts): a name or text saying "pot transfer" proves nothing. Like rules 1 and 2, it comes before
//    learned choices. A pot named like PayPal ("PayPal buffer") is no PayPal line, so the phone ledger keeps it too.
//    The scope reaches the ledger with the payment's stored evidence (PhoneLedger.transferContext).
// Known limits:
// - Without a learned choice, credits from an imported partner, parent or joint account are hidden even outside its file dates.
// - A transfer the bank returns counts as spending if the original debit has no matching row.
// - Equal transfers within days can pair differently, hiding spending if the displaced transfer sorts as Savings & investing.
import { dayNumber, parseDay } from "../dates.js";
import { currencyCode, isEuro, sameCurrency } from "../readers/compat/util.js";
import { isPaypalBankFunding, isPaypalBankWithdrawal, isPaypalConversion, isPaypalRefund, paypalConversionRows, paypalReference } from "../paypal.js";
import type { PaymentLink } from "../counting.js";
import type { PhoneCoverage } from "../phone-ledger.js";
import type { SortingPayment } from "./merchant.js";
import { inEnglishScope } from "./scope.js";
import { tradeRepublicCategory, tradeRepublicRow } from "./trade-republic.js";

export const OWN_TRANSFERS = "own-transfers";
export const TRANSFER_DAYS = 3;

/** A payment with what the transfer rules need. Without `account`, `amount` and `date` it never pairs. */
export type TransferPayment = SortingPayment & {
  /** Existing choices and repayment links, when supplied with the payment. */
  id?: string;
  categorySource?: string | null;
  paysBack?: PaymentLink[];
  /** The export it came from: "paypal" for PayPal's own export, "bank" for a bank's. */
  source?: "bank" | "paypal";
  /** The account it was booked on: any stable key (an IBAN, the app's account id). */
  account?: string | null;
  /** The account's own IBAN (`BankFile.account.iban`). Not needed when `account` is the IBAN itself. */
  accountIban?: string | null;
  /** The other party's IBAN, as the readers give it (`BankTxn.counterpartyIban`). */
  counterpartyIban?: string | null;
  /** Negative = money out. */
  amount?: number;
  currency?: string | null;
  /** PayPal's transaction code, used to link its purchase and currency-conversion rows. */
  externalId?: string | null;
  /** Booking date: `YYYY-MM-DD`, or an ISO timestamp (its first ten characters are the day). */
  date?: string;
  /** The export's original row, including any metadata supplied by its reader. */
  raw?: unknown;
};

/**
 * Why a payment is an own transfer: PayPal's bank line, funding or conversion row, an imported account's IBAN,
 * or a pair between accounts (`pairedWith` = the other side's index).
 */
export type OwnTransfer = { rule: "paypal" } | { rule: "paypal-conversion" }
  | { rule: "account-iban" } | { rule: "accounts"; pairedWith: number };

// How banks name PayPal on the bank side: "PayPal Europe S.a.r.l. et Cie S.C.A", "PayPal (Europe) S.a.r.l. et Cie,
// S.C.A.", "PAYPAL *SHOPNAME" on card statements, or just "PayPal". A shop whose name only starts with the same
// letters ("Paypalooza") or a text that merely mentions PayPal ("Ausgleich Brettspiel, ohne PayPal") is not PayPal.
// US banks also print "PAYPALINST XFER", and "ORIG CO NAME:PAYPAL" with the next field's name or nothing after it.
// "PP*SHOP" is left out: it can be a payment at PayPal's card reader in a shop, which is in no PayPal file of the payer.
const PAYPAL_NAME = /^(?:paypal(?:$|[\s(*.,])|paypalinst\s+xfer(?![\p{L}\p{N}])|orig\s+co\s+name:\s*paypal(?:$|\s+(?:orig|desc|co\s+entry)(?![\p{L}\p{N}])))/iu;
const PAYPAL_IN_TEXT = /(?:^|[^\p{L}\p{N}])paypal\s*(?:\(\s*europe|europe\b|\*)/iu;

// The 18 columns of Monzo's personal export, in its order.
const MONZO_COLUMNS = [
  "Transaction ID", "Date", "Time", "Type", "Name", "Emoji", "Category", "Amount", "Currency", "Local amount",
  "Local currency", "Notes and #tags", "Address", "Receipt", "Description", "Category split", "Money Out", "Money In",
];

/** Monzo's row for money moved into or out of a pot, for a payment in the English scope (rule 4 above). */
export function isPotTransfer(payment: TransferPayment): boolean {
  const raw = payment.raw;
  if (!inEnglishScope(payment) || typeof raw !== "object" || raw === null || Array.isArray(raw)) return false;
  const names = Object.keys(raw);
  const withBalance = names.length === MONZO_COLUMNS.length + 2 && names.includes("Balance") && names.includes("Balance currency");
  return (names.length === MONZO_COLUMNS.length || withBalance) && MONZO_COLUMNS.every((name) => names.includes(name))
    && (raw as Record<string, unknown>).Type === "Pot transfer";
}

/** A bank's line for money moving to or from PayPal (never a row of PayPal's own export). */
export function isPaypalBankLine(payment: TransferPayment): boolean {
  // A pot's name is the person's own ("PayPal buffer"): money moved into it never went to PayPal.
  if (payment.source === "paypal" || isPotTransfer(payment)) return false;
  const who = (payment.counterparty?.trim() || payment.description || payment.bookingText || "").trim();
  if (PAYPAL_NAME.test(who)) return true;
  return [payment.counterparty, payment.description, payment.bookingText]
    .some((text) => typeof text === "string" && PAYPAL_IN_TEXT.test(text));
}

const dayOf = (payment: TransferPayment) => {
  const date = parseDay(payment.date);
  return date ? dayNumber(date) : NaN;
};

/**
 * Rule 1's dates: whether a day lies within the days PayPal's own rows cover, plus TRANSFER_DAYS on each side for bank
 * settlement. `days` are the payments' days (`dayOf`); no day is covered without a dated PayPal row.
 */
function paypalCoverage(payments: readonly TransferPayment[], days: readonly number[], phone?: PhoneCoverage): (day: number) => boolean {
  if (phone) {
    const cutoff = dayOf({ date: phone.today });
    const included = phone.importSpans.flatMap((span) => {
      if (!span.isIncluded || span.source !== "paypal") return [];
      const start = dayOf({ date: span.firstDay }), end = dayOf({ date: span.lastDay });
      return start <= end && start <= cutoff
        ? [{ start: start - TRANSFER_DAYS, end: Math.min(end, cutoff) + TRANSFER_DAYS }] : [];
    });
    return (day) => day <= cutoff && included.some(({ start, end }) => day >= start && day <= end);
  }
  let start = Infinity, end = -Infinity;
  payments.forEach((p, index) => {
    if (p.source === "paypal" && Number.isFinite(days[index])) {
      start = Math.min(start, days[index]);
      end = Math.max(end, days[index]);
    }
  });
  return (day) => day >= start - TRANSFER_DAYS && day <= end + TRANSFER_DAYS;
}

/**
 * For each payment: a bank's line for money to or from PayPal on a day that PayPal's own rows cover, so that those rows
 * count and the line doesn't. Pass all of the person's payments: the dates come from PayPal's rows among them.
 */
export function coveredPaypalLines(payments: readonly TransferPayment[], phoneCoverage?: PhoneCoverage): boolean[] {
  const days = payments.map(dayOf);
  const covered = paypalCoverage(payments, days, phoneCoverage);
  return payments.map((p, index) => covered(days[index]) && isPaypalBankLine(p));
}

/**
 * For each payment: money out on a bank account that rule 1 makes an own transfer, the bank paying PayPal for what
 * PayPal's own export counts (a top-up). Pass all of the person's payments: the dates come from PayPal's rows among
 * them. Money back from PayPal, PayPal's own rows, a PayPal line outside those dates (then the only record of the
 * purchase) and every other payment: false.
 */
export function paypalTopUps(payments: readonly TransferPayment[], phoneCoverage?: PhoneCoverage): boolean[] {
  const covered = coveredPaypalLines(payments, phoneCoverage);
  return payments.map((p, index) => typeof p.amount === "number" && p.amount < 0 && covered[index]);
}

export type PaypalTopUpMatch = "notCovered" | "matched" | "unmatched";

/**
 * Evidence for a notice only. Only a covered bank debit can be matched or unmatched. An amount match cannot
 * prove who made a purchase, and a missing match can also mean part payment or instalments.
 */
export function paypalTopUpMatches(payments: readonly TransferPayment[], phoneCoverage?: PhoneCoverage): PaypalTopUpMatch[] {
  const covered = paypalTopUps(payments, phoneCoverage);
  const result: PaypalTopUpMatch[] = covered.map((yes) => yes ? "unmatched" : "notCovered");
  if (!covered.includes(true)) return result;

  const days = payments.map(dayOf);
  const cutoff = phoneCoverage ? dayOf({ date: phoneCoverage.today }) : Infinity;
  const spans = phoneCoverage?.importSpans.filter((s) => s.source === "paypal" && s.isIncluded)
    .map((s) => ({ account: s.accountId, first: dayOf({ date: s.firstDay }), last: dayOf({ date: s.lastDay }) }));
  const rows = payments.flatMap((p, i) => p.source === "paypal" && p.account && Number.isFinite(p.amount)
    && days[i] <= cutoff && (!spans || spans.some((s) => s.account === p.account && s.first <= days[i] && days[i] <= s.last))
    ? [i] : []);
  const key = (i: number, id: string) => JSON.stringify([payments[i].account, id]);
  const money = (p: TransferPayment) => JSON.stringify([currencyCode(p.currency) ?? "EUR", Math.round(Math.abs(p.amount!) * 100)]);
  const stable = payments.map((p, i) => covered[i] || p.source === "paypal"
    ? JSON.stringify([p.account, p.id, p.externalId, p.counterparty, p.description, p.bookingText]) : "");
  const order = (i: number, j: number) => days[i] - days[j] || (stable[i] < stable[j] ? -1 : stable[i] > stable[j] ? 1 : 0);

  // The negative conversion leg is what the person paid. Keep the date and identity of the purchase.
  const converted = new Map<string, TransferPayment>();
  const funded = new Set<string>();
  const deposits: number[] = [];
  for (const i of rows.sort(order)) {
    const p = payments[i], ref = paypalReference(p);
    if (isPaypalConversion(p)) {
      if (ref && p.amount! < 0) converted.set(key(i, ref), p);
    } else if (isPaypalFundingRow(p) && p.amount! > 0) {
      deposits.push(i);
      if (ref) funded.add(key(i, ref));
    }
  }

  // Without a reference, set aside one equal purchase on the deposit's day and account.
  const sameDay = (i: number, amount: string) => JSON.stringify([payments[i].account, days[i], amount]);
  const unlinked = new Map<string, number>();
  for (const i of deposits) if (!paypalReference(payments[i])) {
    const slot = sameDay(i, money(payments[i]));
    unlinked.set(slot, (unlinked.get(slot) ?? 0) + 1);
  }
  const byAmount = new Map<string, number[]>();
  const add = (i: number, amount: string) => {
    const list = byAmount.get(amount) ?? [];
    list.push(i);
    byAmount.set(amount, list);
  };
  for (const i of deposits) add(i, money(payments[i]));
  for (const i of rows) {
    const p = payments[i];
    if (!(p.amount! < 0) || isPaypalConversion(p) || isPaypalFundingRow(p) || isPaypalWithdrawalRow(p) || isPaypalRefund(p)) continue;
    const purchase = p.externalId && key(i, p.externalId);
    if (purchase && funded.has(purchase)) continue;
    const amount = money((purchase && converted.get(purchase)) || p);
    const slot = sameDay(i, amount), count = unlinked.get(slot) ?? 0;
    if (count) unlinked.set(slot, count - 1);
    else add(i, amount);
  }

  // Rank all eligible pairs together so input order cannot give a more distant line the only counterpart.
  const funding = new Set(deposits);
  const pairs: { bank: number; row: number; distance: number }[] = [];
  payments.forEach((p, bank) => {
    if (!covered[bank] || !p.account || !Number.isFinite(p.amount)) return;
    for (const row of byAmount.get(money(p)) ?? []) {
      const lag = days[bank] - days[row];
      if (payments[row].account !== p.account && lag >= -3 && lag <= 45) pairs.push({ bank, row, distance: Math.abs(lag) });
    }
  });
  pairs.sort((a, b) => Number(funding.has(b.row)) - Number(funding.has(a.row))
    || a.distance - b.distance || order(a.bank, b.bank) || order(a.row, b.row));
  const taken = new Set<number>();
  for (const { bank, row } of pairs) {
    if (result[bank] === "matched" || taken.has(row)) continue;
    taken.add(row);
    result[bank] = "matched";
  }
  return result;
}

/** A row of PayPal's own export that funds PayPal from the person's bank account or card. */
export function isPaypalFundingRow(payment: TransferPayment): boolean {
  return payment.source === "paypal" && isPaypalBankFunding({ description: payment.description ?? "", raw: payment.raw });
}

/** PayPal's own withdrawal to the person's bank, including pending or removed withdrawals. */
export function isPaypalWithdrawalRow(payment: TransferPayment): boolean {
  return payment.source === "paypal" && isPaypalBankWithdrawal({ description: payment.description ?? "", raw: payment.raw });
}

// Words a bank or the person writes on a move between their own accounts, as whole words (so "Übertragung" or
// "Datenübertrag GmbH" do not count). Banks that cannot print umlauts write "ue".
const OWN_TRANSFER_WORDS =
  /(?<![\p{L}\p{N}])(?:umbuchung|(?:eigen|konto)?(?:übertrag|uebertrag)|eigene[ns]?\s+konto|own\s+account)(?![\p{L}\p{N}])/iu;

/** The payment's own texts say it moves money between the person's accounts. */
export function saysOwnTransfer(payment: SortingPayment): boolean {
  return [payment.counterparty, payment.description, payment.bookingText]
    .some((text) => typeof text === "string" && OWN_TRANSFER_WORDS.test(text.normalize("NFC")));
}

// IBANs compared without spaces and case; "" for none. An `account` key counts as the account's IBAN only when it
// looks like one.
const ibanKey = (value: string | null | undefined) => (value ?? "").replace(/\s/g, "").toUpperCase();
const IBAN_SHAPE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
function ownIban(payment: TransferPayment): string {
  const given = ibanKey(payment.accountIban);
  if (given) return given;
  const account = ibanKey(payment.account);
  return IBAN_SHAPE.test(account) ? account : "";
}

type Side = { index: number; account: string; day: number; currency: string | null; iban: string; other: string; says: boolean };

// Money out: a card bill by its own words, by a card company that is no bank for savings, or by a payment to a card.
const PAYMENT = /\b(?:payment|pymt|pmt|autopay|epay|bill pay)\b/;
const CARD_BILL = /\b(?:credit (?:card|crd)|crcardpmt)\b/;
const CARD_COMPANY = /\b(?:american express|amex|barclaycard|mbna)\b/;
const PAID_CARD = /\b(?:card ending in|crd|capital one|chase card|citi|citicard|discover|apple ?card|synchrony|comenity)\b/;
const NO_BILL = /\b(?:loans?|mortgages?|fees?|interest|gift card)\b/;
const OTHER_BUSINESS = /\b(?:savings|travel|serve)\b/;
// Money in: what a card's own file writes about a bill it received, and nothing else. A name, an order or a purpose
// beside it ("Payment received from Robin Quarz") may be income, so any other word stops the pair.
const ARRIVAL = /\b(?:thank you|thanks|automatic payment|autopay|mobile pymt|online payment|internet payment|direct debit payment|payment by direct debit|payment received|ach deposit internet transfer)\b/;
const ARRIVAL_WORDS = new Set(("ach auto automatic autopay bank banking by card credit crd debit deposit direct e electronic epay internet "
  + "mobile app online payment pmt pymt received thank thanks transfer web you your account acct checking chk ending from in ref reference id "
  + "american express amex apple barclaycard capital chase citi citicard comenity discover mbna one synchrony").split(" "));
const PAYMENT_OR_TRANSFER = /\b(?:payment|pymt|pmt|autopay|transfer)\b/;
// Its bank's own type for it, if there is one, in the same way.
const ARRIVAL_TYPES = new Set(["", "ach credit", "credit", "credits", "payment", "payments", "payment credit", "payments credits", "payments and credits"]);

/** A bank row whose text could support one side of a card bill, before looking for its partner. The dashboard rechecks
 *  only stored pairs these words know: words taken away later need a way for the pairs stored with them. */
export function cardBillSide(p: TransferPayment): boolean {
  if (!inEnglishScope(p) || isEuro(p.currency) || !p.amount || p.source === "paypal" || isPotTransfer(p) || isPaypalBankLine(p)) return false;
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const text = words([p.counterparty, p.description, p.bookingText].join(" "));
  const types = p.raw && typeof p.raw === "object" ? Object.entries(p.raw)
    .filter(([name]) => /^(?:(?:transaction|booking|payment)[ _-]?)?type$/i.test(name.trim()))
    .map(([, value]) => value).filter((value) => typeof value === "string") : [];
  const type = words(types.join(" "));
  if (p.amount < 0) {
    // Chase files the bill of its own card under LOAN_PMT. Another payment of that type is a loan.
    if (NO_BILL.test(text) || (/\b(?:loan|mortgage)\b/.test(type) && !/\bchase card\b|\bcredit (?:card|crd)\b/.test(text))) return false;
    if (CARD_BILL.test(text)) return true;
    if (OTHER_BUSINESS.test(text)) return false;
    return PAYMENT.test(text) ? CARD_COMPANY.test(text) || PAID_CARD.test(text) : CARD_COMPANY.test(text) && !/\btransfer\b/.test(text);
  }
  // A number may stand anywhere (a card's last digits), letters with digits only after "ref": "A1" or "3M" is a name.
  return ARRIVAL.test(text) && PAYMENT_OR_TRANSFER.test(text) && ARRIVAL_TYPES.has(type)
    && text.split(" ").every((word, i, all) => /^x*\d+$/.test(word) || ARRIVAL_WORDS.has(word)
      || (/\d/.test(word) && /^(?:ref|reference|id)$/.test(all[i - 1] ?? "")));
}

/** For each payment: why it is an own transfer, or null. Pass all of the person's payments: the rules look across them. */
export function ownTransfers(payments: readonly TransferPayment[], phoneCoverage?: PhoneCoverage): (OwnTransfer | null)[] {
  return resolveTransfers(payments, phoneCoverage);
}

// The dashboard keeps stored evidence for IBAN pairs and moves both accounts name. Only card bills need both rows in view.
export function resolveTransfers(
  payments: readonly TransferPayment[], phoneCoverage?: PhoneCoverage, admittedCardIds?: ReadonlySet<string>,
): (OwnTransfer | null)[] {
  const result: (OwnTransfer | null)[] = payments.map(() => null);

  const accountsByIban = new Map<string, Set<string>>();
  const days = payments.map(dayOf);
  payments.forEach((p) => {
    if (p.account) {
      const iban = ownIban(p);
      if (iban) {
        const accounts = accountsByIban.get(iban) ?? new Set<string>();
        accounts.add(p.account);
        accountsByIban.set(iban, accounts);
      }
    }
  });
  const coveredLines = coveredPaypalLines(payments, phoneCoverage);
  // The dashboard removes funding before folding conversions; use precisely the same input here.
  const conversions = paypalConversionRows(payments.filter((p) => !isPaypalBankFunding({ description: p.description ?? "", raw: p.raw })),
    phoneCoverage ? (p) => p.account ?? "" : undefined);
  payments.forEach((p, i) => {
    if (isPaypalFundingRow(p) || isPaypalWithdrawalRow(p) || coveredLines[i]) result[i] = { rule: "paypal" };
    if (conversions.has(p)) result[i] = { rule: "paypal-conversion" };
  });

  // Pairs: group by amount in cents, then match money out with money in on another account.
  const groups = new Map<number, { out: Side[]; in: Side[] }>();
  payments.forEach((p, index) => {
    if (result[index]?.rule === "paypal-conversion" || isPaypalWithdrawalRow(p)) return;
    const day = days[index];
    const amount = p.amount;
    if (!p.account || !Number.isFinite(day) || typeof amount !== "number" || !Number.isFinite(amount)) return;
    const other = ibanKey(p.counterpartyIban);
    const cents = Math.round(Math.abs(amount) * 100);
    if (cents === 0) return;
    const group = groups.get(cents) ?? { out: [], in: [] };
    (amount < 0 ? group.out : group.in).push({
      index, account: p.account, day, currency: p.currency || null, iban: ownIban(p),
      other: accountsByIban.get(other)?.has(p.account) ? "" : other, says: saysOwnTransfer(p),
    });
    groups.set(cents, group);
  });
  const paypalAccounts = new Set(phoneCoverage?.importSpans.filter((span) => span.source === "paypal").map((span) => span.accountId));
  const uncoveredLines = new Set(phoneCoverage ? payments.flatMap((p, index) =>
    !coveredLines[index] && isPaypalBankLine(p) ? [index] : []) : []);
  const isPaypalSide = (side: Side) => payments[side.index].source === "paypal" || paypalAccounts.has(side.account);
  const candidates: { a: number; b: number; distance: number; rank: number }[] = [];
  for (const { out, in: incoming } of groups.values()) {
    for (const o of out) {
      for (const i of incoming) {
        const distance = Math.abs(o.day - i.day);
        if (distance > TRANSFER_DAYS || o.account === i.account) continue;
        if (!sameCurrency(o.currency, i.currency)) continue;
        // A PayPal row cannot supply the evidence that the bank line's import coverage lacks.
        if ((uncoveredLines.has(o.index) && isPaypalSide(i)) || (uncoveredLines.has(i.index) && isPaypalSide(o))) continue;
        const outNamesIn = o.other !== "" && o.other === i.iban;
        const inNamesOut = i.other !== "" && i.other === o.iban;
        if (!outNamesIn && !inNamesOut && !(o.says && i.says)) continue;
        const rank = outNamesIn && inNamesOut ? 0 : 1;
        candidates.push({ a: Math.min(o.index, i.index), b: Math.max(o.index, i.index), distance, rank });
      }
    }
  }
  candidates.sort((x, y) => x.rank - y.rank || x.distance - y.distance || x.a - y.a || x.b - y.b);
  const paired = new Set<number>();
  for (const { a, b } of candidates) {
    if (paired.has(a) || paired.has(b)) continue;
    paired.add(a).add(b);
    result[a] = { rule: "accounts", pairedWith: b };
    result[b] = { rule: "accounts", pairedWith: a };
  }
  // The words can't tell a card from an account that got a nameless payment, but the account's other rows can: a card
  // receives little besides its paid bills, and it pays no other card's. No other credit is left aside, whatever it says:
  // a refund that outweighs the bills leaves both rows counted, while a wage taken for a refund would hide money.
  let bills: Map<string, number> | undefined;
  const isCard = (account: string) => {
    if (!bills) {
      bills = new Map();
      for (const p of payments) {
        if (!p.account || typeof p.amount !== "number" || !Number.isFinite(p.amount)) continue;
        const bill = cardBillSide(p);
        if (p.amount < 0 && !bill) continue;
        const cents = Math.round(p.amount * 100);
        bills.set(p.account, (bills.get(p.account) ?? 0) + (cents > 0 && !bill ? -cents : cents));
      }
    }
    return (bills.get(account) ?? 0) > 0;
  };
  // Use only unmatched bank rows. Count all possible partners before taking any pair, even a same-day one.
  const repaid = new Set(payments.flatMap((p) => p.paysBack?.map((link) => link.payment) ?? []));
  const eligible = (side: Side) => {
    const p = payments[side.index];
    return !result[side.index] && (!admittedCardIds || (p.id !== undefined && admittedCardIds.has(p.id)))
      && !isPaypalSide(side) && !p.paysBack?.length && !(p.id && repaid.has(p.id))
      && !["manual", "single", "receipt"].includes(p.categorySource ?? "") && cardBillSide(p)
      // Sorting gives a bank's security and income codes priority over transfers. Never take just the other side.
      && tradeRepublicCategory(tradeRepublicRow(p.raw)) === undefined;
  };
  for (const { out, in: incoming } of groups.values()) {
    if (!out.length || !incoming.length) continue;
    const credits = incoming.filter(eligible);
    if (!credits.length) continue;
    const partners = new Map<number, number | null>();
    const note = (a: number, b: number) => partners.set(a, partners.has(a) ? null : b);
    for (const debit of out.filter(eligible)) for (const credit of credits) {
      if (debit.account === credit.account || Math.abs(debit.day - credit.day) > 5 || !sameCurrency(debit.currency, credit.currency)) continue;
      note(debit.index, credit.index);
      note(credit.index, debit.index);
    }
    for (const [a, b] of partners) {
      // A second possible partner stops the pair even when its account is no card.
      if (b === null || partners.get(b) !== a) continue;
      const credit = payments[a].amount! > 0 ? a : b;
      if (isCard(payments[credit].account!)) result[a] = { rule: "accounts", pairedWith: b };
    }
  }
  if (accountsByIban.size) payments.forEach((p, index) => {
    const amount = p.amount;
    if (result[index] || !p.account || !p.counterpartyIban || typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return;
    const accounts = accountsByIban.get(ibanKey(p.counterpartyIban));
    if (accounts && !accounts.has(p.account)) result[index] = { rule: "account-iban" };
  });
  return result;
}
