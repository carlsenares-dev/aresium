// What every reader hands out (docs/odd-input.md), checked once where the engine hands a file to the app:
// amounts are plain decimal strings with at most three decimals that count and below AMOUNT_LIMIT, dates
// fall between FIRST_YEAR and LAST_YEAR, and names are text a screen can show. A file that breaks the amount rule
// is refused. Names are cleaned after the payment ids are made, so the ids never depend on this cleaning.
import { inReadableYears } from "../dates.js";
import { BankFileError } from "./errors.js";

// A payment's or balance's absolute amount stays below this, in units of its currency (at most 999,999,999.99 EUR).
export const AMOUNT_LIMIT = 1_000_000_000;
// A name keeps at most this many characters; longer text is cut.
export const NAME_LIMIT = 1000;

const LINE_BREAKS = /[\u0000-\u001F\u007F-\u009F]/g; // control characters: a tab, line break or NUL becomes a space
// Invisible characters that change no letter but can hide or reorder text: zero-width space, word joiner and
// invisible operators, byte order mark, soft hyphen, Mongolian vowel separator, and the direction marks and
// overrides. Zero-width joiner and non-joiner stay: emoji sequences and several scripts need them.
const INVISIBLE = /[\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * A name as a screen shows it: each control character becomes one space, invisible characters go, the ends are
 * trimmed and the text is cut to NAME_LIMIT characters. Runs of spaces inside stay: card lines separate shop and town
 * with them and receipt rows line up prices with them, and sorting reads them (./sorting/merchant.ts).
 */
export function displayName(value: unknown): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(LINE_BREAKS, " ").replace(INVISIBLE, "").trim();
  if (clean.length <= NAME_LIMIT) return clean;
  // NAME_LIMIT characters take at most twice as many code units, so the cut never makes an array of the whole field.
  const head = clean.slice(0, NAME_LIMIT * 2);
  const characters = Array.from(head);
  if (head.length === clean.length && characters.length <= NAME_LIMIT) return clean;
  return characters.slice(0, NAME_LIMIT).join("").replace(/[\s\u200C\u200D]+$/, "");
}

// An amount is counted in cents. A file may still give a third decimal: a currency such as KWD has one, and a file
// whose number format is set by such a currency reads its other amounts with three decimals too. Anything finer
// than the smallest unit of any currency is a misread number and refuses the file.
const FINEST_DECIMALS = 3;

export type AmountProblem = "unreadable" | "limit" | "decimals";

/** What is wrong with a decimal amount string for its currency, or null when it is a countable amount. */
export function amountProblem(amount: unknown): AmountProblem | null {
  // A whole number ("100", "-12", as the older readers give them) counts too.
  const match = typeof amount === "string" ? /^-?(\d+)(?:\.(\d+))?$/.exec(amount) : null;
  if (!match) return "unreadable";
  if (match[1].replace(/^0+(?=\d)/, "").length > String(AMOUNT_LIMIT - 1).length) return "limit";
  return /[1-9]/.test((match[2] ?? "").slice(FINEST_DECIMALS)) ? "decimals" : null;
}

/** The same for a number (a receipt's total). */
export function numberProblem(amount: number): AmountProblem | null {
  if (!Number.isFinite(amount)) return "unreadable";
  if (Math.abs(amount) >= AMOUNT_LIMIT) return "limit";
  // Exact: the number is the one its three-decimal writing reads back as (12,345,678.91 is, 0.1 + 0.2 is not).
  return Number(amount.toFixed(FINEST_DECIMALS)) !== amount ? "decimals" : null;
}

function refuseAmount(problem: AmountProblem): never {
  if (problem === "limit") {
    throw new BankFileError("amountLimit", "A payment's amount is 1,000,000,000 or more. The app counts payments below that.");
  }
  if (problem === "decimals") {
    throw new BankFileError("amountDecimals", "A payment's amount has more than three decimals. Check the file's number format.");
  }
  throw new BankFileError("unknown", "A payment's amount could not be read. Check the file's number format.");
}

type NamedPayment = { amount: string; currency: string; description: string; counterparty?: string | null;
  balance?: string | null; bookingDate: string; valueDate?: string | null };

function finishedPayment<T extends NamedPayment>(payment: T): T {
  const out = { ...payment, description: displayName(payment.description) || "(no description)" };
  if (payment.counterparty !== undefined) out.counterparty = displayName(payment.counterparty) || null;
  if (payment.valueDate && !inReadableYears(payment.valueDate)) out.valueDate = null;
  return out;
}

function checkPayment(payment: NamedPayment): void {
  const problem = amountProblem(payment.amount)
    ?? (typeof payment.balance === "string" ? amountProblem(payment.balance) : null);
  if (problem) refuseAmount(problem);
  if (!inReadableYears(payment.bookingDate)) {
    throw new BankFileError("unknown", "A payment's date could not be read. Check the file's date format.");
  }
}

// Payments shown before the layout is confirmed keep their amounts as this layout reads them (a wrong number format
// shows there, and the person changes it); their names are cleaned. The import itself refuses what breaks the rules.
const previewOf = <T extends NamedPayment>(preview: T[]): T[] => preview.map(finishedPayment);

// A layout guess or reading as the "change a column" picker shows it: the preview's names, the header and each
// column's header and samples are cleaned like names. A saved layout's own header stays as the file wrote it, since
// layouts are matched by their header (compared without spacing or punctuation).
function finishedGuess<T extends { preview: NamedPayment[] }>(guess: T): T {
  const shown = guess as T & { header?: unknown; columns?: { header: string; samples: string[] }[] };
  return {
    ...guess,
    preview: previewOf(guess.preview),
    ...(Array.isArray(shown.header) ? { header: shown.header.map(displayName) } : {}),
    ...(Array.isArray(shown.columns)
      ? { columns: shown.columns.map((c) => ({ ...c, header: displayName(c.header), samples: c.samples.map(displayName) })) }
      : {}),
  };
}

/** A reader's file as the app gets it: refused when a payment's amount or date breaks the rules, names cleaned. */
export function finishedFile<T extends { transactions: NamedPayment[]; account?: { name?: string };
  needsLayout?: { preview: NamedPayment[] } }>(file: T): T {
  file.transactions.forEach(checkPayment);
  const out = { ...file, transactions: file.transactions.map(finishedPayment) };
  if (file.account && typeof file.account.name === "string") out.account = { ...file.account, name: displayName(file.account.name) || "Bank" };
  if (file.needsLayout) out.needsLayout = finishedGuess(file.needsLayout);
  return out;
}

/** A layout guess or reading with its preview, header and columns made safe to show. */
export const finishedPreview = finishedGuess;
