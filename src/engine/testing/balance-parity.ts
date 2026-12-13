import assert from "node:assert/strict";
import { buildDashboard, type Dashboard, type DashboardSource } from "../counting.js";
import { referenceBuildDashboardSource } from "./reference-source.js";
import { buildDashboardSource, type DashboardSourceInput } from "../source.js";

export function withoutSourceBalances(source: DashboardSource) {
  const { balanceByDay, openingBalance, balanceUncertainDays, ...rest } = source;
  return rest;
}

export function withoutDashboardBalances(dashboard: Dashboard) {
  const { balanceUncertainDays, overview, byMonth, ...rest } = dashboard;
  const { balance, ...overviewRest } = overview;
  return {
    ...rest,
    overview: overviewRest,
    byMonth: Object.fromEntries(Object.entries(byMonth).map(([key, month]) => {
      const { dayBalance, endBalance, ...monthRest } = month;
      return [key, monthRest];
    })),
  };
}

export function assertBalanceOnlyChanges(input: DashboardSourceInput) {
  const reference = referenceBuildDashboardSource(input);
  const current = buildDashboardSource(input);
  assert.deepEqual(withoutSourceBalances(current), withoutSourceBalances(reference));
  assert.deepEqual(withoutDashboardBalances(buildDashboard(current)), withoutDashboardBalances(buildDashboard(reference)));
  return current;
}
