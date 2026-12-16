import { appendFileSync } from "node:fs";
import { readReceipt, type ReceiptInput } from "../index.js";
import { receiptInput } from "./receipt-cases.js";

export type ReceiptCaseInput = string[] | Omit<ReceiptInput, "assumedCurrency">;

const output = process.env.ARESIUM_RECEIPT_CASES_OUTPUT;
const captured = new Set<string>();

export function encodeReceiptCase(input: ReceiptInput): string {
  const { assumedCurrency, ...raw } = input;
  const lines = raw.observations.slice(1).map(({ text }) => text);
  return JSON.stringify(JSON.stringify(raw) === JSON.stringify(receiptInput(...lines)) ? lines : raw);
}

export function readReceiptCase(input: ReceiptInput) {
  if (output) {
    const encoded = encodeReceiptCase(input);
    if (!captured.has(encoded)) {
      appendFileSync(output, encoded + "\n");
      captured.add(encoded);
    }
  }
  return readReceipt(input);
}
