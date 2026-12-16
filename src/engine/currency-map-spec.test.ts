// Bank files and their currency, tested from the rule rather than from the reader's code: with currency options every
// payment is either stated with its file's code (and the amount that code's digits give) or proposed, so the app asks
// before saving. A payment stated with a code its file does not give fails, also when that code is the home currency.
//
// The home currency reaches the readers as `defaultCurrency`, as the app passes it; every table runs under EUR, GBP
// and USD homes. "The person is asked" is read from what the types already expose: proposed payments
// (`currencyEvidence: "proposed"`), or a layout guess whose `unsure` lists "currency". Everything here is invented.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { strToU8, zipSync } from "fflate";
import {
  readBankFile, readBankText, readCsv, readingsOfUnknownFile, type BankFile, type BankTxn, type CsvLayout, type LayoutGuess,
  type ReaderOptions,
} from "./index.js";

const HOMES = ["EUR", "GBP", "USD"] as const;

// Failure messages start with what went wrong, so a run can be sorted by it:
//   "stated wrong:"   a payment stated with a code its file does not give (or gives otherwise);
//   "should ask:"     an ambiguous currency mapping read without asking;
//   "should state:"   a proposed payment whose file states its currency;
//   "digits:"         an amount, fee or balance not read with its final code's digits;
//   "proposal:"       a proposed payment with another code than the rule's order gives;
//   "path:"           two paths that should read the same file alike do not;
//   "offer:"          an eligible currency mapping missing from the offered readings;
//   "refusal:"        a file the rule refuses is read, or one it reads is refused;
//   "missing:"        a payment of the file is not read once;
//   "id:", "zip:", "balance:" as named.

// ── Tables ───────────────────────────────────────────────────────────────────────────────────────────────────

type Role = "date" | "valueDate" | "text" | "amount" | "debit" | "credit" | "currency" | "balance" | "fee";
type Col = { header: string; role?: Role; values: readonly string[] };
/** What one payment is: its amount after fees, and the code its file states (null: the file does not say). */
type Truth = {
  text: string; amount: number; code: string | null;
  // false: the rule lets the reader propose it although the code is known
  must?: boolean;
  // the code a proposed payment gets by the rule's order
  proposed?: string;
  // the rule lets the reader skip the row
  optional?: boolean;
  balance?: number | null;
};

const DATES = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-09", "2026-03-10"];
const TEXTS = DATES.map((_, i) => `Quarzstadt Laden ${i + 1}`);

const quote = (value: string) => /[",\n]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
function tableOf(cols: readonly Col[]) {
  const header = cols.map((c) => c.header);
  const rows = cols[0].values.map((_, i) => cols.map((c) => c.values[i]));
  const text = [header, ...rows].map((row) => row.map(quote).join(",")).join("\n") + "\n";
  return { header, text };
}
/** A confirmed layout of these columns; `pick` false leaves the currency column out. */
function layoutOf(cols: readonly Col[], extra: Partial<CsvLayout> = {}, pick = true): CsvLayout {
  const at = (role: Role) => cols.findIndex((c) => c.role === role);
  const columns: CsvLayout["columns"] = { date: at("date"), text: [at("text")] };
  for (const role of ["amount", "debit", "credit", "balance", "valueDate"] as const) if (at(role) >= 0) columns[role] = at(role);
  if (pick && at("currency") >= 0) columns.currency = at("currency");
  if (at("fee") >= 0) columns.fees = [at("fee")];
  return {
    version: 1, separator: ",", header: cols.map((c) => c.header), dateFormat: "YYYY-MM-DD", numberFormat: "en", columns, ...extra,
  };
}
const dates = (n: number): Col => ({ header: "Date", role: "date", values: DATES.slice(0, n) });
const texts = (n: number): Col => ({ header: "Description", role: "text", values: TEXTS.slice(0, n) });

const near = (value: string | null | undefined, expected: number) =>
  value !== null && value !== undefined && Math.abs(Number(value) - expected) < 1e-9;
const shown = (t: BankTxn) => `${t.amount} ${t.currency} ${t.currencyEvidence}`;

/** Each payment against what its file states: stated means right, a known code means stated (unless `must` is false). */
function checkRows(file: BankFile, truth: readonly Truth[], label: string, { amounts = true } = {}) {
  for (const row of truth) {
    const found = file.transactions.filter((t) => t.description === row.text);
    if (found.length === 0 && row.optional) continue;
    assert.equal(found.length, 1, `missing: ${label}: ${row.text} is read ${found.length} times`);
    const [t] = found;
    if (t.currencyEvidence === "stated") {
      assert.notEqual(row.code, null, `stated wrong: ${label}: ${row.text} reads ${shown(t)}, but its file gives no code`);
      assert.equal(t.currency, row.code, `stated wrong: ${label}: ${row.text} reads ${shown(t)}, its file gives ${row.code}`);
    } else {
      assert.equal(t.currencyEvidence, "proposed", `path: ${label}: ${row.text} says nothing about its currency`);
      assert.ok(row.code === null || row.must === false, `should state: ${label}: ${row.text} reads ${shown(t)}, its file gives ${row.code}`);
      if (file.currencyCheck) {
        assert.equal(t.currency, file.currencyCheck.proposed, `proposal: ${label}: ${row.text} reads ${shown(t)}, not the file's proposal`);
      }
      if (row.proposed) assert.equal(t.currency, row.proposed, `proposal: ${label}: ${row.text} reads ${shown(t)}, not ${row.proposed}`);
    }
    if (amounts) assert.ok(near(t.amount, row.amount), `digits: ${label}: ${row.text} reads ${shown(t)}, not ${row.amount}`);
    if (amounts && row.balance !== undefined) {
      assert.ok(row.balance === null ? t.balance == null : near(t.balance, row.balance),
        `balance: ${label}: ${row.text} has balance ${t.balance}, not ${row.balance}`);
    }
  }
}

const options = (home: string, extra: ReaderOptions = {}): ReaderOptions => ({ defaultCurrency: home, ...extra });
const zipOf = (members: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(members).map(([name, text]) => [name, strToU8(text)])));
// What two readings of one file must share.
const essentials = (file: BankFile) => ({
  transactions: file.transactions.map((t) => [t.externalId, t.bookingDate, t.description, t.amount, t.currency, t.currencyEvidence, t.balance ?? null]),
  currencyCheck: file.currencyCheck ?? null,
});

/** The guess for a file without a saved layout, and the file read with the guessed layout (the confirmed import). */
function guessed(text: string, opts: ReaderOptions, label: string): { guess?: LayoutGuess; file: BankFile } {
  const first = readBankText(text, [], opts);
  const guess = first.needsLayout;
  if (!guess) return { file: first };
  assert.ok(guess.layout, `path: ${label}: no layout is guessed (missing ${guess.missing.join(", ")})`);
  return { guess, file: readBankText(text, [guess.layout], opts) };
}

const guessAsks = (guess: LayoutGuess) =>
  guess.unsure.includes("currency") || guess.preview.every((t) => t.currencyEvidence !== "stated");
const fileAsks = (file: BankFile) =>
  file.needsLayout ? guessAsks(file.needsLayout) : file.transactions.every((t) => t.currencyEvidence === "proposed");

type CsvCase = {
  title: string;
  cols: Col[];
  truth: Truth[];
  layout?: CsvLayout; // default: layoutOf(cols)
  guess?: "full" | "codes" | "safety" | false; // how the file read without a layout is checked (default full)
  extra?: ReaderOptions; // besides the home
};

/** The case read with its confirmed layout, on every path that takes one. */
function viaLayout(c: CsvCase, opts: ReaderOptions) {
  const { text } = tableOf(c.cols);
  const layout = c.layout ?? layoutOf(c.cols);
  return {
    saved: readBankText(text, [layout], opts),
    direct: readCsv(text, layout, opts),
    bytes: readBankFile(strToU8(text), [layout], opts),
    zip: readBankFile(zipOf({ "march.csv": text }), [layout], opts),
  };
}

/** The refusal of a read without currency options, if any: discovery's, which the options must keep as it is. */
function refusedWithoutOptions(read: () => unknown): Error | undefined {
  try { read(); return undefined; } catch (error) { return error as Error; }
}

function caseTests(c: CsvCase) {
  for (const home of HOMES) {
    const opts = options(home, c.extra);
    const at = `${c.title} (${home} home)`;
    test(`${at}: read with its confirmed layout`, () => {
      checkRows(viaLayout(c, opts).saved, c.truth, `${c.title}, saved layout, ${home} home`);
    });
    test(`${at}: the direct reader, the bytes and a ZIP read it as the saved layout does`, () => {
      const paths = viaLayout(c, opts);
      for (const name of ["direct", "bytes", "zip"] as const) {
        assert.deepEqual(essentials(paths[name]), essentials(paths.saved), `path: ${c.title}: ${name} differs from the saved layout`);
      }
    });
    const mode = c.guess ?? "full";
    if (mode === false) continue;
    test(`${at}: read without a layout`, () => {
      const { text } = tableOf(c.cols);
      const label = `${c.title}, guessed, ${home} home`;
      const plain = refusedWithoutOptions(() => readBankText(text, []));
      if (plain) {
        assert.throws(() => readBankText(text, [], opts), { message: plain.message }, `path: ${label}: refused otherwise than without options`);
        return;
      }
      const { guess, file } = guessed(text, opts, label);
      if (guess) {
        assert.deepEqual(guess.preview, file.transactions.slice(0, 5), `path: ${label}: the guess's preview is not the confirmed import's`);
      }
      if (mode === "safety") {
        checkRows(file, c.truth.map((t) => ({ ...t, must: false, optional: true, proposed: undefined })), label, { amounts: false });
      } else {
        checkRows(file, c.truth, label, { amounts: mode === "full" });
      }
    });
    test(`${at}: every offered reading's preview is its confirmed import's`, () => {
      const { text } = tableOf(c.cols);
      const bytes = strToU8(text);
      const plain = refusedWithoutOptions(() => readingsOfUnknownFile(bytes, []));
      if (plain) {
        assert.throws(() => readingsOfUnknownFile(bytes, [], opts), { message: plain.message }, `path: ${c.title}: refused otherwise than without options`);
        return;
      }
      for (const reading of readingsOfUnknownFile(bytes, [], opts)) {
        const full = readBankFile(bytes, [reading.layout], opts);
        assert.deepEqual(reading.preview, full.transactions.slice(0, 5), `path: ${c.title}: reading ${reading.reason}'s preview`);
        assert.deepEqual(reading.currencyCheck, full.currencyCheck, `path: ${c.title}: reading ${reading.reason}'s currency check`);
      }
    });
  }
}

// ── What the file states: labels and amounts ─────────────────────────────────────────────────────────────────

const AMOUNTS = ["-12.50", "-20.00", "100.00", "-7.25", "-3.00"];
const VALUES = [-12.5, -20, 100, -7.25, -3];
const amountCol = (header = "Amount", values: readonly string[] = AMOUNTS): Col => ({ header, role: "amount", values });

const ROLE_LABELS = ["Currency", "Currency Code", "CCY", "Währung", "Waehrung", "Payment Currency", "Transaction Currency",
  "Booking Currency", "Amount Currency"];

describe("bank files: a role-labelled currency column states each payment's code", () => {
  for (const label of ROLE_LABELS) {
    const cols = [dates(5), texts(5), amountCol(), { header: label, role: "currency" as const, values: ["GBP", "usd", " CHF ", "€", "£"] }];
    const truth = ["GBP", "USD", "CHF", "EUR", "GBP"].map((code, i) => ({ text: TEXTS[i], amount: VALUES[i], code }));
    caseTests({ title: `"${label}" with GBP, usd, CHF, € and £`, cols, truth });
    for (const home of HOMES) {
      test(`"${label}" states its codes through a saved layout that leaves it out (${home} home)`, () => {
        const { text } = tableOf(cols);
        checkRows(readBankText(text, [layoutOf(cols, {}, false)], options(home)), truth, `${label}, saved without the column, ${home} home`);
      });
    }
  }
});

describe("bank files: original, account and channel currencies never label the payment", () => {
  for (const label of ["Original Currency", "Account Currency", "Channel"]) {
    for (const [amountHeader, code] of [["Amount", null], ["Amount (EUR)", "EUR"]] as const) {
      const cols = [dates(5), texts(5), amountCol(amountHeader), { header: label, role: "currency" as const, values: Array(5).fill("USD") }];
      const truth = VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code }));
      // A saved layout that picks the column, and one that leaves it out.
      caseTests({ title: `"${label}" of USD beside "${amountHeader}", picked`, cols, truth });
      caseTests({ title: `"${label}" of USD beside "${amountHeader}", not picked`, cols, truth, layout: layoutOf(cols, {}, false), guess: false });
    }
  }
});

describe("bank files: an unlisted heading is never a currency label, whatever its values", () => {
  for (const label of ["Code", "Unit", "Notes", "Reference", "Currency Pair", "Currency Note", "Foreign Currency", "Exchange Currency"]) {
    const cols = [dates(5), texts(5), amountCol(), { header: label, role: "currency" as const, values: Array(5).fill("GBP") }];
    const open = VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code: null }));
    caseTests({ title: `"${label}" of GBP, not picked`, cols, truth: open, layout: layoutOf(cols, {}, false) });
    // A confirmed mapping names the column: then it states.
    caseTests({
      title: `"${label}" of GBP, picked by the person`, cols, guess: false,
      truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code: "GBP" })),
    });
  }
});

describe("bank files: a complete qualifier in the amount header states the code, other words state nothing", () => {
  for (const [header, code] of [
    ["Amount (GBP)", "GBP"], ["Amount in GBP", "GBP"], ["Amount [GBP]", "GBP"], ["Amount (£)", "GBP"], ["Betrag [€]", "EUR"],
    ["Betrag (EUR)", "EUR"], ["Amount (CHF)", "CHF"],
    ["Amount for all items", null], ["Total Amount", null], ["Amount ($)", null], ["Amount (¥)", null], ["Amount (incl. VAT)", null],
    ["Amount (top up)", null],
  ] as const) {
    caseTests({
      title: `"${header}" alone`, cols: [dates(5), texts(5), amountCol(header)],
      truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code })),
    });
  }
});

describe("bank files: a cell beats the column above, which beats the header; signs and invalid cells never carry", () => {
  caseTests({
    title: `"Amount (GBP)" with cells blank, USD, blank, blank, CHF`,
    cols: [dates(5), texts(5), amountCol("Amount (GBP)"), { header: "Currency", role: "currency", values: ["", "USD", "", "", "CHF"] }],
    truth: ["GBP", "USD", "USD", "USD", "CHF"].map((code, i) => ({ text: TEXTS[i], amount: VALUES[i], code })),
  });
  caseTests({
    title: "cells GBP, blank, POS, blank, USD, blank, N/A",
    cols: [dates(7), texts(7), amountCol("Amount", [...AMOUNTS, "-4.00", "-6.00"]),
      { header: "Currency", role: "currency", values: ["GBP", "", "POS", "", "USD", "", "N/A"] }],
    truth: ["GBP", "GBP", null, "GBP", "USD", "USD", null].map((code, i) => ({ text: TEXTS[i], amount: [...VALUES, -4, -6][i], code })),
  });
});

describe("bank files: $ and ¥ state nothing, € and £ do", () => {
  caseTests({
    title: "currency cells €, $, blank, ¥, £",
    cols: [dates(5), texts(5), amountCol(), { header: "Currency", role: "currency", values: ["€", "$", "", "¥", "£"] }],
    truth: ["EUR", null, "EUR", null, "GBP"].map((code, i) => ({ text: TEXTS[i], amount: VALUES[i], code })),
  });
  caseTests({
    title: "amounts £-12.50, $-20.00, 100.00 USD, ¥1250, CA$-3.00",
    cols: [dates(5), texts(5), amountCol("Amount", ["£-12.50", "$-20.00", "100.00 USD", "¥1250", "CA$-3.00"])],
    truth: [
      { text: TEXTS[0], amount: -12.5, code: "GBP" },
      { text: TEXTS[1], amount: -20, code: null },
      { text: TEXTS[2], amount: 100, code: "USD" },
      { text: TEXTS[3], amount: 1250, code: null, optional: true },
      { text: TEXTS[4], amount: -3, code: "CAD", must: false, optional: true },
    ],
    // Whether discovery takes this mixed column for an amount is outside the currency map.
    guess: false,
  });
  const euro: Col[] = [dates(3), texts(3), amountCol("Betrag", ["-12,50 €", "-3,00€", "100,00 €"])];
  caseTests({
    title: "German amounts with €", cols: euro, layout: layoutOf(euro, { numberFormat: "de" }),
    truth: [-12.5, -3, 100].map((amount, i) => ({ text: TEXTS[i], amount, code: "EUR" })),
  });
});

describe("bank files: a mixed amount header needs every payment's own code", () => {
  const mixed = "Amount (EUR / £)";
  const cases: [string, Col[], (string | null)[] | "refused"][] = [
    ["own currency cells", [dates(3), texts(3), amountCol(mixed, AMOUNTS.slice(0, 3)), { header: "Currency", role: "currency", values: ["GBP", "EUR", "GBP"] }],
      ["GBP", "EUR", "GBP"]],
    ["own units", [dates(3), texts(3), amountCol(mixed, ["£-12.50", "-20.00 EUR", "£100.00"])], ["GBP", "EUR", "GBP"]],
    ["a blank cell after a coded one", [dates(3), texts(3), amountCol(mixed, AMOUNTS.slice(0, 3)),
      { header: "Currency", role: "currency", values: ["GBP", "", "GBP"] }], "refused"],
    ["no codes at all", [dates(3), texts(3), amountCol(mixed, AMOUNTS.slice(0, 3))], "refused"],
  ];
  for (const [title, cols, codes] of cases) for (const home of HOMES) {
    test(`${mixed} with ${title}: ${codes === "refused" ? "refused" : codes.join(", ")} (${home} home)`, () => {
      const { text } = tableOf(cols);
      const read = () => readBankText(text, [layoutOf(cols)], options(home));
      if (codes === "refused") {
        assert.throws(read, (error: unknown) => (error as { code?: string }).code === "unknown",
          `refusal: ${title} should be refused`);
      } else {
        let file: BankFile | undefined;
        assert.doesNotThrow(() => { file = read(); }, `refusal: ${title} should be read`);
        checkRows(file!, codes.map((code, i) => ({ text: TEXTS[i], amount: VALUES[i], code })), `${title}, ${home} home`);
      }
    });
  }
});

// ── Inert columns and column order ───────────────────────────────────────────────────────────────────────────

const CURRENCIES = ["GBP", "USD", "CHF", "EUR", "GBP"];
const baseCols = (): Col[] => [dates(5), texts(5), amountCol(), { header: "Currency", role: "currency", values: CURRENCIES }];
const baseTruth = CURRENCIES.map((code, i) => ({ text: TEXTS[i], amount: VALUES[i], code }));

describe("bank files: an extra column that no label names changes nothing", () => {
  const extras: Col[] = [
    { header: "Value Date", values: DATES.slice(0, 5) },
    { header: "Total Fees", values: Array(5).fill("0.00") },
    { header: "Summe Punkte", values: ["12", "3", "40", "1", "7"] },
    { header: "Credit Note", values: Array(5).fill("SEK") },
    { header: "Reference", values: Array(5).fill("CHF") },
    { header: "Notes", values: ["USD", "USD", "GBP", "JPY", "EUR"] },
  ];
  const balances = ["987.50", "967.50", "1067.50", "1060.25", "1057.25"];
  const bases: { name: string; cols: () => Col[]; truth: Truth[]; guess: "codes" | "safety" }[] = [
    { name: "Amount and Currency", cols: baseCols, truth: baseTruth, guess: "codes" },
    {
      name: "Debit, Credit and Currency", guess: "safety", truth: baseTruth,
      cols: () => [dates(5), texts(5), { header: "Debit", role: "debit", values: ["12.50", "20.00", "", "7.25", "3.00"] },
        { header: "Credit", role: "credit", values: ["", "", "100.00", "", ""] }, { header: "Currency", role: "currency", values: CURRENCIES }],
    },
    {
      name: "Amount, Currency, Balance and Balance Currency", guess: "codes",
      truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code: "GBP", balance: Number(balances[i]) })),
      cols: () => [dates(5), texts(5), amountCol(), { header: "Currency", role: "currency", values: Array(5).fill("GBP") },
        { header: "Balance", role: "balance", values: balances }, { header: "Balance Currency", values: Array(5).fill("GBP") }],
    },
    {
      name: "Amount, Currency, Fee and Fee Currency", guess: "codes",
      truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount: amount - 0.5, code: "GBP" })),
      cols: () => [dates(5), texts(5), amountCol(), { header: "Currency", role: "currency", values: Array(5).fill("GBP") },
        { header: "Fee", role: "fee", values: Array(5).fill("0.50") }, { header: "Fee Currency", values: Array(5).fill("GBP") }],
    },
  ];
  for (const base of bases) for (const extra of extras) for (const where of ["last", "before the amount"] as const) {
    const cols = base.cols();
    cols.splice(where === "last" ? cols.length : 2, 0, extra);
    // The guess may nominate the extra column for a date, fee or amount as today (discovery, outside the currency map):
    // there only the codes are compared.
    caseTests({ title: `${base.name} with "${extra.header}" ${where}`, cols, truth: base.truth, guess: base.guess });
  }
});

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

describe("bank files: the order of the columns changes nothing", () => {
  for (const order of permutations([0, 1, 2, 3])) {
    const cols = order.map((i) => baseCols()[i]);
    caseTests({ title: `columns ${cols.map((c) => c.header).join(", ")}`, cols, truth: baseTruth });
  }
});

// ── Ownership and ambiguity ──────────────────────────────────────────────────────────────────────────────────

describe("bank files: a general label belongs to the one payment owner", () => {
  const codes = ["GBP", "USD", "CHF", "EUR", "GBP"];
  const debitCredit: Col[] = [dates(5), texts(5),
    { header: "Debit", role: "debit", values: ["12.50", "20.00", "", "7.25", "3.00"] },
    { header: "Credit", role: "credit", values: ["", "", "100.00", "", ""] },
    { header: "Currency", role: "currency", values: codes }];
  // The guess of debit and credit columns is discovery's, outside the currency map: only no wrong code is asserted there.
  caseTests({ title: "Debit, Credit and one Currency", cols: debitCredit, guess: "safety",
    truth: codes.map((code, i) => ({ text: TEXTS[i], amount: VALUES[i], code })) });

  // Debit and credit are one owner: the general label's cell beats both headers; a blank cell leaves each header.
  for (const [cells, codes2] of [[Array(5).fill("USD"), Array(5).fill("USD")], [Array(5).fill(""), ["EUR", "EUR", "GBP", "EUR", "EUR"]]] as const) {
    const cols: Col[] = [dates(5), texts(5), { header: "Debit (EUR)", role: "debit", values: ["12.50", "20.00", "", "7.25", "3.00"] },
      { header: "Credit (GBP)", role: "credit", values: ["", "", "100.00", "", ""] }, { header: "Currency", role: "currency", values: cells }];
    caseTests({ title: `Debit (EUR), Credit (GBP) and Currency cells ${cells[0] || "blank"}`, cols, guess: "safety",
      truth: codes2.map((code, i) => ({ text: TEXTS[i], amount: VALUES[i], code })) });
  }
  const balances = ["987.50", "967.50", "1067.50", "1060.25", "1057.25"];
  caseTests({
    title: "Amount, Balance and one Currency",
    cols: [dates(5), texts(5), amountCol(), { header: "Balance", role: "balance", values: balances },
      { header: "Currency", role: "currency", values: Array(5).fill("GBP") }],
    truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code: "GBP", balance: Number(balances[i]) })),
  });
  caseTests({
    title: "Amount, Fee and one Currency",
    cols: [dates(5), texts(5), amountCol(), { header: "Fee", role: "fee", values: Array(5).fill("0.50") },
      { header: "Currency", role: "currency", values: codes }],
    truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount: amount - 0.5, code: codes[i] })),
    guess: "codes",
  });
  for (const [balanceCode, balance] of [["GBP", true], ["USD", false]] as const) {
    caseTests({
      title: `Amount, Currency GBP, Balance, Balance Currency ${balanceCode}`,
      cols: [dates(5), texts(5), amountCol(), { header: "Currency", role: "currency", values: Array(5).fill("GBP") },
        { header: "Balance", role: "balance", values: balances }, { header: "Balance Currency", values: Array(5).fill(balanceCode) }],
      truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code: "GBP", balance: balance ? Number(balances[i]) : null })),
    });
  }
});

// Columns whose currency label has two eligible owners, or one owner with two labels. `mappings` are the eligible
// [amount column, currency column] pairs; `savedAsks` whether a saved layout of the first amount must ask as well (for
// two labels of one amount; for one label of two amounts the rule leaves a saved layout of one amount open).
const ambiguous: { title: string; cols: Col[]; mappings: [number, number][]; savedAsks: boolean }[] = [
  {
    title: "Source Amount (GBP), Target Amount (EUR) and one Currency",
    cols: [dates(5), texts(5), amountCol("Source Amount (GBP)"), { header: "Target Amount (EUR)", values: ["-11.00", "-17.60", "88.00", "-6.38", "-2.64"] },
      { header: "Currency", role: "currency", values: Array(5).fill("USD") }],
    mappings: [[2, 4], [3, 4]], savedAsks: false,
  },
  ...[["Currency", "Currency Code"], ["Currency", "CCY"], ["Währung", "Payment Currency"]].map(([a, b]) => ({
    title: `"${a}" of GBP and "${b}" of USD beside one amount`,
    cols: [dates(5), texts(5), amountCol(), { header: a, role: "currency" as const, values: Array(5).fill("GBP") },
      { header: b, values: Array(5).fill("USD") }],
    mappings: [[2, 3], [2, 4]] as [number, number][], savedAsks: true,
  })),
  {
    title: "five currency labels beside one amount",
    cols: [dates(5), texts(5), amountCol(), ...[["Currency", "GBP"], ["Currency Code", "USD"], ["CCY", "CHF"], ["Payment Currency", "JPY"],
      ["Transaction Currency", "SEK"]].map(([header, code], i) => ({ header, ...(i === 0 ? { role: "currency" as const } : {}), values: Array(5).fill(code) }))],
    mappings: [[2, 3], [2, 4], [2, 5], [2, 6], [2, 7]], savedAsks: true,
  },
];

describe("bank files: two labels for one owner or one label for two owners ask, on every path", () => {
  for (const { title, cols, mappings, savedAsks } of ambiguous) for (const home of HOMES) {
    const { text } = tableOf(cols);
    const opts = options(home);
    const bare = layoutOf(cols, {}, false);
    test(`${title}: the guess asks (${home} home)`, () => {
      const { guess, file } = guessed(text, opts, title);
      assert.ok(guess ? guessAsks(guess) : fileAsks(file), `should ask: ${title}: the guess reads ${(guess?.preview ?? file.transactions).map(shown).join("; ")}`);
    });
    if (savedAsks) {
      test(`${title}: a saved layout without a pick asks (${home} home)`, () => {
        const file = readBankText(text, [bare], opts);
        assert.ok(fileAsks(file), `should ask: ${title}: reads ${file.transactions.map(shown).join("; ")}`);
      });
    }
    test(`${title}: every eligible mapping is offered (${home} home)`, () => {
      const offered = readingsOfUnknownFile(strToU8(text), [], opts).map((r) => `${r.layout.columns.amount}/${r.layout.columns.currency}`);
      for (const [amount, currency] of mappings) {
        assert.ok(offered.includes(`${amount}/${currency}`), `offer: ${title}: amount ${amount} with currency ${currency} is not offered, only ${offered.join(", ")}`);
      }
    });
    for (const [amount, currency] of mappings) {
      test(`${title}: picking amount ${amount} with currency ${currency} states its codes (${home} home)`, () => {
        const layout = { ...bare, columns: { ...bare.columns, amount, currency } };
        const code = cols[currency].values[0];
        const truth = cols[amount].values.map((value, i) => ({ text: TEXTS[i], amount: Number(value), code }));
        checkRows(readBankText(text, [layout], opts), truth, `${title}, amount ${amount} with currency ${currency}`);
      });
    }
  }
  // Two labels that agree: whatever is asked, no payment is stated with another code.
  caseTests({
    title: `"Currency" and "Currency Code" both GBP`, guess: "safety",
    cols: [dates(5), texts(5), amountCol(), { header: "Currency", role: "currency", values: Array(5).fill("GBP") },
      { header: "Currency Code", values: Array(5).fill("GBP") }],
    truth: VALUES.map((amount, i) => ({ text: TEXTS[i], amount, code: "GBP", must: false })),
  });
});

describe("bank files: a scoped fee label belongs to the fee; a fee in another currency is refused", () => {
  for (const [feeCode, read] of [["GBP", true], ["USD", false]] as const) for (const home of HOMES) {
    const cols: Col[] = [dates(5), texts(5), amountCol(), { header: "Currency", role: "currency", values: Array(5).fill("GBP") },
      { header: "Fee", role: "fee", values: Array(5).fill("0.50") }, { header: "Fee Currency", values: Array(5).fill(feeCode) }];
    const { text } = tableOf(cols);
    test(`a GBP payment with a ${feeCode} fee is ${read ? "read with the fee once" : "refused, naming the fee"} (${home} home)`, () => {
      const go = () => readBankText(text, [layoutOf(cols)], options(home));
      if (read) {
        checkRows(go(), VALUES.map((amount, i) => ({ text: TEXTS[i], amount: amount - 0.5, code: "GBP" })), `${feeCode} fee`);
      } else {
        assert.throws(go, (error: unknown) => (error as { code?: string }).code === "unknown"
          && (error as { details?: { reason?: string } }).details?.reason === "componentCurrency", "refusal: a USD fee on a GBP payment");
      }
    });
  }
});

// ── Digits follow the final code ─────────────────────────────────────────────────────────────────────────────

// Two payments per code with a fee and a running balance; the amounts are after the fee.
const DIGITS = {
  JPY: { cells: ["-1200", "-1,200"], fee: "10", amounts: [-1210, -1210], balances: ["48790", "47580"] },
  KWD: { cells: ["-1.234", "-1,234.500"], fee: "0.125", amounts: [-1.359, -1234.625], balances: ["1998.641", "764.016"] },
  EUR: { cells: ["-12.50", "-1,234.50"], fee: "0.50", amounts: [-13, -1235], balances: ["1987.00", "752.00"] },
} as const;
type DigitCode = keyof typeof DIGITS;

type Source = { name: string; build: (code: DigitCode) => { amountHeader?: string; cells?: string[]; currency?: string[]; extra?: ReaderOptions;
  layout?: Partial<CsvLayout>; evidence: ("stated" | "proposed")[] }; homes?: (code: DigitCode) => string[] };
const SOURCES: Source[] = [
  { name: "its own currency cell", build: (code) => ({ currency: [code, code], evidence: ["stated", "stated"] }) },
  { name: "a code before the amount", build: (code) => ({ cells: DIGITS[code].cells.map((c) => `${code} ${c}`), evidence: ["stated", "stated"] }) },
  { name: "a code after the amount", build: (code) => ({ cells: DIGITS[code].cells.map((c) => `${c} ${code}`), evidence: ["stated", "stated"] }) },
  { name: "the column above", build: (code) => ({ currency: [code, ""], evidence: ["stated", "stated"] }) },
  { name: "the amount header", build: (code) => ({ amountHeader: `Amount (${code})`, evidence: ["stated", "stated"] }) },
  { name: "the file's own code", build: (code) => ({ currency: [code, "N/A"], evidence: ["stated", "proposed"] }) },
  { name: "the person's choice", build: (code) => ({ extra: { assumedCurrency: code }, evidence: ["proposed", "proposed"] }) },
  { name: "the saved layout's suggestion", build: (code) => ({ layout: { currency: code }, evidence: ["proposed", "proposed"] }) },
  { name: "the home currency", build: () => ({ evidence: ["proposed", "proposed"] }), homes: (code) => code === "KWD" ? [] : [code] },
];

describe("bank files: amounts, fees and balances take the final code's digits, however it was learned", () => {
  for (const code of Object.keys(DIGITS) as DigitCode[]) for (const source of SOURCES) {
    const digits = DIGITS[code];
    const built = source.build(code);
    const cols: Col[] = [dates(2), texts(2), amountCol(built.amountHeader ?? "Amount", built.cells ?? digits.cells),
      { header: "Fee", role: "fee", values: [digits.fee, digits.fee] }, { header: "Balance", role: "balance", values: digits.balances },
      ...(built.currency ? [{ header: "Currency", role: "currency" as const, values: built.currency }] : [])];
    const { text } = tableOf(cols);
    const layout = layoutOf(cols, built.layout ?? {});
    for (const home of source.homes?.(code) ?? HOMES) {
      test(`${code} from ${source.name}: ${digits.amounts.join(" and ")} (${home} home)`, () => {
        const opts = options(home, built.extra);
        const truth = digits.amounts.map((amount, i) => ({
          text: TEXTS[i], amount, balance: Number(digits.balances[i]),
          code: built.evidence[i] === "stated" ? code : null, proposed: built.evidence[i] === "proposed" ? code : undefined,
        }));
        checkRows(readBankText(text, [layout], opts), truth, `${code} from ${source.name}, saved layout`);
        checkRows(readCsv(text, layout, opts), truth, `${code} from ${source.name}, direct reader`);
      });
    }
  }
  // Without a layout: the guess reads the same digits (no fee or balance columns, so discovery has one amount).
  for (const code of Object.keys(DIGITS) as DigitCode[]) for (const source of SOURCES.slice(0, 5)) for (const home of HOMES) {
    const built = source.build(code);
    const cells = built.cells ?? DIGITS[code].cells;
    const cols: Col[] = [dates(2), texts(2), amountCol(built.amountHeader ?? "Amount", cells),
      ...(built.currency ? [{ header: "Currency", role: "currency" as const, values: built.currency }] : [])];
    test(`${code} from ${source.name}, guessed: ${cells.join(" and ")} (${home} home)`, () => {
      const amounts = DIGITS[code].cells.map((c) => Number(c.replace(/,/g, "")));
      const { file } = guessed(tableOf(cols).text, options(home), `${code} guessed`);
      checkRows(file, amounts.map((amount, i) => ({ text: TEXTS[i], amount, code })), `${code} from ${source.name}, guessed`);
    });
  }
});

describe("bank files: proposed payments take the digits of a code voted outside the preview", () => {
  const cells = ["-1.234", "-2.500", "-0.125", "-10.000", "-3.750", "-1.000", "-2.000"];
  const cols: Col[] = [dates(7), texts(7), amountCol("Amount", cells),
    { header: "Currency", role: "currency", values: [...Array(6).fill("N/A"), "KWD"] }];
  for (const home of HOMES) {
    test(`six open payments and a seventh stated KWD read ${cells.join(", ")} (${home} home)`, () => {
      const truth = cells.map((cell, i) => ({ text: TEXTS[i], amount: Number(cell), code: i === 6 ? "KWD" : null, proposed: "KWD" }));
      checkRows(readBankText(tableOf(cols).text, [layoutOf(cols)], options(home)), truth, "KWD voted by the seventh payment");
    });
  }
});

describe("bank files: a single grouping comma is grouping only for whole-unit codes", () => {
  for (const home of HOMES) {
    for (const [format, amounts] of [["de", [-1.234, -2.5]], ["en", [-1234, -2500]]] as const) {
      test(`"-1,234",KWD and "-2,500",KWD under a ${format} layout read ${amounts.join(" and ")} (${home} home)`, () => {
        const cols: Col[] = [dates(2), texts(2), amountCol("Amount", ["-1,234", "-2,500"]), { header: "Currency", role: "currency", values: ["KWD", "KWD"] }];
        const file = readCsv(tableOf(cols).text, layoutOf(cols, { numberFormat: format }), options(home));
        checkRows(file, amounts.map((amount, i) => ({ text: TEXTS[i], amount, code: "KWD" })), `KWD ${format}`);
      });
    }
    for (const [code, amounts] of [["KWD", [-1.234, -2.5]], ["JPY", [-1234, -2500]]] as const) {
      test(`"-1,234",${code} and "-2,500",${code} without a layout read ${amounts.join(" and ")} (${home} home)`, () => {
        const cols: Col[] = [dates(2), texts(2), amountCol("Amount", ["-1,234", "-2,500"]), { header: "Currency", role: "currency", values: [code, code] }];
        const { file } = guessed(tableOf(cols).text, options(home), `${code} single comma`);
        checkRows(file, amounts.map((amount, i) => ({ text: TEXTS[i], amount, code })), `${code} single comma, guessed`);
      });
    }
  }
});

// ── Saved layouts, profiles ──────────────────────────────────────────────────────────────────────────────────

describe("bank files: a saved layout's code, header and profile name are suggestions, never evidence", () => {
  const plain: Col[] = [dates(3), texts(3), amountCol("Amount", AMOUNTS.slice(0, 3))];
  const { text } = tableOf(plain);
  const open = (proposed?: string) => VALUES.slice(0, 3).map((amount, i) => ({ text: TEXTS[i], amount, code: null, proposed }));
  for (const home of HOMES) {
    for (const code of ["CHF", "GBP"]) {
      test(`a saved layout's ${code} is every open payment's proposal, from the layout (${home} home)`, () => {
        const file = readBankText(text, [layoutOf(plain, { currency: code })], options(home));
        checkRows(file, open(code), `saved ${code}`);
        assert.equal(file.currencyCheck?.proposedFrom, "layout", `proposal: saved ${code} is proposed from ${file.currencyCheck?.proposedFrom}`);
      });
    }
    test(`a saved header "Amount (£)" states nothing for a file headed "Amount" (${home} home)`, () => {
      const layout = { ...layoutOf(plain), header: ["Date", "Description", "Amount (£)"] };
      checkRows(readCsv(text, layout, options(home)), open(home), "saved header");
    });
    test(`a saved profile name states nothing (${home} home)`, () => {
      checkRows(readBankText(text, [layoutOf(plain, { profile: "dkb" })], options(home)), open(home), "saved profile");
    });
  }
});

const bankFixture = async (name: string) => new Uint8Array(await readFile(new URL(`fixtures/banks/${name}`, import.meta.url)));

describe("bank files: a recognised bank's file states its payments' codes", () => {
  for (const home of HOMES) {
    for (const name of ["dkb.csv", "n26.csv", "revolut.csv", "ing.csv"]) {
      test(`${name} states EUR for every payment (${home} home)`, async () => {
        const file = readBankFile(await bankFixture(name), [], options(home));
        assert.ok(file.transactions.length > 0, `missing: ${name} reads no payments`);
        for (const t of file.transactions) {
          assert.equal(t.currencyEvidence, "stated", `should state: ${name}: ${t.description} reads ${shown(t)}`);
          assert.equal(t.currency, "EUR", `stated wrong: ${name}: ${t.description} reads ${shown(t)}`);
        }
      });
    }
    test(`revolut.csv with GBP currency cells states GBP for every payment (${home} home)`, async () => {
      const text = new TextDecoder().decode(await bankFixture("revolut.csv")).replace(/,EUR,/g, ",GBP,");
      const file = readBankText(text, [], options(home));
      assert.ok(file.transactions.length > 0, "missing: no payments");
      for (const t of file.transactions) assert.deepEqual([t.currency, t.currencyEvidence], ["GBP", "stated"], `stated wrong: ${t.description} reads ${shown(t)}`);
    });
  }
});

// ── One booking across ZIP members and re-imports ────────────────────────────────────────────────────────────

describe("bank files: one booking stays one across ZIP members and re-imports", () => {
  // Both members name the same (invented) account, so the archive is one account.
  const header = ["Date", "Description", "Amount", "Currency", "Account IBAN"];
  const iban = "DE02990000000012345678";
  const member = (rows: string[][]) => [header, ...rows.map((r) => [...r, iban])].map((r) => r.join(",")).join("\n") + "\n";
  const shared = ["2026-03-02", "Quarzstadt Laden 1", "-12.50"];
  const a = member([[...shared, "GBP"], ["2026-03-03", "Quarzstadt Laden 2", "-20.00", "GBP"]]);
  const b = member([[...shared, ""], ["2026-03-04", "Quarzstadt Laden 3", "-7.00", "GBP"]]);
  const layout: CsvLayout = { version: 1, separator: ",", header, dateFormat: "YYYY-MM-DD", numberFormat: "en",
    columns: { date: 0, text: [1], amount: 2, currency: 3, accountIban: 4 } };
  for (const home of HOMES) {
    test(`a booking with a GBP cell in one member and a blank one in the other is one stated GBP booking, in either order (${home} home)`, () => {
      const files = [zipOf({ "a.csv": a, "b.csv": b }), zipOf({ "b.csv": b, "a.csv": a })].map((zip) => readBankFile(zip, [layout], options(home)));
      assert.equal(JSON.stringify(files[0]), JSON.stringify(files[1]), "zip: the member order changes the result");
      const ones = files[0].transactions.filter((t) => t.description === "Quarzstadt Laden 1");
      assert.equal(ones.length, 1, `zip: the shared booking is read ${ones.length} times`);
      assert.deepEqual([ones[0].currency, ones[0].currencyEvidence, ones[0].amount], ["GBP", "stated", "-12.50"], `zip: reads ${shown(ones[0])}`);
      assert.equal(files[0].transactions.length, 3, "zip: three bookings in all");
    });
    test(`a booking in a German and an English member is one booking, in either order (${home} home)`, () => {
      const deHeader = ["Datum", "Beschreibung", "Betrag", "Währung", "Konto IBAN"];
      const de = [deHeader.join(";"), `2026-03-02;Quarzstadt Laden 1;-1.234,50;GBP;${iban}`, `2026-03-05;Quarzstadt Laden 4;-3,00;GBP;${iban}`].join("\n") + "\n";
      const en = [header.join(","), `2026-03-02,Quarzstadt Laden 1,"-1,234.50",GBP,${iban}`, `2026-03-06,Quarzstadt Laden 5,-4.00,GBP,${iban}`].join("\n") + "\n";
      const deLayout: CsvLayout = { ...layout, separator: ";", header: deHeader, numberFormat: "de" };
      const files = [zipOf({ "de.csv": de, "en.csv": en }), zipOf({ "en.csv": en, "de.csv": de })]
        .map((zip) => readBankFile(zip, [deLayout, layout], options(home)));
      assert.equal(JSON.stringify(files[0]), JSON.stringify(files[1]), "zip: the member order changes the result");
      const ones = files[0].transactions.filter((t) => t.description === "Quarzstadt Laden 1");
      assert.equal(ones.length, 1, `zip: the shared booking is read ${ones.length} times`);
      assert.deepEqual([ones[0].currency, ones[0].currencyEvidence, ones[0].amount], ["GBP", "stated", "-1234.50"], `zip: reads ${shown(ones[0])}`);
    });
    test(`a booking read with a GBP cell and with a blank cell keeps one id (${home} home)`, () => {
      const [withCell] = readBankText(a, [layout], options(home)).transactions;
      const [blank] = readBankText(b, [layout], options(home)).transactions;
      assert.equal(withCell.externalId, blank.externalId, "id: the currency cell changes the booking's id");
    });
    test(`a booking read under a German and an English layout keeps one id and amount (${home} home)`, () => {
      const de = "Datum;Beschreibung;Betrag;Währung\n2026-03-02;Quarzstadt Laden 1;-1.234,50;GBP\n";
      const en = `Date,Description,Amount,Currency,Account IBAN\n2026-03-02,Quarzstadt Laden 1,"-1,234.50",GBP,${iban}\n`;
      const deLayout: CsvLayout = { version: 1, separator: ";", header: ["Datum", "Beschreibung", "Betrag", "Währung"], dateFormat: "YYYY-MM-DD",
        numberFormat: "de", columns: { date: 0, text: [1], amount: 2, currency: 3 } };
      const [g] = readBankText(de, [deLayout], options(home)).transactions;
      const [e] = readBankText(en, [layout], options(home)).transactions;
      assert.deepEqual([g.externalId, g.amount, g.currency], [e.externalId, e.amount, e.currency], "id: the layout's number format changes the booking");
    });
    const idFiles: [string, string, CsvLayout][] = [
      ["a plain file", a, layout],
      ["a GBP-qualified file with a fee", "Date,Description,Amount (GBP),Fee\n2026-03-02,Quarzstadt Laden 1,-100.00,2.00\n",
        { ...layout, header: ["Date", "Description", "Amount (GBP)", "Fee"], columns: { date: 0, text: [1], amount: 2, fees: [3] } }],
    ];
    for (const [title, text, cols] of idFiles) {
      test(`${title} keeps the booking ids it has without options (${home} home)`, () => {
        const plain = readBankText(text, [cols]).transactions.map((t) => t.externalId);
        const read = readBankText(text, [cols], options(home)).transactions.map((t) => t.externalId);
        assert.deepEqual(read, plain, "id: options change the booking ids");
      });
    }
  }
});
