import { ALL_DATE_FORMATS, decodeCurrencyCell, headerCodes, headerKey, monetaryHeading, parseDate } from "./values.js";
import type { CsvLayout } from "./types.js";

const generalLabels = ["currency", "currency code", "ccy", "währung", "waehrung", "payment currency",
  "transaction currency", "booking currency", "amount currency"];
const excludedLabels = ["original currency", "account currency", "channel"];
const scopedAmounts = [
  ["source", ["source amount", "source amount (after fees)"]],
  ["target", ["target amount", "target amount (after fees)"]],
  ["local", ["local amount"]],
  ["debit", ["debit", "debit amount", "betrag soll", "soll"]],
  ["credit", ["credit", "credit amount", "betrag haben", "haben"]],
] as const;
const balanceHeadings = ["balance", "running balance", "saldo", "kontostand", "saldo nach buchung"];
const componentHeadings = ["fee", "gebühr", "gebuehr", "tax", "add amount"];
const paymentHeadings = new Set(["amount", "payment amount", "transaction amount", "booking amount", "betrag", "umsatz"]
  .map(headerKey));
const suffixes = ["currency", "currency code", "ccy", "währung", "waehrung"];

const profileRoles: Readonly<Record<string, { adjacent: string; balance: string; payment: string }>> = {
  ing: { adjacent: "währung", balance: "saldo", payment: "betrag" },
};

const unitLabels = (stems: readonly string[]) => new Set(stems.flatMap((stem) =>
  suffixes.map((suffix) => headerKey(stem + " " + suffix))));
const scopes = new Map(scopedAmounts.flatMap(([scope, amounts]) => amounts.map((heading) => [headerKey(heading), scope] as const)));
const scopeLabels = new Map(scopedAmounts.flatMap(([scope, amounts]) =>
  [...unitLabels([scope, ...amounts])].map((label) => [label, scope] as const)));
const general = new Set(generalLabels.map(headerKey));
const excluded = new Set(excludedLabels.map(headerKey));
const balanceLabels = unitLabels(balanceHeadings);
const componentLabels = unitLabels(componentHeadings);
const componentKeys = new Set(componentHeadings.map(headerKey));

type Owner = { column?: number; qualifier: readonly string[] };
type Mapping = {
  amount?: number;
  currency?: number;
  byAmount?: Record<number, number>;
};
export type CurrencyMap = {
  owners: ReadonlyMap<number, Owner>;
  qualifiers: readonly (readonly string[])[];
  labelColumns: ReadonlySet<number>;
  excludedColumns: ReadonlySet<number>;
  scopedColumns: ReadonlySet<number>;
  componentColumns: ReadonlySet<number>;
  mappings: readonly Mapping[];
  generalOwners: ReadonlySet<number>;
  unsure: boolean;
};

function savedAmountPicks(value: unknown, width: number): Map<number, number> {
  const valid = (index: unknown): index is number =>
    typeof index === "number" && Number.isInteger(index) && index >= 0 && index < width;
  const picks = new Map<number, number>();
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [owner, label] of Object.entries(value)) {
      if (String(Number(owner)) === owner && valid(Number(owner)) && valid(label)) picks.set(Number(owner), label);
    }
  }
  return picks;
}

export function currencyMap(
  header: readonly string[], data: readonly string[][], columns: CsvLayout["columns"],
  profile?: string, saved?: Pick<CsvLayout, "columns" | "currencyByAmount" | "currencyColumnConfirmed" | "name">,
): CurrencyMap {
  const keys = header.map((heading) => headerKey(monetaryHeading(heading)));
  const qualifiers = header.map(headerCodes);
  const declared = profile ? profileRoles[profile] : undefined;
  const dated = data.filter((row) => ALL_DATE_FORMATS.some((format) => parseDate(row[columns.date] ?? "", format) !== null));
  const paymentColumns = columns.amount === undefined ? [columns.debit, columns.credit] : [columns.amount];
  const payments = paymentColumns.filter((i): i is number => i !== undefined);
  const components = [...(columns.fees ?? []), ...(columns.addAmounts ?? [])];
  const used = new Set([columns.date, columns.valueDate, columns.balance, ...payments, ...components]);
  const amountPicks = savedAmountPicks(saved?.currencyByAmount, header.length);
  const savedLabels = new Set([saved?.columns.currency, ...amountPicks.values()]);
  const labelColumns = new Set<number>();
  const excludedColumns = new Set<number>();
  const scopedColumns = new Set<number>();
  const componentColumns = new Set<number>();
  const labels = keys.flatMap((key, index) => {
    if (scopes.has(key)) scopedColumns.add(index);
    if (componentKeys.has(key)) componentColumns.add(index);
    if (excluded.has(key)) { excludedColumns.add(index); return []; }
    const adjacent = declared && key === headerKey(declared.adjacent) ? keys[index - 1] : undefined;
    const scope = scopeLabels.get(key);
    const ingBalance = adjacent !== undefined && adjacent === declared?.balance;
    const type = ingBalance || balanceLabels.has(key) ? "balance"
      : componentLabels.has(key) ? "component" : scope ? "scoped" : general.has(key) ? "general" : undefined;
    if (!type) return [];
    labelColumns.add(index);
    const active = savedLabels.has(index) || dated.some((row) => decodeCurrencyCell(row[index]).kind === "valid");
    return active && !used.has(index) ? [{ index, key, type, scope, adjacent }] : [];
  });
  const singleBalance = keys.filter((key) => balanceHeadings.some((heading) => headerKey(heading) === key)).length <= 1;
  const genericBalanceLabels = unitLabels(["balance"]);
  const forOwner = (index: number, type: "balance" | "component") => {
    const own = unitLabels([keys[index] ?? ""]);
    return labels.filter((label) => label.type === type && (own.has(label.key) ||
      (type === "balance" && ((label.adjacent !== undefined && label.index === index + 1) ||
        (singleBalance && genericBalanceLabels.has(label.key)))))).map(({ index }) => index);
  };
  const named = (index: number) => labels.filter((label) => label.type === "scoped" && label.scope === scopes.get(keys[index]))
    .map((label) => label.index);
  const generalUnits = labels.filter((label) => label.type === "general" &&
    (label.adjacent === undefined || label.adjacent !== declared?.payment || payments.includes(label.index - 1)))
    .map(({ index }) => index);
  const scoped = [...scopedColumns].filter((i) => !used.has(i) || payments.includes(i))
    .filter((i) => scopes.get(keys[i]) !== "debit" && scopes.get(keys[i]) !== "credit");
  const scopedPayment = columns.amount !== undefined && scoped.includes(columns.amount);
  const unscopedPayment = keys.some((key, index) => paymentHeadings.has(key) &&
    (payments.includes(index) || !used.has(index)));
  const generalOwners = scopedPayment
    ? unscopedPayment ? [] : scoped.filter((i) => !named(i).length)
    : payments.filter((i) => !scoped.includes(i));
  const paymentChoices = (index: number) => {
    const own = named(index);
    return [...new Set([...own, ...(generalOwners.includes(index) ? generalUnits : [])])].sort((a, b) => a - b);
  };

  const owners = new Map<number, Owner>();
  for (const index of [...payments, ...components, ...(columns.balance === undefined ? [] : [columns.balance])]) {
    owners.set(index, { qualifier: qualifiers[index] ?? [] });
  }
  const picked = saved?.columns.currency;
  const manual = picked !== undefined && !labelColumns.has(picked) && !excludedColumns.has(picked) && !used.has(picked);
  const eligible = payments.flatMap(paymentChoices);
  const scopedPick = payments.length > 1 && picked !== undefined &&
    payments.some((index) => named(index).includes(picked));
  // Older named layouts can contain the guesser's first general label without a recorded choice.
  const unconfirmed = Boolean(saved?.name && !saved.currencyColumnConfirmed && generalUnits.includes(picked ?? -1) &&
    new Set(eligible).size > 1);
  const explicit = !scopedPick && !unconfirmed && picked !== undefined && (manual || eligible.includes(picked));
  const competingOwners = !explicit && scopedPayment && generalOwners.length > 1 && generalUnits.length > 0;
  let mappings: Mapping[] = [{}];
  if (competingOwners) {
    mappings = [...new Set([...payments, ...generalOwners])].flatMap((amount) =>
      paymentChoices(amount).map((currency) => ({ amount, currency })));
  } else if (explicit) {
    mappings = [{ currency: picked }];
  } else if (payments.length === 1) {
    mappings = (eligible.length ? [...new Set(eligible)] : [undefined]).map((currency) => ({ currency }));
  }
  const ownerChoices = new Map<number, number[]>();
  if (payments.length > 1) for (const index of payments) {
    // Debit and credit share one general label, but can each name a unit of their own.
    const own = named(index);
    if (own.length) {
      // The general pick is shared; a scoped choice can override it for one of the two amount cells.
      ownerChoices.set(index, generalOwners.includes(index) ? [...own, ...generalUnits] : own);
    }
  }
  if (payments.length > 1 && !explicit && generalOwners.length && generalUnits.length) {
    mappings = generalUnits.map((currency) => ({ currency }));
  }
  if (columns.balance !== undefined) ownerChoices.set(columns.balance, forOwner(columns.balance, "balance"));
  for (const index of components) ownerChoices.set(index, forOwner(index, "component"));
  for (const [index, choices] of ownerChoices) {
    const pick = amountPicks.get(index) ?? (scopedPick && named(index).includes(picked!) ? picked : undefined);
    if (pick !== undefined && (choices.includes(pick) || (generalOwners.includes(index) && generalUnits.includes(pick)))) {
      mappings = mappings.map((mapping) => ({ ...mapping, byAmount: { ...mapping.byAmount, [index]: pick } }));
    } else if (choices.length === 1) {
      owners.set(index, { ...owners.get(index)!, column: choices[0] });
    } else if (choices.length > 1) {
      mappings = mappings.flatMap((mapping) => choices.map((column) =>
        ({ ...mapping, byAmount: { ...mapping.byAmount, [index]: column } })));
    }
  }
  return { owners, qualifiers, labelColumns, excludedColumns, scopedColumns, componentColumns, mappings, generalOwners: new Set(generalOwners), unsure: mappings.length > 1 };
}

export function currencyCandidates(layout: CsvLayout, map: CurrencyMap): { layout: CsvLayout; map: CurrencyMap }[] {
  return map.mappings.map(({ amount, currency, byAmount }) => {
    const { currency: _, ...columns } = layout.columns;
    const { currencyByAmount: __, ...rest } = layout;
    const selected = amount === undefined ? columns : { ...columns, amount };
    const owners = new Map(map.owners);
    if (amount !== undefined && amount !== columns.amount) {
      owners.delete(columns.amount!);
      owners.set(amount, { qualifier: map.qualifiers[amount] ?? [] });
    }
    const payment = selected.amount === undefined ? [selected.debit, selected.credit] : [selected.amount];
    for (const index of payment) {
      if (index === undefined) continue;
      const owner = owners.get(index)!;
      const shared = selected.amount !== undefined || map.generalOwners.has(index) ? currency : undefined;
      owners.set(index, { ...owner, column: byAmount?.[index] ?? owner.column ?? shared });
    }
    for (const [index, column] of Object.entries(byAmount ?? {})) {
      owners.set(Number(index), { ...owners.get(Number(index))!, column });
    }
    return {
      layout: { ...rest, columns: currency === undefined ? selected : { ...selected, currency },
        ...(byAmount ? { currencyByAmount: byAmount } : {}),
        ...(map.unsure && currency !== undefined ? { currencyColumnConfirmed: true as const } : {}) },
      map: { ...map, owners, mappings: [], unsure: false },
    };
  });
}
