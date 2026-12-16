import type { CurrencyMap } from "./bindings.js";
import { BankFileError } from "./errors.js";
import {
  absolute, amountInCurrency, decodeCurrencyCell, negate, readMonetaryCell, type MonetaryCell, type NumberFormat,
} from "./values.js";
import type { CsvLayout } from "./types.js";

export type BoundMoney = MonetaryCell & { column: number | undefined };
export type RowMoney = { payment: BoundMoney; balance: MonetaryCell };
export type RowCurrency = { payment?: string; balance?: string | null };

const emptyMoney: MonetaryCell = { amount: null, unit: { kind: "absent" } };

export function readRowMoney(row: string[], columns: CsvLayout["columns"], format: NumberFormat, decimalCommaGroup = false): RowMoney {
  const read = (at: number | undefined) => at === undefined ? emptyMoney : readMonetaryCell(row[at] ?? "", format, decimalCommaGroup);
  const balance = read(columns.balance);
  if (columns.amount !== undefined) return { payment: { ...read(columns.amount), column: columns.amount }, balance };
  const debit = read(columns.debit), credit = read(columns.credit);
  if (debit.amount && !/^0\.0+$/.test(debit.amount)) {
    return { payment: { ...debit, amount: negate(absolute(debit.amount)), column: columns.debit,
      ...(debit.commaGrouped ? { commaGrouped: negate(absolute(debit.commaGrouped)) } : {}) }, balance };
  }
  if (credit.amount) return { payment: { ...credit, amount: absolute(credit.amount), column: columns.credit,
    ...(credit.commaGrouped ? { commaGrouped: absolute(credit.commaGrouped) } : {}) }, balance };
  return { payment: { ...debit, column: columns.debit }, balance };
}

// Only retained rows update either currency column’s carry.
export function createRowResolver(
  header: string[], columns: CsvLayout["columns"], map: CurrencyMap, profileCode?: string,
): (row: string[], sourceRow: number, money: RowMoney, strict?: boolean, retain?: boolean) => RowCurrency {
  const balanceOwner = map.owners.get(columns.balance ?? -1);
  const balanceCurrency = balanceOwner?.column;
  const carriedPayments = new Map<number, string>();
  let carriedBalance: string | undefined;
  return (row, sourceRow, { payment, balance }, strict = true, retain = true) => {
    const owner = map.owners.get(payment.column ?? -1);
    const binding = owner?.column;
    const paymentCell = decodeCurrencyCell(binding === undefined ? undefined : row[binding]);
    const codes = owner?.qualifier ?? [];
    const detail = { column: header[payment.column ?? -1], row: sourceRow };
    if (paymentCell.kind === "valid") {
      if (retain) carriedPayments.set(binding!, paymentCell.code);
    }
    else if (strict && payment.unit.kind === "conflicting") {
      throw new BankFileError("unknown", "A payment amount names conflicting currencies.", { reason: "conflictingUnit", ...detail });
    } else if (strict && codes.length > 1 && payment.unit.kind !== "valid") {
      throw new BankFileError("unknown", "The amount column names several currencies without identifying each payment's currency.",
        { reason: "mixedHeader", ...detail });
    }
    const paymentCode = paymentCell.kind === "valid" ? paymentCell.code
      : payment.unit.kind === "valid" ? payment.unit.code
        : payment.unit.kind === "conflicting" || codes.length > 1 ? undefined
          : (paymentCell.kind === "absent" && binding !== undefined ? carriedPayments.get(binding) : undefined) ?? codes[0] ?? profileCode;

    const balanceCell = decodeCurrencyCell(balanceCurrency === undefined ? undefined : row[balanceCurrency]);
    const balanceHeader = balanceOwner?.qualifier ?? [];
    if (retain && balanceCell.kind === "valid") carriedBalance = balanceCell.code;
    if (!balance.amount) return { payment: paymentCode };
    const written = balanceCell.kind === "valid" ? balanceCell.code : undefined;
    const inline = balance.unit.kind === "valid" ? balance.unit.code : undefined;
    const explicit = new Set([written, inline, ...balanceHeader].filter(Boolean));
    const balanceCode = balance.unit.kind === "conflicting" || explicit.size > 1 ? null
      : written ?? inline ?? (balanceCell.kind === "absent" ? carriedBalance : undefined) ?? balanceHeader[0];
    return { payment: paymentCode, balance: balanceCode };
  };
}

export function balanceCanInform(payment: string | undefined, balance: string | null | undefined): boolean {
  return balance !== null && (payment === undefined || balance === undefined || balance === payment);
}


export type InferenceBalance = { amount: string | null; currency?: string };

export function inferenceBalance(amount: string | null, payment?: string, balance?: string | null): InferenceBalance {
  return { amount: balanceCanInform(payment, balance) ? amount : null, currency: balance ?? payment };
}

export function readInferenceBalance(money: RowMoney, codes: RowCurrency): InferenceBalance {
  return inferenceBalance(amountInCurrency(money.balance, codes.balance ?? codes.payment), codes.payment, codes.balance);
}
