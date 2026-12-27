// "Debit Amount" and "Credit Amount", "Umsatz Soll" and "Umsatz Haben": two columns whose whole labels say money out and
// money in. Their amount word alone would make one of them the file's one amount and lose the other. Only one clear pair
// counts, by the conditions below and with reader options only; every other file keeps the ordinary guess (guess.ts).
import { namedSides, pairLabel, wordScore } from "./header-words.cjs";
import { balanceFits } from "./guess.js";
import { hasBothMarks, signMark } from "./table.js";
import { decodeCurrencyCell, headerCodes, monetaryHeading, negate, readMonetaryCell } from "./values.js";
import type { BankTxn, ColumnInfo } from "./types.js";

type Side = "debit" | "credit";
type Column = ColumnInfo & { values: readonly string[] };
const SIDES: readonly Side[] = ["debit", "credit"];
const isZero = (amount: string | null) => amount !== null && /^-?0\.0+$/.test(amount);

export function clearMoneyPair({ columns, booked, read, hasDecimals, ordinary, wholeUnits, wholeAmounts }: {
  columns: readonly Column[];
  booked: readonly string[][]; // the rows that count as payments
  read: (cell: string) => string | null; // an amount cell in the file's number format, null for anything else
  hasDecimals: (cell: string) => boolean;
  ordinary: number | undefined; // the column the ordinary guess would take as the amount
  wholeUnits: boolean; // the currency of the reader options has no decimals
  wholeAmounts: boolean; // a home whose banks write some amounts without decimals ("500" beside "250.00")
}): Record<Side, number> | null {
  const cell = (row: string[], j: number) => (row[j] ?? "").trim();
  const labels = columns.map((col) => pairLabel(monetaryHeading(col.header)));

  // Labels: one for money out and one for money in, both with an amount word.
  const [debits, credits] = SIDES.map((side) => columns.filter((_, j) => labels[j]?.compound && labels[j].side === side));
  if (debits.length !== 1 || credits.length !== 1) return null;
  const pair = { debit: debits[0].index, credit: credits[0].index };

  // The pair replaces only one of its own columns: an amount column the ordinary guess prefers ("Net Amount" first) stays.
  if (ordinary !== undefined && ordinary !== pair.debit && ordinary !== pair.credit) return null;

  // Each side is a column of amounts, or blank or zero throughout. In a currency with decimals half of its amounts show
  // some, a bare "0" being none: "1.500" is 1.50 or 1500, whatever currency the label names. With `wholeAmounts` one amount
  // with decimals on either side is enough for both.
  const amountCells = ({ values }: Column) => values.filter((v) => v !== "" && !isZero(read(v)));
  const holdsMoney = (column: Column) => {
    const filled = amountCells(column);
    return wholeUnits && filled.length > 0 ? column.kind === "amount" || column.kind === "number" : filled.filter(hasDecimals).length >= filled.length / 2;
  };
  const someDecimals = () => SIDES.some((side) => amountCells(columns[pair[side]]).some((v) => read(v) !== null && hasDecimals(v)));
  if (!SIDES.every((side) => holdsMoney(columns[pair[side]])) && !(wholeAmounts && someDecimals())) return null;

  // The amount in each booked row, null where the cell is blank or zero. The two are never both filled. A cell that is no
  // amount speaks against the pair; with `wholeAmounts` a single one, or up to a tenth of the rows, is a damaged booking,
  // which the reader leaves out and counts.
  const amounts = { debit: [] as (string | null)[], credit: [] as (string | null)[] };
  let damaged = 0;
  for (const row of booked) {
    let filled = 0, unreadable = 0;
    for (const side of SIDES) {
      const value = cell(row, pair[side]);
      const amount = value === "" ? null : read(value);
      if (value !== "" && amount === null) unreadable++;
      amounts[side].push(isZero(amount) ? null : amount);
      if (value !== "" && !isZero(amount)) filled++;
    }
    if (filled > 1 || (unreadable && !wholeAmounts)) return null;
    damaged += unreadable;
  }
  if (damaged > Math.max(1, booked.length / 10)) return null;
  const filled = (side: Side) => booked.filter((_, i) => amounts[side][i] !== null);
  if (SIDES.every((side) => filled(side).length === 0)) return null;

  const rest = columns.filter((col) => col.index !== pair.debit && col.index !== pair.credit && col.kind !== "date");
  const holdsAmounts = ({ index, kind }: ColumnInfo) => {
    const cells = booked.map((row) => cell(row, index)).filter(Boolean).map(read);
    return (kind === "amount" || cells.every((v) => v !== null)) && cells.some((v) => v !== null && !isZero(v));
  };
  // A plain "Amount" after the pair, or more columns for money out or in (another currency, before tax). Without decimals
  // only an amount word tells such a column from a card number or a creditor id.
  const wholeNumbers = SIDES.every((side) => columns[pair[side]].kind !== "amount");
  const competes = (col: ColumnInfo) => {
    const heading = monetaryHeading(col.header);
    return holdsAmounts(col) && (labels[col.index]?.side === "amount" || (namedSides(heading).length > 0
      && wordScore(heading, "balance") === 0 && (col.kind === "amount" || wholeNumbers || wordScore(heading, "amount") > 0)));
  };
  if (rest.some(competes)) return null;

  // Signs: money in is never negative, and money out is either always or never written with a minus. With a minus on all of
  // it and no money in, the one signed column says more than the pair: a later refund stands there without a minus.
  const signs = (side: Side) => new Set(booked.flatMap((row, i) => {
    const amount = amounts[side][i];
    return amount === null ? [] : amount.startsWith("-") ? "-" : cell(row, pair[side]).includes("+") ? "+" : "none";
  }));
  if (signs("credit").has("-") || signs("debit").has("+") || signs("debit").size > 1) return null;
  if (signs("debit").has("-") && filled("credit").length === 0) return null;

  // A column of nothing but marks (S/H, Debit/Credit) that says the other side for a payment.
  for (const { index } of rest) {
    const cells = booked.map((row) => cell(row, index));
    const marks = cells.map((v) => signMark(v, wholeAmounts));
    if (hasBothMarks(cells, wholeAmounts) && marks.some((mark, i) => (mark === "debit" && amounts.credit[i]) || (mark === "credit" && amounts.debit[i]))) return null;
  }

  // Currencies: where both sides name some, by their labels, their cells or a currency column of their own ("Debit
  // Currency"), at least one code has to be on both.
  const units = { debit: new Set<string>(), credit: new Set<string>() };
  const currencyColumns = (side: Side) => rest.filter((col) => wordScore(col.header, "currency") > 0
    && namedSides(col.header).join() === side);
  const labelsOf = { debit: currencyColumns("debit"), credit: currencyColumns("credit") };
  const code = (row: string[], j: number) => {
    const unit = decodeCurrencyCell(cell(row, j));
    return unit.kind === "valid" ? unit.code : undefined;
  };
  for (const side of SIDES) {
    const named = headerCodes(columns[pair[side]].header);
    if (named.length > 1) return null;
    for (const unit of named) units[side].add(unit);
    for (const row of filled(side)) {
      const { unit } = readMonetaryCell(cell(row, pair[side]), "de");
      if (unit.kind === "conflicting") return null;
      if (unit.kind === "valid") units[side].add(unit.code);
      for (const col of labelsOf[side]) {
        const written = code(row, col.index);
        if (written) units[side].add(written);
      }
    }
  }
  if (units.debit.size && units.credit.size && ![...units.debit].some((unit) => units.credit.has(unit))) return null;
  // A list of exchanges names both currencies in one row.
  const exchanged = booked.some((row) => labelsOf.debit.some((out) => labelsOf.credit.some((inn) => {
    const [from, to] = [code(row, out.index), code(row, inn.index)];
    return from !== undefined && to !== undefined && from !== to;
  })));
  return exchanged ? null : pair;
}

// The last condition, on the payments as read with the pair: a balance that moves only the other way round (a ledger seen
// from the bank's side) speaks against it. Null where the balance fits neither way or both (equal amounts one after
// another), or there is none. Balances after payments in two currencies are not compared.
export function balanceDirection(payments: readonly BankTxn[]): "labelled" | "reversed" | null {
  const balances = payments.map((t) => ({ amount: t.balance ?? null, currency: t.currency }));
  const fits = (amounts: string[]) => balanceFits(amounts, balances) >= 0.8;
  const labelled = fits(payments.map((t) => t.amount)), reversed = fits(payments.map((t) => negate(t.amount)));
  return labelled === reversed ? null : labelled ? "labelled" : "reversed";
}
