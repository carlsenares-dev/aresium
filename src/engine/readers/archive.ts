import { XMLParser } from "fast-xml-parser";
import { bookingOrder } from "./candidate.js";
import { sameCurrency } from "./compat/util.js";
import type { AccountDeclaration, Evidence, GroupedAmounts, MemberBooking, MonetaryComponent } from "./currency.js";
import { differentDuplicate, type RefusalDetails } from "./errors.js";
import { decodeBankFile } from "./decode.js";
import { unplacedInArchive } from "./paypal-rows.js";
import { BankFileError, tableKey } from "./table.js";
import type { BankFile, BankTxn } from "./types.js";
import { sameAmount } from "./values.js";
import { isZip, type ZipEntry } from "./zip.js";
import { parseXml, xmlEntities } from "./xml-entities.js";

const noBank = (): never => { throw new BankFileError("zipNoBankFile", "The ZIP archive contains no CAMT, MT940 or CSV bank files."); };
const accounts = (source?: Omit<RefusalDetails, "reason">): never => {
  throw new BankFileError("zipAccounts", "The ZIP archive contains different accounts or its files cannot be confirmed as one account. Export one account at a time.",
    source === undefined ? undefined : { reason: "accountCurrency", ...source });
};
// An import has one format: somebody who imports a payment again is told by it whether it is the same one.
const severalFormats = (member?: string): never => {
  throw new BankFileError("zipAccounts", "The ZIP archive contains files in different formats. Unzip it and import them one by one.",
    { reason: "severalFormats", ...(member === undefined ? {} : { member }) });
};
const layout = (): never => { throw new BankFileError("zipLayout", "A bank file inside this ZIP needs its columns confirmed. Import that file separately first."); };

export function archiveBankTexts(files: Map<string, Uint8Array>, isBank: (text: string) => boolean): string[] {
  return archiveBankMembers([...files].map(([name, bytes]) => ({ name, bytes })), isBank).map(({ text }) => text);
}

/** `whole`: refuse a workbook or another ZIP beside the bank files, which would be left out unseen. */
export function archiveBankMembers(
  entries: readonly Pick<ZipEntry, "name" | "bytes">[], isBank: (text: string) => boolean, whole = false,
): { name: string; text: string }[] {
  const members: { name: string; text: string }[] = [];
  let unread: string | undefined;
  for (const { name, bytes } of entries) {
    // Never descend into another ZIP, including a workbook, even if it was renamed.
    if (isZip(bytes) || /\.(zip|xlsx|xls)$/i.test(name)) {
      unread ??= name;
      continue;
    }
    const text = decodeBankFile(bytes);
    if (isBank(text) || /\.(csv|sta|mta|mt940)$/i.test(name)) members.push({ name, text });
  }
  if (!members.length) return noBank();
  return whole && unread !== undefined ? severalFormats(unread) : members;
}

// A single CAMT/MT940 member can itself contain several statements. Check every account in it before the
// existing single-account reader runs, without changing standalone imports or their ids.
function memberAccounts(text: string): string[] {
  if (text.trimStart().startsWith("<")) {
    const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false, removeNSPrefix: true,
      entityDecoder: xmlEntities });
    let root;
    try { root = parseXml(parser, text).Document; }
    catch { throw new BankFileError("camt", "This XML file could not be read."); }
    const container = root?.BkToCstmrStmt ?? root?.BkToCstmrAcctRpt ?? root?.BkToCstmrDbtCdtNtfctn;
    const statements = container?.Stmt ?? container?.Rpt ?? container?.Ntfctn ?? [];
    return [statements].flat().map((s) => String(s.Acct?.Id?.IBAN ?? s.Acct?.Id?.Othr?.Id ?? "").replace(/\s/g, "").toUpperCase());
  }
  return [...text.matchAll(/^:25:(.+)$/gm)].map((m) => m[1].trim().replace(/\s/g, "").toUpperCase());
}

// Each member read, refused when one member holds several accounts.
function members<T>(texts: string[], read: (text: string) => T): { read: T; own: string }[] {
  return texts.map((text) => {
    const ids = memberAccounts(text);
    if (new Set(ids).size > 1) return accounts();
    return { read: read(text), own: ids[0] };
  });
}

// The same booking in two overlapping statements is kept once. Bookings without a bank reference get ids from their
// fields, so two different payments that look alike can share one; a different balance after the booking shows they
// are not the same, and then nothing is merged silently. `sameCurrency` compares the two readings' currencies.
function checkDuplicate(previous: BankTxn, txn: BankTxn, sameCurrency: boolean, member?: string) {
  const balances = member === undefined
    ? previous.balance !== undefined && txn.balance !== undefined && previous.balance !== txn.balance
    : previous.balance != null && txn.balance != null && !sameAmount(previous.balance, txn.balance);
  const partiesDiffer = member !== undefined && previous.counterpartyIban && txn.counterpartyIban
    && previous.counterpartyIban !== txn.counterpartyIban;
  if (previous.bookingDate !== txn.bookingDate || previous.amount !== txn.amount || !sameCurrency
    || previous.description !== txn.description || previous.counterparty !== txn.counterparty || partiesDiffer || balances) {
    differentDuplicate(txn.externalId, member);
  }
}

// The archive file from its members' files and the payments kept (in the first member's shape, as one account).
function archiveFile(files: readonly BankFile[], payments: Iterable<BankTxn>): BankFile {
  const statementProblems = files.flatMap((file) => file.statementProblems ?? []);
  const skippedBookedCount = files.reduce((n, file) => n + (file.skippedBookedCount ?? 0), 0);
  // Every member's tables, also of one that only repeats bookings; two members with the same headings are one entry.
  const tables = new Map(files.flatMap((file) => file.tables ?? []).map((table) =>
    [JSON.stringify([table.header, table.separator, table.columns]), table]));
  return { ...files[0], transactions: bookingOrder([...payments]),
    skipped: files.reduce((n, file) => n + (file.skipped ?? 0), 0),
    ...(skippedBookedCount ? { skippedBookedCount } : {}),
    ...(statementProblems.length ? { statementProblems } : {}),
    ...(tables.size ? { tables: [...tables.values()] } : {}) };
}

export function readArchive(texts: string[], read: (text: string) => BankFile): BankFile {
  const files = members(texts, read).map(({ read: file, own }) => ({ file, own }));
  if (files.length === 1) return { ...files[0].file, transactions: bookingOrder(files[0].file.transactions) };
  if (files.some(({ file }) => file.needsLayout)) return layout();
  const identities = files.map(({ file, own }) => file.account?.iban?.replace(/\s/g, "").toUpperCase() || own);
  const currency = files[0]?.file.account?.currency;
  if (identities.some((id) => !id) || new Set(identities).size !== 1
    || files.some(({ file }) => !sameCurrency(file.account?.currency, currency))) return accounts();
  const payments = new Map<string, BankTxn>();
  for (const { file } of files) for (const txn of file.transactions) {
    const previous = payments.get(txn.externalId);
    if (previous) checkDuplicate(previous, txn, sameCurrency(previous.currency, txn.currency));
    else payments.set(txn.externalId, txn);
  }
  return archiveFile(files.map(({ file }) => file), payments.values());
}

// How the dates of a ZIP's PayPal files were read, each file in its own order; the ZIP names an order only when they share
// it. A file whose dates read both ways is refused: the person answers for one file, on its own.
function archiveDates(files: readonly { name: string; read: Evidence }[]): Pick<BankFile, "dateOrder" | "dateOrderFrom"> {
  const open = files.find(({ read }) => read.file.dateOrderFrom === "default");
  if (open) {
    throw new BankFileError("zipLayout", "The dates of a PayPal file inside this ZIP can be read in two ways. Import that file on its own.",
      { reason: "paypalDateInArchive", member: open.name });
  }
  const orders = new Set(files.flatMap(({ read }) => read.file.dateOrder ?? []));
  const from = files.flatMap(({ read }) => read.file.dateOrderFrom ?? []);
  return { ...(orders.size === 1 ? { dateOrder: [...orders][0] } : {}),
    ...(from.length ? { dateOrderFrom: from.includes("answer") ? "answer" as const : "file" as const } : {}) };
}

/** `paypal`: whether it is PayPal's file or a bank's; missing for one that is refused by itself. */
export type ArchiveMember = { name: string; text: string; paypal?: boolean };

export function readArchiveEvidence(members: readonly ArchiveMember[], read: (text: string) => Evidence): Evidence {
  if (members.some(({ paypal }) => paypal === true) && members.some(({ paypal }) => paypal === false)) {
    throw new BankFileError("zipAccounts", "The ZIP archive contains a PayPal file and a bank file. Import them separately.", { reason: "mixedArchive" });
  }
  const files = [...members].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).map(({ name, text }, position) => {
    try { return { name, position, read: read(text) }; }
    catch (error) {
      if (error instanceof BankFileError && error.details) {
        throw new BankFileError(error.code, error.message, { ...error.details, member: name });
      }
      throw error;
    }
  });
  const dates = archiveDates(files);
  const declared = new Map<AccountDeclaration["kind"], string>();
  for (const { read, name } of files) for (const { kind, value, column, row } of read.declarations ?? []) {
    if (files.length === 1 && kind === "currency") continue;
    const seen = declared.get(kind);
    if (seen !== undefined && seen !== value) return accounts({ member: name, column, ...(row === undefined ? {} : { row }) });
    declared.set(kind, value);
  }
  if (files.length === 1) {
    const only = files[0].read;
    return { ...only, members: new Map(only.file.transactions.map((row) => [row, { name: files[0].name, position: 0 }])), file: { ...only.file, transactions: bookingOrder(only.file.transactions) } };
  }
  // PayPal's files name no account: several of them count as one person's, whichever columns they have.
  const paypal = files.every(({ read }) => read.file.format === "paypal");
  // By the files themselves: one whose payments the others have too, or without any, leaves no trace in the payments.
  const formats = new Set(files.map(({ read }) => read.file.format));
  const tables = new Set(files.flatMap(({ read }) => read.file.tables ?? []).map(tableKey));
  if (!paypal && (formats.size > 1 || tables.size > 1)) return severalFormats();
  if (files.some(({ read }) => read.file.needsLayout)) return layout();
  if (!paypal && !declared.has("identity")) {
    const first = files[0];
    const booking = first.read.file.transactions[0]?.externalId;
    return accounts({ member: first.name, ...(booking === undefined ? {} : { booking }) });
  }

  const payments = new Map<string, MemberBooking[]>();
  const alternatives = new Map<BankTxn, string>();
  for (const { read, name, position } of files) for (const txn of read.file.transactions) {
    const booking: MemberBooking = {
      txn, code: read.stated.get(txn), member: name, position, votes: read.voters?.has(txn) ?? true,
      components: read.components?.get(txn), grouped: read.groupedAmounts?.get(txn), balanceCode: read.balanceCodes?.get(txn),
    };
    const alternative = read.groupedIds?.get(txn);
    if (alternative !== undefined) alternatives.set(txn, alternative);
    const previous = payments.get(txn.externalId);
    if (previous) previous.push(booking);
    else payments.set(txn.externalId, [booking]);
  }
  const stated = new Map<BankTxn, string>();
  const voters = new Set<BankTxn>();
  const balanceCodes = new Map<BankTxn, string | null>();
  const components = new Map<BankTxn, readonly MonetaryComponent[]>();
  const groupedAmounts = new Map<BankTxn, GroupedAmounts>();
  const groupedIds = new Map<BankTxn, string>();
  const duplicates = new Map<BankTxn, readonly MemberBooking[]>();
  const bookingMembers = new Map<BankTxn, { name: string; position: number }>();
  const transactions = [...payments.values()].map((variants) => {
    const booking = variants.find(({ code }) => code !== undefined) ?? variants[0];
    const { txn } = booking;
    bookingMembers.set(txn, { name: booking.member, position: booking.position });
    if (booking.code !== undefined) {
      stated.set(txn, booking.code);
      if (booking.votes) voters.add(txn);
    }
    if (booking.balanceCode !== undefined) balanceCodes.set(txn, booking.balanceCode);
    if (booking.grouped) groupedAmounts.set(txn, booking.grouped);
    const alternative = variants.map(({ txn }) => alternatives.get(txn)).find((id) => id !== undefined);
    if (alternative !== undefined) groupedIds.set(txn, alternative);
    if (booking.components) components.set(txn, booking.components);
    if (variants.length > 1) duplicates.set(txn, variants.filter((variant) => variant !== booking));
    return txn;
  });
  const suggestions = new Set(files.flatMap(({ read }) => read.suggestion ? [read.suggestion] : []));
  const { dateOrder: _, dateOrderFrom: __, ...combined } = archiveFile(files.map(({ read }) => read.file), transactions);
  const unplaced = files.flatMap(({ read }) => read.unplaced ?? []);
  const declaringAccount = files.find(({ read }) => read.declarations?.some(({ kind }) => kind === "identity"))?.read.file.account;
  return {
    file: { ...combined, ...dates, ...(declaringAccount ? { account: declaringAccount } : {}) },
    ...(unplaced.length ? { unplaced: unplacedInArchive(unplaced) } : {}),
    members: bookingMembers,
    stated, voters, balanceCodes, components, groupedAmounts, groupedIds, duplicates,
    statements: new Map(files.flatMap(({ read }) => [...read.statements])),
    suggestion: suggestions.size === 1 ? suggestions.values().next().value : undefined,
  };
}
