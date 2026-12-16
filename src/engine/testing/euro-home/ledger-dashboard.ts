// The ledger dashboard, checked with homeCurrency "EUR" against none (./check.ts).
import * as real from "../../ledger-dashboard.js";
import { sameWithEuroHome } from "./check.js";

export * from "../../ledger-dashboard.js";

export function buildLedgerDashboard(...args: Parameters<typeof real.buildLedgerDashboard>): ReturnType<typeof real.buildLedgerDashboard> {
  const [source, payments, settings, today] = args;
  if (settings?.homeCurrency !== undefined) return real.buildLedgerDashboard(...args);
  const euro = { ...(settings ?? real.emptyLedgerSettings()), homeCurrency: "EUR" };
  return sameWithEuroHome("buildLedgerDashboard", () => real.buildLedgerDashboard(...args),
    () => real.buildLedgerDashboard(source, payments.slice(), euro, today));
}
