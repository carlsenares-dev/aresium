import type { PaymentLink } from "./counting.js";
import type { TransferPayment } from "./sorting/transfers.js";

export type ImportSpan = {
  accountId: string; source: "bank" | "paypal"; firstDay: string; lastDay: string; isIncluded: boolean;
};
export type PhoneCoverage = { today: string; importSpans: readonly ImportSpan[] };
/** A balance the person typed for an account; it applies only while `currency` is the home currency. */
export type TypedBalance = { day: string; cents: number; currency: string };
export type PhoneAccount = { id: string; typedBalance?: TypedBalance | null };
export type BalanceObservation = { accountId: string; paymentId: string; day: string; cents: number };
export type BalanceBreak = {
  accountId: string; firstDay: string; lastDay: string;
  reason: "leftOutBooking" | "deletedBooking" | "leftOutBalance" | "unreliableStatement";
};

export type PhoneLedger = {
  importSpans: readonly ImportSpan[];
  excludedPaymentIds: readonly string[];
  /** Stored evidence only. Links on omitted payers can be supplied here for suspension reporting. */
  transferContext: readonly (TransferPayment & { id: string; paysBack?: PaymentLink[] })[];
  accounts: readonly PhoneAccount[];
  balanceObservations?: readonly BalanceObservation[];
  balanceBreaks?: readonly BalanceBreak[];
};

export type SuspendedPayback = { from: string; to: string };

export const bookingDay = (row: { date: string }) => row.date.slice(0, 10);
/** An amount in hundredths of its currency, as every home currency is counted (also one without decimals). */
export const homeCents = (amount: number) => Math.round(amount * 100);
