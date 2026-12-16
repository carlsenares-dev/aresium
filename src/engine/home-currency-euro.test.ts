// Compare the counting calls with and without homeCurrency "EUR". The comparison allows changes to the balance series
// for sources with foreign bookings and no phone ledger. The wrappers in ./testing/euro-home/ run each call both ways.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after } from "node:test";

const COUNTING_TESTS = ["currency-dashboard", "money-parity", "paypal", "paybacks", "accounts", "receipt-dashboard", "ledger-dashboard"];
const checked = new Map(["source", "index", "ledger-dashboard"].map((name) =>
  [`./${name}.js`, new URL(`./testing/euro-home/${name}.ts`, import.meta.url).href]));
const testFiles = new Set(COUNTING_TESTS.map((name) => new URL(`./${name}.test.ts`, import.meta.url).href));

registerHooks({
  resolve(specifier, context, next) {
    const target = checked.get(specifier);
    return next(target && testFiles.has(context.parentURL ?? "") ? target : specifier, context);
  },
});

for (const name of COUNTING_TESTS) await import(`./${name}.test.js`);

// The redirection reached the tests: they made their counting calls through the checking modules.
after(async () => {
  const { checkedCalls } = await import("./testing/euro-home/check.js");
  assert.ok(checkedCalls > 50, `only ${checkedCalls} counting calls were checked`);
});
