// Read a bank export, sort its payments and count the month. Run: npx tsx examples/count-a-month.ts [file]
import { readFileSync } from "node:fs";
import { DEFAULT_CATEGORIES, readBankFile, sortPayments } from "../src/engine/index.js";

const bytes = readFileSync(process.argv[2] ?? new URL("june.csv", import.meta.url));

let file = readBankFile(bytes);
if (file.needsLayout) {
  // A layout the engine doesn't know. The app shows its proposal to the person first; here we accept it.
  const { layout } = file.needsLayout;
  if (!layout) throw new Error("The engine found no payments table in this file.");
  file = readBankFile(bytes, [layout]);
}

const payments = file.transactions.map((row) => ({ ...row, date: row.bookingDate, amount: Number(row.amount) }));
const sorted = sortPayments(payments, { categories: DEFAULT_CATEGORIES });

// Payments the engine isn't sure about have no category. They stay unsorted instead of being guessed.
const names = new Map(DEFAULT_CATEGORIES.map((category) => [category.id, category.name.en]));
const totals = new Map<string, number>();
payments.forEach((payment, i) => {
  const category = names.get(sorted[i].categoryId ?? "") ?? "Unsorted";
  console.log(payment.date.slice(0, 10), payment.amount.toFixed(2).padStart(9), payment.counterparty ?? "", "→", category);
  totals.set(category, (totals.get(category) ?? 0) + payment.amount);
});
console.log();
for (const [category, total] of totals) console.log(category.padEnd(20), total.toFixed(2).padStart(9));
