// Receipts and their currency, tested from the rule rather than from the reader's code: for every receipt the reading is
// either sure and right (the exact amount and code, `currencySource: "stated"`) or open (any other source, so the app
// asks before saving). A reading that is sure and wrong fails, also when the wrong code is the home currency.
//
// The home currency reaches the receipt reader as `assumedCurrency`, the only input it has for it; every table runs
// under EUR, GBP and USD homes, the shared symbols under more. Everything here is invented (Quarzstadt shops).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import type { ReceiptReading } from "./index.js";
import { readReceiptCase as readReceipt } from "./testing/receipt-case-reader.js";

const HOMES = ["EUR", "GBP", "USD"] as const;

type Pair = { total: number; currency: string };
// stated: sure and exactly this pair. open: not stated; truth, when known, is what was paid, so a stated reading of
// anything else is sure and wrong. either: stated only with this pair. amountOpen: the amount stays unsure
// (`sure.total` false); a stated currency must still be this one.
type Expect =
  | { stated: Pair }
  | { open: true; truth?: { currency: string; total?: number } }
  | { either: Pair }
  | { amountOpen: string };

const observations = (lines: readonly string[]) =>
  ["Quarzstadt Markt", ...lines].map((text, i) => ({ text, x: 0.05, y: 0.05 + i * 0.03, width: 0.9, height: 0.02 }));
const read = (lines: readonly string[], home: string, codes?: readonly string[]) =>
  readReceipt({ observations: observations(lines), assumedCurrency: home, ...(codes ? { codes } : {}) });
// The source as a plain string: the rule adds "symbol", which the type may not list yet.
const sourceOf = (reading: ReceiptReading): string | undefined => reading.currencySource;
const shown = (reading: ReceiptReading) =>
  `${sourceOf(reading)} ${reading.currency} ${reading.total} (sure total: ${reading.sure.total})`;

// Failure messages start with what went wrong, so a run can be sorted by it:
//   "sure and wrong:"      a stated reading whose code or sure amount is not the receipt's;
//   "sure, should ask:"    a stated reading where the receipt does not settle the currency;
//   "not stated:"          an open reading where the receipt states its currency;
//   "amount sure:"         a sure amount where a charged line contradicts it;
//   "proposal:"            an open reading with another source or preselection than the rule's.

/** The property every receipt must keep: a stated reading is a complete, right pair. */
function neverSureAndWrong(reading: ReceiptReading, truth: Pair | null, label: string) {
  if (sourceOf(reading) !== "stated") return;
  assert.notEqual(reading.currency, null, `sure and wrong: ${label}: stated without a code`);
  assert.ok(truth, `sure, should ask: ${label}: reads ${shown(reading)}`);
  assert.equal(reading.currency, truth.currency, `sure and wrong: ${label}: reads ${shown(reading)}`);
  if (reading.sure.total) assert.equal(reading.total, truth.total, `sure and wrong: ${label}: reads ${shown(reading)}`);
}

function check(lines: readonly string[], home: string, expect: Expect, label: string, codes?: readonly string[]) {
  const reading = read(lines, home, codes);
  assertReading(reading, expect, label);
  return reading;
}

function assertReading(reading: ReceiptReading, expect: Expect, label: string) {
  if ("stated" in expect) {
    neverSureAndWrong(reading, expect.stated, label);
    assert.deepEqual([sourceOf(reading), reading.total, reading.currency, reading.sure.total],
      ["stated", expect.stated.total, expect.stated.currency, true], `not stated: ${label}: reads ${shown(reading)}`);
  } else if ("open" in expect) {
    const truth = expect.truth;
    if (truth && sourceOf(reading) === "stated") {
      const amountRight = truth.total === undefined || !reading.sure.total || reading.total === truth.total;
      assert.ok(reading.currency === truth.currency && amountRight, `sure and wrong: ${label}: reads ${shown(reading)}`);
    }
    neverSureAndWrong(reading, null, label);
  } else if ("either" in expect) {
    neverSureAndWrong(reading, expect.either, label);
  } else {
    if (sourceOf(reading) === "stated") assert.equal(reading.currency, expect.amountOpen, `sure and wrong: ${label}: reads ${shown(reading)}`);
    assert.equal(reading.sure.total, false, `amount sure: ${label}: reads ${shown(reading)}`);
  }
}

const name = (lines: readonly string[]) => lines.map((l) => JSON.stringify(l)).join(" / ");

// ── The total's own line ─────────────────────────────────────────────────────────────────────────────────────

// Amounts per code as an English and a German receipt print them.
const AMOUNTS: Record<string, { en: string; de: string; value: number }> = {
  EUR: { en: "12.50", de: "12,50", value: 12.5 },
  GBP: { en: "12.50", de: "12,50", value: 12.5 },
  USD: { en: "12.50", de: "12,50", value: 12.5 },
  CHF: { en: "12.50", de: "12,50", value: 12.5 },
  SEK: { en: "12.50", de: "12,50", value: 12.5 },
  INR: { en: "12.50", de: "12,50", value: 12.5 },
  NZD: { en: "12.50", de: "12,50", value: 12.5 },
  BGN: { en: "12.50", de: "12,50", value: 12.5 },
  JPY: { en: "1250", de: "1250", value: 1250 },
  KWD: { en: "12.750", de: "12,750", value: 12.75 },
};
const TOTAL_WORDS = [
  { word: "TOTAL", style: "en" as const, codes: Object.keys(AMOUNTS) },
  { word: "SUMME", style: "de" as const, codes: ["EUR", "GBP", "CHF", "JPY"] },
  { word: "TOTAAL", style: "de" as const, codes: ["EUR", "GBP", "CHF", "JPY"] },
];
// The rule says nothing about how a receipt prints whole or three-decimal amounts, so for these codes only the
// property is asserted: stated means this exact amount.
const DIGITS_OPEN = new Set(["JPY", "KWD"]);
const UNIT_PLACES = {
  "before the price": (unit: string, amount: string) => `${unit} ${amount}`,
  "after the price": (unit: string, amount: string) => `${amount} ${unit}`,
  "touching the price": (unit: string, amount: string) => `${unit}${amount}`,
};
// What may stand beyond the unit: the line's edge, tax words, a tax class letter.
const TRAILERS = ["", " INCL VAT", " A"];

describe("receipts: a code on the total's own line states the currency", () => {
  for (const home of HOMES) for (const { word, style, codes } of TOTAL_WORDS) for (const code of codes) {
    for (const [place, write] of Object.entries(UNIT_PLACES)) for (const trailer of TRAILERS) {
      const amount = AMOUNTS[code];
      const line = `${word} ${write(code, amount[style])}${trailer}`;
      const pair = { total: amount.value, currency: code };
      const outcome = DIGITS_OPEN.has(code) ? `stated only as ${code} ${amount.value}` : `${code} ${amount.value}, stated`;
      test(`${JSON.stringify(line)} is ${outcome} (code ${place}, ${home} home)`, () => {
        check([`BREAD ${style === "en" ? "3.00" : "3,00"}`, line], home, DIGITS_OPEN.has(code) ? { either: pair } : { stated: pair }, line);
      });
    }
  }
});

describe("receipts: other words beyond the total's unit leave it unstated", () => {
  for (const home of HOMES) for (const code of Object.keys(AMOUNTS)) {
    const amount = AMOUNTS[code].en;
    for (const trailer of [" THANK YOU", " SEE YOU SOON"]) {
      const line = `TOTAL ${amount} ${code}${trailer}`;
      test(`${JSON.stringify(line)} is not a stated total (${home} home)`, () => {
        check([line], home, { open: true }, line);
      });
    }
    const before = `TOTAL ${code} ${amount} THANK YOU`;
    test(`${JSON.stringify(before)} is stated only as ${code} (${home} home)`, () => {
      check([before], home, { either: { total: AMOUNTS[code].value, currency: code } }, before);
    });
  }
});

// ── Symbols ──────────────────────────────────────────────────────────────────────────────────────────────────

const STATING_SYMBOLS = [["€", "EUR"], ["£", "GBP"], ["CA$", "CAD"], ["A$", "AUD"], ["US$", "USD"]] as const;
// Homes for the symbol tables: the three, and homes that share a symbol.
const SYMBOL_HOMES = ["EUR", "GBP", "USD", "CAD", "AUD", "NZD", "JPY", "CNY", "SEK", "NOK", "DKK", "ISK"] as const;

describe("receipts: €, £, CA$, A$ and US$ on the total's line state their currency", () => {
  for (const home of SYMBOL_HOMES) for (const [symbol, code] of STATING_SYMBOLS) {
    for (const line of [`TOTAL ${symbol}12.50`, `TOTAL ${symbol} 12.50`, `TOTAL 12.50 ${symbol}`, `TOTAL ${symbol}12.50 INCL VAT`]) {
      test(`${JSON.stringify(line)} is ${code} 12.5, stated (${home} home)`, () => {
        check(["BREAD 3.00", line], home, { stated: { total: 12.5, currency: code } }, line);
      });
    }
  }
  for (const home of HOMES) for (const line of ["SUMME 12,50 €", "SUMME 12,50€", "SUMME € 12,50"]) {
    test(`${JSON.stringify(line)} is EUR 12.5, stated (${home} home)`, () => {
      check(["Brot 3,00", line], home, { stated: { total: 12.5, currency: "EUR" } }, line);
    });
  }
});

const DOLLAR_HOMES = new Set(["USD", "CAD", "AUD", "NZD"]);
const KRONE_HOMES = new Set(["SEK", "NOK", "DKK", "ISK"]);
type SharedSymbol = {
  lines: string[];
  // The preselected amount, where the rule fixes it (it says nothing about how whole yen are printed).
  value?: number;
  proposal: (home: string) => { codes: (string | null)[]; sources: string[] };
  // A known limit: the proposal is not read yet (the line still stays open).
  todo?: string;
};
const SHARED_SYMBOLS: SharedSymbol[] = [
  {
    value: 12.5, lines: ["TOTAL $12.50", "TOTAL $ 12.50", "TOTAL 12.50 $", "TOTAL $12.50 INCL VAT"],
    proposal: (home) => ({ codes: [DOLLAR_HOMES.has(home) ? home : "USD"], sources: ["symbol"] }),
  },
  {
    lines: ["TOTAL ¥1250", "TOTAL ¥ 1250", "TOTAL ¥1,250", "TOTAL 1250 ¥"],
    todo: "known limit: a total in whole units (¥1250) is not found yet; the person types the amount",
    proposal: (home) => ({ codes: [home === "JPY" || home === "CNY" ? home : "JPY"], sources: ["symbol"] }),
  },
  {
    value: 125, lines: ["TOTAL 125.00 kr", "TOTAL kr 125.00", "TOTAL 125,00 kr", "TOTAL kr125.00"],
    // Outside a krone home the reader keeps its own convention, which may find no krone at all; the rule names no
    // source for that case, so "ambiguous" with no code is accepted there.
    proposal: (home) => KRONE_HOMES.has(home)
      ? { codes: [home], sources: ["symbol"] }
      : { codes: [...KRONE_HOMES, null], sources: ["symbol", "ambiguous"] },
  },
];

describe("receipts: a bare $, ¥ or kr on the total's line states nothing alone", () => {
  for (const home of SYMBOL_HOMES) for (const { value, lines, proposal, todo } of SHARED_SYMBOLS) for (const line of lines) {
    const { codes, sources } = proposal(home);
    test(`${JSON.stringify(line)} stays open (${home} home)`, () => {
      check(["BREAD 3.00", line], home, { open: true }, line);
    });
    test(`${JSON.stringify(line)} proposes ${codes.map((c) => c ?? "no code").join(" or ")} as a ${sources.join(" or ")} (${home} home)`, { todo }, () => {
      const reading = read(["BREAD 3.00", line], home);
      const label = `proposal: ${line}: reads ${shown(reading)}`;
      assert.ok(sources.includes(sourceOf(reading) ?? ""), label);
      assert.ok(codes.includes(reading.currency), label);
      if (value !== undefined) assert.equal(reading.total, value, label);
    });
  }
});

// ── No evidence, a label line, a register code ───────────────────────────────────────────────────────────────

describe("receipts: no currency anywhere is the home currency, assumed", () => {
  for (const home of HOMES) for (const lines of [["TOTAL 12.50"], ["BREAD 12.50", "TOTAL 12.50 A"], ["Brot 12,50", "SUMME 12,50"]]) {
    test(`${name(lines)} is ${home} 12.5, assumed and open (${home} home)`, () => {
      const reading = check(lines, home, { open: true }, name(lines));
      assert.deepEqual([sourceOf(reading), reading.currency, reading.total], ["assumed", home, 12.5], name(lines));
    });
  }
});

describe("receipts: a currency label line states the currency", () => {
  for (const home of HOMES) for (const code of ["EUR", "GBP", "USD", "CHF", "SEK"]) {
    for (const label of [`CURRENCY: ${code}`, `CURRENCY ${code}`]) {
      for (const lines of [[label, "BREAD 12.50", "TOTAL 12.50"], ["BREAD 12.50", "TOTAL 12.50", label]]) {
        test(`${name(lines)} is ${code} 12.5, stated (${home} home)`, () => {
          check(lines, home, { stated: { total: 12.5, currency: code } }, name(lines));
        });
      }
    }
  }
});

const receiptFixture = async (file: string) =>
  JSON.parse(await readFile(new URL(`fixtures/receipts/${file}`, import.meta.url), "utf8")) as {
    observations: { text: string; x: number; y: number; width: number; height: number }[]; codes?: string[];
  };

describe("receipts: a register code states EUR", () => {
  for (const home of HOMES) {
    test(`the register code's EUR 40.5 wins over a printed "TOTAL £41.50" (${home} home)`, async () => {
      const { codes } = await receiptFixture("de-register-code.json");
      check(["TOTAL £41.50"], home, { stated: { total: 40.5, currency: "EUR" } }, "register code", codes);
    });
    for (const file of ["de-register-code.json", "vision-capture.json", "vision-capture-two-pages.json"]) {
      test(`${file} is EUR from its register code, stated (${home} home)`, async () => {
        const reading = readReceipt({ ...(await receiptFixture(file)), assumedCurrency: home });
        assert.deepEqual([reading.from, reading.currency, sourceOf(reading)], ["code", "EUR", "stated"], file);
      });
    }
  }
});

// ── Codes as item words and units on other prices ────────────────────────────────────────────────────────────

// Item names that are also currency codes (a pen, a cup, a mop, gel, a top ...).
const ITEM_CODES = ["PEN", "CUP", "MOP", "GEL", "TOP", "ALL", "SOS", "CAD", "TRY"];
const ITEM_LINES = {
  "next to its price": (code: string) => [`${code} 2.00`, "BREAD 3.00"],
  "as the item's first word": (code: string) => [`${code} REFILL 2.00`, "BREAD 3.00"],
  "inside the item's name": (code: string) => [`BLUE ${code} 2.00`, "BREAD 3.00"],
  "on the only item, equal to the total": (code: string) => [`${code} 5.00`],
};
const ITEM_TOTALS: [string, Expect][] = [
  ["TOTAL 5.00", { open: true }],
  ["TOTAL 5.00 GBP", { stated: { total: 5, currency: "GBP" } }],
  ["TOTAL €5.00", { stated: { total: 5, currency: "EUR" } }],
];

describe("receipts: a code in an item's line never states the total's currency", () => {
  for (const home of HOMES) for (const code of ITEM_CODES) for (const [where, items] of Object.entries(ITEM_LINES)) {
    for (const [total, expect] of ITEM_TOTALS) {
      const lines = [...items(code), total];
      const outcome = "stated" in expect ? `${expect.stated.currency}, stated` : "open";
      test(`${code} ${where}, ${JSON.stringify(total)}: ${outcome} (${home} home)`, () => {
        check(lines, home, expect, name(lines));
      });
    }
  }
});

const UNIT_ITEMS = {
  "code before": (code: string) => [`APPLES ${code} 3.50`, `BREAD ${code} 4.50`],
  "code after": (code: string) => [`APPLES 3.50 ${code}`, `BREAD 4.50 ${code}`],
};
const SIGNED_ITEMS: [string, string][] = [["€", "EUR"], ["£", "GBP"]];

describe("receipts: units on other prices give a preselected proposal, never a stated total", () => {
  for (const home of HOMES) {
    const itemSets: [string, string[]][] = [
      ...["CHF", "GBP", "USD", "EUR", "SEK"].flatMap((code) =>
        Object.entries(UNIT_ITEMS).map(([how, items]) => [code, items(code)] as [string, string[]])),
      ...SIGNED_ITEMS.map(([sign, code]) => [code, [`APPLES ${sign}3.50`, `BREAD ${sign}4.50`]] as [string, string[]]),
    ];
    for (const [code, items] of itemSets) {
      const lines = [...items, "TOTAL 8.00"];
      test(`${name(lines)} stays open (${home} home)`, () => {
        check(lines, home, { open: true }, name(lines));
      });
      test(`${name(lines)} preselects ${code} 8 as inferred (${home} home)`, () => {
        const reading = read(lines, home);
        assert.deepEqual([sourceOf(reading), reading.currency, reading.total], ["inferred", code, 8],
          `proposal: ${name(lines)}: reads ${shown(reading)}`);
      });
      const stated = [...items, "TOTAL GBP 8.00"];
      test(`${name(stated)} is GBP 8, stated by its total (${home} home)`, () => {
        check(stated, home, { stated: { total: 8, currency: "GBP" } }, name(stated));
      });
    }
    for (const conflicting of [["APPLES CHF 3.50", "BREAD GBP 4.50", "TOTAL 8.00"], ["APPLES 3.50 CHF", "BREAD 4.50 GBP", "TOTAL 8.00"]]) {
      test(`${name(conflicting)} is ambiguous (${home} home)`, () => {
        const reading = check(conflicting, home, { open: true }, name(conflicting));
        assert.equal(sourceOf(reading), "ambiguous", `proposal: ${name(conflicting)}: reads ${shown(reading)}`);
      });
    }
    for (const lines of [
      ["BREAD 8.00", "VAT 20% 1.33 GBP", "TOTAL 8.00"],
      ["BREAD 8.00", "TOTAL 8.00", "CASH GBP 10.00", "CHANGE GBP 2.00"],
      ["BREAD 8.00", "SUBTOTAL 6.67 GBP", "TOTAL 8.00"],
    ]) {
      test(`${name(lines)} stays open (${home} home)`, () => {
        check(lines, home, { open: true }, name(lines));
      });
    }
  }
});

describe("receipts: units on other prices never set the date order", () => {
  for (const home of HOMES) for (const units of [["USD 3.50", "USD 4.50"], ["$3.50", "$4.50"], ["3.50 CHF", "4.50 CHF"], ["£3.50", "£4.50"]]) {
    // Under dollars a slip without any unit is read as American, month first. A foreign unit takes that away.
    const foreign = home === "USD" && !units[0].includes("USD") && !units[0].includes("$");
    const like = foreign ? "day first, not as the American slip with bare prices" : "the same as with bare prices";
    test(`03/04/2026 with items ${units.join(", ")} reads ${like} (${home} home)`, () => {
      const withUnits = read(["03/04/2026", `APPLES ${units[0]}`, `BREAD ${units[1]}`, "TOTAL 8.00"], home);
      const bare = read(["03/04/2026", "APPLES 3.50", "BREAD 4.50", "TOTAL 8.00"], home);
      assert.equal(bare.date, home === "USD" ? "2026-03-04" : "2026-04-03");
      assert.equal(withUnits.date, foreign ? "2026-04-03" : bare.date);
      assert.equal(withUnits.sure.date, false);
    });
  }
});

// ── Card-terminal conversion slips ───────────────────────────────────────────────────────────────────────────

// [the total's currency, the card's currency]: the wrong code is the home in some homes, in others not.
const SLIP_PAIRS = [["EUR", "GBP"], ["GBP", "EUR"], ["USD", "EUR"], ["EUR", "USD"], ["CHF", "GBP"]] as const;
const CHARGED_WORDS = ["CARDHOLDER CHARGED", "AMOUNT CHARGED"];
const PAYMENT_WORDS = ["BILLING AMOUNT", "YOU PAY", "CARD AMOUNT", "TRANSACTION AMOUNT"];
const PLACES = ["above", "below"] as const;
const around = (total: string, others: readonly string[], place: "above" | "below") =>
  place === "above" ? [...others, total] : [total, ...others];

type SlipCase = { title: string; lines: string[]; expect: Expect; preselect?: Pair };
function slipCases(local: string, card: string): SlipCase[] {
  const total = `TOTAL ${local} 20.00`;
  const first: Pair = { total: 20, currency: local };
  const paid: Pair = { total: 18.5, currency: card };
  const rate = `EXCHANGE RATE 1 ${local} = 0.9250 ${card}`;
  const cases: SlipCase[] = [];
  for (const word of CHARGED_WORDS) for (const place of PLACES) {
    for (const [shape, line] of [["code first", `${word} ${card} 18.50`], ["code last", `${word} 18.50 ${card}`]]) {
      for (const withRate of [false, true]) {
        cases.push({
          title: `one complete "${word}" line (${shape}) ${place} the total${withRate ? ", with a rate line" : ""}: ${card} 18.5, stated`,
          lines: around(total, withRate ? [line, rate] : [line], place), expect: { stated: paid },
        });
      }
    }
    cases.push({
      title: `"${word}" split from its price ${place} the total: open`,
      lines: around(total, [word, `${card} 18.50`], place), expect: { open: true, truth: paid }, preselect: first,
    });
    cases.push({
      title: `"${word}" with a code but no price ${place} the total: open`,
      lines: around(total, [`${word} ${card}`], place), expect: { open: true, truth: { currency: card } }, preselect: first,
    });
    cases.push({
      title: `"${word}" with a price but no code and a rate line ${place} the total: open`,
      lines: around(total, [`${word} 18.50`, rate], place), expect: { open: true, truth: paid }, preselect: first,
    });
    cases.push({
      title: `"${word}" with a price but no code ${place} the total: the amount stays unsure`,
      lines: around(total, [`${word} 18.50`], place), expect: { amountOpen: local },
    });
  }
  for (const word of PAYMENT_WORDS) for (const place of PLACES) {
    cases.push({
      title: `a "${word}" line in ${card} ${place} the total: open`,
      lines: around(total, [`${word} ${card} 18.50`], place), expect: { open: true, truth: paid }, preselect: first,
    });
  }
  for (const place of PLACES) {
    const charged = `CARDHOLDER CHARGED ${card} 18.50`;
    for (const [what, other] of [
      ["a second charged line with another amount", `AMOUNT CHARGED ${card} 18.60`],
      ["a charged line in a third currency", `AMOUNT CHARGED SEK 215.00`],
      ["a billing line with another amount", `BILLING AMOUNT ${card} 18.60`],
    ]) {
      cases.push({
        title: `a charged line contradicted by ${what}, ${place} the total: open`,
        lines: around(total, [charged, other], place), expect: { open: true, truth: { currency: card } }, preselect: first,
      });
    }
    cases.push({
      title: `a tip in ${local} and one complete charged line ${place} the total: stated only as ${card} 20.35`,
      lines: around(total, [`TIP ${local} 2.00`, `CARDHOLDER CHARGED ${card} 20.35`], place), expect: { either: { total: 20.35, currency: card } },
    });
  }
  for (const [title, lines, truth] of [
    ["only a rate line with both codes: open", [total, rate], { currency: card }],
    ["only a rate line without codes: open", [total, "EXCHANGE RATE 0.9250"], undefined],
    [`equal amounts in ${local} and ${card} on a card amount line: open`, [total, `CARD AMOUNT ${card} 20.00`], { currency: card, total: 20 }],
  ] as const) {
    cases.push({ title, lines: [...lines], expect: { open: true, ...(truth ? { truth } : {}) }, preselect: first });
  }
  cases.push({
    title: `equal amounts in ${local} and ${card} on a charged line: stated only as ${card} 20`,
    lines: [total, `CARDHOLDER CHARGED ${card} 20.00`], expect: { either: { total: 20, currency: card } },
  });
  return cases;
}

describe("receipts: a conversion slip is sure only with one complete, uncontradicted charged line", () => {
  for (const home of HOMES) for (const [local, card] of SLIP_PAIRS) for (const slip of slipCases(local, card)) {
    test(`${local} total, ${card} card: ${slip.title} (${home} home)`, () => {
      check(slip.lines, home, slip.expect, name(slip.lines));
    });
    if (slip.preselect) {
      const { total, currency } = slip.preselect;
      test(`${local} total, ${card} card: ${slip.title.replace(/: open$/, "")}: preselects ${currency} ${total} (${home} home)`, () => {
        const reading = read(slip.lines, home);
        assert.deepEqual([reading.total, reading.currency], [total, currency], `proposal: ${name(slip.lines)}: reads ${shown(reading)}`);
      });
    }
  }
});

// ── One currency: charges, tips and change ───────────────────────────────────────────────────────────────────

function oneCurrencyCases(code: string, other: string): { title: string; lines: string[]; expect: Expect }[] {
  const total = `TOTAL ${code} 20.00`;
  const cases: { title: string; lines: string[]; expect: Expect }[] = [];
  for (const word of CHARGED_WORDS) {
    cases.push(
      { title: `a ${code} tip explains "${word}" 22.00: ${code} 22, stated`, lines: [total, `TIP ${code} 2.00`, `${word} ${code} 22.00`],
        expect: { stated: { total: 22, currency: code } } },
      { title: `"${word}" 22.00 without a tip: the amount stays unsure`, lines: [total, `${word} ${code} 22.00`],
        expect: { amountOpen: code } },
      { title: `a ${other} tip does not explain "${word}" ${code} 22.00: the amount stays unsure`,
        lines: [total, `TIP ${other} 2.00`, `${word} ${code} 22.00`], expect: { amountOpen: code } },
      { title: `"${word}" equal to the total: ${code} 20, stated`, lines: [total, `${word} ${code} 20.00`],
        expect: { stated: { total: 20, currency: code } } },
    );
  }
  cases.push(
    { title: `a card amount line of 22.00: the amount stays unsure`, lines: [total, `CARD AMOUNT ${code} 22.00`], expect: { amountOpen: code } },
    { title: `cash and change in ${code}: ${code} 17.5, stated`, lines: [`TOTAL ${code} 17.50`, `CASH ${code} 20.00`, `CHANGE ${code} 2.50`],
      expect: { stated: { total: 17.5, currency: code } } },
  );
  return cases;
}

describe("receipts: tips, change and equal totals count only within one currency", () => {
  for (const home of HOMES) for (const [code, other] of [["EUR", "GBP"], ["GBP", "EUR"], ["USD", "EUR"], ["CHF", "USD"]]) {
    for (const c of oneCurrencyCases(code, other)) {
      test(`${c.title} (${home} home)`, () => { check(c.lines, home, c.expect, name(c.lines)); });
    }
  }
});

// ── Whole units ──────────────────────────────────────────────────────────────────────────────────────────────

// The rule fixes which codes are whole (`hasWholeCurrencyUnits`), not how a receipt prints them, so only the property
// is asserted: a stated whole-unit total has the whole amount, never a hundredth of it.
describe("receipts: whole-unit codes are never stated with a fraction of their amount", () => {
  for (const home of HOMES) for (const [line, total, currency] of [
    ["TOTAL JPY 1,250", 1250, "JPY"], ["TOTAL 1.250 JPY", 1250, "JPY"], ["TOTAL JPY 1250", 1250, "JPY"], ["TOTAL ¥1,250", 1250, "JPY"],
    ["TOTAL KRW 12,500", 12500, "KRW"], ["TOTAL 12.500 KRW", 12500, "KRW"], ["TOTAL JPY 1250.00", 1250, "JPY"],
  ] as const) {
    test(`${JSON.stringify(line)} is stated only as ${currency} ${total} (${home} home)`, () => {
      check(["ITEM 1", line], home, { either: { total, currency } }, line);
    });
  }
});

// ── Fixed rows: the checked examples and the receipt fixtures ────────────────────────────────────────────────

describe("receipts: checked examples", () => {
  const rows: [string, string[], Expect][] = [
    ["a CHF total with a VAT trailer is stated CHF", ["TOTAL 25.00 CHF INCL VAT"], { stated: { total: 25, currency: "CHF" } }],
    ["a GBP charged line above a EUR total wins", ["CARDHOLDER CHARGED GBP 18.54", "TOTAL EUR 20.00"], { stated: { total: 18.54, currency: "GBP" } }],
    ["a CHF total with its EUR equivalent stays open", ["Total CHF 25.00", "EUR 23.40"], { open: true }],
    ["an NZD item price does not make a GBP receipt a slip", ["KIWI MAGNET NZD 4.00", "BREAD 8.50", "TOTAL GBP 12.50"],
      { stated: { total: 12.5, currency: "GBP" } }],
    ["ALL at the end of the total line is a stated lek total", ["TOTAL 12.50 ALL"], { stated: { total: 12.5, currency: "ALL" } }],
    ["total words with ALL in them leave the £ stated", ["TOTAL FOR ALL ITEMS £12.50"], { stated: { total: 12.5, currency: "GBP" } }],
    ["a greeting line supplies no currency", ["TRY OUR APP", "TOTAL 12.50"], { open: true }],
  ];
  for (const home of HOMES) for (const [title, lines, expect] of rows) {
    test(`${title} (${home} home)`, () => { check(lines, home, expect, name(lines)); });
  }
  for (const home of HOMES) {
    test(`a CHF total with its EUR equivalent preselects CHF 25 (${home} home)`, () => {
      const reading = read(["Total CHF 25.00", "EUR 23.40"], home);
      assert.deepEqual([reading.total, reading.currency], [25, "CHF"], `proposal: reads ${shown(reading)}`);
    });
  }
});

// The receipt fixtures: what each one prints on its total line.
const FIXTURES: [string, Expect][] = [
  ["ch-francs.json", { stated: { total: 25, currency: "CHF" } }],
  ["en-uk.json", { stated: { total: 12.5, currency: "GBP" } }],
  ["fr.json", { stated: { total: 20, currency: "EUR" } }],
  ["de-petrol.json", { stated: { total: 75, currency: "EUR" } }],
  ["de-drugstore.json", { stated: { total: 11.9, currency: "EUR" } }],
  ["en-us.json", { open: true, truth: { currency: "USD", total: 25 } }],
  ["it.json", { open: true, truth: { currency: "EUR" } }],
  ["nl.json", { open: true, truth: { currency: "EUR" } }],
  ["pt.json", { open: true, truth: { currency: "EUR" } }],
  ["de-bakery-cash.json", { open: true, truth: { currency: "EUR" } }],
  ["de-restaurant-tip.json", { open: true, truth: { currency: "EUR" } }],
  ["es.json", { either: { total: 35, currency: "EUR" } }],
  ["de-supermarket-card.json", { either: { total: Number.NaN, currency: "EUR" } }],
  ["de-noisy.json", { either: { total: Number.NaN, currency: "EUR" } }],
  ["de-long-two-pages.json", { either: { total: Number.NaN, currency: "EUR" } }],
];

describe("receipts: the receipt fixtures", () => {
  for (const home of HOMES) for (const [file, expect] of FIXTURES) {
    const outcome = "stated" in expect ? `${expect.stated.currency} ${expect.stated.total}, stated` : "open" in expect ? "open" : "stated only as EUR";
    test(`${file}: ${outcome} (${home} home)`, async () => {
      const reading = readReceipt({ ...(await receiptFixture(file)), assumedCurrency: home });
      if (!("either" in expect)) assertReading(reading, expect, file);
      else if (sourceOf(reading) === "stated") {
        // The fixtures' totals without a known value are checked for their code only.
        assert.equal(reading.currency, expect.either.currency, `sure and wrong: ${file}: reads ${shown(reading)}`);
        if (!Number.isNaN(expect.either.total)) assert.equal(reading.total, expect.either.total, `sure and wrong: ${file}: reads ${shown(reading)}`);
      }
    });
  }
  for (const home of HOMES) {
    test(`en-us.json proposes USD 25 as a symbol (${home} home)`, async () => {
      const reading = readReceipt({ ...(await receiptFixture("en-us.json")), assumedCurrency: home });
      assert.deepEqual([sourceOf(reading), reading.currency, reading.total], ["symbol", "USD", 25], `proposal: reads ${shown(reading)}`);
    });
  }
});

// ── One decision: what a reading says fits together ──────────────────────────────────────────────────────────

describe("receipts: a reading's currency, source and total fit together", () => {
  const samples = [
    ["TOTAL 12.50"], ["TOTAL GBP 12.50"], ["TOTAL $12.50"], ["TOTAL 125.00 kr"], ["APPLES CHF 3.50", "BREAD GBP 4.50", "TOTAL 8.00"],
    ["TOTAL EUR 20.00", "BILLING AMOUNT GBP 18.50"], ["CARDHOLDER CHARGED GBP 18.50", "TOTAL EUR 20.00"],
  ];
  for (const home of HOMES) for (const lines of samples) {
    test(`${name(lines)}: a source is given, a stated one with a code and a total (${home} home)`, () => {
      const reading = read(lines, home);
      const label = `decision: ${name(lines)}: reads ${shown(reading)}`;
      assert.ok(["stated", "symbol", "inferred", "assumed", "ambiguous"].includes(sourceOf(reading) ?? ""), label);
      if (sourceOf(reading) === "stated") assert.ok(reading.currency !== null && reading.total !== null, label);
      if (sourceOf(reading) !== "ambiguous") assert.notEqual(reading.currency, null, label);
    });
  }
});
