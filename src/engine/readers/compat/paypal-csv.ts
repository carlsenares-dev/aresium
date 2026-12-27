// Parser for PayPal's "Aktivitäten herunterladen" CSV export (EN + DE locales).
//
// PayPal explodes each purchase into several rows (authorisation → hold → reversal →
// capture). We keep only rows that actually moved the balance and drop the rest, so
// nothing double-counts. Bank-funding rows are kept but land in the excluded
// "Transfer" category (they mirror the "PAYPAL EUROPE" debits on the bank side).
import { parse } from "csv-parse/sync";
import { currencyCode, fileDateOrder, parseAmount, parseDateFlexible, pick, type DateReading, type SlashOrder } from "./util.js";
import type { NormalizedTxn, ParsedFile } from "./types.js";
import { ImportFileError } from "./errors.js";

export const COLS = {
  date: ["Date", "Datum"],
  name: ["Name"],
  type: ["Type", "Typ"],
  currency: ["Currency", "Währung", "Waehrung"],
  net: ["Net", "Netto"],
  gross: ["Gross", "Brutto"],
  id: ["Transaction ID", "Transaktionscode", "Transaktions-ID"],
  impact: ["Auswirkung auf Guthaben", "Balance Impact"],
  from: ["From Email Address", "Absender E-Mail-Adresse"],
};

// Rows that net to zero or never moved money — drop them entirely.
const HOLDS = new Set([
  "Allgemeine Einbehaltung",
  "Einbehaltung für offene Autorisierung",
  "Rückbuchung allgemeiner Einbehaltung",
  "Reserve Hold",
  "Reserve Release",
]);

// The holds PayPal publishes (T1500 to T1503) and the release that ends them (T1105), in lower case: no money moves, so they
// are left out together, with reader options only. https://developer.paypal.com/reports/reference/t-codes
const ENGLISH_HOLDS = new Set([
  "general account hold", "account hold for open authorization", "account hold for ach deposit",
  "hold on available balance", "temporary hold on available balance",
  "reversal of general account hold",
]);

// Top-ups from the bank account that fund a purchase (they mirror the bank-side debit).
const FUNDING_TYPE = /bankgutschrift auf paypal|bank deposit to pp account/i;

export const parsePaypalCsv = (content: string): ParsedFile => readPaypalRows(content).file;

/**
 * PayPal's payments, each with its position among the rows below the header, the rows left out for want of a transaction
 * code, and how the file's dates are read.
 */
export type PaypalRows = {
  file: ParsedFile;
  positions: number[];
  withoutId: Record<string, string>[];
  dates: DateReading;
};

/** The caller's reader options. `answer`: which way round the person says the dates are, for a file that doesn't show it. */
export type PaypalRowOptions = { answer?: SlashOrder };

export function readPaypalRows(content: string, options?: PaypalRowOptions): PaypalRows {
  let hasType = false;
  const rows = parse(content, {
    columns: (header: string[]) => {
      // A short first row may omit trailing cells, including the type.
      hasType = COLS.type.some((c) => header.includes(c));
      return header;
    },
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  }) as Record<string, string>[];

  if (rows.length === 0) {
    return { file: { source: "paypal", account: { name: "PayPal", currency: "EUR" }, transactions: [] }, positions: [], withoutId: [], dates: { order: null } };
  }

  const headers = Object.keys(rows[0]);
  const hasId = COLS.id.some((c) => headers.includes(c));
  const hasAmount = [...COLS.net, ...COLS.gross].some((c) => headers.includes(c));
  if (!hasId || !hasAmount) {
    throw new ImportFileError("paypalColumns");
  }

  // Slash dates are day-first or month-first by the file's own dates (./util.ts).
  const dates = fileDateOrder(rows.map((row) => pick(row, COLS.date) ?? ""), options?.answer);
  let currency = "EUR";
  const transactions: NormalizedTxn[] = [], positions: number[] = [], withoutId: Record<string, string>[] = [];
  for (const [position, row] of rows.entries()) {
    const impact = pick(row, COLS.impact) ?? "";
    const type = pick(row, COLS.type) || "PayPal";
    // Memo rows (authorisations, money requests) never moved the balance; holds net to zero.
    if (impact === "Memo" || impact === "Memo Item") continue;
    // A statement puts holds in the description. A blank activity type still leaves that field free for notes.
    const hold = hasType ? type : pick(row, ["Beschreibung", "Description"]) ?? "";
    if (type === "General Authorization" || HOLDS.has(hold)) continue;
    if (options && ENGLISH_HOLDS.has(hold.toLowerCase())) continue;
    const id = pick(row, COLS.id);
    if (!id) { withoutId.push(row); continue; }

    const ccy = currencyCode(pick(row, COLS.currency)) ?? "EUR";
    currency = ccy;
    const name = pick(row, COLS.name) || "";
    positions.push(position);
    transactions.push({
      externalId: id,
      bookingDate: parseDateFlexible(pick(row, COLS.date) ?? "", dates.order),
      amount: parseAmount(pick(row, COLS.net) ?? pick(row, COLS.gross) ?? "0"),
      currency: ccy,
      // Merchant name drives categorisation; fall back to the PayPal type. Bank-funding rows
      // always use the type: PayPal sometimes fills in the merchant's name on them, which
      // made merchant rules grab the top-up instead of the "Transfer" rule.
      description: FUNDING_TYPE.test(type) ? type : name || type,
      counterparty: name || pick(row, COLS.from) || null,
      raw: row,
    });
  }

  return { file: { source: "paypal", account: { name: "PayPal", currency }, transactions }, positions, withoutId, dates };
}
