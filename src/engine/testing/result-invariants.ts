// What every reader's result must hold (docs/odd-input.md), checked by the odd-input tests on whatever they import.
import assert from "node:assert/strict";
import { FIRST_YEAR, LAST_YEAR, parseDay } from "../dates.js";
import { AMOUNT_LIMIT, NAME_LIMIT } from "../readers/finish.js";
import type { BankFile } from "../readers/types.js";
import type { ReceiptReading } from "../receipts/read.js";

const HIDDEN = /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/;
// The error codes a reader refuses with (./readers/errors.ts).
export const REFUSAL_CODES = new Set(["empty", "noTable", "headerMismatch", "camt", "mt940", "zip", "unknown", "zipLimit",
  "zipEncrypted", "zipAccounts", "zipNoBankFile", "zipLayout", "xlsx", "xls", "amountLimit", "amountDecimals"]);

export function assertText(value: unknown, where: string): void {
  assert.equal(typeof value, "string", `${where}: not text`);
  const text = value as string;
  assert.equal(text, text.trim(), `${where}: leading or trailing blanks in ${JSON.stringify(text)}`);
  assert.ok(!HIDDEN.test(text), `${where}: a control or invisible character in ${JSON.stringify(text)}`);
  assert.ok(Array.from(text).length <= NAME_LIMIT, `${where}: longer than ${NAME_LIMIT} characters`);
}

export function assertName(value: unknown, where: string): void {
  assertText(value, where);
  assert.notEqual(value, "", `${where}: empty`);
}

export function assertAmount(value: unknown, where: string): void {
  const match = typeof value === "string" ? /^-?(\d+)\.(\d+)$/.exec(value) : null;
  assert.ok(match, `${where}: ${JSON.stringify(value)} is no decimal amount`);
  assert.ok(Number(match[1]) < AMOUNT_LIMIT, `${where}: ${value} is beyond the limit`);
  assert.match(match[2].slice(3), /^0*$/, `${where}: ${value} has more than three decimals`);
  const cents = Number(value) * 100;
  assert.ok(Number.isFinite(cents) && Math.abs(cents) <= Number.MAX_SAFE_INTEGER, `${where}: ${value} is not countable`);
}

export function assertDay(value: unknown, where: string): void {
  const day = parseDay(value);
  assert.ok(day && day.y >= FIRST_YEAR && day.y <= LAST_YEAR, `${where}: ${JSON.stringify(value)} is no readable date`);
}

/** Every payment, preview row and name of a reader's file; `again` (the same input read again) must give the same ids. */
export function assertBankFile(file: BankFile, again?: BankFile): void {
  const ids = new Set<string>();
  file.transactions.forEach((t, i) => {
    const where = `payment ${i}`;
    assertAmount(t.amount, `${where} amount`);
    if (typeof t.balance === "string") assertAmount(t.balance, `${where} balance`);
    assertDay(t.bookingDate, `${where} booking date`);
    if (t.valueDate) assertDay(t.valueDate, `${where} value date`);
    assertName(t.description, `${where} description`);
    if (t.counterparty !== null && t.counterparty !== undefined) assertName(t.counterparty, `${where} counterparty`);
    assert.ok(typeof t.externalId === "string" && t.externalId.length > 0, `${where}: no id`);
    assert.ok(!ids.has(t.externalId), `${where}: id ${t.externalId} repeats`);
    ids.add(t.externalId);
  });
  for (const [i, t] of (file.needsLayout?.preview ?? []).entries()) {
    assertName(t.description, `preview ${i} description`);
    if (t.counterparty) assertName(t.counterparty, `preview ${i} counterparty`);
  }
  for (const [i, header] of (file.needsLayout?.header ?? []).entries()) assertText(header, `header ${i}`);
  for (const column of file.needsLayout?.columns ?? []) {
    assertText(column.header, `column ${column.index} header`);
    column.samples.forEach((sample, j) => assertText(sample, `column ${column.index} sample ${j}`));
  }
  if (file.account?.name !== undefined) assertName(file.account.name, "account name");
  if (again) assert.deepEqual(again.transactions.map((t) => t.externalId), [...ids], "ids differ for the same input");
}

export function assertReceipt(reading: ReceiptReading): void {
  if (reading.total !== null) {
    assert.ok(Number.isFinite(reading.total) && Math.abs(reading.total) < AMOUNT_LIMIT, `total ${reading.total}`);
    assert.ok(Number(reading.total.toFixed(3)) === reading.total, `total ${reading.total} too fine`);
  }
  if (reading.shop !== null) assertName(reading.shop, "shop");
  if (reading.date !== null) assertDay(reading.date, "receipt date");
  reading.rows.forEach((row, i) => assertText(row, `row ${i}`));
}

/** Reads, and either checks the result or checks that it is a coded refusal; returns the file or the code. */
export function readOrRefusal(read: () => BankFile): BankFile | string {
  let file: BankFile;
  try { file = read(); }
  catch (error) {
    const code = (error as { code?: unknown }).code;
    assert.ok(error instanceof Error && error.name === "BankFileError" && typeof code === "string" && REFUSAL_CODES.has(code),
      `not a coded refusal: ${String(error)}`);
    return code as string;
  }
  assertBankFile(file, read());
  return file;
}
