import assert from "node:assert/strict";
import { test } from "node:test";
import { merchantKey, serviceOnlyKeys } from "./index.js";
import { SHOP_PROCESSOR_PREFIX } from "./sorting/merchant.js";
import { RECEIPT_SERVICE_WORDS, SERVICE_BARE_NAMES, SERVICE_PREFIXES } from "./sorting/services.js";

const only = (key: string) => serviceOnlyKeys([key])[0];
const keyOf = (text: string) => merchantKey({ counterparty: text, amount: -10 });

test("every payment service's name alone names only a service", () => {
  assert.ok(SERVICE_BARE_NAMES.size >= 30);
  for (const name of SERVICE_BARE_NAMES) {
    assert.equal(only(name), true, name);
    assert.equal(only(name.toUpperCase()), true, name);
  }
});

test("company names of a service, as banks print them, name only the service", () => {
  // Bank text, the merchant key it gives, then the expected answer.
  const cases: [text: string, key: string][] = [
    ["Klarna Bank AB (publ)", "klarna bank ab (publ)"],
    ["Klarna Bank AB", "klarna bank ab"],
    ["Klarna", "klarna"],
    ["SumUp", "sumup"],
    ["SumUp Payments", "sumup payments"],
    ["SumUp Payments Limited", "sumup payments limited"],
    ["Stripe Payments Europe", "stripe payments europe"],
    ["Stripe Payments Europe Ltd", "stripe payments europe ltd"],
    ["Stripe", "stripe"],
    ["Adyen N.V.", "adyen n.v"],
    ["Zettle", "zettle"],
    ["iZettle AB", "izettle ab"],
    ["Worldline", "worldline"],
    ["Nexi", "nexi"],
    ["VR Payment GmbH", "vr payment"],
    ["Viva Wallet", "viva wallet"],
    ["Apple Pay", "apple pay"],
    ["PayPal Europe S.a.r.l. et Cie S.C.A", ""],
  ];
  for (const [text, key] of cases) {
    assert.equal(keyOf(text), key, text);
    assert.equal(only(key), key !== "", text);
  }
});

test("a service's prefix followed by no letter names only the service", () => {
  assert.deepEqual(["SUMUP *12345", "SUMUP _12345", "SUMUP *12", "SQ *12", "NEXI*", "ZETTLE_ 7", "SUMUP *GMBH"].map(keyOf),
    ["sumup", "sumup _", "sumup *12", "sq *12", "nexi", "zettle_ 7", "sumup"]);
  for (const key of ["sumup", "sumup _", "sumup *12", "sq *12", "nexi", "zettle_ 7", "spc *12", "iz *12", "klarna_99"]) {
    assert.equal(only(key), true, key);
  }
  // Only another service's name after the separator still names no shop.
  assert.equal(only("sumup *sumup payments"), true);
});

test("a seller after the prefix, the empty key and a plain shop key are not service keys", () => {
  for (const key of ["sumup *baeckerei fiktiv", "sumup *fiktiv payments", "klarna *zahnarztpraxis fiktiv", "stripe *fitnessstudio fiktiv",
    "zettle_tierbedarf fiktiv", "spc *cafe fiktiv", "sq *cafe fiktiv", "sumup *12 baeckerei"]) {
    assert.equal(only(key), false, key);
  }
  // Bare PayPal has the empty key.
  assert.equal(keyOf("PayPal"), "");
  assert.equal(only(""), false);
  for (const key of ["baeckerei fiktiv", "rewe", "fiktiva* cloud sub", "sumup baeckerei fiktiv", "klarnafiktiv", "stripes fiktiv", "nexion"]) {
    assert.equal(only(key), false, key);
  }
  assert.deepEqual(serviceOnlyKeys(["sumup", "", "sumup *baeckerei fiktiv", "rewe", "klarna bank ab (publ)"]), [true, false, false, false, true]);
});

// The shared list feeds two older lists; each keeps exactly the names it had.
test("the shop matcher's processor prefix keeps exactly its names", () => {
  // SHOP_PROCESSOR_PREFIX as it was written out: shop list, local places, payment purposes and shop identities read it.
  const before = /^(?:paypal|sumup|spc|sq|iz|izettle|zettle|stripe|adyen|klarna|nexi|worldline)\s*[*_]\s*/iu;
  assert.deepEqual([...SERVICE_PREFIXES].sort(),
    ["adyen", "iz", "izettle", "klarna", "nexi", "paypal", "spc", "sq", "stripe", "sumup", "worldline", "zettle"]);
  const names = [...SERVICE_BARE_NAMES, "square", "sumupx", "izet", "s q"];
  for (const name of names) for (const text of [`${name}*fiktiv`, `${name} *fiktiv`, `${name}_fiktiv`, `${name.toUpperCase()} * 12`,
    `${name} fiktiv`, `x${name}*fiktiv`]) {
    assert.equal(SHOP_PROCESSOR_PREFIX.exec(text)?.[0], before.exec(text)?.[0], text);
  }
});

test("receipt matching cuts out exactly the services it did", () => {
  assert.deepEqual(RECEIPT_SERVICE_WORDS.map((words) => words.join(" ")).sort(), [
    "sumup", "zettle", "izettle", "sq", "stripe", "adyen", "worldline", "nexi", "concardis", "payone", "elavon", "telecash",
    "ingenico", "mollie", "klarna", "paypal", "ccv", "unzer", "computop", "fiserv", "vr payment", "global payments", "first data",
    "viva wallet", "apple pay", "google pay",
  ].sort());
});
