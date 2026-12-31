import { isReadableCurrency } from "../currencies.js";
import { RECEIPT_WORDS } from "../receipts/words.js";

export function receiptInput(...lines: readonly string[]) {
  return {
    observations: ["Quarzstadt Markt", ...lines].map((text, i) => ({
      text, x: 0.05, y: 0.05 + i * 0.03, width: 0.9, height: 0.02,
    })),
  };
}

export const receiptCurrencyCases = [
  { name: "total words do not supply a currency", lines: ["TOTAL FOR ALL ITEMS £12.50"], expected: [12.5, "GBP", true], source: "stated" },
  { name: "greeting words do not supply a currency", lines: ["TRY OUR APP", "TOTAL 12.50"], expected: [12.5, "GBP", true], source: "assumed" },
  { name: "BGN is a readable price suffix", lines: ["TOTAL 100.00 BGN"], expected: [100, "BGN", true], source: "stated" },
  { name: "INR can touch the amount", lines: ["TOTAL INR100.00"], expected: [100, "INR", true], source: "stated" },
  { name: "two prefix currencies on the total line preselect the first pair", lines: ["TOTAL EUR 25.00 USD 30.00"],
    expected: [25, "EUR", false], source: "ambiguous" },
  { name: "two suffix currencies on the total line preselect the first pair", lines: ["TOTAL 25.00 EUR 30.00 USD"],
    expected: [25, "EUR", false], source: "ambiguous" },
  { name: "a touching currency on the second price leaves the total open", lines: ["TOTAL 25.00 USD30.00"],
    expected: [25, "GBP", false], source: "ambiguous" },
  { name: "an unassigned unit between two prices leaves the total open", lines: ["TOTAL 25.00 USD 30.00"],
    expected: [25, "GBP", false], source: "ambiguous" },
  { name: "foreign prices below the selected total leave the reading open", lines: [
    "TOTAL 12.50 NZD", "USD 1.00", "USD 2.00", "USD 3.00", "USD 4.00",
  ], expected: [12.5, "NZD", false], source: "ambiguous" },
  { name: "conflicting units on the selected price stay open", lines: ["TOTAL EUR 25.00 USD"], expected: [25, null, true], source: "ambiguous" },
  { name: "the selected total determines date order", lines: ["USD 10.00", "03/04/2026", "TOTAL £12.50"],
    expected: [12.5, "GBP", true], source: "stated", date: "2026-04-03" },
  { name: "ALL can be a price suffix", lines: ["TOTAL 12.50 ALL"], expected: [12.5, "ALL", true], source: "stated" },
  { name: "INR can be a price suffix", lines: ["TOTAL 100.00 INR"], expected: [100, "INR", true], source: "stated" },
  { name: "AED can be a price suffix", lines: ["TOTAL 100.00 AED"], expected: [100, "AED", true], source: "stated" },
  { name: "CHF can be a price prefix", lines: ["Total CHF 25.00"], expected: [25, "CHF", true], source: "stated" },
  { name: "split CHF total label", lines: ["Tea 13.00", "Total CHF", "25.00"], expected: [25, "CHF", true], source: "stated" },
  { name: "split parenthesised EUR total label", lines: ["Tea 13.00", "TOTAL (€)", "35.00"], expected: [35, "EUR", true], source: "stated" },
  { name: "detached CHF cannot label the total", lines: ["CHF", "Tea 13.00", "Cake 12.00", "TOTAL 25.00"],
    expected: [25, "GBP", true], source: "assumed" },
  { name: "an explicit currency field states the currency", lines: ["Currency: CHF", "TOTAL 25.00"],
    expected: [25, "CHF", true], source: "stated" },
  { name: "agreeing item prices infer the currency", lines: ["Tea CHF 13.00", "Cake CHF 12.00", "TOTAL 25.00"],
    expected: [25, "CHF", true], source: "inferred" },
  { name: "disagreeing item prices leave an unmarked total open", lines: ["Tea CHF 13.00", "Cake EUR 12.00", "TOTAL 25.00"],
    expected: [25, null, true], source: "ambiguous" },
  { name: "kr without an ISO code or phone prefix stays open", lines: ["TOTAL 120,00 kr"],
    expected: [120, null, true], source: "ambiguous" },
  { name: "a detached ISO code proposes the currency for kr", lines: ["TOTAL 120,00 kr", "DKK", "Tel +46 8 000 000"],
    expected: [120, "DKK", true], source: "symbol" },
  { name: "the phone prefix proposes the currency for kr", lines: ["TOTAL 120,00 kr", "Tel +46 8 000 000"],
    expected: [120, "SEK", true], source: "symbol" },
  { name: "GEL in an item name only proposes a currency", lines: ["SHOWER GEL 2.50", "TOTAL 2.50"],
    expected: [2.5, "GEL", true], source: "inferred" },
  { name: "CUP in an item name only proposes a currency", lines: ["PAPER CUP 1.20", "TOTAL 1.20"],
    expected: [1.2, "CUP", true], source: "inferred" },
  { name: "ALL ITEMS after a total only proposes a currency", lines: ["TOTAL 12.50 ALL ITEMS"],
    expected: [12.5, "ALL", true], source: "inferred" },
  { name: "a slash-separated prefix label leaves the total open", lines: ["TOTAL (EUR/GBP) 12.50"],
    expected: [12.5, null, true], source: "ambiguous" },
  { name: "a slash-separated suffix label leaves the total open", lines: ["TOTAL 12.50 (EUR/GBP)"],
    expected: [12.5, null, true], source: "ambiguous" },
  { name: "a split slash-separated label leaves the total open", lines: ["TOTAL (EUR/GBP)", "12.50"],
    expected: [12.5, null, true], source: "ambiguous" },
  { name: "a trailing colon ends a split CHF total label", lines: ["Tea 35.00", "TOTAL CHF:", "25.00"],
    expected: [25, "CHF", true], source: "stated" },
  { name: "the total's own SEK resolves kr despite a NOK item", lines: ["Tea 20,00 NOK", "TOTAL SEK 120,00 kr"],
    expected: [120, "SEK", true], source: "stated" },
  // With no other currency on the slip, a dollar home suggests month first.
  { name: "an assumed USD currency suggests month first", lines: ["03/04/2026", "TOTAL 12.50"],
    assumed: "USD", expected: [12.5, "USD", true], source: "assumed", date: "2026-03-04" },
  { name: "a USD date line cannot supply the fallback price", lines: ["03/04/2026 14.32", "Tea USD 4.00"],
    expected: [4, "USD", false], source: "inferred", date: "2026-04-03" },
  { name: "a dotted line stays day-first on a USD receipt", lines: ["10.27.2026 14.32", "TOTAL USD 20.00"],
    expected: [20, "USD", true], source: "stated", date: null },
  { name: "change in EUR cannot settle two GBP totals", lines: [
    "TOTAL GBP 10.00", "TOTAL GBP 12.00", "CASH GIVEN GBP 20.00", "CHANGE EUR 10.00",
  ], expected: [10, "GBP", false], source: "ambiguous" },
  { name: "GBP change cannot settle a EUR total", lines: ["TOTAL EUR 12.00", "CASH GIVEN GBP 20.00", "CHANGE GBP 10.00"],
    expected: [12, "EUR", false], source: "ambiguous" },
  { name: "change in GBP can settle two GBP totals", lines: [
    "TOTAL GBP 10.00", "TOTAL GBP 12.00", "CASH GIVEN GBP 20.00", "CHANGE GBP 10.00",
  ], expected: [10, "GBP", true], source: "stated" },
] as const;

const terminal = ["TOTAL EUR 20.00", "EXCHANGE RATE 1 EUR = 0.9270 GBP"];

export const receiptConversionCases = [
  ...["CARDHOLDER CHARGED", "AMOUNT CHARGED"].map((label) => ({
    name: `${label} identifies the charged pair`, lines: [...terminal, `${label} GBP 18.54`],
    expected: [18.54, "GBP", true], source: "stated",
  })),
  { name: "TRANSACTION AMOUNT leaves the conversion open", lines: [...terminal, "TRANSACTION AMOUNT GBP 18.54"],
    expected: [20, "EUR", false], source: "ambiguous" },
  { name: "unmarked conversion pair stays open", lines: [...terminal, "GBP 18.54"],
    expected: [20, "EUR", false], source: "ambiguous" },
  { name: "a differing charge in the merchant currency leaves the conversion open", lines: [...terminal, "AMOUNT CHARGED EUR 19.00"],
    expected: [20, "EUR", false], source: "ambiguous" },
  { name: "disagreeing charged amounts stay open", lines: [...terminal, "AMOUNT CHARGED GBP 18.54", "TRANSACTION AMOUNT GBP 18.50"],
    expected: [20, "EUR", false], source: "ambiguous" },
  { name: "an exchange rate cannot label an unmarked total", lines: ["TOTAL 20.00", "EXCHANGE RATE 1 EUR = 0.9270 GBP"],
    expected: [20, "GBP", false], source: "ambiguous" },
  { name: "a bureau rate note supplies no currency", lines: ["TOTAL 20.00", "BUREAU NOTE: EXCHANGE RATE 1 CHF = 1.18 EUR"],
    expected: [20, "GBP", false], source: "ambiguous" },
  { name: "a rate cannot be the fallback total", lines: ["Tea 2.00", "BUREAU NOTE: EXCHANGE RATE 1 GBP = 3.40 PLN"],
    expected: [2, "GBP", false], source: "ambiguous" },
  ...["CARDHOLDER CHARGED", "AMOUNT CHARGED"].map((label) => ({
    name: `${label} identifies the charged pair without a rate`, lines: ["TOTAL EUR 20.00", `${label} GBP 18.54`],
    expected: [18.54, "GBP", true], source: "stated",
  })),
  { name: "a foreign TRANSACTION AMOUNT leaves the conversion open without a rate",
    lines: ["TOTAL EUR 20.00", "TRANSACTION AMOUNT GBP 18.54"], expected: [20, "EUR", false], source: "ambiguous" },
  { name: "an unmarked merchant total beside a bare conversion pair stays open",
    lines: ["TOTAL 20.00", terminal[1], "GBP 18.54"], expected: [20, "GBP", false], source: "ambiguous" },
  { name: "a labelled charge takes precedence over an unmarked merchant total",
    lines: ["TOTAL 20.00", terminal[1], "CARDHOLDER CHARGED GBP 18.54"], expected: [18.54, "GBP", true], source: "stated" },
  { name: "repeated charge labels in different currencies stay open",
    lines: [...terminal, "AMOUNT CHARGED GBP 18.54", "AMOUNT CHARGED EUR 20.00"],
    expected: [20, "EUR", false], source: "ambiguous" },
  { name: "a whole-yen charge is the paid amount",
    lines: ["TOTAL EUR 20.00", "EXCHANGE RATE 1 EUR = 160.00 JPY", "CARDHOLDER CHARGED JPY 3200"],
    expected: [3200, "JPY", true], source: "stated" },
  ...["EXCH RATE", "FX RATE", "RATE:", "Wechselkurs", "Umrechnungskurs", "TAUX DE CHANGE"].map((label) => ({
    name: `${label} supplies no currency evidence`, lines: ["TOTAL 20.00", `${label} 0.93 GBP`],
    expected: [20, "GBP", false], source: "ambiguous",
  })),
  { name: "a bare exchange equation supplies no currency evidence", lines: ["TOTAL 20.00", "1 EUR = 0.93 GBP"],
    expected: [20, "GBP", false], source: "ambiguous" },
  { name: "an FX rate cannot be the fallback total", lines: ["Tea 2.00", "FX RATE 1 GBP = 3.40 PLN"],
    expected: [2, "GBP", false], source: "ambiguous" },
] as const;

export const readableReceiptCodes = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].flatMap((a, _, letters) =>
  letters.flatMap((b) => letters.map((c) => a + b + c))).filter(isReadableCurrency);

export const receiptHomes = ["EUR", "GBP", "USD"] as const;

export function* receiptCurrencyMatrix() {
  const itemForms = [
    "C 1.20", "2 X C 1.20", "Paper C 1.20", "200ML C 1.20", "X-C 1.20",
    "SUBTOTAL C 1.20", "1.20 C A", "C TOTAL", "Paper C", "200ML C",
  ];
  const paymentForms = ["VISA C 1.20", "DEBIT C 1.20"];
  const totalForms = [
    ["TOTAL C 12.50"], ["TOTAL C12.50"], ["TOTAL 12.50 C"], ["TOTAL (C) 12.50"],
    ["TOTAL C: 12.50"], ["TOTAL C:", "12.50"],
  ];
  for (const code of readableReceiptCodes) {
    for (const form of [...itemForms, ...paymentForms]) {
      yield { group: "item and payment units", lines: [form.replace("C", code), "TOTAL 5.00"], expected: "open",
        sure: !paymentForms.includes(form) } as const;
    }
    for (const form of totalForms) {
      for (const trailer of ["", " INCL VAT", " A", " OTHER WORDS"]) {
        const lines = form.map((line, i) => line.replace("C", code) + (i === form.length - 1 ? trailer : ""));
        yield { group: "total grammar", lines, expected: trailer === " OTHER WORDS" ? "open" : [12.5, code] } as const;
      }
    }
  }

  for (const label of ["CARDHOLDER CHARGED", "AMOUNT CHARGED", "TRANSACTION AMOUNT", "BILLING AMOUNT", "YOU PAY"]) {
    for (const code of ["EUR", "GBP", ""]) {
      for (const rate of ["", "FX RATE 0.927 EUR/GBP", "1 EUR = 0.927 GBP", "1 EUR = 1,550.00 KRW"]) {
        for (const split of [false, true]) {
          for (const tip of [false, true]) {
            for (const above of [false, true]) {
              const amount = code === "GBP" ? 18.54 : 22;
              const heading = [label, code].filter(Boolean).join(" ");
              const charge = split ? [heading, amount.toFixed(2)] : [`${heading} ${amount.toFixed(2)}`];
              const otherLines = ["TOTAL EUR 20.00", ...(tip ? ["TIP EUR 2.00"] : [])];
              const lines = [...(above ? [...charge, ...otherLines] : [...otherLines, ...charge]), ...(rate ? [rate] : [])];
              const conversion = !!rate || code === "GBP";
              const charged = label.endsWith("CHARGED") && !!code && !split;
              const expected = conversion
                ? charged && (code === "GBP" || tip) ? [amount, code] : "open"
                : [tip ? amount : 20, "EUR", tip];
              yield { group: "charge and conversion slips", lines, expected } as const;
            }
          }
        }
      }
    }
  }
}

export const sharedSymbolHomes = ["EUR", "USD", "CAD", "JPY", "SEK", "CNY", "NZD"] as const;
export const sharedSymbolCases = [
  ["$", ["USD", "USD", "CAD", "USD", "USD", "USD", "NZD"], "symbol"],
  ["¥", ["JPY", "JPY", "JPY", "JPY", "JPY", "CNY", "JPY"], "symbol"],
  ["kr", [null, null, null, null, "SEK", null, null], "symbol"],
  ["CA$", ["CAD", "CAD", "CAD", "CAD", "CAD", "CAD", "CAD"], "stated"],
  ["A$", ["AUD", "AUD", "AUD", "AUD", "AUD", "AUD", "AUD"], "stated"],
  ["US$", ["USD", "USD", "USD", "USD", "USD", "USD", "USD"], "stated"],
] as const;

export const receiptEvidenceProbes = [
  { lines: ["Bic PEN 1.20", "TOTAL 5.00"], expected: "open" },
  { lines: ["MOP 4.99", "TOTAL 4.99"], expected: "open" },
  { lines: ["DEBIT CHF 25.00", "TOTAL 25.00"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "BILLING AMOUNT GBP 18.54"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "YOU PAY GBP 18.54"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "CARDHOLDER CHARGED GBP", "18.54"], expected: "open" },
  { lines: ["CARDHOLDER CHARGED GBP 18.54", "TOTAL EUR 20.00"], expected: [18.54, "GBP"] },
  { lines: ["TOTAL 20.00", "CURRENCY GBP", "AMOUNT CHARGED GBP 18.54"], expected: [20, "GBP", false] },
  { lines: ["AMOUNT CHARGED GBP 18.54", "AMOUNT CHARGED 22.00"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED GBP:", "18.54"], expected: "open" },
  { lines: ["TOTAL 20.00", "1 EUR = 1,550.00 KRW"], expected: "open" },
  { lines: ["SUBTOTAL CHF 12.50", "TOTAL 12.50"], expected: "open" },
  { lines: ["TOTAL 12.50 ALL 2 ITEMS"], expected: "open" },
  { lines: ["Shower GEL 2.50", "TOTAL 2.50"], expected: "open" },
  { lines: ["TEA 13.00 CHF A", "TOTAL 13.00"], expected: "open" },
  { lines: ["SHOWER-GEL 2.50", "TOTAL 2.50"], expected: "open" },
  { lines: ["Tea NOK 20,00", "TOTAL 120,00 SEK (kr)"], expected: [120, "SEK"] },
  { lines: ["TOTAL 12.50 ALL 3 ITEMS"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "CARDHOLDER CHARGED GBP 18.54", "AMOUNT CHARGED GBP: 19.00"], expected: "open" },
  { lines: ["GBP 18.54", "TOTAL 20.00", "1 EUR = 0.927 GBP"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "TRANSACTION AMOUNT EUR 20.00", "1 EUR = 0.927 GBP", "CARDHOLDER CHARGED GBP 18.54"],
    expected: [18.54, "GBP"] },
  { lines: ["TRANSACTION AMOUNT EUR 20.00", "TOTAL GBP 18.54"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "CARDHOLDER CHARGED KPW 3200"], expected: "open" },
  { lines: ["TOTAL GBP 18.00", "TIP 2.00", "TOTAL EUR 20.00"], expected: "open" },
  { lines: ["TOTAL GBP 18.00", "TIP EUR 2.00", "TOTAL GBP 20.00"], expected: "open" },
  { lines: ["TOTAL GBP 18.00", "TIP GBP 2.00", "TOTAL GBP 20.00"], expected: [20, "GBP"] },
  { lines: ["TOTAL CHF 25.00", "EUR 23.40"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "GBP 20.00", "1 EUR = 1.00 GBP"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED GBP 18.54", "AMOUNT CHARGED GBP 18.54"], expected: "open" },
  { lines: ["ORDER TOTAL CHF 25.00"], expected: [25, "CHF"] },
  { lines: ["NET TOTAL CHF 25.00"], expected: [25, "CHF"] },
  { lines: ["TOTAL DISCOUNTED ITEMS CHF 25.00"], expected: "open" },
  { lines: ["TOTAL 25.00 CHF INCL VAT A"], expected: [25, "CHF"] },
  { lines: ["CURRENCY GBP", "PEN 1.20", "TOTAL 5.00"], expected: [5, "GBP"] },
  { lines: ["TOTAL CHF", "Tea PEN 13.00"], expected: "open" },
  { lines: ["TRANSACTION AMOUNT USD 18.00", "TIP 2.00", "TOTAL 20.00"], expected: "open" },
  { lines: ["TOTAL GBP 20.00", "AMOUNT CHARGED GBP 22.00", "TIP EUR 2.00"], expected: "open" },
  { lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED EUR 20.00 GBP"], expected: "open" },
] as const;

export const receiptDateProbes = [
  ["TOTAL USD 20.00", "2026-03-04"],
  ["TOTAL $20.00", "2026-03-04"],
  // At a dollar home an unmarked total picks the local date order.
  ["TOTAL 20.00", "2026-04-03", undefined, "2026-03-04"],
  // The same applies when item prices imply USD.
  ["TOTAL 20.00", "2026-04-03", "Tea USD 4.00", "2026-03-04"],
] as const;

export const oneCurrencySlips = [
  ["TOTAL EUR 20.00", "TOTAL EUR 20.00", "EUR 20.00", "AMOUNT CHARGED EUR 20.00"],
  ["TOTAL EUR 20.00", "TIP EUR 2.00", "EUR 22.00", "AMOUNT CHARGED EUR 22.00"],
  ["TOTAL EUR 20.00", "TOTAL EUR 20.00", "EUR 22.00", "AMOUNT CHARGED EUR 22.00"],
] as const;

export function* receiptSlipEvidenceCases() {
  const total = "TOTAL EUR 20.00";
  const labels = ["CARDHOLDER CHARGED", "AMOUNT CHARGED", "BILLING AMOUNT", "PAYMENT", "CHARGED",
    "PAID", "ZAHLUNG", "MONTANT DÉBITÉ", "CARD SUBTOTAL", ""];
  for (const label of labels) {
    for (const position of ["total line", "below", "split code"] as const) {
      for (const rate of ["", "EUR 1 = GBP 0.93", "Rate 1 EUR = 0.93 GBP", "1.00 EUR = 0.93 GBP"]) {
        for (const trailer of ["", " (incl. tip)", " (incl. change)", " (incl. subtotal)", " (incl. given)"]) {
          const field = [label, "GBP 18.54"].filter(Boolean).join(" ") + trailer;
          const rows = position === "total line" ? [`${total} ${field}`]
            : position === "below" ? [total, field]
            : [total, [label, "18.54"].filter(Boolean).join(" ") + trailer, "GBP"];
          const complete = position === "below" && !trailer && ["CARDHOLDER CHARGED", "AMOUNT CHARGED"].includes(label);
          yield {
            lines: rate ? [...rows, rate] : rows,
            expected: complete ? [18.54, "GBP", true, "stated"] : [20, "EUR", false, "ambiguous"],
          };
        }
      }
    }
  }
}

export const receiptReviewCases = [
  { name: "two currency prices after one total label", lines: ["Total CHF 25.00 EUR 23.40"],
    expected: [25, "CHF", false, "ambiguous"] },
  { name: "a charge with two incompatible units", lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED USD £18.54"],
    expected: [20, "EUR", false, "ambiguous"] },
  { name: "an exchange equation with code before both numbers", lines: ["TOTAL EUR 20.00", "EUR 1 = GBP 0.93"],
    expected: [20, "EUR", false, "ambiguous"] },
  { name: "a foreign price under a payment heading", lines: ["TOTAL EUR 20.00", "PAYMENT GBP 18.54"],
    expected: [20, "EUR", false, "ambiguous"] },
  { name: "a tip annotation on a foreign charge", lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED GBP 18.54 (incl. tip)"],
    expected: [20, "EUR", false, "ambiguous"] },
  { name: "a tip annotation on a differing charge in the merchant currency",
    lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED EUR 22.00 (incl. tip)"], expected: [20, "EUR", false, "stated"] },
  { name: "a tip annotation on a matching charge in the merchant currency",
    lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED EUR 20.00 (incl. tip)"], expected: [20, "EUR", true, "stated"] },
  { name: "a charge currency split to the next line", lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED 20.00", "GBP"],
    expected: [20, "EUR", false, "ambiguous"] },
  { name: "a detached foreign code immediately after the total", lines: ["TOTAL EUR 20.00", "GBP"],
    expected: [20, "EUR", false, "ambiguous"] },
  { name: "a repeated code after a complete charge", lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED GBP 18.54", "GBP"],
    expected: [18.54, "GBP", true, "stated"] },
  { name: "a split charge currency above the merchant total", lines: ["AMOUNT CHARGED 20.00", "GBP", "TOTAL EUR 20.00"],
    expected: [20, "EUR", false, "ambiguous"] },
  { name: "a parenthesised equivalent after an unmarked total", lines: ["TOTAL 25.00 (EUR 23.40)"],
    expected: [25, "home", false, "ambiguous"] },
  { name: "a separate digit group that cannot be read with the total", lines: ["TOTAL 1 23.45 EUR"],
    expected: [23.45, "EUR", false, "stated"] },
  { name: "foreign items above a stated total", lines: ["Tea USD 4.00", "BREAD GBP 16.00", "TOTAL EUR 20.00"],
    expected: [20, "EUR", true, "stated"] },
  { name: "a foreign item with a card word above the total",
    lines: ["Gift card USD 4.00", "TOTAL EUR 20.00"], expected: [20, "EUR", true, "stated"] },
  { name: "a label conflicts with a total unit outside the heading grammar",
    lines: ["Currency: GBP", "TOTAL 2 ITEMS EUR 30.00"], expected: [30, null, true, "ambiguous"] },
  { name: "a compatible label identifies the currency of a shared total sign",
    lines: ["Currency: USD", "TOTAL $20.00", "PAID CAD 25.40"], expected: [20, "USD", false, "ambiguous"] },
  { name: "an extra currency after an otherwise complete charge",
    lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED GBP 18.54", "USD"], expected: [20, "EUR", false, "ambiguous"] },
  { name: "a conflicting foreign price after an otherwise complete charge",
    lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED GBP 18.54", "ZAHLUNG GBP 22.00"], expected: [20, "EUR", false, "ambiguous"] },
  { name: "a competing price in the charged currency below an unmarked total",
    lines: ["TOTAL 20.00", "EXCHANGE RATE 1 EUR = 0.927 GBP", "AMOUNT CHARGED GBP 18.54", "GBP 20.00"],
    expected: [20, "home", false, "ambiguous"] },
  { name: "a card brand without its own amount on a complete conversion slip",
    lines: ["TOTAL EUR 20.00", "VISA DEBIT", "AMOUNT CHARGED GBP 18.54"], expected: [18.54, "GBP", true, "stated"] },
  { name: "matching total amounts with different currency labels",
    lines: ["TOTAL EUR 20.00", "TOTAL GBP 20.00"], expected: [20, "EUR", true, "ambiguous"] },
  { name: "matching amounts with conflicting currency units on the payment",
    lines: ["TOTAL EUR 20.00", "AMOUNT CHARGED USD £20.00"], expected: [20, "EUR", true, "ambiguous"] },
  { name: "merchant GBP controls the date on a USD charge",
    lines: ["TOTAL GBP 20.00", "CARDHOLDER CHARGED USD 25.40", "03/04/2026"],
    expected: [25.4, "USD", true, "stated"], date: "2026-04-03" },
  { name: "merchant USD controls the date on a GBP charge",
    lines: ["TOTAL USD 20.00", "CARDHOLDER CHARGED GBP 18.54", "03/04/2026"],
    expected: [18.54, "GBP", true, "stated"], date: "2026-03-04" },
  { name: "merchant USD controls the date on an open conversion",
    lines: ["TOTAL USD 20.00", "ZAHLUNG GBP 18.54", "03/04/2026"],
    expected: [20, "USD", false, "ambiguous"], date: "2026-03-04" },
] as const;

export const reviewRateLines = [
  "EUR 1 = GBP 0.93", "1 EUR = GBP 0.93", "EUR 1.00 = 0.93 GBP (card rate)", "1 EUR = 1.0856 US$",
  "1 EUR = 1 450,25 KRW", "Rate 1 EUR = 0.93 GBP", "Kurs 0,93 GBP", "Tipo de cambio 0.93 GBP",
] as const;

export const reviewGroupingCases = [
  ["TOTAL 1 234,56 EUR", 234.56, "EUR"], ["TOTAL EUR 12 345,67", 345.67, "EUR"],
  ["TOTAL 123 456.78", 456.78, "home"], ["TOTAL 1 234 567,89 CHF", 567.89, "CHF"],
  ["TOTAL 12 500 KRW", null, "KRW"], ["TOTAL KRW 12 500", null, "KRW"],
] as const;

export const reviewSymbolCases = [
  ["C$", "CAD", "NIO"], ["Fr.", "CHF", "XOF"], ["Fr", "CHF", "XPF"], ["lei", "RON", "MDL"],
] as const;

export function receiptBoxes(...pieces: string[]) {
  const { observations: [heading] } = receiptInput();
  return { observations: [heading, ...pieces.map((text, i) => ({
    text, x: 0.05 + i * 0.24, y: 0.08, width: 0.22, height: 0.02,
  }))] };
}

export function* receiptComponentCases() {
  const kinds = ["subtotal", "tax", "deposit", "tip", "other", "given", "change"] as const;
  for (const language of ["en", "de"] as const) {
    const [label, total, component, unit] = language === "en"
      ? ["TOTAL", "25.00", "4.17", "£"] : ["SUMME", "25,00", "4,17", "€"];
    for (const kind of kinds) for (const word of RECEIPT_WORDS[language][kind] ?? []) {
      for (const sign of ["", unit]) {
        const parts = [label, sign + total, word, sign + component];
        yield { input: receiptInput(parts.join(" ")), total: 25 };
        yield { input: receiptBoxes(...parts), total: 25 };
      }
    }
  }
  yield { input: receiptInput("TOTAL 20.00 TIP 3.00"), total: 20 };
  yield { input: receiptInput("SUMME 20,00 Rückgeld 5,00"), total: 20 };
  yield { input: receiptInput("21.02 TOTAL 25.00 TAX 4.17"), total: 25 };
}

export function* receiptMultiPriceCases() {
  const examples = [
    ["SUMME 25,00 inkl. 4,17 MwSt", 25],
    ["TOTAL 25.00 4.17 VAT", 25],
    ["TOTAL 25.00 CASH 30.00", 25],
    ["SUMME EUR 25,00 Bar 50,00", 25],
    ["21.02 TOTAL 25.00 TAX 4.17", 25],
    ["Net 21.02 VAT 3.98 Total 25.00", 25],
    ["TOTAL 20.00 TIP 3.00 TOTAL 23.00", 23],
    ["Net 21.02 VAT 3.98 25.00 Total", 25],
    ["TOTAL 20.00 TIP 0.00", 20],
    ["TOTAL 20.00 DISCOUNT -2.00", 20],
  ] as const;
  for (const [line, total] of examples) yield { input: receiptInput(line), total };

  const kinds = ["tax", "tip", "change", "given", "cash", "card"] as const;
  for (const language of ["en", "de"] as const) {
    const [label, total, other, unit] = language === "en"
      ? ["TOTAL", "25.00", "30.00", "£"] : ["SUMME", "25,00", "30,00", "€"];
    for (const kind of kinds) for (const word of RECEIPT_WORDS[language][kind] ?? []) {
      for (const sign of ["", unit]) {
        const price = sign + total, second = sign + other;
        for (const parts of [[word, second, label, price], [label, price, word, second], [label, price, second, word]]) {
          yield { input: receiptInput(parts.join(" ")), total: 25 };
          yield { input: receiptBoxes(...parts), total: 25 };
        }
      }
    }
  }
}

export function* receiptSeparatedDigitCases() {
  for (const heading of ["TOTAL 3", "TOTAL ITEMS 3", "TOTAL Room 101", "TOTAL Table 7", "TOTAL 14:30",
    "Room 101", "Table 7", "Tisch 4", "14:30"]) {
    for (const amount of ["120.00", "120,00"]) {
      const prefix = heading.startsWith("TOTAL ") ? heading.replace("TOTAL ", "TOTAL EUR ") : `EUR ${heading}`;
      for (const line of [`${heading} ${amount}`, `${prefix} ${amount}`, `${heading} ${amount} EUR`]) {
        yield receiptInput(line);
      }
    }
  }
  yield receiptBoxes("TOTAL", "ITEMS 3", "120.00 EUR");
  yield receiptInput("Room 101 150.00");
  yield receiptInput("14:30 125.00");
  yield receiptInput("TOTAL 3 20.00 EUR");
  yield receiptInput("TOTAL 3 EUR 120.00");
  yield receiptInput("TOTAL EUR 3 20.00");
  yield receiptInput("TOTAL 1 234,56 €");
  yield receiptInput("EUR 1 234,56");
}

export const receiptOpenGrossCases = [
  ["Gesamtbetrag 21,02 2,38 25,00", "Kurs 0,93 GBP"],
  ["Gesamtbetrag 21,02 2,38 25,00 EUR", "Currency: EUR", "Kurs 0,93 GBP"],
  ["TOTAL 21.02 2.38 25.00", "PAYMENT CHF 23.40"],
] as const;

export const receiptMultiPriceCharge = ["TOTAL EUR 20.00 EUR 20.00", "AMOUNT CHARGED GBP 18.50"] as const;

// Text recognition can leave a space behind the decimal mark, and a tax table repeats the total under its own words:
// net, tax and gross. The amount paid is the gross. [rows, total, currency, sure]
const taxHeader = "Steuer % Netto Steuer Brutto";
export const receiptTaxTableCases = [
  [["SUMME EUR 17, 48", "Geg. VISA EUR 17, 48", taxHeader, "B= 7,0% 16,34 1,14 17,48", "Gesamtbetrag 16,34 1,14 17,48"], 17.48, "EUR", false],
  [["SUMME EUR 17,48", "Geg. VISA EUR 17,48", taxHeader, "B= 7, 0% 16, 34 1, 14 17, 48", "Gesamtbetrag 16, 34 1, 14 17, 48"], 17.48, "EUR", true],
  // The table's last column can be lost or stand first.
  [["SUMME EUR 17,48", taxHeader, "B= 7,0% 16,34 1,14", "Gesamtbetrag 16,34 1,14"], 17.48, "EUR", false],
  [["TOTAL £17.48", "VAT Net Gross", "A 20% 14.57 2.91 17.48", "Total 14.57 2.91 17.48"], 17.48, "GBP", true],
] as const;

/** Without another total the table's row is all there is: its gross, to be checked. */
export const receiptTaxTableAlone = [
  [["Brot 17,48 B", taxHeader, "B= 7,0% 16,34 1,14 17,48", "Gesamtbetrag 16,34 1,14 17,48"], 17.48],
  [["Brot 17,48 B", "MwSt Brutto Netto Steuer", "Gesamt 17,48 16,34 1,14"], 17.48],
  [["Buch 9,00", "Netto MwSt Brutto", "0% 17,48 0,00 17,48", "Gesamtbetrag 17,48"], 17.48],
  [["Buch 9,00", "Netto MwSt Brutto", "7% 16,34 1,14 17,48", "Gesamtbetrag 17,48"], 17.48],
] as const;

/** Totals that a tax table, a tip table or a deposit happens to name too, and rows after a table. */
export const receiptBesideTaxTable = [
  [["SUMME EUR 23,80", "A 19% 20,00 3,80 23,80", "Leergutbon 3,80", "ZU ZAHLEN EUR 20,00"], 20, "EUR", true],
  [["TOTAAL € 12,54", "BTW Grondslag BTW Bedrag", "9% 11,50 1,04 12,54", "Afronding 0,01", "TE BETALEN € 12,55"], 12.55, "EUR", true],
  [["TOTAL 30,00 €", "IVA Base imponible Cuota", "10% 27,27 2,73 30,00", "Propina 6,00 €", "TOTAL 36,00 €"], 36, "EUR", true],
  [["Coffee and pastries $18.00", "TOTAL $18.00 CASH TENDERED $20.00 CHANGE $2.00"], 18, "USD", false],
  [["Batterien 23,80", "Retoure Kaffee -3,80", "19% 20,00 3,80 23,80", "7% -3,55 -0,25 -3,80", "SUMME EUR 20,00"], 20, "EUR", true],
  [["TOTAL $20.00", "AMOUNT DUE $18.00 ($2.00 COUPON)"], 18, "USD", false],
  [["SUBTOTAL £20.00", "VAT £0.00", "BALANCE DUE £20.00", "BALANCE DUE £18.00 (£2.00 GIFT CARD)"], 18, "GBP", false],
  [["Coffee and pastries $18.00", "DUE / CASH / CHANGE", "TOTAL $18.00 $20.00 $2.00"], 18, "USD", false],
  [["TOTAL $20.00", "Suggested gratuity", "18% $20.00 $3.60 $23.60", "20% $20.00 $4.00 $24.00", "22% $20.00 $4.40 $24.40"], 20, "USD", true],
] as const;

/** Read at the second look, so always shown for a check. */
export const receiptSpacedDecimalCases = [
  [["Brot 4, 15 B", "SUMME EUR 4, 15"], 4.15, "EUR"],
  [["Brot 1, 46 B", "Milch 2, 69 B", "SUMME EUR 4, 15", "VISA EUR 4, 15"], 4.15, "EUR"],
  [["SUMME EUR 17, 48", "VISA 17,48"], 17.48, "EUR"],
  [["SUMME EUR 1.017, 48"], 1017.48, "EUR"],
  [["SUMME 17, 48 €"], 17.48, "EUR"],
  [["TOTAL £12. 05"], 12.05, "GBP"],
  [["TOTAL 17. 48 GBP"], 17.48, "GBP"],
  [["LITROS 12, 45", "PRECIO/L 0,799", "GASÓLEO 9,95 €", "TOTAL LITROS 12, 45", "IMPORTE 9, 95 €"], 9.95, "EUR"],
] as const;

/** Dates with spaces that say something else than the day of the purchase. */
export const receiptOtherSpacedDates = [
  ["SUMME EUR 5,00", "Gutschein gültig bis 31. 12. 2027"],
  ["Bäckerei Morgenrot 28. 11. 2025", "SUMME EUR 5,00"],
  ["Quarzstadt Markt", "-20 % 28. 11. 2025", "SUMME EUR 5,00"],
] as const;

/** Numbers that keep their spaces: the total stays what the rows say. [rows, total, currency, sure] */
export const receiptSpacedNumbers = [
  [["TOTAL", "12, 14 avenue des Exemples", "GAZOLE 42,20 €", "MONTANT 42,20 €"], 42.2, "EUR", true],
  [["AMOUNT £8.20", "TOTAL ITEMS 3, 24 POINTS"], 8.2, "GBP", true],
  [["Importo 7,50 €", "Art. 116. 24 TOTALE PEZZI"], 7.5, "EUR", true],
  [["PAIN 2,89 €", "TOTAL TTC 12,79 € DATE 28. 11. 2025 14:15"], 12.79, "EUR", true],
  [["TOTAL LITROS 12, 45", "PRECIO/L 0,799", "IMPORTE 9,95 €"], 9.95, "EUR", true],
  [["KÄSE", "GEWICHT / PREIS", "SUMME 0, 85 8,50 €"], 8.5, "EUR", false],
  [["COFFEE ISK 490", "TOTAL ISK 1200 DATE 28. 11. 2025"], 1200, "ISK", true],
  [["TANKSTATION", "LPG 12, 45 L", "PRIJS PER LITER 0,799", "LPG € 9,95"], 9.95, "EUR", false],
  [["COFFEE £3.20", "15. 45", "Thank you"], 3.2, "GBP", false],
] as const;

/** Days, rates, weights and lists keep their spaces: 2.80 stays the largest price. */
export const receiptNoSpacedDecimal = ["Gültig bis 31. 12.", "Aktion ab 24. 12", "Steuersatz 19, 00 %", "Tomaten 0, 690 kg", "Regal 3, 12, 14"] as const;
