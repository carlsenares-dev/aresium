import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readReceipt, type ReceiptReading } from "../src/engine/index.js";
import { encodeReceiptCase, type ReceiptCaseInput } from "../src/engine/testing/receipt-case-reader.js";
import {
  receiptComponentCases, receiptHomes, receiptInput, receiptMultiPriceCases, receiptMultiPriceCharge,
  receiptOpenGrossCases, receiptSeparatedDigitCases,
} from "../src/engine/testing/receipt-cases.js";

const modes = ["without options", ...receiptHomes] as const;
const fixture = new URL("../src/engine/testing/receipt-certainty.json", import.meta.url);

type Reading = [ReceiptReading["total"], ReceiptReading["currency"], ReceiptReading["currencySource"] | null, boolean];
type Snapshot = { readings: Reading[][]; cases: [ReceiptCaseInput, number][] };

export function readReceiptCases(input: ReceiptCaseInput) {
  const raw = Array.isArray(input) ? receiptInput(...input) : input;
  return modes.map((mode): Reading => {
    const { total, currency, currencySource, sure } =
      readReceipt(mode === "without options" ? raw : { ...raw, assumedCurrency: mode });
    return [total, currency, currencySource ?? null, sure.total];
  });
}

export function compareReceiptCertainty() {
  const { readings, cases }: Snapshot = JSON.parse(readFileSync(fixture, "utf8"));
  const regressions: string[] = [];
  const nowAsks: string[] = [];
  for (const [input, index] of cases) {
    const lines = Array.isArray(input) ? input : input.observations.map(({ text }) => text);
    for (const [i, after] of readReceiptCases(input).entries()) {
      const before = readings[index][i];
      const label = `${lines.join(" / ")} [${modes[i]}]`;
      if (before[3] && !after[3]) nowAsks.push(label);
      if (after[3] && (!before[3] || before[0] !== after[0] || before[1] !== after[1] || before[2] !== after[2])) {
        regressions.push(`${label}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
      }
    }
  }
  return { cases: cases.length, regressions, nowAsks };
}

// Capture inputs using ARESIUM_RECEIPT_CASES_OUTPUT with receipt-spec and receipt-currency.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const inputs = [
    ...readFileSync(process.argv[2], "utf8").trim().split("\n"),
    ...[...receiptComponentCases()].map(({ input }) => encodeReceiptCase(input)),
    ...[...receiptMultiPriceCases()].map(({ input }) => encodeReceiptCase(input)),
    JSON.stringify(receiptMultiPriceCharge),
    ...[...receiptSeparatedDigitCases()].map(encodeReceiptCase),
    ...receiptOpenGrossCases.map((lines) => JSON.stringify(lines)),
  ];
  const captured = [...new Set(inputs)].sort();
  const readings = new Map<string, number>();
  const cases = captured.map((line) => {
    const input: ReceiptCaseInput = JSON.parse(line);
    const reading = JSON.stringify(readReceiptCases(input));
    if (!readings.has(reading)) readings.set(reading, readings.size);
    return JSON.stringify([input, readings.get(reading)]);
  });
  writeFileSync(process.argv[3], `{\n"readings":[\n${[...readings.keys()].join(",\n")}\n],\n"cases":[\n${cases.join(",\n")}\n]\n}\n`, { flag: "wx" });
  console.log(`Captured ${cases.length} inputs across ${modes.length} reader modes`);
}
