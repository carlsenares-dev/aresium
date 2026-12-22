import assert from "node:assert/strict";
import { test } from "node:test";
import * as engine from "./index.js";
import type { CsvLayout, ReaderOptions } from "./index.js";
import { BankFileError } from "./readers/errors.js";
import { analyseCsvTable } from "./readers/guess.js";
import { checkTable } from "./readers/table.js";

// Invented shops and amounts. Every file is read both ways: without reader options and with them.
const MODES: [string, ReaderOptions | undefined][] = [["without options", undefined], ["with options", { defaultCurrency: "EUR" }]];
const csv = (...lines: string[]) => lines.join("\n") + "\n";
const utf8 = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));
const saved = (layout: CsvLayout): CsvLayout => ({ ...JSON.parse(JSON.stringify(layout)), name: "Fiktivbank" });

// What a person gets: the first reading offered, and the file read again once it is confirmed.
function offered(text: string, options?: ReaderOptions) {
  const file = engine.readBankFile(utf8(text), [], options);
  assert.ok(file.needsLayout, "an unknown file asks first");
  const [first] = engine.readingsOfUnknownFile(utf8(text), [], options);
  const confirmed = engine.readBankFile(utf8(text), [saved(first.layout)], options);
  assert.equal(confirmed.needsLayout, undefined, "a confirmed layout is read with no new question");
  assert.deepEqual(first.preview.map((t) => t.amount), confirmed.transactions.slice(0, 5).map((t) => t.amount));
  return { guess: file.needsLayout, first, confirmed };
}
const amounts = (file: { transactions: { amount: string }[] }) => file.transactions.map((t) => t.amount);
const ids = (file: { transactions: { externalId: string }[] }) => file.transactions.map((t) => t.externalId);
const roles = ({ amount, debit, credit, sign }: CsvLayout["columns"]) => JSON.parse(JSON.stringify({ amount, debit, credit, sign }));

const SHOP = "2026-02-03,Fiktiv Markt", PAY = "2026-02-04,Fiktiv Werke", CAFE = "2026-02-05,Fiktiv Cafe";
const rows = (...cells: string[]) => [SHOP, PAY, CAFE].map((row, i) => `${row},${cells[i]}`);
const table = (header: string, ...cells: string[]) => csv(`Date,Description,${header}`, ...rows(...cells).slice(0, cells.length));
const USUAL = ["12.00,", ",100.00", "3.50,"];
const READ = ["-12.00", "100.00", "-3.50"];

const PAIRS: [title: string, text: string, columns: { debit: number; credit: number }, read: string[]][] = [
  ...["Debit Amount,Credit Amount", "Amount Debit,Amount Credit", "Umsatz Soll,Umsatz Haben", "Soll Betrag,Haben Betrag", "Betrag Soll,Betrag Haben",
    "Withdrawal Amount,Deposit Amount", "Debit Amount (EUR),Credit Amount (EUR)", "Debit,Credit Amount"].map(
    (header): [string, string, { debit: number; credit: number }, string[]] => [header, table(header, ...USUAL), { debit: 2, credit: 3 }, READ]),
  ["money in first", table("Credit Amount,Debit Amount", ",12.00", "100.00,", ",3.50"), { debit: 3, credit: 2 }, READ],
  ["a currency column", table("Debit Amount,Credit Amount,Currency", "12.00,,EUR", ",100.00,EUR", "3.50,,EUR"), { debit: 2, credit: 3 }, READ],
  ["a balance", table("Debit Amount,Credit Amount,Balance", "12.00,,88.00", ",100.00,188.00", "3.50,,184.50"), { debit: 2, credit: 3 }, READ],
  ["zero in the other column", table("Debit Amount,Credit Amount", "12.00,0.00", "0.00,100.00", "3.50,0.00"), { debit: 2, credit: 3 }, READ],
  ["only money out", table("Debit Amount,Credit Amount", "12.00,", "7.00,", "3.50,"), { debit: 2, credit: 3 }, ["-12.00", "-7.00", "-3.50"]],
  ["only money in", table("Debit Amount,Credit Amount", ",12.00", ",7.00"), { debit: 2, credit: 3 }, ["12.00", "7.00"]],
  ["whole numbers", table("Debit Amount,Credit Amount", "12,", ",1200", "3,"), { debit: 2, credit: 3 }, ["-12.00", "1200.00", "-3.00"]],
  ["whole numbers, only money out", table("Debit Amount,Credit Amount", "12,", "3,"), { debit: 2, credit: 3 }, ["-12.00", "-3.00"]],
  ["money out written with a minus", table("Debit Amount,Credit Amount", "-12.00,", ",100.00", "-3.50,"), { debit: 2, credit: 3 }, READ],
  ["marks that agree", table("Debit Amount,Credit Amount,Type", "12.00,,D", ",100.00,C", "3.50,,D"), { debit: 2, credit: 3 }, READ],
  ["a creditor id and a card number", table("Debit Amount,Credit Amount,Creditor ID,Credit Card No", "12.00,,4711,1234", ",100.00,,1234", "3.50,,4712,1234"), { debit: 2, credit: 3 }, READ],
  ["an amount column that is always empty", table("Amount,Debit Amount,Credit Amount", ",12.00,", ",,100.00", ",3.50,"), { debit: 3, credit: 4 }, READ],
  ["one currency column for each side", table("Debit Amount,Debit Currency,Credit Amount,Credit Currency", "12.00,EUR,,", ",,100.00,EUR", "3.50,EUR,,"), { debit: 2, credit: 4 }, READ],
  ["a pending row with both filled", csv("Date,Description,Debit Amount,Credit Amount,Status", `${SHOP},12.00,,booked`, `${PAY},,100.00,booked`, `${CAFE},3.50,3.50,pending`),
    { debit: 2, credit: 3 }, ["-12.00", "100.00"]],
];

for (const [mode, options] of MODES) {
  for (const [title, text, columns, read] of PAIRS) test(`money out and money in by their labels, ${mode}: ${title}`, () => {
    const { guess, first, confirmed } = offered(text, options);
    assert.deepEqual(roles(guess.layout!.columns), columns);
    assert.ok(!guess.unsure.includes("amount") && !guess.unsure.includes("sign"));
    assert.equal(first.reason, null, "the guess itself is offered first");
    assert.deepEqual(roles(first.layout.columns), columns);
    assert.deepEqual(amounts(confirmed), read);
    for (const side of ["debit", "credit"] as const) assert.match(guess.columns[columns[side]].kind, /^(amount|empty)$/);
  });
}

test("a pair of whole amounts in a currency without decimals reads a comma as grouping", () => {
  const text = table("Debit Amount,Credit Amount,Currency", '"1,200",,JPY', ',"15,000",JPY', "350,,JPY");
  const { first, confirmed } = offered(text, { defaultCurrency: "EUR" });
  assert.deepEqual(roles(first.layout.columns), { debit: 2, credit: 3 });
  assert.deepEqual(amounts(confirmed), ["-1200.00", "15000.00", "-350.00"]);
});

// Files that are no clear pair are guessed as they are without the rule for a pair, whether that guess is right or not:
// its money columns, null where it finds no amount, or a refused file.
const UNCHANGED: [title: string, text: string, columns: Record<string, number> | null | "refused"][] = [
  ["Debit,Credit", table("Debit,Credit", ...USUAL), { debit: 2, credit: 3 }],
  ["an amount column first", table("Amount,Debit Amount,Credit Amount", "-12.00,12.00,", "100.00,,100.00", "-3.50,3.50,"), { amount: 2 }],
  ["Betrag first", table("Betrag,Betrag Soll,Betrag Haben", "-12.00,12.00,", "100.00,,100.00", "-3.50,3.50,"), { amount: 2 }],
  ["Umsatz first", table("Umsatz,Umsatz Soll,Umsatz Haben", "-12.00,12.00,", "100.00,,100.00", "-3.50,3.50,"), { amount: 2 }],
  ["an amount column last", table("Debit Amount,Credit Amount,Amount", "12.00,,-12.00", ",100.00,100.00", "3.50,,-3.50"), { amount: 2 }],
  ["whole numbers in two currencies", table("Debit Amount,Credit Amount,Original Debit,Original Credit", "12,,13,", ",100,,110", "3,,4,"), null],
  ["a net amount first", table("Net Amount,Debit Amount,Credit Amount", "-12.10,12.00,", "99.00,,100.00", "-3.60,3.50,"), { amount: 2 }],
  ["an original amount first", table("Original Amount,Debit Amount,Credit Amount", "-13.10,12.00,", "110.00,,100.00", "-3.80,3.50,"), { amount: 2 }],
  ["whole numbers beside a fee with cents", table("Debit Amount,Credit Amount,Fee", "12,,0.40", ",100,0.10", "3,,0.20"), { amount: 4 }],
  ["a label that names both", table("Debit/Credit,Credit Amount", "12.00,", ",100.00", ",3.50"), { amount: 3 }],
  ["Soll/Haben beside Umsatz Haben", table("Soll/Haben,Umsatz Haben", "12.00,", ",100.00", ",3.50"), { amount: 3 }],
  ["a label that names both, with most rows in it", table("Debit/Credit,Credit Amount", ...USUAL), "refused"],
  ["booked and original currency", table("Debit Amount,Credit Amount,Original Debit Amount,Original Credit Amount", "12.00,,13.00,", ",100.00,,110.00", "3.50,,3.80,"), { amount: 2 }],
  ["two currencies of the same labels", table("Debit Amount (EUR),Credit Amount (EUR),Debit Amount (USD),Credit Amount (USD)", "12.00,,13.00,", ",100.00,,110.00", "3.50,,3.80,"), { amount: 2 }],
  ["before and after tax", table("Betrag Soll,Betrag Haben,Betrag Soll netto,Betrag Haben netto", "11.90,,10.00,", ",119.00,,100.00", "3.57,,3.00,"), { amount: 2 }],
  ["a transfer list with both filled", table("Debit Amount,Credit Amount", "100.00,90.00", "50.00,45.00"), { amount: 2 }],
  ["one row with both filled", table("Debit Amount,Credit Amount", "12.00,", ",100.00", "3.50,1.00"), { amount: 2 }],
  ["no credit column", table("Debit Amount", "12.00", "100.00", "3.50"), { amount: 2 }],
  ["nothing but zeros", table("Debit Amount,Credit Amount", "0.00,0.00", "0.00,", ",0.00"), "refused"],
  ["a cell that is no amount", table("Debit Amount,Credit Amount", "12.00,see note", ",100.00", "3.50,"), { amount: 2 }],
  ["money in with a minus", table("Debit Amount,Credit Amount", "12.00,", ",-100.00", "3.50,"), { amount: 2 }],
  ["money out with and without a minus", table("Debit Amount,Credit Amount", "12.00,", ",100.00", "-3.50,"), { amount: 2 }],
  ["marks that say the opposite", table("Debit Amount,Credit Amount,D/C", "12.00,,C", ",100.00,D", "3.50,,C"), { amount: 2, sign: 4 }],
  ["a balance that moves the other way", table("Debit Amount,Credit Amount,Balance", "12.00,,112.00", ",100.00,12.00", "3.50,,15.50"), { amount: 2 }],
  ["a currency in each label", table("Debit Amount (EUR),Credit Amount (USD)", ...USUAL), { amount: 2 }],
  ["a currency in the cells", table("Debit Amount,Credit Amount", "12.00 EUR,", ",100.00 USD", "3.50 EUR,"), { amount: 2 }],
  ["a currency column for each side that differ", table("Debit Amount,Debit Currency,Credit Amount,Credit Currency", "12.00,EUR,,USD", ",EUR,100.00,USD", "3.50,EUR,,USD"), { amount: 2 }],
  ["a comma that can be decimals or grouping", table("Debit Amount,Credit Amount", '"1,200",', ',"15,000"', "350,"), null],
];
for (const [mode, options] of MODES) for (const [title, text, columns] of UNCHANGED) {
  test(`guessed as without the rule for a pair, ${mode}: ${title}`, () => {
    if (columns === "refused") { assert.throws(() => engine.guessCsvLayout(text, options), BankFileError); return; }
    const { layout } = engine.guessCsvLayout(text, options);
    assert.deepEqual(layout && roles(layout.columns), columns);
  });
}

// --- what speaks against a pair, each with the same file where nothing does ---
const withoutPair = (text: string, options?: ReaderOptions) => analyseCsvTable(checkTable(text), options, false, false).guess;
function assertNoPair(text: string, options?: ReaderOptions) {
  const guess = engine.guessCsvLayout(text, options);
  assert.ok(guess.layout?.columns.debit === undefined, "no pair");
  assert.deepEqual(guess, withoutPair(text, options));
}
const balances = (file: { transactions: { balance?: string | null }[] }) => file.transactions.map((t) => t.balance);

// The balance column's label, and the balances after 12 out, 100 in and 3 out: as labelled, and the other way round.
const MOVING: [title: string, label: string, pair: string[], agrees: string[], opposes: string[]][] = [
  ["whole balances", "Balance", ["12,", ",100", "3,"], ["88", "188", "185"], ["112", "12", "15"]],
  ["whole balances beside amounts with cents", "Balance", ["12.00,", ",100.00", "3.00,"], ["1088", "1188", "1185"], ["1112", "1012", "1015"]],
  ["whole balances with a comma beside amounts with cents", "Running", ["12.00,", ",100.00", "3.00,"], ['"1,088"', '"1,188"', '"1,185"'], ['"1,112"', '"1,012"', '"1,015"']],
  ...["Running", "Closing Figure", "Available"].flatMap((label): [string, string, string[], string[], string[]][] => [
    [`${label} with cents`, label, ["12.00,", ",100.00", "3.00,"], ["88.00", "188.00", "185.00"], ["112.00", "12.00", "15.00"]],
    [`${label} in whole numbers`, label, ["12,", ",100", "3,"], ["88", "188", "185"], ["112", "12", "15"]],
  ]),
];
for (const [mode, options] of MODES) {
  for (const [title, label, pair, agrees, opposes] of MOVING) {
    const file = (column: string[]) => table(`Debit Amount,Credit Amount,${label}`, ...pair.map((cells, i) => `${cells},${column[i]}`));
    test(`a balance that moves only the other way round refuses the pair, ${mode}: ${title}`, () => assertNoPair(file(opposes), options));
    test(`a balance that moves by the pair stays in the layout, ${mode}: ${title}`, () => {
      const { guess, confirmed } = offered(file(agrees), options);
      assert.deepEqual(roles(guess.layout!.columns), { debit: 2, credit: 3 });
      assert.equal(guess.layout!.columns.balance, 4);
      assert.deepEqual(amounts(confirmed), ["-12.00", "100.00", "-3.00"]);
      assert.deepEqual(balances(confirmed), agrees.map((v) => `${v.replace(/[",]/g, "").replace(/\.00$/, "")}.00`));
    });
  }

  test(`only money out and a balance without a balance word, ${mode}`, () => {
    const file = (...column: string[]) => table("Debit Amount,Credit Amount,Available", ...["12.00", "3.50", "20.00"].map((v, i) => `${v},,${column[i]}`));
    assertNoPair(file("112.00", "115.50", "135.50"), options);
    const rising = offered(file("112.00", "115.50", "135.50"), options).confirmed;
    assert.deepEqual([amounts(rising), balances(rising)], [["12.00", "3.50", "20.00"], ["112.00", "115.50", "135.50"]]);
    const falling = offered(file("88.00", "84.50", "64.50"), options).confirmed;
    assert.deepEqual([amounts(falling), balances(falling)], [["-12.00", "-3.50", "-20.00"], ["88.00", "84.50", "64.50"]]);
  });

  test(`a balance before each payment does not hide the one after it, ${mode}`, () => {
    const text = table("Opening Figure,Debit Amount,Credit Amount,Closing Figure", "100.00,12.00,,88.00", "88.00,,100.00,188.00", "188.00,3.50,,184.50");
    const { layout } = engine.guessCsvLayout(text, options);
    assert.deepEqual(roles(layout!.columns), { debit: 3, credit: 4 });
    assert.equal(layout!.columns.balance, 5);
  });

  test(`a balance that moves by another amount column only refuses the pair, ${mode}`, () => {
    const file = (...column: string[]) => table("Debit Amount,Credit Amount,Currency,Local Amount,Local Currency,Balance",
      ...["12.00,,USD,-11.00,EUR", ",100.00,USD,92.00,EUR", "3.50,,USD,-3.20,EUR"].map((cells, i) => `${cells},${column[i]}`));
    assertNoPair(file("989.00", "1081.00", "1077.80"), options);
    if (options) assert.deepEqual(amounts(offered(file("989.00", "1081.00", "1077.80"), options).confirmed), ["-11.00", "92.00", "-3.20"]);
    assert.deepEqual(roles(engine.guessCsvLayout(file("988.00", "1088.00", "1084.50"), options).layout!.columns), { debit: 2, credit: 3 });
  });
}

test("without options, a currency that only the label of money in names refuses the pair where money came in", () => {
  const file = (header: string, ...cells: string[]) => table(header, ...cells);
  const currencies = (text: string, options?: ReaderOptions) => offered(text, options).confirmed.transactions.map((t) => t.currency);
  const received = file("Debit Amount,Credit Amount (USD)", ",150.00", ",20.50");
  assertNoPair(received);
  assert.deepEqual(currencies(received), ["USD", "USD"]);
  assertNoPair(file("Credit Amount (USD),Debit Amount", "150.00,", ",20.50"));
  // The pair stays with options, which read each label, with the currency in both labels or in a column, and without money in.
  for (const [text, options, currency] of [
    [received, { defaultCurrency: "EUR" }, "USD"],
    [file("Debit Amount (USD),Credit Amount (USD)", ",150.00", ",20.50"), undefined, "USD"],
    [file("Debit Amount,Credit Amount (USD),Currency", ",150.00,USD", ",20.50,USD"), undefined, "USD"],
    [file("Debit Amount,Credit Amount (USD)", "150.00,", "20.50,"), undefined, "EUR"],
  ] as const) {
    assert.deepEqual(roles(offered(text, options).first.layout.columns), { debit: 2, credit: 3 });
    assert.deepEqual(currencies(text, options), [currency, currency]);
  }
});

const semicolons = (header: string, ...lines: string[]) => csv(`Date;Description;${header}`, ...lines);
for (const [mode, options] of MODES) {
  for (const group of ["1.200", "1,200"]) for (const text of ["Rent", "Rent 24.12", "Rent 24,12"]) {
    test(`whole amounts that can be decimals or grouping refuse the pair, ${mode}: ${group} beside "${text}"`, () => {
      assertNoPair(semicolons("Debit Amount;Credit Amount", `2026-02-03;${text};${group};`, "2026-02-04;Refund;;350"), options);
    });
  }
  test(`whole amounts are read as a pair where its own cells show the number format or it makes no difference, ${mode}`, () => {
    for (const [group, cents, text] of [["1.200", "350,50", "Rent"], ["1,200", "350.50", "Rent"], ["1.200", "1.350.000", "Rent"], ["1,200", "350.50", "Rent 24.12"]]) {
      const { first, confirmed } = offered(semicolons("Debit Amount;Credit Amount", `2026-02-03;${text};${group};`, `2026-02-04;Refund;;${cents}`), options);
      assert.deepEqual(roles(first.layout.columns), { debit: 2, credit: 3 });
      assert.deepEqual(amounts(confirmed), ["-1200.00", cents === "1.350.000" ? "1350000.00" : "350.50"]);
    }
    // Whole amounts without a group, and zeros, read the same in both formats.
    const plain = semicolons("Debit Amount;Credit Amount", "2026-02-03;Rent 24.12;1200;0,000", "2026-02-04;Refund;0.000;350");
    assert.deepEqual(amounts(offered(plain, options).confirmed), ["-1200.00", "350.00"]);
  });

  test(`another word among marks does not hide the ones that contradict the pair, ${mode}`, () => {
    const file = (...marks: string[]) => table("Debit Amount,Credit Amount,Direction", ...["12.00,,", ",100.00,", "3.50,,"].map((cells, i) => cells + marks[i]));
    for (const marks of [["Credit", "Debit", "Reversal"], ["Reversal", "Debit", ""], ["+", "-", "Reversal"]]) assertNoPair(file(...marks), options);
    // Marks that agree, a "-" for an empty cell, and a mark among mostly other words.
    for (const marks of [["Debit", "Credit", "Reversal"], ["-", "-", "Reversal"], ["Credit", "Salary", "Coffee"]]) {
      assert.deepEqual(roles(offered(file(...marks), options).first.layout.columns), { debit: 2, credit: 3 }, marks.join());
    }
  });
}

// --- files imported before with a layout of their own ---
const FILE = table("Debit Amount,Credit Amount,Currency", "12.00,,EUR", ",100.00,EUR", "3.50,,EUR");
const ONE_AMOUNT: CsvLayout = {
  version: 1, name: "Fiktivbank", separator: ",", header: ["Date", "Description", "Debit Amount", "Credit Amount", "Currency"],
  dateFormat: "YYYY-MM-DD", numberFormat: "en", columns: { date: 0, amount: 2, text: [1], currency: 4 },
};
for (const [mode, options] of MODES) {
  test(`a saved layout with one amount column reads its file as confirmed, ${mode}`, () => {
    const file = engine.readBankFile(utf8(FILE), [ONE_AMOUNT], options);
    assert.equal(file.needsLayout, undefined);
    assert.deepEqual(amounts(file), ["12.00", "3.50"]);
    assert.deepEqual(ids(file), ["5b2dec98b7eb503bbc9fc1c3", "e4c7acecc9b2315e5812d610"]);
    assert.deepEqual(file.layout!.columns.amount, 2);
    assert.deepEqual(engine.readingsOfUnknownFile(utf8(FILE), [ONE_AMOUNT], options), []);
  });

  test(`a second import after the saved layout is gone, ${mode}: spending read as income gets another id, corrected spending keeps its id`, () => {
    const { confirmed } = offered(FILE, options);
    assert.deepEqual(amounts(confirmed), READ);
    const asIncome = engine.readBankFile(utf8(FILE), [ONE_AMOUNT], options);
    assert.deepEqual(ids(confirmed).filter((id) => ids(asIncome).includes(id)), [], "+12.00 and -12.00 are two payments");
    const corrected = engine.readBankFile(utf8(FILE), [{ ...ONE_AMOUNT, invertSign: true }], options);
    assert.deepEqual(amounts(corrected), ["-12.00", "-3.50"]);
    assert.deepEqual([ids(confirmed)[0], ids(confirmed)[2]], ids(corrected));
  });
}

test("a bank's file with currencies in its Debit and Credit labels keeps the ids of the guess", () => {
  const text = csv("Booking date;Value date;Transaction Type;Beneficiary / Originator;Payment Details;IBAN;Debit (USD);Credit (USD)",
    "01/30/2024;01/30/2024;SEPA-Direct Debit;Fiktiv Strom;Abschlag;;-54.00;", "01/26/2024;01/26/2024;SEPA-Credit Transfer;Fiktiv Werke;Gehalt;;;1,800.00");
  const guessed = engine.readBankText(text, [engine.guessCsvLayout(text).layout!]);
  const known = engine.readBankText(text, [], { defaultCurrency: "EUR" });
  assert.equal(known.bank?.id, "deutsche-bank-old-en");
  assert.deepEqual(amounts(known), ["-54.00", "1800.00"]);
  assert.deepEqual(ids(known), ids(guessed));
});
