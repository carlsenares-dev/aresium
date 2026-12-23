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
//    `coveredPaypalLines` are the bank's lines of this rule, in both directions; `paypalTopUps` only the ones out (the
//    bank paying PayPal), so a page can say what they are: the PayPal row is the counted purchase.
// 2. Between accounts. Opposite payments of the same amount (and currency) on different accounts, at most 3 days apart,
//    are the two sides of one transfer, but only with proof that the money stayed with the person: one side's
//    `counterpartyIban` is the other side's account IBAN, or both sides' texts say so themselves ("Umbuchung",
//    "Übertrag", "Eigenübertrag", "Kontoübertrag", "eigenes Konto", "own account"). Equal amounts alone are not enough:
//    a 20.00 purchase and a friend paying back 20.00 the next day on another account are not a transfer, and calling
//    them one would hide real spending and income (precision first). A row's own IBAN as the other side says nothing.
//    Each payment pairs at most once: first pairs where both name each other, then the rest, each by closest date
//    and list order. Pairs and PayPal rules take precedence over learned choices.
// 3. Money in from the IBAN of another imported account, also without its other side, yields to learned choices.
//    Never money out: that line may be the only record of the spending (a card bill before the card's file starts,
//    rent paid to a joint account).
// 4. Monzo's pots (`isPotTransfer`). Monzo books money moved into or out of a pot as a row of type "Pot transfer"; the
//    pot has no export of its own, so the row has no other side, and the money stays with the person. Read from that
//    column of Monzo's export only (a row with exactly its 18 columns), and only for payments imported under a GBP or
//    USD home (./scope.ts): a name or text saying "pot transfer" proves nothing. Like rules 1 and 2, it comes before
//    learned choices. A pot named like PayPal ("PayPal buffer") is no PayPal line, so the phone ledger keeps it too.
//    The scope reaches the ledger with the payment's stored evidence (PhoneLedger.transferContext).
// Known limits:
// - Without a learned choice, credits from an imported partner, parent or joint account are hidden even outside its file dates.
// - A transfer the bank returns counts as spending if the original debit has no matching row.
// - Equal transfers within days can pair differently, hiding spending if the displaced transfer sorts as Savings & investing.
import { dayNumber, parseDay } from "../dates.js";
import { sameCurrency } from "../readers/compat/util.js";
import { isPaypalBankFunding, isPaypalBankWithdrawal, paypalConversionRows } from "../paypal.js";
import type { PhoneCoverage } from "../phone-ledger.js";
import type { SortingPayment } from "./merchant.js";
import { inEnglishScope } from "./scope.js";

export const OWN_TRANSFERS = "own-transfers";
export const TRANSFER_DAYS = 3;

/** A payment with what the transfer rules need. Without `account`, `amount` and `date` it never pairs. */
export type TransferPayment = SortingPayment & {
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
  return names.length === MONZO_COLUMNS.length && MONZO_COLUMNS.every((name) => names.includes(name))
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

/** For each payment: why it is an own transfer, or null. Pass all of the person's payments: the rules look across them. */
export function ownTransfers(payments: readonly TransferPayment[], phoneCoverage?: PhoneCoverage): (OwnTransfer | null)[] {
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
  if (accountsByIban.size) payments.forEach((p, index) => {
    const amount = p.amount;
    if (result[index] || !p.account || !p.counterpartyIban || typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return;
    const accounts = accountsByIban.get(ibanKey(p.counterpartyIban));
    if (accounts && !accounts.has(p.account)) result[index] = { rule: "account-iban" };
  });
  return result;
}
