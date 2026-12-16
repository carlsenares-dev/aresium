import assert from "node:assert/strict";
import { test } from "node:test";
import { compareReceiptCertainty } from "../../scripts/receipt-certainty.js";

test("receipt amount certainty only decreases", (t) => {
  const { cases, nowAsks, regressions } = compareReceiptCertainty();
  t.diagnostic(`${cases} receipt inputs, ${nowAsks.length} readings now ask for the amount`);
  for (const reading of nowAsks) t.diagnostic(reading);
  assert.deepEqual(regressions, []);
});
