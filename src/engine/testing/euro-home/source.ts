// The source entry points, each checked with homeCurrency "EUR" against none (./check.ts).
import * as real from "../../source.js";
import { isHome } from "../../readers/compat/util.js";
import { sameWithEuroHome } from "./check.js";

export * from "../../source.js";

export function buildDashboardSource(input: real.DashboardSourceInput): ReturnType<typeof real.buildDashboardSource> {
  if (input?.homeCurrency !== undefined) return real.buildDashboardSource(input);
  return sameWithEuroHome("buildDashboardSource", () => real.buildDashboardSource(input),
    () => real.buildDashboardSource({ ...input, homeCurrency: "EUR" }),
    (source) => {
      if (input.phoneLedger) return source;
      const balancedAccounts = new Set(input.transactions.filter((payment) => payment.balance != null)
        .map((payment) => payment.accountId ?? null));
      const affected = input.transactions.some((payment) =>
        balancedAccounts.has(payment.accountId ?? null) && !isHome(payment.currency, "EUR"));
      if (!affected) return source;
      const { balanceByDay, openingBalance, balanceUncertainDays, ...rest } = source;
      return rest;
    });
}

export function validatePaybackLinks(input: real.DashboardSourceInput): ReturnType<typeof real.validatePaybackLinks> {
  if (input?.homeCurrency !== undefined) return real.validatePaybackLinks(input);
  return sameWithEuroHome("validatePaybackLinks", () => real.validatePaybackLinks(input),
    () => real.validatePaybackLinks({ ...input, homeCurrency: "EUR" }));
}
