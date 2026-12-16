import assert from "node:assert/strict";
import { test } from "node:test";
import { CLDR_DECIMALS_DIFFER, DEFAULT_HOME_CURRENCY, HOME_CURRENCIES, homeCurrency } from "./currencies.js";
import * as engine from "./index.js";

// The decimals this runtime's CLDR data formats a currency with.
const cldrDecimals = (code: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits;

// Codes whose CLDR decimals differ between CLDR versions (see CLDR_DECIMALS_DIFFER): this runtime may agree with ISO.
const VERSION_DEPENDENT = new Set(["COP", "HUF", "IDR", "PKR", "RSD"]);

test("every home currency has the decimals the runtime's Intl formats it with", () => {
  const disagree = Object.entries(HOME_CURRENCIES).filter(([code, decimals]) => cldrDecimals(code) !== decimals);
  assert.deepEqual(disagree, []);
  assert.ok(Object.values(HOME_CURRENCIES).every((decimals) => decimals === 0 || decimals === 2));
  assert.ok(Object.keys(HOME_CURRENCIES).length > 100);
});

test("each code left out of the home currencies disagrees with ISO in Intl, or in another CLDR version", () => {
  for (const code of CLDR_DECIMALS_DIFFER) {
    assert.equal(code in HOME_CURRENCIES, false, code);
    assert.ok(cldrDecimals(code) !== 2 || VERSION_DEPENDENT.has(code), `${code}: Intl gives ${cldrDecimals(code)}`);
  }
  // Codes that ISO gives 2 decimals and Intl 0 in every CLDR version this was measured with.
  for (const code of ["AFN", "ALL", "IRR", "LBP", "MMK", "SYP", "YER"]) assert.equal(cldrDecimals(code), 0, code);
});

test("the home currencies hold the usual codes, without three-decimal currencies or funds", () => {
  assert.equal(HOME_CURRENCIES.EUR, 2);
  assert.equal(HOME_CURRENCIES.GBP, 2);
  assert.equal(HOME_CURRENCIES.USD, 2);
  assert.equal(HOME_CURRENCIES.CHF, 2);
  assert.equal(HOME_CURRENCIES.JPY, 0);
  assert.equal(HOME_CURRENCIES.KRW, 0);
  for (const code of ["BHD", "IQD", "JOD", "KWD", "OMR", "TND", "RSD", "CHE", "CLF", "XAU", "XDR"]) {
    assert.equal(code in HOME_CURRENCIES, false, code);
  }
  assert.equal(DEFAULT_HOME_CURRENCY, "EUR");
  assert.equal(engine.HOME_CURRENCIES, HOME_CURRENCIES);
  assert.ok(Object.isFrozen(HOME_CURRENCIES));
});

test("a home currency is read trimmed and in capitals; none is EUR; any other code is refused", () => {
  assert.equal(homeCurrency(undefined), "EUR");
  assert.equal(homeCurrency(null), "EUR");
  assert.equal(homeCurrency("GBP"), "GBP");
  assert.equal(homeCurrency(" gbp "), "GBP");
  for (const value of ["", "XYZ", "BHD", "RSD", "euro", "GB", 978, {}]) {
    assert.throws(() => homeCurrency(value), /not one of the home currencies/, String(value));
  }
});
