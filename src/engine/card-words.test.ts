import assert from "node:assert/strict";
import { test } from "node:test";
import { euroCardBill, namesCardBill } from "./card-words.js";
import { cardBillSide } from "./sorting/transfers.js";

const bills = [
  "Kreditkartenabrechnung", "Kreditkartenabrechnung 03/25", "Kreditkarten-Abrechnung", "Kartenabrechnung",
  "Kartenabr.", "KK-Abrechnung", "KK Abr", "KKABR", "Kreditkartenausgleich", "Ausgleich Kreditkarte",
  "Ausgleich Visa 1234", "Ausgleich Mastercard **** 1234", "Ausgleich Karte Nr. 2345", "Visa Abrechnung",
  "Mastercard Card Abr.", "Amex Card Abrechnung", "Amex Abr.", "Abrechnung Kreditkarte",
  "Abrechnung Ihrer Mastercard", "Abrechnung Karte 2345", "Umsatzabrechnung Kreditkarte",
  "Visa Monatsabrechnung", "Monatsabrechnung Ihrer Kreditkarte", "Monatsabrechnung Kreditkarte", "Monatsabrechnung Visa", "SEPA-Lastschrift American Express",
  "Barclaycard Basislastschrift", "Advanzia Lastschrift", "Lastschrift Barclays Visa",
  "Hanseatic Bank Kreditkarte Lastschrift", "American Express Abrechnung",
];
const others = [
  "Ausgleich", "Rechnungsausgleich Kreditkarte", "Ausgleichszahlung", "Nebenkosten Ausgleich",
  "Ausgleich Visa", "Ausgleich Karte", "Abrechnung Karte", "Kreditkartenzahlung", "Laden Zahlung per Kreditkarte",
  "Visa Umsatz", "Visa 1234", "Mastercard XX1234", "Lastschrift Kartenkonto", "Sammelabrechnung Karte 1234",
  "Umsatzabrechnung", "American Express", "Barclaycard", "Advanzia", "Hanseatic Bank Lastschrift",
  "Barclays Lastschrift", "Barclays Visa", "American Express Reise", "Kreditkarte", "Lastschrift Kreditkarte",
  "Kreditkartenabrechnung Gutschrift", "Erstattung Visa Abr.", "Entgelt Kreditkartenabrechnung",
  "Jahrespreis KK Abr", "Jahresgebühr KKABR", "Zinsen Kartenabrechnung", "Abhebung KKABR", "Bargeld KKABR",
  "Kredit KKABR", "Rate Visa Abrechnung", "Darlehen Kreditkartenausgleich", "Kreditrate KKABR",
];
test("German card bill wordings", () => {
  for (const [examples, yes] of [[bills, true], [others, false]] as const) for (const description of examples)
    assert.equal(euroCardBill({ description, amount: -50 }), yes, description);
});
test("only payment words and the booking type speak for a bill, objections in either win", () => {
  assert.ok(euroCardBill({ counterparty: "American Express", raw: { Buchungsart: "SEPA-Lastschrift" } }));
  assert.ok(euroCardBill({ raw: { Buchungstext: "Kartenabrechnung" } }));
  assert.ok(euroCardBill({ bookingText: "Kreditkartenabrechnung" }));
  assert.ok(!euroCardBill({ raw: { Kategorie: "Kartenabrechnung", Note: "KKABR" } }));
  assert.ok(!euroCardBill({ description: "Kartenabrechnung", raw: { Umsatzart: "Jahresgebühr" } }));
  assert.ok(!euroCardBill({ description: "Zinsen", raw: { Typ: "Kartenabrechnung" } }));
});

test("possible bills include the strict words, also with a fee or a foreign currency", () => {
  for (const text of [...bills, "Ausgleich Visa", "Kreditkarte Abrechnung", "CREDIT CARD PAYMENT", "Payment to Chase card"]) {
    assert.ok(namesCardBill({ raw: { Type: text }, currency: "CHF", description: "Jahresgebühr" }), text);
  }
  assert.ok(!namesCardBill({ raw: { Category: "Credit card payment", Note: "KKABR" } }));
});

test("every bill that can be reduced also counts as a possible bill when it is out of the totals", () => {
  const names = ["AMEX", "AMERICAN EXPRESS", "BARCLAYCARD", "CHASE CREDIT CRD", "VISA", "MASTERCARD", "ADVANZIA", "HANSEATIC BANK",
    "KREDITKARTENABRECHNUNG", "ABRECHNUNG KARTE 1234", "MONATSABRECHNUNG VISA", "KK ABRECHNUNG"];
  const texts = ["", "PAYMENT", "AUTOPAY", "BILL", "LASTSCHRIFT", "DIRECT DEBIT", "CREDIT CARD"];
  const types = ["", "Debit", "ACH_DEBIT", "DEBIT_CARD", "VISA Debit", "Direct Debit", "Card payment", "Debitkarte"];
  let bills = 0;
  for (const home of ["EUR", "GBP", "USD"]) for (const counterparty of names) for (const description of texts) for (const Type of types) {
    const row = { counterparty, description, bookingText: "", amount: -100, currency: home, homeAtImport: home, raw: { Type } };
    if (!(home === "EUR" ? euroCardBill(row) : cardBillSide(row))) continue;
    bills++;
    assert.ok(namesCardBill(row), [home, counterparty, description, Type].join(" | "));
  }
  assert.ok(bills > 500, String(bills));
});
