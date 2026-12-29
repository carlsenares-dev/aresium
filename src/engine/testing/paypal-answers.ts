import { buildDashboard } from "../dashboard.js";
import type { ImportSpan } from "../phone-ledger.js";
import { buildDashboardSource } from "../source.js";
import { sortPayments } from "../sorting/sort.js";
import type { TransferPayment } from "../sorting/transfers.js";
import { paypalInput, type CaseRow } from "./currency-cases.js";

export type PaypalAnswer = "notCovered" | "matched" | "unmatched";

/**
 * What a dashboard says of each payment (`paypalMatched`), in the payments' order: sorted by the engine and counted in euros.
 * Without `spans` PayPal's file covers the days of its rows. A payment without an id gets one from what it says.
 */
export function paypalAnswers(payments: readonly TransferPayment[], spans?: readonly ImportSpan[], today = "2099-12-31"): PaypalAnswer[] {
  const seen = new Map<string, number>();
  const rows = payments.map((p): CaseRow => {
    const text = p.id ?? JSON.stringify([p.source, p.account, p.date, p.amount, p.currency, p.counterparty, p.description, p.raw]);
    const count = seen.get(text) ?? 0;
    seen.set(text, count + 1);
    return { ...p, id: count ? `${text} (${count + 1})` : text, date: p.date!, amount: p.amount!, currency: p.currency ?? "EUR",
      description: p.description ?? "" };
  });
  const days = rows.filter((row) => row.source === "paypal").map((row) => row.date).sort();
  const covered = spans ?? (days.length ? [{ accountId: "paypal", source: "paypal" as const, firstDay: days[0], lastDay: days.at(-1)!, isIncluded: true }] : []);
  const board = buildDashboard(buildDashboardSource(paypalInput(rows, today, covered, sortPayments)));
  const answers = new Map(board.transactions.map((row) => [row.id, row.paypalMatched]));
  return rows.map((row) => { const answer = answers.get(row.id); return answer === undefined ? "notCovered" : answer ? "matched" : "unmatched"; });
}
