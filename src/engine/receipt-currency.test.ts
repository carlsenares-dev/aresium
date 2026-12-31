import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { readReceiptCase as readReceipt } from "./testing/receipt-case-reader.js";
import {
  oneCurrencySlips, receiptConversionCases, receiptCurrencyCases, receiptCurrencyMatrix,
  receiptComponentCases, receiptDateProbes, receiptEvidenceProbes, receiptHomes, receiptInput, receiptMultiPriceCases,
  receiptMultiPriceCharge, receiptOpenGrossCases,
  receiptNoSpacedDecimal, receiptReviewCases, receiptSeparatedDigitCases, receiptSlipEvidenceCases,
  receiptBesideTaxTable, receiptOtherSpacedDates, receiptSpacedDecimalCases, receiptSpacedNumbers, receiptTaxTableAlone, receiptTaxTableCases,
  reviewGroupingCases, reviewRateLines, reviewSymbolCases, sharedSymbolCases, sharedSymbolHomes,
} from "./testing/receipt-cases.js";

const matrix = [...receiptCurrencyMatrix()];
const read = (home: string, lines: readonly string[]) => readReceipt({ ...receiptInput(...lines), assumedCurrency: home });
const pair = (reading: ReturnType<typeof readReceipt>) => [reading.total, reading.currency, reading.sure.total, reading.currencySource];

function check(home: string, lines: readonly string[], expected: "open" | readonly (string | number | boolean)[]) {
  const reading = read(home, lines);
  const message = lines.join(" / ");
  if (expected === "open") assert.notEqual(reading.currencySource, "stated", message);
  else assert.deepEqual(pair(reading), [expected[0], expected[1], expected[2] ?? true, "stated"], message);
  return reading;
}

for (const home of receiptHomes) {
  for (const group of ["item and payment units", "total grammar", "charge and conversion slips"] as const) {
    test(`${group} under ${home}`, () => {
      for (const example of matrix) {
        const { group: kind, lines, expected } = example;
        if (group !== kind) continue;
        const reading = check(home, lines, expected);
        if (kind === "charge and conversion slips" && expected === "open") {
          assert.deepEqual([reading.total, reading.currency, reading.sure.total], [20, "EUR", false], lines.join(" / "));
        }
        if (kind === "item and payment units") {
          assert.equal(reading.total, 5, lines.join(" / "));
          assert.equal(reading.sure.total, example.sure, lines.join(" / "));
        }
      }
    });
  }

  test(`receipt currency evidence under ${home}`, () => {
    for (const { lines, expected } of receiptEvidenceProbes) check(home, lines, expected);
  });

  test(`dates follow the selected total's dollar evidence under ${home}`, () => {
    for (const [total, date, item, domestic] of receiptDateProbes) {
      const reading = read(home, [...(item ? [item] : []), "03/04/2026", total]);
      assert.equal(reading.date, home === "USD" ? domestic ?? date : date, item ?? total);
      assert.equal(reading.sure.date, false);
    }
  });

  test(`charge labels on one-currency slips under ${home}`, () => {
    for (const [total, tipOrTotal, ordinary, charged] of oneCurrencySlips) {
      const expected = pair(read(home, [total, tipOrTotal, ordinary]));
      if (ordinary === "EUR 22.00" && total === tipOrTotal) expected[2] = false;
      assert.deepEqual(pair(read(home, [total, tipOrTotal, charged])), expected, charged);
    }
  });
}

test("shared symbols propose a currency and qualified dollar signs state it", () => {
  for (const [i, home] of sharedSymbolHomes.entries()) {
    for (const [symbol, proposed, source] of sharedSymbolCases) {
      checkSymbol(home, symbol, proposed[i], source);
    }
  }
});

function checkSymbol(home: string, symbol: string, currency: string | null, source: string) {
  assert.deepEqual(pair(read(home, [`TOTAL ${symbol} 12.50`])),
    [12.5, currency, true, currency === null ? "ambiguous" : source], `${home} / ${symbol}`);
}

test("bare kr without a currency proposal leaves the currency ambiguous", () => {
  for (const home of receiptHomes) {
    assert.deepEqual(pair(read(home, ["TOTAL 125.00 kr"])), [125, null, true, "ambiguous"], home);
  }
});

test("the total amount's certainty is independent of its currency source", () => {
  for (const home of receiptHomes) {
    const sources = [
      { lines: ["TOTAL CHF 25.00"], currency: "CHF", source: "stated" },
      { lines: ["TOTAL $25.00"], currency: "USD", source: "symbol" },
      { lines: ["Tea CHF 13.00", "Cake CHF 12.00", "TOTAL 25.00"], currency: "CHF", source: "inferred" },
      { lines: ["Tea 13.00", "Cake 12.00", "TOTAL 25.00"], currency: home, source: "assumed" },
      { lines: ["Tea CHF 13.00", "Cake EUR 12.00", "TOTAL 25.00"], currency: null, source: "ambiguous" },
      { lines: ["TOTAL EUR 25.00 USD"], currency: null, source: "ambiguous" },
    ];
    for (const { lines, currency, source } of sources) {
      for (const extra of [[], ["AMOUNT CHARGED 22.00"]]) {
        const receipt = [...lines, ...extra];
        assert.deepEqual(pair(read(home, receipt)), [25, currency, extra.length === 0, source],
          `${home} / ${receipt.join(" / ")}`);
      }
    }
  }
});

for (const example of receiptReviewCases) {
  test(example.name, () => {
    for (const home of receiptHomes) {
      const reading = read(home, example.lines);
      assert.deepEqual(pair(reading), example.expected.map((value) => value === "home" ? home : value), home);
      if ("date" in example) assert.equal(reading.date, example.date, home);
    }
  });
}

test("foreign price and code evidence opens a slip regardless of its label", () => {
  for (const home of receiptHomes) for (const { lines, expected } of receiptSlipEvidenceCases()) {
    assert.deepEqual(pair(read(home, lines)), expected, `${home} / ${lines.join(" / ")}`);
  }
});

test("rate lines open a slip and supply neither its amount nor its currency", () => {
  for (const home of receiptHomes) for (const rate of reviewRateLines) {
    assert.deepEqual(pair(read(home, ["TOTAL EUR 20.00", rate])), [20, "EUR", false, "ambiguous"], rate);
    assert.deepEqual(pair(read(home, ["TOTAL 20.00", rate])), [20, home, false, "ambiguous"], rate);
    assert.deepEqual(pair(read(home, ["Tea 2.00", rate])), [2, home, false, "ambiguous"], rate);
  }
});

test("space-grouped totals use the no-option amount and ask", () => {
  for (const home of receiptHomes) for (const [line, amount, code] of reviewGroupingCases) {
    assert.equal(readReceipt(receiptInput(line)).total, amount, line);
    assert.deepEqual(pair(read(home, [line])), [amount, code === "home" ? home : code, false,
      code === "home" ? "assumed" : "stated"], line);
  }
});

for (const [symbol, conventional, compatible] of reviewSymbolCases) {
  test(`${symbol} proposes a compatible home or its conventional code`, () => {
    for (const home of [...receiptHomes, compatible]) {
      assert.deepEqual(pair(read(home, [`TOTAL ${symbol} 12.50`])),
        [12.5, home === compatible ? compatible : conventional, true, "symbol"], `${home} / ${symbol}`);
    }
  });
}

test("receipts that ask for currency confirmation by home", async () => {
  const directory = new URL("fixtures/receipts/", import.meta.url);
  const fixtures = await Promise.all((await readdir(directory)).sort().map(async (name) => {
    const data = JSON.parse(await readFile(new URL(name, directory), "utf8"));
    return { name, input: data.input ?? data };
  }));
  assert.equal(fixtures.length, 18);
  const examples = [...fixtures, ...[...receiptCurrencyCases, ...receiptConversionCases].map(({ name, lines }) => ({
    name, input: receiptInput(...lines),
  }))];
  const openByHome = Object.fromEntries(receiptHomes.map((home) => [home, examples
    .filter(({ input }) => readReceipt({ ...input, assumedCurrency: home }).currencySource !== "stated")
    .map(({ name }) => name)]));
  const open = [
    "de-bakery-cash.json",
    "de-long-two-pages.json",
    "de-restaurant-tip.json",
    "en-us.json",
    "it.json",
    "nl.json",
    "pt.json",
    "greeting words do not supply a currency",
    "two prefix currencies on the total line preselect the first pair",
    "two suffix currencies on the total line preselect the first pair",
    "a touching currency on the second price leaves the total open",
    "an unassigned unit between two prices leaves the total open",
    "foreign prices below the selected total leave the reading open",
    "conflicting units on the selected price stay open",
    "detached CHF cannot label the total",
    "agreeing item prices infer the currency",
    "disagreeing item prices leave an unmarked total open",
    "kr without an ISO code or phone prefix stays open",
    "a detached ISO code proposes the currency for kr",
    "the phone prefix proposes the currency for kr",
    "GEL in an item name only proposes a currency",
    "CUP in an item name only proposes a currency",
    "ALL ITEMS after a total only proposes a currency",
    "a slash-separated prefix label leaves the total open",
    "a slash-separated suffix label leaves the total open",
    "a split slash-separated label leaves the total open",
    "an assumed USD currency suggests month first",
    "a USD date line cannot supply the fallback price",
    "change in EUR cannot settle two GBP totals",
    "GBP change cannot settle a EUR total",
    "TRANSACTION AMOUNT leaves the conversion open",
    "unmarked conversion pair stays open",
    "a differing charge in the merchant currency leaves the conversion open",
    "disagreeing charged amounts stay open",
    "an exchange rate cannot label an unmarked total",
    "a bureau rate note supplies no currency",
    "a rate cannot be the fallback total",
    "a foreign TRANSACTION AMOUNT leaves the conversion open without a rate",
    "an unmarked merchant total beside a bare conversion pair stays open",
    "repeated charge labels in different currencies stay open",
    "EXCH RATE supplies no currency evidence",
    "FX RATE supplies no currency evidence",
    "RATE: supplies no currency evidence",
    "Wechselkurs supplies no currency evidence",
    "Umrechnungskurs supplies no currency evidence",
    "TAUX DE CHANGE supplies no currency evidence",
    "a bare exchange equation supplies no currency evidence",
    "an FX rate cannot be the fallback total",
  ];
  assert.deepEqual(openByHome, { EUR: open, GBP: open, USD: open });
});

test("a later component on the total row leaves the first price as a proposal", () => {
  for (const { input, total } of receiptComponentCases()) for (const home of receiptHomes) {
    const reading = readReceipt({ ...input, assumedCurrency: home });
    assert.deepEqual([reading.total, reading.sure.total], [total, false],
      `${home} / ${input.observations.slice(1).map(({ text }) => text).join(" | ")}`);
  }
});

test("a separate digit group leaves the no-option amount as a proposal", () => {
  for (const input of receiptSeparatedDigitCases()) for (const home of receiptHomes) {
    const reading = readReceipt({ ...input, assumedCurrency: home });
    assert.deepEqual([reading.total, reading.sure.total], [readReceipt(input).total, false],
      `${home} / ${input.observations.slice(1).map(({ text }) => text).join(" | ")}`);
  }
});

test("a total row with several prices asks with the price by its last total word", () => {
  const failures: string[] = [];
  for (const { input, total } of receiptMultiPriceCases()) for (const home of receiptHomes) {
    const reading = readReceipt({ ...input, assumedCurrency: home });
    if (reading.total !== total || reading.sure.total) {
      const label = input.observations.slice(1).map(({ text }) => text).join(" | ");
      failures.push(`${home} / ${label}: expected ${total} and an amount check, read ${reading.total}, sure ${reading.sure.total}`);
    }
  }
  for (const home of receiptHomes) {
    const reading = pair(read(home, receiptMultiPriceCharge));
    if (JSON.stringify(reading) !== JSON.stringify([18.5, "GBP", false, "stated"])) {
      failures.push(`${home} / ${receiptMultiPriceCharge.join(" / ")}: expected GBP 18.50 stated with an amount check, read ${reading.join(", ")}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("an open conversion preselects the gross total on a row with net and tax amounts", () => {
  for (const lines of receiptOpenGrossCases) for (const home of receiptHomes) {
    assert.deepEqual(pair(read(home, lines)), [25, lines.some((line) => line === "Currency: EUR") ? "EUR" : home,
      false, "ambiguous"], lines.join(" / "));
  }
});

test("ordinary words on a dollar slip do not change the date order", () => {
  // A detached code alone is no stronger than a word in a return policy.
  for (const text of ["ALL SALES FINAL", "TRY OUR TEA", "EUR", "CAD"]) {
    for (const items of [[], ["Tea USD 4.00"]]) for (const end of [[text, "TOTAL 20.00"], ["TOTAL 20.00", text]]) {
      const reading = read("USD", ["01/04/27", ...items, ...end]);
      assert.deepEqual([reading.date, reading.sure.date], ["2027-01-04", false], text);
    }
  }
});

test("ambiguous short receipt dates use the dollar home only without foreign evidence", () => {
  for (const extra of [[], ["Tea USD 4.00"], ["Tea $4.00"], ["Tea GBP 4.00"], ["£"], ["Currency: EUR"],
    ["Tea USD 4.00", "CCY CAD"], ["Tea 4.00 CAD"], ["Tea EUR 4.00"]]) {
    const receipt = ["01/04/27", ...extra, "TOTAL 20.00"];
    const foreign = extra.some((s) => /GBP|£|EUR|CAD/.test(s));
    for (const home of ["USD", "GBP", "EUR"]) {
      const reading = read(home, receipt);
      assert.equal(reading.date, home === "USD" && !foreign ? "2027-01-04" : "2027-04-01", receipt.join(" / "));
      assert.equal(reading.sure.date, false);
    }
  }
});

for (const home of receiptHomes) {
  test(`a tax table's net is never the total under ${home}`, () => {
    for (const [lines, total, currency, sure] of receiptTaxTableCases) check(home, lines, [total, currency, sure]);
    for (const [lines, total] of receiptTaxTableAlone) assert.equal(read(home, lines).total, total, lines.join(" / "));
  });

  test(`totals beside a tax table and numbers with spaces keep their reading under ${home}`, () => {
    for (const [lines, total, currency, sure] of [...receiptBesideTaxTable, ...receiptSpacedNumbers]) {
      const reading = read(home, lines);
      assert.deepEqual([reading.total, reading.currency, reading.sure.total], [total, currency, sure], lines.join(" / "));
    }
  });

  test(`a space behind the decimal mark under ${home}`, () => {
    for (const [lines, total, currency] of receiptSpacedDecimalCases) check(home, lines, [total, currency, false]);
    for (const line of receiptNoSpacedDecimal) assert.equal(read(home, ["Kaffee 2,80", line]).total, 2.8, line);
    for (const [day, sure] of [["28. 11. 2025", false], ["28. 11.2025 10:20", false], ["28.11.2025", true]] as const) {
      const reading = read(home, [day, "SUMME EUR 4, 15"]);
      assert.deepEqual([reading.date, reading.sure.date], ["2025-11-28", sure], day);
    }
    const [voucher, header, discount] = receiptOtherSpacedDates.map((lines) => read(home, lines));
    assert.deepEqual([voucher.date, voucher.sure.date, voucher.total, voucher.sure.total], [null, false, 5, true]);
    assert.deepEqual([header.date, header.shop, header.categoryId, header.sure.shop, header.total, header.sure.total],
      [null, "Bäckerei Morgenrot 28. 11. 2025", "coffee-snacks", true, 5, true]);
    assert.deepEqual([discount.date, discount.shop, discount.total, discount.sure.total], [null, "Quarzstadt Markt", 5, true]);
  });
}
