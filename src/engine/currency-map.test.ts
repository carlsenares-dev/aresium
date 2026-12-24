import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { guessCsvLayout, readBankFile, readBankText, readCsv, shareableLayout, type BankFile, type CsvLayout } from "./index.js";
import { readingsOfUnknownText } from "./readers/readings.js";
import { componentPlaceholderCases, confirmationCsvCases, csvLayout, groupingReviewCases, currencyDigitCase, currencyDuplicateCase, currencyHeaderCases, inertHeadings, mapCsvCases, csvCases, reviewCsvCases, reviewSavedCases, savedCsvCases } from "./testing/csv-cases.js";

import { BankFileError } from "./readers/errors.js";
import { readingCases } from "./testing/reading-cases.js";
import { zipOrders } from "./testing/archive-cases.js";

for (const defaultCurrency of ["EUR", "GBP", "USD"]) {
  const options = { defaultCurrency };
  for (const { name, header, rows, columns, split, ambiguous, stated, code } of currencyHeaderCases()) {
    test(`${defaultCurrency} / ${name}`, () => {
      const layout = csvLayout(header.join(","), columns);
      const file = readBankText([header, ...rows].map((row) => row.join(",")).join("\n"), [layout], options);
      if (ambiguous) {
        assert.ok(file.needsLayout?.unsure.includes("currency"));
      } else {
        assert.deepEqual(file.transactions.map(({ amount, currency, currencyEvidence }) => [amount, currency, currencyEvidence]),
          (split ? ["-10.00", "11.00"] : ["-10.00"]).map((amount) =>
            [amount, stated ? code : defaultCurrency, stated ? "stated" : "proposed"]));
      }
    });
  }

  test(`${defaultCurrency} / every currency column is offered`, () => {
    const readings = readingsOfUnknownText(mapCsvCases.fiveLabels, [], options);
    assert.deepEqual(new Set(readings.map(({ preview }) => preview[0].currency)), new Set(["GBP", "EUR", "USD", "CHF", "JPY"]));
  });

  test(`${defaultCurrency} / general currency leaves a moving balance available`, () => {
    const file = readBankText(mapCsvCases.movingBalance, [], options);
    assert.equal(file.needsLayout?.layout?.columns.balance, 4);
  });
}

const sources = ["cell", "header", "default", "choice", "vote"] as const;
const formats = ["guess", "de", "en"] as const;
for (const defaultCurrency of ["EUR", "GBP", "USD"]) {
  const options = { defaultCurrency };
  for (const code of ["JPY", "KRW", "KWD", "EUR"]) for (const format of formats) {
    test(`${defaultCurrency} / ${code} digits through ${format}`, () => {
      const results = sources.map((source) => {
        const input = currencyDigitCase(code, source);
        const checked = { ...options, ...input.options };
        let file = readBankText(input.text, format === "guess" ? [] : [{ ...input.layout, numberFormat: format }], checked);
        if (file.needsLayout?.layout) {
          const layout = file.needsLayout.layout;
          file = readBankText(input.text, [{ ...layout, columns: { ...layout.columns, fees: input.layout.columns.fees,
            balance: input.layout.columns.balance } }], checked);
        }
        const { amount, balance, currency, externalId } = file.transactions[0];
        return { amount, balance, currency, externalId };
      });
      // Only in dinars may a layout's decimal comma stand before three digits without a question.
      const grouped = code !== "KWD" || format !== "de";
      const expected = code === "KWD" ? (grouped ? ["-1484.00", "2051.00"] : ["-1.484", "2.051"])
        : grouped ? ["-1450.00", "2000.00"] : ["-1.45", "2.00"];
      assert.deepEqual([results[0].amount, results[0].balance, results[0].currency], [...expected, code]);
      for (const result of results) assert.deepEqual(result, results[0]);
    });
  }

  for (const heading of inertHeadings) test(`${defaultCurrency} / inert ${heading}`, () => {
    const header = ["Date", "Description", "Payment Amount (EUR)", "Currency", heading];
    for (const order of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [1, 3, 0, 4, 2]]) {
      const cells = ["2026-03-02", "Quarzmarkt", "-10.00", "GBP", "USD"];
      const names = order.map((j) => header[j]);
      const text = [names, order.map((j) => cells[j])].map((row) => row.join(",")).join("\n");
      const layout = csvLayout(names.join(","), { date: order.indexOf(0), text: [order.indexOf(1)], amount: order.indexOf(2) });
      const result = readBankText(text, [layout], options);
      const guess = guessCsvLayout(text, options);
      for (const rows of [result.transactions, guess.preview]) {
        assert.deepEqual(rows.map(({ currency, amount, currencyEvidence }) => [currency, amount, currencyEvidence]),
          [["GBP", "-10.00", "stated"]]);
      }
    }
  });

  test(`${defaultCurrency} / a saved pick is required after confirmation`, () => {
    const guess = readBankText(mapCsvCases.fiveLabels, [], options).needsLayout!;
    const { currency: _, ...columns } = guess.layout!.columns;
    const saved = { ...guess.layout!, columns };
    const alternatives = readingsOfUnknownText(mapCsvCases.fiveLabels, [saved], options);
    assert.deepEqual(new Set(alternatives.map(({ layout }) => layout.columns.currency)), new Set([3, 4, 5, 6, 7]));
    assert.ok(readBankText(mapCsvCases.fiveLabels, [saved], options).needsLayout?.unsure.includes("currency"));
    for (const reading of alternatives) {
      assert.deepEqual(readBankText(mapCsvCases.fiveLabels, [reading.layout], options).transactions, reading.preview);
    }
  });

  test(`${defaultCurrency} / a grouped hash overlaps the booking whose file names the currency`, () => {
    const { entries, saved } = currencyDuplicateCase("JPY", false);
    const stated = readBankText(entries[1][1], saved, options).transactions[0];
    const open = readBankText(entries[0][1], saved, { ...options, assumedCurrency: "JPY" }).transactions[0];
    for (const [member, booking] of [[entries[0], open], [entries[1], stated]] as const) {
      const confirmed = readBankText(member[1], saved, { ...options, assumedCurrency: "JPY" }).transactions[0];
      assert.deepEqual(confirmed, booking);
    }
    const [forward, reverse] = zipOrders(entries).map((bytes) => readBankFile(bytes, saved, options));
    assert.deepEqual(forward, reverse);
    assert.deepEqual(forward.transactions, [stated]);
    assert.deepEqual(forward.currencyCheck?.votes, { JPY: 1 });
  });

  test(`${defaultCurrency} / booking overlaps compare settled amounts and balances`, () => {
    const { entries, saved } = currencyDuplicateCase("JPY");
    const stated = readBankText(entries[1][1], saved, options).transactions[0];
    const proposed = readBankText(entries[0][1], saved, { ...options, assumedCurrency: "JPY" }).transactions[0];
    const booking = ({ externalId, amount, balance, currency }: typeof stated) => ({ externalId, amount, balance, currency });
    assert.deepEqual(booking(stated), booking(proposed));
    const [forward, reverse] = zipOrders(entries).map((bytes) => readBankFile(bytes, saved, options));
    assert.deepEqual(forward, reverse);
    assert.equal(forward.account?.name, "Quarzkonto ••2051");
    assert.deepEqual(forward.transactions.map(booking), [booking(stated)]);
    assert.equal(forward.transactions[0].currencyEvidence, "stated");
  });
}

const cases: Record<string, string> = { ...csvCases, ...reviewCsvCases, ...mapCsvCases, ...readingCases };
const savedCases: Record<string, ReturnType<typeof csvLayout>> = { ...savedCsvCases, ...reviewSavedCases };
const budget = ["balanceChoices", "balanceProposed", "carry", "choices", "dkbChoices", "excludedText", "fiveLabels", "groupingChoices", "ingOnlyBalance",
  "invalidCell", "sameChoices", "sameFirstFive", "secondBinding", "sixthVote", "words", "zeroFee", "zeroFeeDebitNext"];
const evalFolder = new URL("../../eval/files/cases/", import.meta.url);

function bankResult<T>(run: () => T): T | undefined {
  try { return run(); }
  catch (error) {
    if (!(error instanceof BankFileError)) throw error;
    return undefined;
  }
}

function asks(file: BankFile | undefined): boolean {
  return Boolean(file?.needsLayout?.unsure.includes("currency") ||
    (file?.needsLayout?.currencyCheck?.proposedRows ?? file?.currencyCheck?.proposedRows ?? 0) > 0);
}

for (const defaultCurrency of ["EUR", "GBP", "USD"]) {
  const options = { defaultCurrency };
  test(`${defaultCurrency} / CSV and evaluation currency confirmation budget`, () => {
    const asking = Object.entries(cases).filter(([name, text]) =>
      asks(bankResult(() => readBankText(text, savedCases[name] ? [savedCases[name]] : [], options)))).map(([name]) => name);
    assert.deepEqual(asking.sort(), (defaultCurrency === "EUR" ? [...budget, "feeProposed"] : [...budget]).sort());
    const evalAsking: string[] = [];
    for (const name of readdirSync(evalFolder).filter((entry) => entry.endsWith(".case.json"))) {
      const { file } = JSON.parse(readFileSync(new URL(name, evalFolder), "utf8")) as { file: string };
      if (asks(bankResult(() => readBankFile(readFileSync(new URL(file, evalFolder)), [], options)))) evalAsking.push(file);
    }
    assert.deepEqual(evalAsking, ["targobank--spreadsheet.csv"]);
  });

  for (const [name, text] of Object.entries(cases)) test(`${defaultCurrency} / ${name} candidate paths`, () => {
    const guessed = bankResult(() => guessCsvLayout(text, options));
    if (guessed?.layout) {
      const file = readCsv(text, guessed.layout, options);
      assert.deepEqual(file.transactions.slice(0, 5), guessed.preview);
      assert.deepEqual(file.currencyCheck, guessed.currencyCheck);
    }

    const read = bankResult(() => readBankText(text, [], options));
    if (read?.layout) {
      const confirmed = readBankText(text, [read.layout], options);
      assert.deepEqual(confirmed.transactions, read.transactions);
      assert.deepEqual(confirmed.currencyCheck, read.currencyCheck);
    }
    const saved = savedCases[name] ? [savedCases[name]] : [];
    for (const layouts of [[], saved]) {
      const alternatives = bankResult(() => readingsOfUnknownText(text, layouts, options)) ?? [];
      for (const { layout, preview, currencyCheck } of alternatives) {
        const confirmed = readBankText(text, [layout], options);
        assert.deepEqual(confirmed.transactions.slice(0, 5), preview);
        assert.deepEqual(confirmed.currencyCheck, currencyCheck);
      }
    }
  });
}

test("whole-unit grouping beside a decimal comma reads as whole without a question", () => {
  const guess = guessCsvLayout(mapCsvCases.groupingConflict, {});
  assert.ok(!guess.unsure.includes("numberFormat"));
  assert.equal(guess.layout?.numberFormat, "de");
  assert.deepEqual(guess.preview.map((row) => row.amount), ["-1200.00", "-12.50"]);
});

test("balance labels ask on the direct reader and retain the confirmed pick", () => {
  const header = mapCsvCases.balanceChoices.split("\n")[0];
  const layout = csvLayout(header, { date: 0, text: [1], amount: 2, balance: 3 });
  assert.ok(readCsv(mapCsvCases.balanceChoices, layout, {}).needsLayout?.unsure.includes("currency"));
  const readings = readingsOfUnknownText(mapCsvCases.balanceChoices, [layout], {});
  assert.deepEqual(readings.map(({ preview }) => preview[0].balance), ["50.00", null]);
  for (const { layout: confirmed, preview } of readings) {
    assert.deepEqual(readCsv(mapCsvCases.balanceChoices, confirmed, {}).transactions, preview);
  }
});

test("currency alternatives settle ambiguous digits with the selected code", () => {
  const readings = readingsOfUnknownText(mapCsvCases.groupingChoices, [], { assumedCurrency: "JPY" });
  assert.deepEqual(readings.slice(0, 2).map(({ preview }) =>
    [preview[0].currency, preview[0].amount]), [["JPY", "-1234.00"], ["KWD", "-1.234"]]);
});

test("a whole-unit vote can change the digits without changing the booking id", () => {
  const text = mapCsvCases.groupingProposal;
  const layout = { ...csvLayout("Date,Description,Amount"), numberFormat: "de" as const, commaGrouping: "currency" as const };
  const eur = readCsv(text, layout, { defaultCurrency: "EUR" }).transactions[0];
  const jpy = guessCsvLayout(text, { defaultCurrency: "JPY" });
  assert.equal(jpy.layout?.numberFormat, "de");
  assert.deepEqual([eur.amount, jpy.preview[0].amount], ["-1.20", "-1200.00"]);
  assert.equal(jpy.preview[0].externalId, eur.externalId);
  assert.deepEqual(readBankText(text, [jpy.layout!], { defaultCurrency: "JPY" }).transactions, jpy.preview);
});

const checked = { defaultCurrency: "EUR" };
const basic = (text: string) => csvLayout(text.split("\n")[0], { date: 0, text: [1], amount: 2, currency: 3 });

for (const { name, codes, amounts, options, text, profile } of groupingReviewCases()) {
  const layout = { ...basic(text), numberFormat: "de" as const };
  // "12,50" proves the decimal comma, a group speaks for thousands with a comma, except in a currency with three decimals.
  const whole = (code: string) => code === "JPY" || code === "KRW", three = (code: string) => code === "KWD" || code === "BHD";
  const groups = amounts.flatMap((amount, i) => amount === "12,50" ? [] : [codes[i]]);
  const proven = groups.length < 2, thousands = groups.some((code) => !three(code)), changes = groups.some((code) => !whole(code));
  const againstComma = changes && thousands;
  // The known bank writes a decimal point, unless the file's own amounts read only with a comma.
  const asksOf = { guess: changes && !(proven && !thousands), profile: proven && againstComma, saved: againstComma, direct: againstComma };
  for (const [path, read] of [
    ["guess", () => guessCsvLayout(text, options)],
    ["profile", () => readBankText(profile, [], options).needsLayout],
    ["saved", () => readBankText(text, [layout], options).needsLayout],
    ["direct", () => readCsv(text, layout, options).needsLayout],
  ] as const) {
    test(`number format ${name} via ${path}`, () => {
      const result = read();
      assert.equal(result?.unsure.includes("numberFormat") ?? false, asksOf[path]);
      // A currency without decimals has its whole number in every reading.
      for (const { amount, currency } of result?.preview ?? []) if (whole(currency)) assert.match(amount, /^-(1200|1234|12)\.[05]0$/);
    });
  }
}

test("changing a proposed code keeps the same layout and rereads comma grouping", () => {
  const text = confirmationCsvCases.sharedFormat;
  const guess = guessCsvLayout(text, { assumedCurrency: "JPY" });
  assert.equal(guess.preview[0]?.amount, "-1500.00");
  const file = readBankText(text, [guess.layout!], { assumedCurrency: "KWD" });
  assert.equal(file.transactions[0]?.amount, "-1.50");
  assert.equal(file.transactions[0]?.externalId, guess.preview[0]?.externalId);
});

for (const [name, pick, expected] of [
  ["debitCurrency", 4, ["USD", "GBP"]],
  ["creditCurrency", 4, ["GBP", "USD"]],
  ["debitWithCode", 4, ["USD", "CHF"]],
] as const) {
  test(`a saved ${name} pick applies to its own amount`, () => {
    const text = confirmationCsvCases[name];
    const layout = csvLayout(text.split("\n")[0], { date: 0, text: [1], debit: 2, credit: 3, currency: pick });
    for (const file of [readCsv(text, layout, checked), readBankText(text, [layout], checked)]) {
      assert.deepEqual(file.transactions.map(({ currency }) => currency), expected);
    }
  });
}

test("an older guessed currency column asks before choosing between competing headings", () => {
  const text = confirmationCsvCases.oldCurrency;
  const old = { ...guessCsvLayout(text).layout!, name: "Quarzkonto" };
  assert.equal(old.columns.currency, 3);
  const reopened = readBankText(text, [old], checked);
  assert.ok(reopened.needsLayout?.unsure.includes("currency"));
  const readings = readingsOfUnknownText(text, [old], checked);
  assert.deepEqual(readings.slice(0, 2).map(({ layout }) => layout.columns.currency), [3, 4]);
  for (const { layout, preview } of readings) assert.deepEqual(readBankText(text, [layout], checked).transactions, preview);
});

test("number format confirmation offers two complete readings", () => {
  const text = mapCsvCases.groupingConflict.replace("JPY", "EUR");
  const alternatives = readingsOfUnknownText(text, [], checked);
  const numeric = alternatives.filter(({ reason }) => reason === "numberFormat" || reason === null);
  assert.ok(numeric.length >= 2);
  assert.deepEqual(new Set(numeric.map(({ preview }) => preview[0].amount)), new Set(["-1.20", "-1200.00"]));
  for (const { layout, preview } of numeric) assert.deepEqual(readBankText(text, [layout], checked).transactions, preview);
});

test("a foreign balance mapping keeps its own sign alternative", () => {
  const readings = readingsOfUnknownText(confirmationCsvCases.balanceSign, [], checked);
  assert.ok(readings.some(({ layout, reason }) => reason === "invertSign" && layout.currencyByAmount?.[3] === 5));
  assert.ok(!readings.some(({ layout, reason }) => reason === "invertSign" && layout.currencyByAmount?.[3] === 4));
});

for (const [name, value] of [["unreadableFee", "2,50"], ["damagedFee", "offen"]] as const) {
  for (const role of ["fees", "addAmounts"] as const) test(`a nonblank ${role} cell ${value} cannot vanish`, () => {
    const text = confirmationCsvCases[name];
    const guessed = readBankText(text).layout!;
    const layout = { ...guessed, columns: { ...guessed.columns, fees: undefined, [role]: [6] } };
    for (const run of [() => readBankText(text, [], checked), () => readCsv(text, layout, checked), () => readBankText(text, [layout], checked)]) {
      try {
        const file = run();
        assert.ok(file.needsLayout?.unsure.includes("numberFormat") || file.transactions[0]?.amount === "-102.50");
      } catch (error) {
        if (!(error instanceof BankFileError)) throw error;
        assert.equal(error.details?.column, "Fee");
        assert.equal(error.details?.row, 1);
      }
    }
  });
}

test("overlapping ZIP members with repeated names retain one stated booking", () => {
  const { entries, saved } = currencyDuplicateCase("JPY", false);
  for (const bytes of zipOrders(entries.map(([, text]) => ["same.csv", text] as const))) {
    const file = readBankFile(bytes, saved, checked);
    assert.deepEqual(file.transactions.map(({ currency, amount, currencyEvidence }) => [currency, amount, currencyEvidence]),
      [["JPY", "-1200.00", "stated"]]);
  }
});

test("an undeclared component currency heading stays inert", () => {
  const text = confirmationCsvCases.undeclared;
  const layout = csvLayout(text.split("\n")[0], { date: 0, text: [1], amount: 2, fees: [3] });
  const result = readCsv(text, { ...layout, currencyByAmount: { 3: 4 } }, checked);
  assert.equal(result.transactions[0]?.amount, "-102.00");
  assert.equal(result.layout?.currencyByAmount, undefined);
});

test("malformed per-amount currency picks are ignored", () => {
  const text = confirmationCsvCases.shape;
  const layout = csvLayout(text.split("\n")[0], { date: 0, text: [1], amount: 2, fees: [3] });
  // An array is not an index-to-column object, even if an array offset happens to name a valid fee owner.
  for (const invalid of [[0, 0, 0, 5], { "03": 5 }, { 3: 6 }, { 3: 4.5 }, { 3: "5" }, { "-1": 5 }]) {
    const file = readCsv(text, { ...layout, currencyByAmount: invalid as CsvLayout["currencyByAmount"] }, checked);
    assert.ok(file.needsLayout?.unsure.includes("currency"));
  }
});

test("main's text-column format vote supplies booking IDs", () => {
  const text = confirmationCsvCases.idVote;
  const original = readCsv(text, basic(text));
  const next = readBankText(text, [], checked);
  const actual = readBankText(text, [next.needsLayout!.layout!], checked);
  assert.equal(actual.transactions[0].externalId, original.transactions[0].externalId);

});

test("a known bank's file keeps its booking ids in either number format", () => {
  const text = confirmationCsvCases.profileIdVote;
  const original = readBankText(text);
  const readings = readingsOfUnknownText(text, [], checked);
  assert.deepEqual(readings.map(({ preview }) => preview[0].amount), ["-1.50", "-1500.00"]);
  for (const { layout } of readings) {
    assert.equal(readBankText(text, [layout], checked).transactions[0].externalId, original.transactions[0].externalId);
  }
});

test("a qualified DKB profile keeps the guessed booking ID", () => {
  const text = csvCases.dkbHeader;
  const ordinary = readBankText(text, [guessCsvLayout(text).layout!]);
  const profiled = readBankText(text, [], checked);
  const saved = readBankText(text, [profiled.layout!], checked);
  assert.equal(ordinary.transactions.length, 1);
  for (const { transactions } of [profiled, saved]) {
    assert.deepEqual(transactions.map(({ amount, currency, externalId }) => [amount, currency, externalId]),
      [["-100.00", "USD", ordinary.transactions[0].externalId]]);
  }
});

test("a shared layout keeps the booking format and drops the currency suggestion", () => {
  const text = confirmationCsvCases.sharedFormat;
  const layout = guessCsvLayout(text, { assumedCurrency: "JPY" }).layout!;
  const shared = shareableLayout({ ...layout, numberFormat: "en", idNumberFormat: "de", currency: "JPY" });
  assert.ok(shared.ok);
  assert.equal(shared.layout.currency, undefined);
  const read = readCsv(text, shared.layout, { assumedCurrency: "KWD" });
  const expected = readCsv(text, { ...basic(text), columns: { date: 0, text: [1], amount: 2 }, numberFormat: "de" });
  assert.equal(read.transactions[0].externalId, expected.transactions[0].externalId);
  assert.equal(read.transactions[0].amount, "-1.50");
});

test("placeholder fees and add-ons keep every booking amount and ID", () => {
  const { text, layout } = componentPlaceholderCases;
  const row = ({ currencyEvidence, ...transaction }: BankFile["transactions"][number]) => transaction;
  const expected = readCsv(text, layout).transactions.map(row);
  assert.deepEqual(expected.map(({ amount }) => amount), [...Array(8).fill("-100.00"), "-99.00"]);
  assert.deepEqual(readCsv(text, layout, checked).transactions.map(row), expected);
  assert.deepEqual(readBankText(text, [layout], checked).transactions.map(row), expected);
  assert.deepEqual(readBankFile(new TextEncoder().encode(text), [layout], checked).transactions.map(row), expected);
  const guess = readBankText(text, [], checked);
  assert.deepEqual(guess.transactions.map(row), readBankText(text).transactions.map(row));
});

test("other unreadable fees and add-ons still raise componentAmount", () => {
  for (const { text, component, column } of componentPlaceholderCases.unreadable) {
    assert.throws(() => readCsv(text, componentPlaceholderCases.layout, checked),
      (error: unknown) => error instanceof BankFileError &&
        error.details?.reason === "componentAmount" && error.details.component === component && error.details.column === column);
  }
});
