// "Debit Amount" and "Credit Amount" as money out and money in. The files are in testing/debit-credit-files.ts, and
// fixtures/debit-credit.json holds what the ordinary guess makes of each. It is recorded with commit 734d572, which has no
// rule for such a pair: put testing/debit-credit-files.ts into a checkout of that commit and run there
//   npx tsx -e 'import("./src/engine/testing/debit-credit-files.ts").then((m) => console.log(m.recording()))'
// Never record it with the code under test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as engine from "./index.js";
import type { CsvLayout } from "./index.js";
import { BankFileError } from "./readers/errors.js";
import {
  LEFT_TO_THE_ORDINARY_GUESS, ONE_AMOUNT, READ_AS_PAIR, recordOf, SAVED_FILE, optionsOf, type PairFile, type PairRecord,
} from "./testing/debit-credit-files.js";

type Recorded = Record<string, { withoutOptions: PairRecord; withOptions?: PairRecord }>;
const recorded: Recorded = JSON.parse(readFileSync(new URL("./fixtures/debit-credit.json", import.meta.url), "utf8"));
const plain = (record: PairRecord): unknown => JSON.parse(JSON.stringify(record));
const bytes = (text: string) => new TextEncoder().encode(text);
const money = ({ amount, debit, credit }: CsvLayout["columns"]) => JSON.parse(JSON.stringify({ amount, debit, credit }));
const readingsOf = (file: PairFile) => engine.readingsOfUnknownFile(bytes(file.text), [], optionsOf(file));

function firstConfirmed(file: PairFile) {
  const [first] = readingsOf(file);
  const confirmed = engine.readBankFile(bytes(file.text), [JSON.parse(JSON.stringify(first.layout))], optionsOf(file));
  assert.equal(confirmed.needsLayout, undefined, "a confirmed layout is read with no new question");
  return { first, confirmed: confirmed.transactions };
}

for (const file of READ_AS_PAIR) {
  const { title, columns, amounts, balances, currencies, sameAsOrdinary } = file;
  test(`read as money out and money in: ${title}`, () => {
    const guess = engine.guessCsvLayout(file.text, optionsOf(file));
    const { first, confirmed } = firstConfirmed(file);
    assert.equal(first.reason, null, "the guess itself is offered first");
    for (const layout of [guess.layout!, first.layout]) {
      assert.deepEqual({ ...money(layout.columns), balance: layout.columns.balance }, { balance: undefined, ...columns });
    }
    assert.ok(!guess.unsure.includes("amount") && !guess.unsure.includes("sign"));
    assert.deepEqual(confirmed.map((t) => t.amount), amounts);
    if (balances) assert.deepEqual(confirmed.map((t) => t.balance), balances);
    if (currencies) assert.deepEqual(confirmed.map((t) => t.currency), currencies);
    if (sameAsOrdinary) {
      const before = recorded[title].withOptions as Extract<PairRecord, { payments: string[] }>;
      const kept = ([, amount, currency, , , , id]: string[]) => [amount, currency, id];
      assert.deepEqual((recordOf(file, optionsOf(file)) as typeof before).payments.map((p) => kept(p.split("|"))),
        before.payments.map((p) => kept(p.split("|"))), "amounts and ids of the ordinary first reading");
    }
  });
}

for (const file of LEFT_TO_THE_ORDINARY_GUESS) test(`left to the ordinary guess: ${file.title}`, () => {
  assert.deepEqual(plain(recordOf(file, optionsOf(file))), recorded[file.title].withOptions);
});

for (const file of [...READ_AS_PAIR, ...LEFT_TO_THE_ORDINARY_GUESS]) test(`without reader options the ordinary guess stays: ${file.title}`, () => {
  assert.deepEqual(plain(recordOf(file)), recorded[file.title].withoutOptions);
});

const named = (title: string) => [...READ_AS_PAIR, ...LEFT_TO_THE_ORDINARY_GUESS].find((file) => file.title === title)!;

test("the two sides swapped are offered after a pair, unless a balance proves the direction", () => {
  for (const [title, swapped] of [["no balance", ["12.00", "-100.00", "3.50"]], ["marks that agree", ["12.00", "-100.00", "3.50"]],
    ["whole yen", ["1200.00", "-15000.00", "350.00"]], ["a filtered list whose balance fits neither way", ["12.00", "-100.00", "3.50"]],
    ["whole balances that rise with each debit under an unknown label", ["12.00", "3.50", "20.00"]],
    ["equal amounts whose balance fits both ways", ["12.00", "12.00", "12.00"]],
    ["one balance column beside payments in two currencies", ["20.00", "-5.00", "10.00"]]] as const) {
    const [first, second] = readingsOf(named(title));
    assert.deepEqual(money(second.layout.columns), { debit: first.layout.columns.credit, credit: first.layout.columns.debit }, title);
    assert.deepEqual([second.reason, second.preview.map((t) => t.amount)], ["debitCredit", swapped], title);
  }
  for (const title of ["German, Umsatz Soll and Umsatz Haben, only money out", "whole balances that move with amounts in cents",
    "whole yen with commas in the balance", "Debit,Credit"]) {
    assert.ok(readingsOf(named(title)).every(({ reason }) => reason !== "debitCredit"), title);
  }
});

test("a pair the reader refuses is guessed again without the rule", () => {
  // The payment of another account is money in, which the ordinary guess leaves out.
  const text = "Date,Description,Account Name,Debit Amount,Credit Amount\n"
    + "2026-02-03,Fiktiv Markt,Giro,12.00,\n2026-02-04,Fiktiv Werke,Spar,,100.00\n2026-02-05,Fiktiv Cafe,Giro,3.50,\n";
  const options = { defaultCurrency: "EUR" };
  const { layout } = engine.guessCsvLayout(text, options);
  assert.deepEqual(money(layout!.columns), { amount: 3 });
  const columns = { ...layout!.columns, amount: undefined, debit: 3, credit: 4 };
  assert.throws(() => engine.readBankText(text, [JSON.parse(JSON.stringify({ ...layout, columns }))], options), BankFileError);
});

// --- files imported before with a layout of their own ---
test("a layout saved from a file with only money out, all with a minus, reads a later refund as money in", () => {
  const file = named("only money out, all with a minus"), { first, confirmed } = firstConfirmed(file);
  assert.deepEqual(confirmed.map((t) => t.amount), ["-12.00", "-3.50"]);
  const next = "Date,Description,Debit Amount,Credit Amount\n"
    + "2026-03-03,Fiktiv Markt,-18.00,\n2026-03-04,Fiktiv Laden,12.00,\n2026-03-05,Fiktiv Cafe,-4.00,\n";
  const read = engine.readBankFile(bytes(next), [JSON.parse(JSON.stringify(first.layout))], optionsOf(file));
  assert.equal(read.needsLayout, undefined);
  assert.deepEqual(read.transactions.map((t) => t.amount), ["-18.00", "12.00", "-4.00"]);
});

for (const [mode, options] of [["without options", undefined], ["with options", { defaultCurrency: "EUR" }]] as const) {
  const read = (layout?: CsvLayout) => {
    const known = layout ?? engine.readingsOfUnknownFile(bytes(SAVED_FILE), [], options)[0].layout;
    return engine.readBankFile(bytes(SAVED_FILE), [known], options).transactions;
  };
  test(`a second import after the saved layout is gone, ${mode}: spending read as income gets another id, corrected spending keeps its id`, () => {
    const pair = read(), asIncome = read(ONE_AMOUNT), corrected = read({ ...ONE_AMOUNT, invertSign: true });
    assert.deepEqual(pair.map((t) => t.amount), ["-12.00", "100.00", "-3.50"]);
    const ids = pair.map((t) => t.externalId);
    assert.deepEqual(asIncome.filter((t) => ids.includes(t.externalId)), [], "+12.00 and -12.00 are two payments");
    assert.deepEqual(corrected.map((t) => t.amount), ["-12.00", "-3.50"]);
    assert.deepEqual(corrected.map((t) => t.externalId), [ids[0], ids[2]]);
  });
}

test("a bank's file with currencies in its Debit and Credit labels keeps the ids of the guess", () => {
  const { text } = named("a known bank with currencies in its Debit and Credit labels");
  const guessed = engine.readBankText(text, [engine.guessCsvLayout(text).layout!]);
  const known = engine.readBankText(text, [], { defaultCurrency: "EUR" });
  assert.equal(known.bank?.id, "deutsche-bank-old-en");
  assert.deepEqual(known.transactions.map((t) => t.amount), ["-54.00", "1800.00"]);
  assert.deepEqual(known.transactions.map((t) => t.externalId), guessed.transactions.map((t) => t.externalId));
});
