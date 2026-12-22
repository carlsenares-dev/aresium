// "Debit Amount" and "Credit Amount", "Umsatz Soll" and "Umsatz Haben": two columns whose whole labels say money out and
// money in. Their amount word alone would make one of them the file's one amount and lose the other. Only one clear pair
// counts, and only where the guess (guess.ts) would take one of its two columns: any other amount column it prefers stays.
import { namedSides, pairLabel, wordScore } from "./header-words.cjs";
import { signMark } from "./table.js";
import { decodeCurrencyCell, headerCodes, monetaryHeading, readMonetaryCell } from "./values.js";
import type { ColumnInfo } from "./types.js";

type Side = "debit" | "credit";
const SIDES: readonly Side[] = ["debit", "credit"];
const other = (side: Side): Side => (side === "debit" ? "credit" : "debit");
const isZero = (amount: string) => /^-?0\.0+$/.test(amount);

// `booked`: the rows that count as payments. `read`: an amount cell in the file's number format, null for anything else.
export function clearMoneyPair(
  columns: readonly ColumnInfo[], booked: readonly string[][], read: (cell: string) => string | null,
): Record<Side, number> | null {
  const cell = (row: string[], j: number) => (row[j] ?? "").trim();
  const labels = columns.map((col) => pairLabel(monetaryHeading(col.header)));
  const [debits, credits] = SIDES.map((side) => columns.filter((_, j) => labels[j]?.side === side));
  if (debits.length !== 1 || credits.length !== 1) return null;
  const pair = { debit: debits[0].index, credit: credits[0].index };
  // Two bare labels ("Debit", "Credit") hold no amount word and are found by their words.
  if (!SIDES.some((side) => labels[pair[side]]!.compound)) return null;
  if (SIDES.some((side) => columns[pair[side]].kind === "date")) return null;

  // The amount in each booked row, null where the cell is blank or zero. The two are never both filled.
  const amounts = { debit: [] as (string | null)[], credit: [] as (string | null)[] };
  for (const row of booked) {
    for (const side of SIDES) {
      const value = cell(row, pair[side]);
      const amount = value === "" ? null : read(value);
      if (value !== "" && amount === null) return null;
      amounts[side].push(amount !== null && !isZero(amount) ? amount : null);
    }
    if (amounts.debit.at(-1) && amounts.credit.at(-1)) return null;
  }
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

  // Signs: money in is never negative, and money out is either always or never written with a minus.
  const signs = (side: Side) => new Set(booked.flatMap((row, i) => {
    const amount = amounts[side][i];
    return amount === null ? [] : amount.startsWith("-") ? "-" : cell(row, pair[side]).includes("+") ? "+" : "none";
  }));
  if (signs("credit").has("-") || signs("debit").has("+") || signs("debit").size > 1) return null;

  // A column of marks (S/H, Debit/Credit) that says the other side for a payment. Half of its cells have to be marks; other
  // words ("Reversal") say nothing. "-" can stand for an empty cell: it is a mark only among other marks, or beside a "+".
  for (const { index } of rest) {
    const cells = booked.map((row) => cell(row, index));
    const written = cells.filter(Boolean);
    const minusMarks = written.includes("+") || (written.every((v) => signMark(v) !== null) && written.some((v) => v !== "-"));
    const mark = (v: string) => (v === "-" && !minusMarks ? null : signMark(v));
    if (written.filter((v) => mark(v) !== null).length < written.length / 2) continue;
    if (cells.some((v, i) => SIDES.some((side) => amounts[side][i] !== null && mark(v) === other(side)))) return null;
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
