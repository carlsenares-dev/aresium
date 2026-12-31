import { buildDashboard as buildEuroDashboard } from "./counting.js";
import type { Dashboard as EuroDashboard, DashboardSource as EuroSource, SourceTxn as EuroSourceTxn,
  Txn as EuroTxn } from "./counting.js";

import { accountsError, reconciliationError, type AccountsProjection } from "./accounts.js";
import type { PaypalCard } from "./paypal-card.js";
import type { PaypalPair } from "./paypal-pairs.js";
import type { SuspendedPayback } from "./phone-ledger.js";

interface CurrencyExclusion {
  /** Currency of the original amount, present when the payment counts on neither side after PayPal folding. */
  uncountedCurrency?: string;
}

interface PhoneDashboard {
  categoryChangedPaymentIds?: string[];
  /** The bank's lines and the rows of PayPal's file that are the same money, by the bank's day. */
  pairs?: PaypalPair[];
  /** Possible deductions per paying account, independent of the current answer. */
  paypalCard?: PaypalCard[];
  suspendedPaybacks?: SuspendedPayback[];
  accounts?: AccountsProjection;
}
interface PaypalMarker {
  /** The bank paying PayPal for what PayPal's file counts: the payment counts nowhere. */
  paypalTopUp?: true;
  /**
   * Whether PayPal's files have a match for a debit to PayPal: its pair, or a purchase that counts and whose own debit isn't
   * found, by amount and day. Only for debits on days that PayPal's files cover, or beside a deposit of their amount. Also
   * true for a credit from PayPal that counts, when a withdrawal of its amount lies in the days before it. True without
   * `paypalTopUp`: the payment may count twice.
   */
  paypalMatched?: boolean;
}

export type SourceTxn = EuroSourceTxn & CurrencyExclusion & PaypalMarker;
export type Txn = EuroTxn & CurrencyExclusion & PaypalMarker;
export type DashboardSource = Omit<EuroSource, "transactions"> & PhoneDashboard & {
  transactions: SourceTxn[];
  barMonthKeys?: string[];
  /** Currency used to count this source. An omitted code means EUR. */
  homeCurrency?: string;
  /** Purchases waiting for the rest of a PayPal conversion set under a home other than EUR. */
  splitPaypalPurchaseIds?: string[];
};
export type Dashboard = Omit<EuroDashboard, "transactions"> & PhoneDashboard & {
  transactions: Txn[];
  overview: EuroDashboard["overview"] & {
    /** Look up by key in byMonth. The overview arrays still follow the full months array. */
    barMonthKeys?: string[];
  };
};

export function buildDashboard(source: DashboardSource): Dashboard {
  const foreign = source.transactions.some((row) => row.uncountedCurrency !== undefined);
  // The shared accumulator lists zero rows in source order without putting foreign amounts on either side.
  const dashboard = buildEuroDashboard(foreign ? {
    ...source,
    transactions: source.transactions.map((row) => row.uncountedCurrency === undefined ? row : { ...row, amount: 0 }),
  } : source, source.accounts !== undefined);
  if (!foreign && !source.accounts) return dashboard;
  const error = source.accounts && reconciliationError(source.accounts, dashboard.byMonth);
  const accounts = source.accounts && error && !source.accounts.error
    ? accountsError(source.accounts.latest.asOf, error) : source.accounts;
  return {
    ...dashboard,
    transactions: dashboard.transactions.map((row, i) => {
      const { amount, uncountedCurrency, paypalTopUp, paypalMatched } = source.transactions[i];
      return {
        ...row,
        ...(uncountedCurrency === undefined ? {} : { amount, uncountedCurrency }),
        ...(paypalTopUp ? { paypalTopUp } : {}),
        ...(paypalMatched === undefined ? {} : { paypalMatched }),
      };
    }),
    ...(accounts ? {
      accounts, categoryChangedPaymentIds: source.categoryChangedPaymentIds,
      ...(source.paypalCard ? { paypalCard: source.paypalCard } : {}),
      pairs: source.pairs, suspendedPaybacks: source.suspendedPaybacks,
      overview: { ...dashboard.overview, barMonthKeys: source.barMonthKeys },
    } : {}),
  };
}
