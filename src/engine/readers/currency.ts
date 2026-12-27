// Which currency each payment of a bank file is in, when the caller passes currency options (ReaderOptions). Without
// options the readers give every payment a code as they always have (a file that names none gives EUR), and nothing
// here applies.
//
// With options every payment is either stated (its file says the currency: a currency cell, a code or sign in its
// amount, its statement's code, ...; each reader says what counts) or proposed. All proposed payments of a file get
// one code, the first of:
//   1. `assumedCurrency`: the person's choice for this file's open payments;
//   2. the file's own code: the code most stated payments carry (PayPal's own vote: ./read.ts); none on a tie;
//   3. the saved layout's `currency` (the person's choice for an earlier file with this layout);
//   4. `defaultCurrency`, else EUR.
// Stated payments keep their code whatever the options say. Each payment says which it is (`currencyEvidence`) and
// the file sums it up (`currencyCheck`).
import { hasWholeCurrencyUnits, isReadableCurrency } from "../currencies.js";
import { currencyCode } from "./compat/util.js";
import { BankFileError, differentDuplicate } from "./errors.js";
import { addAmounts, amountInCurrency, sameAmount } from "./values.js";
import type { UnplacedRows } from "./paypal-rows.js";
import type { BankFile, BankTxn, StatementProblem } from "./types.js";

/** Which way round slash dates are: "dmy" 03/04 is 3 April, "mdy" it is 4 March. */
export type DateOrder = "dmy" | "mdy";

/** The readers' optional last argument: with it, payments carry `currencyEvidence` and the file `currencyCheck`. */
export type ReaderOptions = {
  /** The code for open payments when nothing else gives one (a readable code; default EUR). */
  defaultCurrency?: string;
  /** The person's choice for this file's open payments (a readable code); it never changes a stated payment. */
  assumedCurrency?: string;
  /**
   * How the person's region writes dates and numbers. Only for the first guess of an unknown bank CSV, and only where the
   * file itself leaves it open; the other reading stays on offer. A PayPal file never follows them.
   */
  hints?: { dateOrder?: DateOrder; decimalMark?: "," | "." };
  /** The person's answer for a PayPal file whose dates read both ways. */
  answeredDateOrder?: DateOrder;
};

/** "stated": the file says the payment's currency. "proposed": it does not, and the payment got the proposed code. */
export type CurrencyEvidence = "stated" | "proposed";

/** What a file says about its currencies (with ReaderOptions). */
export type CurrencyCheck = {
  /** How many stated payments vote for each code (PayPal leaves its converted purchases out), by code. */
  votes: Record<string, number>;
  /** The code with the most votes; null when no payment votes or two codes tie. */
  fileCurrency: string | null;
  /** The code the proposed payments got (also when there are none). */
  proposed: string;
  /** Where it came from: the person's choice, the file's own code, the saved layout, or the default. */
  proposedFrom: "choice" | "file" | "layout" | "default";
  proposedRows: number;
};

export type MonetaryComponent = {
  amount: string;
  currency?: string | null;
  grouped?: string;
  column: string | undefined;
  row: number;
  component: "fee" | "addAmount";
};

export type AccountDeclaration = { kind: "identity" | "currency"; value: string; column: string; row?: number };

export type GroupedAmounts = { amount?: string; balance?: string };
export type MemberBooking = {
  member: string;
  position: number;
  txn: BankTxn;
  code?: string;
  votes: boolean;
  components?: readonly MonetaryComponent[];
  grouped?: GroupedAmounts;
  balanceCode?: string | null;
};

/** A bank file with the evidence it states about its payments and balances. */
export type Evidence = {
  file: BankFile;
  /** The stated payments' codes; a payment missing here is open. */
  stated: ReadonlyMap<BankTxn, string>;
  /** The payments that vote for the file's own code; without it every stated payment votes. */
  voters?: ReadonlySet<BankTxn>;
  /** Per statement problem: the code its statement settles, and its payments. */
  statements: ReadonlyMap<StatementProblem, { settled?: string; rows: readonly BankTxn[] }>;
  /** Stated running-balance codes. A null code marks conflicting units. */
  balanceCodes?: ReadonlyMap<BankTxn, string | null>;
  members?: ReadonlyMap<BankTxn, { name: string; position: number }>;
  components?: ReadonlyMap<BankTxn, readonly MonetaryComponent[]>;
  groupedAmounts?: ReadonlyMap<BankTxn, GroupedAmounts>;
  /** The cells the payments' amounts are read from, also of a row whose amount reads only in the other number format. */
  amountCells?: readonly { row: number; value: string }[];
  groupedIds?: ReadonlyMap<BankTxn, string>;
  duplicates?: ReadonlyMap<BankTxn, readonly MemberBooking[]>;
  /** How many bookings were left out for an amount that is written and can't be read (in `skippedBookedCount` too). */
  damagedAmounts?: number;
  /** The file's row of each payment, in a CSV. */
  sourceRows?: ReadonlyMap<BankTxn, number>;
  /** Account facts declared by this member, with their source. */
  declarations?: readonly AccountDeclaration[];
  /** The saved layout's currency, a suggestion for open payments. */
  suggestion?: string;
  /** PayPal's file: the rows it can't place (./paypal-rows.ts). */
  unplaced?: UnplacedRows;
};

/** A file that states nothing about its currencies (every payment is open). */
export const statesNothing = (file: BankFile): Evidence => ({ file, stated: new Map(), statements: new Map() });

/**
 * Evidence from lists in the order of `file.transactions`: each payment's stated code (undefined: open), and whether
 * it votes; and per statement problem, in the order of `file.statementProblems`, its settled code and its payments'
 * positions.
 */
export function evidenceOf(file: BankFile, stated: readonly (string | undefined)[], extra: {
  voters?: readonly boolean[];
  statements?: readonly { settled?: string; rows: readonly number[] }[];
  suggestion?: string;
} = {}): Evidence {
  const rows = file.transactions;
  const codes = new Map<BankTxn, string>();
  rows.forEach((row, i) => { if (stated[i] !== undefined) codes.set(row, stated[i]!); });
  const statements = new Map<StatementProblem, { settled?: string; rows: BankTxn[] }>();
  (file.statementProblems ?? []).forEach((problem, i) => {
    const statement = extra.statements?.[i];
    if (statement) statements.set(problem, { settled: statement.settled, rows: statement.rows.map((j) => rows[j]) });
  });
  return {
    file, stated: codes, statements,
    ...(extra.voters ? { voters: new Set(rows.filter((_, i) => extra.voters![i])) } : {}),
    ...(extra.suggestion ? { suggestion: extra.suggestion } : {}),
  };
}

/** A currency code given to the engine: trimmed and in capitals; undefined when absent. Not three letters: refused. */
export function readerCurrency(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!isReadableCurrency(code)) throw new Error(`${name} ${JSON.stringify(value)} is not a currency code (three letters)`);
  return code;
}

// One of the values an option can take; undefined when absent.
function readerChoice<T extends string>(value: unknown, name: string, choices: readonly T[]): T | undefined {
  if (value === undefined || value === null) return undefined;
  if (!choices.includes(value as T)) throw new Error(`${name} ${JSON.stringify(value)} is not one of ${choices.map((c) => JSON.stringify(c)).join(", ")}`);
  return value as T;
}

function readerHints(value: unknown): ReaderOptions["hints"] {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error(`hints ${JSON.stringify(value)} is no object`);
  const given = value as Record<string, unknown>;
  const dateOrder = readerChoice(given.dateOrder, "hints.dateOrder", ["dmy", "mdy"]);
  const decimalMark = readerChoice(given.decimalMark, "hints.decimalMark", [",", "."]);
  return { ...(dateOrder ? { dateOrder } : {}), ...(decimalMark ? { decimalMark } : {}) };
}

/** Use the import default for UK and US conventions, independent of the currency chosen for open rows. */
export const englishReader = (options?: ReaderOptions) =>
  options?.defaultCurrency === "GBP" || options?.defaultCurrency === "USD";

/** The checked options; undefined (today's reading) when the caller passed none. */
export function readerOptions(options: ReaderOptions | null | undefined): ReaderOptions | undefined {
  if (options === undefined || options === null) return undefined;
  const defaultCurrency = readerCurrency(options.defaultCurrency, "defaultCurrency");
  const assumedCurrency = readerCurrency(options.assumedCurrency, "assumedCurrency");
  const hints = readerHints(options.hints);
  const answeredDateOrder = readerChoice(options.answeredDateOrder, "answeredDateOrder", ["dmy", "mdy"]);
  return { ...(defaultCurrency ? { defaultCurrency } : {}), ...(assumedCurrency ? { assumedCurrency } : {}),
    ...(hints ? { hints } : {}), ...(answeredDateOrder ? { answeredDateOrder } : {}) };
}

/** A code the file writes ("eur", " GBP ") as a stated code: a readable code in capitals, else undefined. */
export function statedCode(value: unknown): string | undefined {
  const code = currencyCode(value);
  return code !== undefined && isReadableCurrency(code) ? code : undefined;
}

// How many of the file's stated payments vote for each code.
function votesOf(evidence: Evidence): Map<string, number> {
  const votes = new Map<string, number>();
  for (const row of evidence.file.transactions) {
    const code = evidence.stated.get(row);
    if (code !== undefined && (evidence.voters?.has(row) ?? true)) votes.set(code, (votes.get(code) ?? 0) + 1);
  }
  return votes;
}

// The code most votes name; null when none does or two codes tie.
export function mostVoted(votes: ReadonlyMap<string, number>): string | null {
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  return ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0][0] : null;
}

export function proposedCurrency(options: ReaderOptions, fileCurrency: string | null, suggestion?: string):
  [string, CurrencyCheck["proposedFrom"]] {
  return options.assumedCurrency ? [options.assumedCurrency, "choice"]
    : fileCurrency ? [fileCurrency, "file"]
      : suggestion ? [suggestion, "layout"]
        : [options.defaultCurrency ?? "EUR", "default"];
}

function withoutCurrency<T extends { currency?: string }>({ currency: _, ...rest }: T): Omit<T, "currency"> {
  return rest;
}

function amountWithComponents(
  value: string, currency: string, components: readonly MonetaryComponent[] | undefined, member?: string,
): string {
  let amount = value;
  for (const component of components ?? []) {
    if (component.currency !== undefined && component.currency !== currency) {
      throw new BankFileError("unknown", "A payment component uses a different or conflicting currency.", {
        reason: "componentCurrency", column: component.column, row: component.row, component: component.component,
        ...(member === undefined ? {} : { member }),
      });
    }
    amount = addAmounts(amount, amountInCurrency({ amount: component.amount, grouped: component.grouped }, currency)!);
  }
  return amount;
}

function completeBooking(
  txn: BankTxn, currency: string, currencyEvidence: CurrencyEvidence, balanceCode?: string | null,
  grouped?: GroupedAmounts, components?: readonly MonetaryComponent[], member?: string,
): BankTxn {
  const amount = amountWithComponents(amountInCurrency({ amount: txn.amount, grouped: grouped?.amount }, currency)!,
    currency, components, member);
  const balanceMatches = balanceCode === undefined || balanceCode === currency;
  const balance = !balanceMatches ? null : amountInCurrency({ amount: txn.balance ?? null, grouped: grouped?.balance }, currency);
  const read: BankTxn = { ...txn, amount,
    ...(txn.balance !== undefined || !balanceMatches ? { balance } : {}), currency, currencyEvidence };
  if (!balanceMatches) delete read.balanceChecked;
  return read;
}

function sameBooking(a: BankTxn, b: BankTxn): boolean {
  return a.bookingDate === b.bookingDate && a.description === b.description && a.counterparty === b.counterparty &&
    (!a.counterpartyIban || !b.counterpartyIban || a.counterpartyIban === b.counterpartyIban) &&
    sameAmount(a.amount, b.amount) && (a.balance == null || b.balance == null || sameAmount(a.balance, b.balance));
}

// A comma can affect the hash input under a different saved layout. Only a settled match across distinct
// members establishes an overlap between those ids. Keep the chosen member's published booking id.
function groupOverlaps(evidence: Evidence, proposed: string): Evidence | undefined {
  if (!evidence.members || !evidence.groupedIds?.size) return undefined;
  const byId = new Map(evidence.file.transactions.map((row) => [row.externalId, row]));
  const duplicates = new Map(evidence.duplicates);
  const removed = new Set<BankTxn>();
  const variants = (row: BankTxn): MemberBooking[] => [{
    txn: row, member: evidence.members!.get(row)!.name, position: evidence.members!.get(row)!.position, code: evidence.stated.get(row),
    votes: evidence.voters?.has(row) ?? true, grouped: evidence.groupedAmounts?.get(row),
    components: evidence.components?.get(row), balanceCode: evidence.balanceCodes?.get(row),
  }, ...(duplicates.get(row) ?? [])];
  for (const [row, alternateId] of evidence.groupedIds) {
    const other = byId.get(alternateId);
    if (!other || removed.has(row) || removed.has(other)) continue;
    const written = evidence.stated.get(row), otherWritten = evidence.stated.get(other);
    const currency = written ?? otherWritten ?? proposed;
    if (!hasWholeCurrencyUnits(currency) || (written && otherWritten && written !== otherWritten)) continue;
    const rowGroup = variants(row), otherGroup = variants(other);
    if (rowGroup.some(({ position }) => otherGroup.some((entry) => entry.position === position))) continue;
    const complete = ({ txn, balanceCode, grouped, components, member }: MemberBooking) =>
      completeBooking(txn, currency, "stated", balanceCode, grouped, components, member);
    try {
      if (!sameBooking(complete(rowGroup[0]), complete(otherGroup[0]))) continue;
    } catch (error) {
      // A component may rule out this alternate interpretation of the booking.
      if (!(error instanceof BankFileError) || error.details?.reason !== "componentCurrency") throw error;
      continue;
    }
    const keepRow = (evidence.stated.has(row) && !evidence.stated.has(other)) ||
      (evidence.stated.has(row) === evidence.stated.has(other) && rowGroup[0].position < otherGroup[0].position);
    const [keep, drop, dropped] = keepRow ? [row, other, otherGroup] : [other, row, rowGroup];
    duplicates.set(keep, [...(duplicates.get(keep) ?? []), ...dropped]);
    removed.add(drop);
  }
  if (!removed.size) return undefined;
  return { ...evidence, groupedIds: undefined, duplicates,
    file: { ...evidence.file, transactions: evidence.file.transactions.filter((row) => !removed.has(row)) } };
}

/**
 * The file with every payment's final code, its evidence and the file's `currencyCheck`; its statement problems get
 * `currencies` and its account the file's own code. `options` are checked (readerOptions). A file that still needs a
 * layout comes back as it is: its readings carry the check (./readings.ts).
 */
export function settle(evidence: Evidence, options: ReaderOptions): BankFile {
  const { file, stated } = evidence;
  if (file.needsLayout) return file;
  const votes = votesOf(evidence);
  const fileCurrency = mostVoted(votes);
  const [proposed, proposedFrom] = proposedCurrency(options, fileCurrency, evidence.suggestion);

  const overlaps = groupOverlaps(evidence, proposed);
  if (overlaps) return settle(overlaps, options);
  const final = new Map<BankTxn, BankTxn>();
  let skippedZero = 0;
  const transactions = file.transactions.flatMap((row) => {
    const code = stated.get(row);
    const currency = code ?? proposed;
    const duplicates = evidence.duplicates?.get(row);
    const components = evidence.components?.get(row);
    const currencyEvidence = code === undefined ? "proposed" : "stated";
    const read = completeBooking(row, currency, currencyEvidence, evidence.balanceCodes?.get(row),
      evidence.groupedAmounts?.get(row), components, evidence.members?.get(row)?.name);
    if (duplicates) {
      // All duplicate variants use the retained booking's final code. A proposal in one member can inherit
      // the stated code of the same booking in another member before their amounts are compared.
      const balanceCodes = new Set([evidence.balanceCodes?.get(row), ...duplicates.map((variant) => variant.balanceCode)]
        .filter((code) => code !== undefined));
      for (const variant of duplicates) {
        const other = completeBooking(variant.txn, currency, currencyEvidence, variant.balanceCode, variant.grouped, variant.components, variant.member);
        if ((code && variant.code && code !== variant.code) || !sameBooking(read, other)) {
          differentDuplicate(row.externalId, variant.member);
        }
        if (other.balance != null && (read.balance == null || other.balanceChecked)) {
          read.balance = other.balance;
          if (other.balanceChecked) read.balanceChecked = true;
        }
      }
      if (balanceCodes.has(null) || balanceCodes.size > 1) {
        read.balance = null;
        delete read.balanceChecked;
      }
    }
    if ((duplicates || components) && sameAmount(read.amount, "0.00")) { skippedZero++; return []; }
    final.set(row, read);
    return [read];
  });
  if (skippedZero && !transactions.length) throw new BankFileError("noTable", "No readable booked payments were found in this file.");
  // A payment that a ZIP kept once (./archive.ts) has the code of the reading it kept.
  const byId = new Map(transactions.map((row) => [row.externalId, row.currency]));
  const entryCodes = (rows: readonly BankTxn[]) => rows.flatMap((row) => {
    const code = final.get(row)?.currency ?? byId.get(row.externalId);
    return code === undefined ? [] : [code];
  });
  const statementProblems = file.statementProblems?.map((problem): StatementProblem => {
    const statement = evidence.statements.get(problem);
    const codes = statement?.settled !== undefined ? [statement.settled] : [...new Set(entryCodes(statement?.rows ?? []))].sort();
    return { ...problem, currencies: codes };
  });
  const proposedRows = transactions.filter((row) => row.currencyEvidence === "proposed").length;
  // The account's code is the file's own; a file that states none has the proposed code; a tie gives none.
  const accountCurrency = fileCurrency ?? (votes.size === 0 ? proposed : undefined);
  const account = file.account && (accountCurrency ? { ...file.account, currency: accountCurrency } : withoutCurrency(file.account));
  return {
    ...file,
    ...(skippedZero ? { skipped: (file.skipped ?? 0) + skippedZero } : {}),
    ...(account ? { account } : {}),
    transactions,
    ...(statementProblems ? { statementProblems } : {}),
    currencyCheck: {
      votes: Object.fromEntries([...votes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      fileCurrency, proposed, proposedFrom, proposedRows,
    },
  };
}
