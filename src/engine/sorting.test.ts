import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CATEGORIES, BUILT_IN_CATEGORIES, merchantKey, STARTER_RULES, starterCategory, sortPayments, learn, type LocalPlacesData, type TransferPayment } from "./index.js";

const all = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES];
test("default categories have stable ids, exact bilingual names, groups, and counting kinds", () => {
  const expected: Record<string, string> = {
    Everyday: "groceries|Groceries|Lebensmittel;drugstore|Drugstore|Drogerie;eating-out|Eating out|Essen gehen;coffee-snacks|Coffee & snacks|Kaffee & Snacks",
    Home: "rent|Rent|Miete;utilities|Utilities|Nebenkosten;internet-phone|Internet & phone|Internet & Handy;household|Household|Haushalt;pets|Pets|Haustiere",
    "Getting around": "bus-train|Bus & train|Bus & Bahn;car-fuel|Car & fuel|Auto & Tanken;taxi-sharing|Taxi & sharing|Taxi & Sharing;travel|Travel|Reisen",
    "Health & care": "health|Health|Gesundheit;sports-fitness|Sports & fitness|Sport & Fitness;personal-care|Personal care|Körperpflege",
    "Free time": "going-out|Going out|Ausgehen;entertainment|Entertainment|Unterhaltung;hobbies|Hobbies|Hobbys;subscriptions|Subscriptions|Abos",
    Shopping: "clothes|Clothes|Kleidung;electronics|Electronics|Elektronik;shopping|Shopping|Shopping;gifts|Gifts|Geschenke",
    "Study & work": "education|Education|Bildung;work|Work|Arbeit",
    Money: "insurance|Insurance|Versicherungen;taxes|Taxes|Steuern;fees|Fees|Gebühren;memberships|Memberships|Mitgliedschaften;donations|Donations|Spenden;cash|Cash withdrawals|Abhebungen;friends|Friends|Freunde;savings-investing|Savings & investing|Sparen & Anlegen",
    Income: "salary|Salary & side jobs|Gehalt & Nebenjob;bafoeg-scholarships|BAföG & scholarships|BAföG & Stipendium;parents-family|Parents & family|Eltern & Familie;kindergeld|Kindergeld|Kindergeld;selling-things|Selling things|Verkäufe;interest-dividends|Interest & dividends|Zinsen & Dividenden;other-income|Other income|Sonstige Einnahmen",
    Other: "other|Other|Sonstiges",
  };
  assert.deepEqual(DEFAULT_CATEGORIES.map((c) => [c.group, c.id, c.name.en, c.name.de, c.kind]),
    Object.entries(expected).flatMap(([group, entries]) => entries.split(";").map((entry) => {
      const [id, en, de] = entry.split("|");
      return [group, id, en, de, id === "savings-investing" ? "transfer" : group === "Income" ? "income" : "spend"];
    })));
  assert.equal(new Set(all.map((c) => c.id)).size, all.length);
  assert.deepEqual(BUILT_IN_CATEGORIES.map((c) => c.id), ["own-transfers", "not-sorted"]);
  assert.equal(BUILT_IN_CATEGORIES[0].kind, "transfer");
});
const keys: [string, string][] = [
  ["TAVRIX Markt GmbH Filiale 123 Bremen", "tavrix markt"],
  ["TAVRIX Markt GmbH Fil. 456 Leipzig", "tavrix markt"],
  ["TAVRIX SAGT DANKE 123456/Leipzig 25.10.2025 12:34 Karte 123456789", "tavrix"],
  ["TAVRIX sagt danke 987654 Hamburg 2025-10-26 09:02:00", "tavrix"],
  ["Kivdorn-Drogerie Markt GmbH + Co. KG Filiale 42 Bremen", "kivdorn-drogerie markt"],
  ["Kivdorn 1234 Leipzig", "kivdorn"], ["Kivdorn Fil. 23 Hamburg", "kivdorn"],
  ["dm 42 Köln", "dm"], ["REWE 42 Leipzig", "rewe"],
  ["Bäckerei Lümor e.K. Leipzig", "bäckerei lümor"],
  ["Beispiel AG Bremen", "beispiel"], ["Beispiel SE Hamburg", "beispiel"],
  ["SEPA-Lastschrift Stadtwerke Beispiel EREF:1234 MREF:ZZ", "stadtwerke beispiel"],
  ["SEPA-BASISLASTSCHRIFT Stadtwerke Beispiel EREF:1234", "stadtwerke beispiel"],
  ["TAVRIX ELV123456789 Hamburg", "tavrix elv"],
  ["Atelier 25 GmbH Köln", "atelier 25"],
  ["Kieselspange GmbH Bremen", "kieselspange"],
  ["TAVRIX xxxx1234 Leipzig", "tavrix"],
  ["Lastschrift: LumenFit GmbH CRED:DE1234", "lumenfit"],
  ["Kartenzahlung TAVRIX/LEIPZIG 26.10.2025 13:45 CARD 123456789", "tavrix"],
  ["PayPal *FOTOHAUS GmbH Hamburg", "fotohaus"],
  ["PayPal (Europe) S.a.r.l. et Cie, S.C.A. PP.1234.PP . Ihr Einkauf bei Fotohaus", "fotohaus"],
  ["PayPal Europe", ""], ["", ""],
];
for (const [counterparty, expected] of keys) test(`merchant normalization: ${counterparty}`, () => {
  assert.equal(merchantKey({ counterparty }), expected);
  assert.equal(merchantKey({ counterparty: " ", description: counterparty }), expected);
});
test("merchant keys preserve shop names and umlauts, use counterparty, and avoid processor collisions", () => {
  assert.equal(merchantKey({ counterparty: "Bäckerei Süd", description: "not the merchant" }), "bäckerei süd");
  assert.notEqual(merchantKey({ counterparty: "Café Nord" }), merchantKey({ counterparty: "Café Süd" }));
  assert.equal(merchantKey({ counterparty: "PayPal Europe", description: "PP.1234.PP . Ihr Einkauf bei Bücherhaus GmbH. EREF:secret" }), "bücherhaus");
  assert.equal(merchantKey({ counterparty: "PayPal", description: "unknown seller" }), "");
  assert.equal(merchantKey({ counterparty: "PayPal Europe", description: "PayPal *Bücherhaus GmbH" }), "bücherhaus");
});
test("every starter pattern has its intended category when enabled", () => {
  for (const rule of STARTER_RULES) assert.equal(starterCategory({ counterparty: rule.pattern }, all), rule.categoryId, rule.pattern);
});
test("starter rules are gated by selected categories and match words, not fragments", () => {
  assert.equal(starterCategory({ counterparty: "REWE Markt" }, []), null);
  for (const text of ["Notdm", "Admiral", "OBIwan", "DBX", "Shellfish", "Zarathustra", "PayPal Europe", "Amazon", "eBay", "Quarzsucher", "Tavrix Systeme"])
    assert.equal(starterCategory({ counterparty: text }, all), null, text);
  assert.equal(starterCategory({ counterparty: "Uber Eats" }, all), "eating-out");
  assert.equal(starterCategory({ counterparty: "Uber Eats" }, [{ id: "taxi-sharing" }]), null);
  assert.equal(starterCategory({ description: "Deutschlandticket Funkendorf" }, all), "bus-train");
});
test("learning is immutable, takes precedence, supports custom ids, and respects removed categories", () => {
  const p = { counterparty: "REWE Filiale 123 Berlin" }, next = { counterparty: "REWE Filiale 456 Köln" };
  const original = {};
  const learned = learn(original, p, "custom");
  assert.deepEqual(original, {});
  assert.deepEqual(sortPayments([next], { categories: [...all, { id: "custom" }], learned }), [{ categoryId: "custom", source: "learned" }]);
  assert.deepEqual(sortPayments([next], { categories: all, learned }), [{ categoryId: "groceries", source: "starter" }]);
  assert.deepEqual(sortPayments([p], { categories: [], learned }), [{ categoryId: null, source: null }]);
  assert.deepEqual(learn(learned, { description: "" }, "custom"), learned);
  assert.deepEqual(learn({}, { counterparty: "PayPal" }, "custom"), {});
  assert.equal(learn(learned, p, "groceries")[merchantKey(p)], "groceries");
});
test("learned keys do not read Object prototype values", () => {
  assert.deepEqual(sortPayments([{ counterparty: "constructor" }], { categories: all, learned: {} }), [{ categoryId: null, source: null }]);
  const learned = learn({}, { counterparty: "__proto__" }, "groceries");
  assert.equal(sortPayments([{ counterparty: "__proto__" }], { categories: all, learned })[0].categoryId, "groceries");
});

const lunch = { counterparty: "Beispiel GmbH", description: "Betriebskantine", amount: -10 };
const salary = { counterparty: lunch.counterparty, description: "Gehaltsabrechnung", amount: 1200 };
const unlabelledSalary = { ...salary, description: "Monatszahlung" };
const salaryResult = { categoryId: "salary", source: "starter" };
const lunchResult = { categoryId: "eating-out", source: "learned" };
const unsorted = { categoryId: null, source: null };
const withoutSalary = all.filter((category) => category.id !== "salary");

test("recognized salary overrides learned spending when Salary is selected", () => {
  const learned = learn({}, lunch, "eating-out");
  assert.deepEqual(sortPayments([salary], { categories: all, learned }), [salaryResult]);
});

test("a recognized salary sender still follows learned spending without a salary word in the purpose", () => {
  const payment = { ...unlabelledSalary, counterparty: "Landesamt für Finanzen Quarzland" };
  const learned = learn({}, { ...payment, amount: -10 }, "eating-out");
  assert.equal(starterCategory(payment, all), "salary");
  for (const categories of [all, withoutSalary]) {
    assert.deepEqual(sortPayments([payment], { categories, learned }), [lunchResult]);
  }
});

for (const [counterparty, description, categoryId] of [
  ["Landesamt für Finanzen Funkendorf", "Beihilfe 12.03.2025", "health"],
  ["Stadtwerke Musterstadt", "EEG-Vergütung 03/2025", "utilities"],
  ["Beispiel GmbH", "Vergütung Fahrtkosten", "work"],
  ["Fiktivbüro GmbH", "Rückzahlung Honorar Rechnung 123", "health"],
  ["Fiktivmöbel GmbH", "Gutschrift Bezüge Sofa", "household"],
  ["Fiktivstelle", "Besoldung", "work"],
  ["Fiktiv Gehalt GmbH", "Monatszahlung", "work"],
  ["Landesamt für Finanzen Funkendorf", "Gehaltsnachweis", "work"],
  ["Landesamt für Finanzen Funkendorf", "Beihilfe EREF: GEHALT", "health"],
] as const) {
  test(`learned ${categoryId} wins for ${counterparty} | ${description}`, () => {
    const payment = { counterparty, description, amount: 30 };
    const learned = learn({}, payment, categoryId);
    assert.equal(starterCategory(payment, all), "salary");
    for (const categories of [all, withoutSalary]) {
      assert.deepEqual(sortPayments([payment], { categories, learned }), [{ categoryId, source: "learned" }]);
    }
  });
}

test("every clear salary word works in the purpose and the booking text", () => {
  const learned = learn({}, lunch, "eating-out");
  const words = ["gehalt", "gehaltszahlung", "lohn", "lohnzahlung", "nettolohn", "nettogehalt",
    "lohnabrechnung", "gehaltsabrechnung", "entgeltabrechnung", "aushilfslohn",
    "ausbildungsvergütung", "verdienstabrechnung", "arbeitsentgelt"];
  for (const word of words) {
    const purpose = `Gutschrift: ${word.toUpperCase()} 03/2025`;
    const payments = [{ ...salary, description: purpose }, { ...salary, description: undefined, bookingText: purpose }];
    assert.deepEqual(sortPayments(payments, { categories: all, learned }), [salaryResult, salaryResult], word);
    assert.deepEqual(sortPayments(payments, { categories: withoutSalary, learned }), [unsorted, unsorted], word);
  }
  const payment = { ...unlabelledSalary, counterparty: "Landesamt für Finanzen Funkendorf", bookingText: "Gehalt" };
  assert.deepEqual(sortPayments([payment], { categories: all, learned: learn({}, payment, "work") }), [salaryResult]);
});

test("clear salary wording still needs a Salary match from the starter list", () => {
  const payment = { ...salary, counterparty: "Familienkasse Musterstadt" };
  assert.equal(starterCategory(payment, all), "kindergeld");
  assert.deepEqual(sortPayments([payment], { categories: all, learned: learn({}, payment, "health") }),
    [{ categoryId: "health", source: "learned" }]);
});

test("recognized salary is unsorted when Salary is not selected", () => {
  const learned = learn({}, lunch, "eating-out");
  assert.deepEqual(sortPayments([salary], { categories: withoutSalary, learned }), [unsorted]);
});

test("unrecognized salary still follows learned spending with or without Salary selected", () => {
  const learned = learn({}, lunch, "eating-out");
  for (const categories of [all, withoutSalary]) {
    assert.deepEqual(sortPayments([unlabelledSalary], { categories, learned }), [lunchResult]);
  }
});

test("whole and partial shop refunds, interest, tax refunds and buy-back refunds keep learned spending", () => {
  const shop = { counterparty: "Fiktivfaden GmbH", description: "Einkauf", amount: -55 };
  const cases = [
    [{ ...shop, description: "Retoure", amount: 55 }, "clothes", null],
    [{ ...shop, description: "Teilerstattung", amount: 14.5 }, "clothes", null],
    [{ counterparty: "Fiktivbank", description: "Zinsgutschrift", amount: 5 }, "work", "interest-dividends"],
    [{ counterparty: "Finanzamt Musterstadt", description: "Steuererstattung", amount: 70 }, "work", "taxes"],
    [{ counterparty: "momox", description: "Refund", amount: 6 }, "hobbies", "selling-things"],
  ] as const;
  for (const [payment, categoryId, starter] of cases) {
    assert.equal(starterCategory(payment, all), starter, payment.description);
    const learned = learn({}, { ...payment, amount: -14.5 }, categoryId);
    assert.deepEqual(sortPayments([payment], { categories: all, learned }), [{ categoryId, source: "learned" }], payment.description);
  }
});

test("reimbursement wording blocks the Salary override even with a salary word", () => {
  const learned = learn({}, lunch, "work");
  const reimbursements = ["Reisekostenerstattung", "Erstattung", "Auslagenersatz", "Spesen", "Reisekosten", "Fahrtkosten",
    "Refund", "Reimbursement", "Expenses", "Teilerstattung"];
  for (const word of reimbursements) {
    const payment = { ...salary, description: `${word} laut Gehaltsabrechnung` };
    assert.equal(starterCategory(payment, all), "salary", word);
    for (const categories of [all, withoutSalary]) {
      assert.deepEqual(sortPayments([payment], { categories, learned }), [{ categoryId: "work", source: "learned" }], word);
    }
  }
  const bookingText = { ...salary, bookingText: "REISEKOSTEN" };
  assert.deepEqual(sortPayments([bookingText], { categories: all, learned }), [{ categoryId: "work", source: "learned" }]);
});

test("a reimbursement word inside a reference code leaves the Salary override active", () => {
  const payment = { ...salary, description: "Gehaltsabrechnung EREF: SPESEN-12" };
  const learned = learn({}, lunch, "work");
  assert.deepEqual(sortPayments([payment], { categories: all, learned }), [salaryResult]);
});

test("reimbursement word fragments inside unrelated words leave the Salary override active", () => {
  const payment = { ...salary, description: "Gehaltsabrechnung Projekt Antispesenberg" };
  const learned = learn({}, lunch, "work");
  assert.deepEqual(sortPayments([payment], { categories: all, learned }), [salaryResult]);
});

test("Salary keeps chosen custom, income and transfer rules for credits", () => {
  const categories = [...all, { id: "my-job" }];
  for (const categoryId of ["my-job", "parents-family", "savings-investing"]) {
    const learned = learn({}, { ...salary, amount: -5 }, categoryId);
    assert.deepEqual(sortPayments([salary], { categories, learned }), [{ categoryId, source: "learned" }]);
  }
});

test("learned Salary is ignored for debits and learned Parents & family still applies", () => {
  const payments = [lunch, { ...lunch, description: "Gehalt zurückgezahlt" }];
  assert.deepEqual(sortPayments(payments, { categories: all, learned: learn({}, salary, "salary") }),
    [{ categoryId: "eating-out", source: "starter" }, unsorted]);
  assert.deepEqual(sortPayments(payments, { categories: all, learned: learn({}, salary, "parents-family") }),
    payments.map(() => ({ categoryId: "parents-family", source: "learned" })));
});

test("debits with learned Salary can still use card codes and local places", () => {
  const card = { ...lunch, description: "Kartenzahlung", raw: {
    datetime: "2025-03-06T12:00:00Z", date: "2025-03-06", category: "CASH", type: "CARD_TRANSACTION",
    amount: "-10", currency: "EUR", transaction_id: "fictional-lunch", asset_class: "", symbol: "", mcc_code: "5812",
  } };
  const local = { ...lunch, counterparty: "Quarzfunken", description: "Kartenzahlung" };
  const learned = learn(learn({}, salary, "salary"), local, "salary");
  const localPlaces: LocalPlacesData = { version: 1, attribution: "test", source: "fictional", dataDate: "2025-01-01",
    categories: ["coffee-snacks"], towns: [], rows: [["quarzfunken", 0, []]] };
  assert.deepEqual(sortPayments([card, local], { categories: all, learned, localPlaces }), [
    { categoryId: "eating-out", source: "starter" }, { categoryId: "coffee-snacks", source: "starter" },
  ]);
});

test("a salary correction teaches the next salary while the next lunch uses a starter rule", () => {
  const payments = [
    { ...lunch, date: "2025-03-06" }, { ...unlabelledSalary, date: "2025-03-25" },
    { ...lunch, date: "2025-04-06" }, { ...unlabelledSalary, date: "2025-04-25" },
  ];
  const learnedLunch = learn({}, payments[0], "eating-out");
  assert.deepEqual(sortPayments(payments.slice(0, 2), { categories: all, learned: learnedLunch }), [lunchResult, lunchResult]);
  const corrected = learn(learnedLunch, payments[1], "salary");
  assert.deepEqual(corrected, { beispiel: "salary" });
  assert.deepEqual(sortPayments(payments.slice(2), { categories: all, learned: corrected }),
    [{ categoryId: "eating-out", source: "starter" }, { categoryId: "salary", source: "learned" }]);
});

test("zero and unspecified amounts keep their learned categories", () => {
  const payments = [{ ...salary, amount: 0 }, { ...salary, amount: undefined }];
  for (const categoryId of ["eating-out", "salary"]) {
    const learned = learn({}, lunch, categoryId);
    assert.deepEqual(sortPayments(payments, { categories: all, learned }), payments.map(() => ({ categoryId, source: "learned" })));
  }
});

test("recognized salary beats an IBAN-only credit but a paired credit stays structural", () => {
  const credit: TransferPayment = { ...salary, account: "giro", date: "2025-04-25", counterpartyIban: "DE09000000000000000001" };
  const other: TransferPayment = { amount: -salary.amount, account: "other", accountIban: credit.counterpartyIban,
    date: "2025-04-25" };
  const learned = learn({}, lunch, "eating-out");
  const structural = { categoryId: "own-transfers", source: "structural" };
  assert.deepEqual(sortPayments([credit, other], { categories: all, learned }), [structural, structural]);
  const unpaired = [credit, { ...other, date: "2025-04-01" }];
  assert.equal(sortPayments(unpaired, { categories: all })[0].source, "structural");
  assert.deepEqual(sortPayments(unpaired, { categories: all, learned })[0], salaryResult);
  assert.deepEqual(sortPayments(unpaired, { categories: withoutSalary, learned })[0], unsorted);
});

// Made-up card lines in the bank's printed format; neither the amounts nor the dates identify the merchant.
const cardLine = (merchant: string, amount = "12,34", date = "15.02.2025") =>
  `${merchant}          DEU Musterstadt            EUR   ${amount} Umsatz vom ${date} Debitkarte`;

test("card keys keep only the cleaned merchant, for multiword names, punctuation and thousands", () => {
  for (const [shop, expected] of [
    ["Quarzmarkt Musterstadt", "quarzmarkt musterstadt"], ["Kivdorn Markt Musterstadt", "kivdorn markt musterstadt"],
    ["Lumor Fil. 123", "lumor"], ["Zelvorn Drogerie-Markt", "zelvorn drogerie-markt"],
    ["Atelier 25 Musterstadt", "atelier 25 musterstadt"],
  ]) {
    for (const amount of ["12,34", "20,00", "1.200,50"]) {
      const line = cardLine(shop, amount);
      assert.equal(merchantKey({ description: line }), expected, line);
      assert.equal(merchantKey({ counterparty: " ", bookingText: line }), expected, line);
      assert.equal(merchantKey({ counterparty: line }), expected, line);
    }
  }
  const first = { description: cardLine("Quarzmarkt Musterstadt") };
  const next = { description: cardLine("Quarzmarkt Musterstadt", "20,00", "26.02.2025") };
  const paypal = { counterparty: "PayPal Europe", description: "PP.1234.PP . Ihr Einkauf bei Quarzmarkt Musterstadt" };
  assert.equal(merchantKey(first), merchantKey(next));
  assert.equal(merchantKey(first), merchantKey(paypal));
  assert.equal(merchantKey({ description: "Quarzmarkt Musterstadt DEU Musterstadt EUR 12,34 Umsatz vom 15.02.2025 Visa Debit" }), "quarzmarkt musterstadt");
  assert.equal(merchantKey({ description: "Beispielladen          AUT Beispielort            CHF 1.200,50 Umsatz vom 15.02.2025 Visa" }), "beispielladen");
});

test("card recognition needs both the country/town and the currency/amount/date tail", () => {
  for (const line of [
    "Beispielladen EUR 12,34 Umsatz vom 15.02.2025 Debitkarte",
    "Beispielladen DE Musterstadt EUR 12,34 Umsatz vom 15.02.2025 Debitkarte",
    "Beispielladen DEU Musterstadt 12,34 Umsatz vom 15.02.2025 Debitkarte",
    "Beispielladen DEU Musterstadt EUR 12,34 Umsatz vom Debitkarte",
    "Beispielladen DEU Musterstadt EUR 12,34 Rechnung vom 15.02.2025 Debitkarte",
  ]) assert.notEqual(merchantKey({ description: line }), "beispielladen", line);
  assert.equal(merchantKey({ counterparty: "Anderer Händler", description: cardLine("Penny Musterstadt") }), "anderer händler");
});

test("learning one card payment sorts the next payment and the PayPal spelling of the same shop", () => {
  const learned = learn({}, { description: cardLine("Penny Musterstadt") }, "custom");
  assert.deepEqual(learned, { "penny musterstadt": "custom" });
  const results = sortPayments([
    { description: cardLine("Penny Musterstadt", "1.200,50", "21.10.2025"), amount: -1234.5 },
    { counterparty: "PayPal Europe", description: "Ihr Einkauf bei Penny Musterstadt", amount: -7 },
  ], { categories: [...all, { id: "custom" }], learned });
  assert.deepEqual(results, Array(2).fill({ categoryId: "custom", source: "learned" }));
});

test("sortPayments shares towns proven by any card line in this batch, without changing merchant keys", () => {
  const purchases = ["Penny", "Norma", "Netto"].map((shop) =>
    ({ source: "paypal" as const, counterparty: `${shop} Musterstadt`, amount: -4.5 }));
  const evidence = { source: "bank" as const, description: cardLine("Beispielladen"), amount: -12.34 };
  assert.deepEqual(sortPayments(purchases, { categories: all }), Array(3).fill({ categoryId: null, source: null }));
  // Proof comes last, from an unrelated shop; order and which shop provided it do not matter.
  assert.deepEqual(sortPayments([...purchases, evidence], { categories: all }).slice(0, 3),
    Array(3).fill({ categoryId: "groceries", source: "starter" }));
  assert.equal(sortPayments([evidence, ...purchases], { categories: all })[1].categoryId, "groceries");
  for (const field of ["counterparty", "description", "bookingText"]) {
    assert.equal(sortPayments([purchases[0], { [field]: cardLine("Beispielladen") }], { categories: all })[0].categoryId, "groceries", field);
  }
  assert.equal(merchantKey(purchases[0]), "penny musterstadt");
  const learned = learn({}, purchases[0], "custom");
  assert.equal(sortPayments([purchases[0], evidence], { categories: [...all, { id: "custom" }], learned })[0].source, "learned");
  assert.equal(sortPayments([purchases[0], evidence], { categories: [] })[0].categoryId, null);
  assert.equal(sortPayments(purchases, { categories: all })[0].categoryId, null); // no towns leak across calls
});

test("town context adds only one proven suffix, and never turns Penny's longer names into Groceries", () => {
  const evidence = { description: cardLine("Beispielladen") };
  const names = ["Penny Anderstadt", "Penny Beispiel Musterstadt", "Penny Musterstadt Extra", "Pennyreisen Musterstadt",
    "Pennyblack", "Penny Lane 3"];
  const results = sortPayments([...names.map((counterparty) => ({ counterparty, amount: -5 })), evidence], { categories: all });
  assert.ok(results.slice(0, names.length).every((p) => p.categoryId !== "groceries"));
  const special = sortPayments([{ counterparty: "Penny Reisen", amount: -5 }, { counterparty: "Penny Mobil", amount: -5 }, evidence], { categories: all });
  assert.deepEqual(special.slice(0, 2).map((p) => p.categoryId), ["travel", "internet-phone"]);
  const unproven = { description: cardLine("Beispielladen").replace("Umsatz vom", "Rechnung vom") };
  assert.equal(sortPayments([{ counterparty: "Penny Musterstadt" }, unproven], { categories: all })[0].categoryId, null);
});

test("loan payments count without a category, fees and investment income have their own categories", () => {
  for (const homeAtImport of ["EUR", "USD", undefined]) {
    const sorted = (counterparty: string, description: string, amount: number) =>
      starterCategory({ counterparty, description, amount, homeAtImport }, all);
    for (const description of ["Darlehensrate Zins und Tilgung", "Annuitaet Darlehen", "Tilgungsrate", "Vorausdarlehen",
      "Bauspardarlehen Rate", "Baudarlehen", "Darlehenstilgung", "Darlehens-Rate", "Darlehenszinsen", "Annuitätenrate", "Kreditrate", "Baufinanzierung"]) {
      assert.equal(sorted("Quarz Bausparkasse", description, -800), null);
    }
    for (const description of ["Jahresentgelt", "Kontogebuehr", "Kontoführung", "Gebühr"]) {
      assert.equal(sorted("Scalable Capital", description, -5), "fees");
    }
    for (const [payee, text] of [["Tagesgeld", "Zinsgutschrift"], ["Union Investment", "Ausschuettung"],
      ["Deka Investment", "Ertragsausschüttung"], ["Lumen ETF", "Dividende"], ["ETF", "Wertpapierertrag"],
      ["ETF", "Ertragsgutschrift"], ["Tagesgeld", "Habenzinsen"]]) {
      assert.equal(sorted(payee, text, 20), "interest-dividends", text);
    }
  }
  const loan = { counterparty: "Quarzfunken", description: "Bausparkasse Darlehensrate", amount: -800 };
  const localPlaces: LocalPlacesData = { version: 1, attribution: "test", source: "fictional", dataDate: "2028-01-01",
    categories: ["coffee-snacks"], towns: [], rows: [["quarzfunken", 0, []]] };
  assert.deepEqual(sortPayments([loan], { categories: all, localPlaces }), [{ categoryId: null, source: null }]);
  assert.deepEqual(sortPayments([loan], { categories: all, localPlaces, learned: learn({}, loan, "rent") }),
    [{ categoryId: "rent", source: "learned" }]);
});

test("savings contributions, purchases with fees and principal payouts stay out of totals", () => {
  for (const description of ["Bausparkasse Sparbeitrag inkl. Kontogebuehr", "Bausparkasse Vertrag 123 Rate November",
    "Bausparkasse Tilgungsersatz", "Bausparkasse Spar- und Tilgungsbeitrag", "Bausparkasse Sparrate und Tilgung",
    "ETF Fondskauf 500 Gebuehr 4,90", "Sparplan ohne Gebuehr", "Tagesgeld Ruecklage Kreditrate", "ETF zzgl. Gebühr",
    "Tagesgeld inkl. Entgelt", "Wertpapierkauf", "Trade Republic Sparplan", "Sparkonto", "Festgeld Anlage",
    "Scalable Capital Sparplanausfuehrung Ordergebuehr 0,99", "Scalable Capital Order ISIN XX0000000000 Ordergebuehr 0,99"]) {
    assert.equal(starterCategory({ description, amount: -500 }, all), "savings-investing", description);
  }
  assert.equal(starterCategory({ description: "Umbuchung Tagesgeld fuer Darlehen", amount: -500 }, all), "own-transfers");
  for (const description of ["Festgeld Faelligkeit Rueckzahlung inkl. Zinsertrag", "Auszahlung Bausparvertrag inkl. Habenzinsen",
    "Union Investment Verkauf Fonds inkl. Ausschuettung", "Tagesgeld Zuteilung Guthaben und Habenzinsen",
    "Bausparen Habenzinsen", "Sparbuch Zinsertrag", "Festgeld Zinsgutschrift",
    ...["Rückzahlung", "Fälligkeit", "Auszahlung", "Verkauf", "Kündigung", "Übertrag", "Zuteilung", "Guthaben",
      "Kapitalrückfluss", "Kapitalrückzahlung", "Auflösung", "Rückgabe", "Einlösung", "Tilgung", "Rückbuchung"].map((word) => "ETF Ausschüttung " + word)]) {
    assert.equal(starterCategory({ description, amount: 15000 }, all), "savings-investing", description);
  }
});

test("cash machine descriptions outrank shops, with separate fees and mixed till purchases", () => {
  for (const description of ["Bargeldauszahlung EDEKA MARKT", "Bargeldauszahlung VISA Card ALDI SUED", "Shell Bargeldabhebung",
    "ATM WITHDRAWAL SHELL", "ATM WITHDRAWAL LIDL", "Tesco cash withdrawal", "Geldautomat", "Geldautomat EDEKA", "LINK CASHPOINT",
    "LNK TESCO EXPRESS", "CASHPOINT SAINSBURYS", "GA NR00001234 BLZ12345678 0", "Bargeldauszahlung 100,00 inkl. Entgelt 5,00",
    "ATM WITHDRAWAL 100.00 FEE 3.00", "ATM WITHDRAWAL FEE FREE BANK", "Fee Free ATM Withdrawal", "ATM", "Abhebung"]) {
    assert.equal(starterCategory({ description, amount: -100 }, all), "cash", description);
  }
  for (const description of ["NON-CHASE ATM FEE-WITH", "Entgelt für Abhebung am Geldautomat", "Gebühr Geldautomat",
    "Kontoführungsentgelt inkl. Geldautomat", "ATM surcharge", "Cash withdrawal fee", "Fee for ATM withdrawal"]) {
    assert.equal(starterCategory({ description, amount: -5 }, all), "fees", description);
  }
  for (const description of ["LIDL 62,00 davon Bargeldauszahlung 50,00", "LIDL cash back", "LIDL of which cash withdrawal 50",
    "LIDL cashback", "LIDL LNK", "EDEKA MARKT", "ALDI SUED", "LIDL", "REWE Markt", "TESCO", "Kaufland",
    "LIDL Kartenzahlung", "EDEKA Einkauf", "REWE bar", "LIDL Bargeldlos"]) {
    assert.equal(starterCategory({ description, amount: -62 }, all), "groceries", description);
  }
  for (const description of ["GA NR00001234 BLZ1234567", "GA NR42 BLZ123456789", "LNKSHOP", "LINK"]) {
    assert.notEqual(starterCategory({ description, amount: -100 }, all), "cash", description);
  }
});
