import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN_CATEGORIES, buildDashboard, DEFAULT_CATEGORIES, learn, OWN_TRANSFERS, sortPayments, STARTER_RULES } from "./index.js";
import { inEnglishScope } from "./sorting/scope.js";
import { compileShopList } from "./sorting/shop-matcher.js";
import { findShop, shopMatcherFor } from "./sorting/starter-rules.js";
import { isPaypalBankLine, isPotTransfer, type TransferPayment } from "./sorting/transfers.js";
import { buildDashboardSource } from "./source.js";
import { GERMAN_LEDGER } from "./testing/german-ledger.js";
import { GERMAN_PROBE_ROWS, UK_ROWS, US_ROWS, type MadeUpRow } from "./testing/uk-us-rows.js";

// The rows are made up in the forms UK and US banks print (./testing/uk-us-rows.ts); each test says under which home
// they were imported.
const all = [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES];
const withHome = (rows: readonly MadeUpRow[], homeAtImport?: string) =>
  rows.map(({ id, payment }) => ({ id, payment: homeAtImport === undefined ? payment : { ...payment, homeAtImport } }));
const sortOne = (payment: TransferPayment) => sortPayments([payment], { categories: all })[0];
const byId = (rows: readonly MadeUpRow[]) => new Map(rows.map((row) => [row.id, row]));

// What each row sorts as when it was imported under its own home: GBP for the UK banks, USD for the US banks.
// null: left for the person (card-bill payments, Zelle and Venmo, transfers between their own accounts, a bare "rent",
// a credit that says only "direct deposit", Social Security as the German list leaves a pension).
const EXPECTED: Readonly<Record<string, string | null>> = {
  "uk-monzo-sainsburys": "groceries", "uk-monzo-tesco": "groceries", "uk-monzo-pret": "eating-out",
  "uk-monzo-boots": "drugstore", "uk-monzo-waitrose": "groceries", "uk-monzo-asda": "groceries",
  "uk-monzo-morrisons": "groceries", "uk-monzo-tfl": "bus-train", "uk-monzo-whole-foods-abroad": "groceries",
  "uk-monzo-salary": "salary", "uk-monzo-rent": "rent", "uk-monzo-water": "utilities", "uk-monzo-council-tax": "utilities",
  "uk-monzo-tv-licence": "utilities", "uk-monzo-energy": "utilities", "uk-monzo-pot-out": OWN_TRANSFERS,
  "uk-monzo-pot-in": OWN_TRANSFERS, "uk-monzo-pot-words": null, "uk-monzo-pot-15-columns": null,
  // Both balance fields belong to the same personal export.
  "uk-monzo-pot-20-columns": OWN_TRANSFERS, "uk-monzo-to-lloyds": null, "uk-monzo-uber": "taxi-sharing", "uk-monzo-friend": null,
  "uk-monzo-pot-paypal": OWN_TRANSFERS, "uk-monzo-first-bus": "bus-train", "uk-monzo-rent-bicycle": null,
  "uk-lloyds-sainsburys": "groceries", "uk-lloyds-morrisons": "groceries", "uk-lloyds-asda": "groceries",
  "uk-lloyds-waitrose": "groceries", "uk-lloyds-tesco": "groceries", "uk-lloyds-tesco-fuel": "car-fuel",
  "uk-lloyds-boots": "drugstore", "uk-lloyds-boots-chemists": "drugstore", "uk-lloyds-pret": "eating-out",
  "uk-lloyds-costa": "coffee-snacks", "uk-lloyds-tfl": "bus-train", "uk-lloyds-salary": "salary",
  "uk-lloyds-net-pay": "salary", "uk-lloyds-wages": "salary", "uk-lloyds-rent": "rent", "uk-lloyds-room-rent": "rent",
  "uk-lloyds-bare-rent": null, "uk-lloyds-british-gas": "utilities", "uk-lloyds-edf": "utilities",
  "uk-lloyds-ovo": "utilities", "uk-lloyds-water": "utilities", "uk-lloyds-council-tax": "utilities",
  "uk-lloyds-council-tax-words": "utilities", "uk-lloyds-tv-licence": "utilities", "uk-lloyds-dvla": "car-fuel",
  "uk-lloyds-hmrc-out": "taxes", "uk-lloyds-hmrc-in": "taxes", "uk-lloyds-bt": "internet-phone",
  "uk-lloyds-virgin": "internet-phone", "uk-lloyds-vodafone": "internet-phone", "uk-lloyds-sky": "subscriptions",
  "uk-lloyds-ee": "internet-phone", "uk-lloyds-three": "internet-phone", "uk-lloyds-giffgaff": "internet-phone",
  "uk-lloyds-amex": null, "uk-lloyds-barclaycard": null, "uk-lloyds-to-monzo": null, "uk-lloyds-from-monzo": null,
  "uk-lloyds-iceland": "groceries", "uk-lloyds-next": "clothes", "uk-lloyds-greggs": "eating-out",
  "uk-lloyds-co-op": "groceries", "uk-lloyds-marks": "groceries", "uk-lloyds-argos": "shopping",
  // Leading LNK identifies a cash machine even without the word ATM.
  "uk-lloyds-trainline": "bus-train", "uk-lloyds-cash": "cash", "uk-lloyds-paypal": null, "uk-lloyds-hmrc-dir-dep": "taxes",
  "uk-lloyds-child-benefit": "kindergeld", "uk-lloyds-sainsburys-bank": null, "uk-lloyds-tesco-bank": null,
  "uk-lloyds-asda-money": null, "uk-lloyds-accessorize": "clothes",
  "uk-barclays-waitrose": "groceries", "uk-barclays-sainsburys": "groceries", "uk-barclays-water": "utilities",
  "uk-barclays-salary": "salary", "uk-barclays-council-tax": "utilities", "uk-barclays-rent": "rent",
  "us-chase-trader-joes": "groceries", "us-chase-whole-foods": "groceries", "us-chase-walmart": "groceries",
  "us-chase-walmart-supercenter": "groceries", "us-chase-walmart-plain": "shopping", "us-chase-target": "shopping",
  "us-chase-target-alone": "shopping", "us-chase-target-online": "shopping", "us-chase-costco": "groceries",
  "us-chase-kroger": "groceries", "us-chase-comcast": "internet-phone", "us-chase-xfinity": "internet-phone",
  "us-chase-payroll": "salary", "us-chase-direct-dep": null, "us-chase-gusto": "salary", "us-chase-adp": "salary",
  "us-chase-paychex": "salary", "us-chase-rent": "rent", "us-chase-bare-rent": null, "us-chase-rent-a-car": "travel",
  "us-chase-car-rental": "travel", "us-chase-irs-out": "taxes", "us-chase-irs-in": "taxes", "us-chase-amex": null,
  "us-chase-card-autopay": null, "us-chase-discover": null, "us-chase-citi": null, "us-chase-zelle-out": null,
  "us-chase-zelle-in": null, "us-chase-venmo-out": null, "us-chase-venmo-in": null, "us-chase-transfer": null,
  "us-chase-verizon": "internet-phone", "us-chase-att": "internet-phone", "us-chase-spectrum": "internet-phone",
  "us-chase-pge": "utilities", "us-chase-duke": "utilities", "us-chase-coned": "utilities", "us-chase-water": "utilities",
  "us-chase-starbucks": "coffee-snacks", "us-chase-shell": "car-fuel", "us-chase-chevron": "car-fuel",
  "us-chase-cvs": "drugstore", "us-chase-walgreens": "drugstore", "us-chase-home-depot": "household",
  "us-chase-amazon": null, "us-chase-atm": "cash", "us-chase-fee": "fees", "us-chase-giant": "groceries",
  "us-chase-soc-sec": null, "us-chase-soc-sec-direct-dep": null, "us-chase-irs-direct-dep": "taxes",
  "us-chase-costco-visa": null, "us-chase-walmart-card": null, "us-chase-kroger-card": null, "us-chase-bjs": "groceries",
  "us-chase-bjs-no-club": "groceries", "us-chase-sams": "groceries", "us-chase-sams-fuel": "car-fuel",
  "us-chase-walmart-gas": "car-fuel", "us-chase-att-mobility": "internet-phone", "us-chase-att-wireless": "internet-phone",
  "us-chase-blue-cross": "insurance", "us-chase-zelle-memo": null, "us-chase-venmo-memo": null,
  "us-chase-target-reference": null,
  "us-card-trader-joes": "groceries", "us-card-target": "shopping", "us-card-kroger": "groceries",
  "us-card-uber": "taxi-sharing", "us-card-netflix": "subscriptions", "us-card-payment": null,
  "us-bofa-kroger": "groceries", "us-bofa-costco": "groceries", "us-bofa-payroll": "salary",
  // Bank of America's card lines start with "CHECKCARD" and the day: the merchant starts after them, so a chain known
  // only as a whole merchant name (Target) is found as well as one with a word rule (Kroger, Costco).
  "us-bofa-checkcard-target": "shopping", "us-bofa-comcast": "internet-phone", "us-bofa-rent": "rent", "us-bofa-zelle": null,
};

const scopedRows = () => [...withHome(UK_ROWS, "GBP"), ...withHome(US_ROWS, "USD")];

test("every made-up UK and US row has its expected category", () => {
  assert.deepEqual([...UK_ROWS, ...US_ROWS].map((row) => row.id).sort(), Object.keys(EXPECTED).sort());
});

test("under a GBP or USD home each row sorts in its bank's form, alone and among all the other rows", () => {
  const rows = scopedRows();
  for (const { id, payment } of rows) assert.equal(sortOne(payment).categoryId, EXPECTED[id], `${id} alone`);
  // Only together do the two sides of the card payment prove a transfer.
  const paired = { ...EXPECTED, "us-chase-card-autopay": OWN_TRANSFERS, "us-card-payment": OWN_TRANSFERS } as Record<string, string | null>;
  const together = sortPayments(rows.map((row) => row.payment), { categories: all });
  rows.forEach(({ id }, i) => assert.equal(together[i].categoryId, paired[id], `${id} among the others`));
  // With the German rows imported under a EUR home in the same call, nothing changes on either side.
  const german = withHome(GERMAN_PROBE_ROWS, "EUR");
  const mixed = sortPayments([...rows, ...german].map((row) => row.payment), { categories: all });
  rows.forEach(({ id }, i) => assert.equal(mixed[i].categoryId, paired[id], `${id} beside German rows`));
  german.forEach(({ id, payment }, i) => assert.deepEqual(mixed[rows.length + i], sortOne(payment), `${id} beside UK rows`));
});

test("a UK row sorts the same under a USD home and a US row under a GBP home", () => {
  for (const { id, payment } of [...withHome(UK_ROWS, "USD"), ...withHome(US_ROWS, "GBP")]) {
    assert.equal(sortOne(payment).categoryId, EXPECTED[id], id);
  }
});

test("the probe table: card-bill payments, Zelle and Venmo stay unsorted, payroll services are salary", () => {
  const rows = byId(scopedRows());
  const probes: [string, string | null][] = [
    ["us-chase-amex", null], ["uk-lloyds-amex", null], ["uk-lloyds-barclaycard", null], ["us-chase-discover", null],
    ["us-chase-citi", null], ["us-chase-card-autopay", null], ["us-card-payment", null], ["us-chase-zelle-out", null],
    ["us-chase-zelle-in", null], ["us-bofa-zelle", null], ["us-chase-venmo-out", null], ["us-chase-venmo-in", null],
    ["us-chase-payroll", "salary"], ["us-bofa-payroll", "salary"], ["us-chase-gusto", "salary"], ["us-chase-adp", "salary"],
    ["us-chase-paychex", "salary"], ["uk-lloyds-net-pay", "salary"], ["uk-lloyds-wages", "salary"],
    ["uk-lloyds-bare-rent", null], ["us-chase-bare-rent", null],
    // The card bills of a shop's own bank or card: the shop's name in them is the card's.
    ["uk-lloyds-sainsburys-bank", null], ["uk-lloyds-tesco-bank", null], ["uk-lloyds-asda-money", null],
    ["us-chase-costco-visa", null], ["us-chase-walmart-card", null], ["us-chase-kroger-card", null],
  ];
  for (const [id, expected] of probes) assert.equal(sortOne(rows.get(id)!.payment).categoryId, expected, id);
  // Salary words count only for money in: the same texts paid out are not salary.
  for (const id of ["us-chase-payroll", "uk-lloyds-salary", "uk-lloyds-wages"]) {
    const payment = rows.get(id)!.payment;
    assert.notEqual(sortOne({ ...payment, amount: -payment.amount! }).categoryId, "salary", id);
  }
});

// How the start commit sorts these German statement texts, with no home or a EUR home: the false friends (kind A)
// keep it under every home; the English names on a German statement (kind B, a purchase abroad, a UK employer) sort
// by the English list only under a GBP or USD home.
const GERMAN_TEXTS: Readonly<Record<string, { before: string | null; english?: string }>> = {
  "de-probe-opel-rent": { before: "travel" }, "de-probe-rente": { before: null },
  "de-probe-rentenversicherung": { before: null }, "de-probe-bootsverleih": { before: null },
  "de-probe-boots-genitive": { before: null }, "de-probe-salaryman": { before: null },
  "de-probe-target-sentence": { before: null }, "de-probe-next-level": { before: "sports-fitness" },
  "de-probe-iceland-trip": { before: null }, "de-probe-giant": { before: null }, "de-probe-spectrum": { before: null },
  "de-probe-three": { before: null }, "de-probe-wages-word": { before: null }, "de-probe-water-word": { before: null },
  "de-probe-council": { before: "travel" },
  "de-probe-rent-a-car": { before: null, english: "travel" },
  "de-probe-sainsburys-abroad": { before: null, english: "groceries" },
  "de-probe-target-store": { before: null, english: "shopping" }, "de-probe-walmart": { before: null, english: "groceries" },
  "de-probe-salary": { before: null, english: "salary" }, "de-probe-payroll": { before: null, english: "salary" },
  "de-probe-council-tax": { before: null, english: "utilities" }, "de-probe-hmrc": { before: null, english: "taxes" },
  "de-probe-thames-water": { before: null, english: "utilities" },
  "de-probe-trader-joes": { before: null, english: "groceries" },
  "de-probe-whole-foods": { before: null, english: "groceries" },
};

test("German statement texts with English names and words sort as before without a GBP or USD home", () => {
  assert.deepEqual(GERMAN_PROBE_ROWS.map((row) => row.id).sort(), Object.keys(GERMAN_TEXTS).sort());
  for (const home of [undefined, "EUR", "CHF", "gbp", "usd", " GBP", ""]) {
    for (const { id, payment } of withHome(GERMAN_PROBE_ROWS, home)) {
      assert.equal(sortOne(payment).categoryId, GERMAN_TEXTS[id].before, `${id} under ${home}`);
    }
  }
  for (const home of ["GBP", "USD"]) for (const { id, payment } of withHome(GERMAN_PROBE_ROWS, home)) {
    const { before, english } = GERMAN_TEXTS[id];
    assert.equal(sortOne(payment).categoryId, english === undefined ? before : english, `${id} under ${home}`);
  }
});

test("without a GBP or USD home the UK and US rows sort as the German list alone sorts them", () => {
  const rows = byId([...withHome(UK_ROWS), ...withHome(US_ROWS)]);
  const before: [string, string | null][] = [
    ["uk-monzo-sainsburys", null], ["uk-monzo-tesco", "groceries"], ["uk-monzo-boots", null], ["uk-monzo-pot-out", null],
    ["uk-lloyds-salary", null], ["uk-lloyds-tesco-fuel", "groceries"], ["uk-lloyds-council-tax", null],
    ["us-chase-target", null], ["us-chase-payroll", null], ["us-chase-comcast", null],
  ];
  for (const home of [undefined, "EUR"]) for (const [id, expected] of before) {
    const payment = home === undefined ? rows.get(id)!.payment : { ...rows.get(id)!.payment, homeAtImport: home };
    assert.equal(sortOne(payment).categoryId, expected, `${id} under ${home}`);
  }
});

test("the scope is a GBP or USD home, written exactly so", () => {
  for (const home of ["GBP", "USD"]) assert.equal(inEnglishScope({ homeAtImport: home }), true, home);
  for (const home of [undefined, "EUR", "gbp", "Usd", "GBP ", "CAD", "AUD", ""]) {
    assert.equal(inEnglishScope({ homeAtImport: home }), false, String(home));
  }
});

test("a payment outside the scope is sorted by the German list's own matcher, the one STARTER_RULES comes from", () => {
  const german = shopMatcherFor({ counterparty: "Quarzmarkt" });
  assert.equal(german.rules, STARTER_RULES);
  for (const home of [undefined, "EUR", "CHF", "gbp"]) assert.equal(shopMatcherFor({ homeAtImport: home }), german, String(home));
  const english = shopMatcherFor({ homeAtImport: "GBP" });
  assert.notEqual(english, german);
  assert.equal(shopMatcherFor({ homeAtImport: "USD" }), english); // compiled once
  // German first: its rules lead in their own order, and a name in both lists keeps its German category.
  assert.deepEqual(english.rules.slice(0, STARTER_RULES.filter((r) => r.source === "rule").length),
    STARTER_RULES.filter((r) => r.source === "rule"));
  assert.equal(english.find({ counterparty: "Tesco" })?.source, "brand");
  assert.equal(english.find({ counterparty: "Tesco" })?.categoryId, "groceries");
  assert.equal(english.find({ counterparty: "Octopus Energy" })?.categoryId, "utilities");
  assert.equal(english.match({ counterparty: "NEXT" }), "clothes");
  // Rules before brands, as in the German list alone: an English rule beats a German brand of the same name.
  assert.equal(german.find({ counterparty: "EXXON 0123456 LUMENVILLE CA" })?.source, "brand");
  assert.equal(english.match({ counterparty: "EXXON 0123456 LUMENVILLE CA" }), "car-fuel");
});

test("English names never reach receipts: findShop reads the German list under every home", () => {
  for (const home of [undefined, "GBP", "USD"]) {
    assert.equal(findShop({ counterparty: "Sainsbury's", amount: -12, homeAtImport: home }), null, String(home));
    assert.equal(findShop({ counterparty: "TARGET 00012345", amount: -12, homeAtImport: home }), null, String(home));
    assert.equal(findShop({ counterparty: "Tesco", amount: -12, homeAtImport: home })?.name, "tesco", String(home));
  }
});

test("branch numbers: up to six digits for the German list, up to eight for the scoped one", () => {
  const list = { rules: [], merchants: [["shopping", ["target"], "both"]] as const, brands: [] };
  const german = compileShopList(list), scoped = compileShopList(list, { branchDigits: 8 });
  const at = (counterparty: string) => [german.match({ counterparty }), scoped.match({ counterparty })];
  assert.deepEqual(at("TARGET 00012345 LUMENVILLE CA"), [null, "shopping"]);
  assert.deepEqual(at("TARGET 1234 LUMENVILLE CA"), ["shopping", "shopping"]);
  assert.deepEqual(at("TARGET 000123456 LUMENVILLE CA"), [null, null]);
  assert.deepEqual(at("TARGET ERREICHT 2026"), [null, null]);
});

test("English salary words override a learned spending choice only under a GBP or USD home", () => {
  const rows = byId([...UK_ROWS, ...US_ROWS]);
  for (const id of ["uk-lloyds-salary", "uk-lloyds-net-pay", "uk-lloyds-wages", "uk-barclays-salary", "us-chase-payroll"]) {
    const payment = rows.get(id)!.payment;
    const learned = learn({}, payment, "shopping");
    const sorted = (homeAtImport?: string) => sortPayments([{ ...payment, homeAtImport }], { categories: all, learned })[0];
    assert.deepEqual(sorted("GBP"), { categoryId: "salary", source: "starter" }, id);
    assert.deepEqual(sorted("USD"), { categoryId: "salary", source: "starter" }, id);
    assert.deepEqual(sorted(), { categoryId: "shopping", source: "learned" }, id);
    assert.deepEqual(sorted("EUR"), { categoryId: "shopping", source: "learned" }, id);
  }
  // "net pay" counts as the two words together, not as "net" or "pay" alone.
  for (const description of ["QUARZLINE LTD NET 30 PAY", "QUARZLINE LTD PAY", "QUARZLINE LTD NET"]) {
    const payment = { description, amount: 400, homeAtImport: "GBP" };
    const learned = learn({}, payment, "shopping");
    assert.equal(sortPayments([payment], { categories: all, learned })[0].source, "learned", description);
  }
});

test("Monzo's pot transfers are own transfers, read from the export's Type column under a GBP or USD home only", () => {
  const rows = byId(UK_ROWS);
  const pot = rows.get("uk-monzo-pot-out")!.payment;
  for (const home of ["GBP", "USD"]) {
    assert.equal(isPotTransfer({ ...pot, homeAtImport: home }), true, home);
    assert.deepEqual(sortOne({ ...pot, homeAtImport: home }), { categoryId: OWN_TRANSFERS, source: "structural" }, home);
  }
  for (const home of [undefined, "EUR", "gbp"]) assert.equal(isPotTransfer({ ...pot, homeAtImport: home }), false, String(home));
  // The balance pair extends the export without changing what the type means.
  const balance = { ...rows.get("uk-monzo-pot-20-columns")!.payment, homeAtImport: "GBP", counterparty: "PayPal buffer" };
  assert.equal(isPotTransfer(balance), true);
  assert.equal(isPaypalBankLine(balance), false);
  assert.equal(isPotTransfer({ ...balance, homeAtImport: "EUR" }), false);
  assert.equal(isPotTransfer({ ...balance, raw: { ...balance.raw as object, Type: "Faster payment" } }), false);
  for (const id of ["uk-monzo-pot-15-columns", "uk-monzo-pot-words"]) {
    assert.equal(isPotTransfer({ ...rows.get(id)!.payment, homeAtImport: "GBP" }), false, id);
  }
  const raw = pot.raw as Record<string, string>;
  assert.equal(isPotTransfer({ ...balance, raw: { ...raw, Balance: "", Extra: "" } }), false);
  assert.equal(isPotTransfer({ ...pot, homeAtImport: "GBP", raw: { ...raw, Type: "Faster payment" } }), false);
  assert.equal(isPotTransfer({ ...pot, homeAtImport: "GBP", raw: { ...raw, Type: "pot transfer" } }), false);
  assert.equal(isPotTransfer({ ...pot, homeAtImport: "GBP", raw: { ...raw, Extra: "" } }), false);
  assert.equal(isPotTransfer({ ...pot, homeAtImport: "GBP", raw: Object.values(raw) }), false);
  assert.equal(isPotTransfer({ ...pot, homeAtImport: "GBP", counterparty: "Pot transfer", raw: undefined }), false);
  // Before a learned choice, as the other structural rules.
  const learned = learn({}, pot, "shopping");
  assert.deepEqual(sortPayments([{ ...pot, homeAtImport: "GBP" }], { categories: all, learned })[0],
    { categoryId: OWN_TRANSFERS, source: "structural" });
  assert.deepEqual(sortPayments([pot], { categories: all, learned })[0], { categoryId: "shopping", source: "learned" });
});

test("a pot transfer counts in neither income nor spending", () => {
  const ids = ["uk-monzo-sainsburys", "uk-monzo-salary", "uk-monzo-pot-out", "uk-monzo-pot-in"];
  const rows = byId(withHome(UK_ROWS, "GBP"));
  const payments = ids.map((id) => ({ id, ...rows.get(id)!.payment }));
  const sorted = sortPayments(payments, { categories: all });
  const categories = all.map((c) => ({ id: c.id, name: c.name.en, icon: "Tag", color: "#123456",
    excludeFromTotals: c.kind === "transfer" }));
  const name = (id: string | null) => all.find((c) => c.id === id)?.name.en ?? null;
  // The dashboard counts in its default currency here: the rows' amounts stand for the home's.
  const build = (category: (i: number) => string | null) => buildDashboard(buildDashboardSource({
    today: "2026-11-30", categories,
    transactions: payments.map((p, i) => ({
      id: p.id, accountId: p.account!, date: p.date!, amount: p.amount!, currency: "EUR", externalId: p.externalId!,
      description: p.description!, counterparty: p.counterparty!, raw: p.raw, category: category(i),
      categorySource: sorted[i].source,
    })),
  }));
  const dashboard = build((i) => name(sorted[i].categoryId));
  assert.deepEqual(sorted.map((s) => s.categoryId), ["groceries", "salary", OWN_TRANSFERS, OWN_TRANSFERS]);
  assert.equal(dashboard.total.expense, 23.45);
  assert.equal(dashboard.total.income, 2100);
  // The same rows left unsorted would count: the pot money out as spending, the pot money in as income.
  const unsorted = build((i) => i < 2 ? name(sorted[i].categoryId) : null);
  assert.equal(unsorted.total.expense, 123.45);
  assert.equal(unsorted.total.income, 2150);
});

test("a pot transfer stays out of the totals in the phone ledger too, whatever the pot is called", () => {
  const rows = byId(withHome(UK_ROWS, "GBP"));
  const ids = ["uk-monzo-sainsburys", "uk-monzo-pot-out", "uk-monzo-pot-paypal"];
  const payments = ids.map((id) => ({ id, ...rows.get(id)!.payment }));
  const sorted = sortPayments(payments, { categories: all });
  assert.deepEqual(sorted.map((s) => s.categoryId), ["groceries", OWN_TRANSFERS, OWN_TRANSFERS]);
  const categories = all.map((c) => ({ id: c.id, name: c.name.en, icon: "Tag", color: "#123456",
    excludeFromTotals: c.kind === "transfer" }));
  const name = (id: string | null) => all.find((c) => c.id === id)?.name.en ?? null;
  // The phone's ledger, with the import's span and the stored rows (scope included) as its evidence; no PayPal import.
  const source = buildDashboardSource({
    today: "2026-11-30", categories,
    transactions: payments.map((p, i) => ({
      id: p.id, accountId: p.account!, date: p.date!, amount: p.amount!, currency: "EUR", externalId: p.externalId!,
      description: p.description!, counterparty: p.counterparty!, raw: p.raw, category: name(sorted[i].categoryId),
      categorySource: sorted[i].source,
    })),
    phoneLedger: { importSpans: [{ accountId: "monzo", source: "bank", firstDay: "2026-11-01", lastDay: "2026-11-30",
      isIncluded: true }], excludedPaymentIds: [], transferContext: payments, accounts: [] },
  });
  assert.deepEqual(source.categoryChangedPaymentIds, []);
  assert.equal(buildDashboard(source).total.expense, 23.45);
  // A bank's own PayPal line is still one: the pot rule needs Monzo's columns and the scope.
  assert.equal(isPaypalBankLine(payments[2]), false);
  assert.equal(isPaypalBankLine({ ...payments[2], homeAtImport: undefined }), true);
  assert.equal(isPaypalBankLine({ ...payments[2], raw: undefined }), true);
});

test("direct deposit alone is no salary: Social Security stays unsorted, tax refunds are taxes, Child Benefit is Kindergeld", () => {
  const rows = byId(scopedRows());
  const cases: [string, string | null][] = [
    ["us-chase-direct-dep", null], ["us-chase-soc-sec", null], ["us-chase-soc-sec-direct-dep", null],
    ["us-chase-irs-in", "taxes"], ["us-chase-irs-direct-dep", "taxes"], ["uk-lloyds-hmrc-in", "taxes"],
    ["uk-lloyds-hmrc-dir-dep", "taxes"], ["uk-lloyds-child-benefit", "kindergeld"],
    // Pay that names itself still is.
    ["us-chase-payroll", "salary"], ["us-chase-adp", "salary"], ["uk-lloyds-salary", "salary"],
  ];
  for (const [id, expected] of cases) assert.equal(sortOne(rows.get(id)!.payment).categoryId, expected, id);
});

test("an operator or sponsor in a facility's aliases is not that facility: First Bus is a bus, Blue Cross Blue Shield an insurer", () => {
  const rows = byId(scopedRows());
  assert.equal(sortOne(rows.get("uk-monzo-first-bus")!.payment).categoryId, "bus-train");
  assert.equal(sortOne(rows.get("us-chase-blue-cross")!.payment).categoryId, "insurance");
  const english = shopMatcherFor({ homeAtImport: "GBP" });
  for (const counterparty of ["FIRST GROUP", "BLUE CROSS BLUE SHIELD OF MASSACHUSETTS (BCBSMA) PREMIUM", "METRO BOSTON"]) {
    assert.notEqual(english.find({ counterparty, amount: -10 })?.categoryId ?? null, "car-fuel", counterparty);
    assert.notEqual(english.find({ counterparty, amount: -10 })?.categoryId ?? null, "taxi-sharing", counterparty);
  }
});

test("a card bill to a shop's own bank or card stays unsorted, like the other card bills", () => {
  const rows = byId(scopedRows());
  for (const id of ["uk-lloyds-sainsburys-bank", "uk-lloyds-tesco-bank", "uk-lloyds-asda-money", "us-chase-costco-visa",
    "us-chase-walmart-card", "us-chase-kroger-card", "us-chase-citi"]) {
    assert.equal(sortOne(rows.get(id)!.payment).categoryId, null, id);
  }
  // The shops themselves still sort, under the same home.
  for (const id of ["uk-lloyds-sainsburys", "uk-lloyds-tesco", "uk-lloyds-asda", "us-chase-costco", "us-chase-walmart"]) {
    assert.equal(sortOne(rows.get(id)!.payment).categoryId, "groceries", id);
  }
});

test("warehouse clubs are groceries and a supermarket's fuel station is car fuel", () => {
  const rows = byId(scopedRows());
  for (const [id, expected] of [["us-chase-bjs", "groceries"], ["us-chase-bjs-no-club", "groceries"],
    ["us-chase-sams", "groceries"], ["us-chase-sams-fuel", "car-fuel"], ["us-chase-walmart-gas", "car-fuel"],
    ["us-chase-costco", "groceries"], ["us-chase-walmart", "groceries"]] as const) {
    assert.equal(sortOne(rows.get(id)!.payment).categoryId, expected, id);
  }
});

test("AT&T's bill forms are internet and phone, not its shops' electronics", () => {
  const rows = byId(scopedRows());
  for (const id of ["us-chase-att", "us-chase-att-mobility", "us-chase-att-wireless"]) {
    assert.equal(sortOne(rows.get(id)!.payment).categoryId, "internet-phone", id);
  }
  assert.equal(sortOne({ description: "ATT*BILL PAYMENT 800-000-0000 TX", amount: -55, homeAtImport: "USD" }).categoryId,
    "internet-phone");
});

test("a one-word brand counts only where the merchant starts in who was paid, never inside a Zelle or Venmo memo", () => {
  const rows = byId(scopedRows());
  assert.equal(sortOne(rows.get("uk-lloyds-accessorize")!.payment).categoryId, "clothes");
  assert.equal(sortOne(rows.get("us-chase-zelle-memo")!.payment).categoryId, null);
  assert.equal(sortOne(rows.get("us-chase-venmo-memo")!.payment).categoryId, null);
  assert.equal(sortOne({ counterparty: "Accessorize", description: "ACCESSORIZE 1234 QUARZFORD GBR", amount: -12,
    homeAtImport: "GBP" }).categoryId, "clothes");
  assert.equal(sortOne({ counterparty: "Sam Example", description: "Accessorize scarf", amount: -12, homeAtImport: "GBP" })
    .categoryId, null);
});

test("a name of several words never joins who was paid to the description", () => {
  const rows = byId(scopedRows());
  assert.equal(sortOne(rows.get("uk-monzo-rent-bicycle")!.payment).categoryId, null);
  // Within one field it still counts: "rent payment" in a reference, "monthly rent" in a description.
  for (const id of ["uk-barclays-rent", "uk-monzo-rent", "uk-lloyds-rent"]) {
    assert.equal(sortOne(rows.get(id)!.payment).categoryId, "rent", id);
  }
  // The German list alone still reads the two fields together, as before.
  assert.equal(compileShopList({ rules: [["rent", ["rent payment"], "out"]], merchants: [], brands: [] })
    .match({ counterparty: "Quarz Rent", description: "PAYMENT FOR BICYCLE", amount: -15 }), "rent");
});

test("a number longer than a store number after a merchant's name leaves the payment unsorted under a GBP or USD home", () => {
  const rows = byId(scopedRows());
  assert.equal(sortOne(rows.get("us-chase-target-reference")!.payment).categoryId, null);
  assert.equal(sortOne(rows.get("us-chase-target-alone")!.payment).categoryId, "shopping");
  // Without the scope, the German list reads such a line by its name, as before.
  assert.equal(shopMatcherFor({}).match({ counterparty: "PENNY 1234567", amount: -5 }), "groceries");
  assert.equal(shopMatcherFor({ homeAtImport: "GBP" }).match({ counterparty: "PENNY 1234567", amount: -5 }), "groceries");
  assert.equal(shopMatcherFor({ homeAtImport: "GBP" }).match({ counterparty: "PENNY 123456789", amount: -5 }), null);
});

test("a German ledger's PayPal top-ups and paybacks are the same under every home", () => {
  const categories = all.map((c) => ({ id: c.id, name: c.name.en, icon: "Tag", color: "#123456",
    excludeFromTotals: c.kind === "transfer" }));
  const spans = GERMAN_LEDGER.map((file) => {
    const days = file.payments.map((p) => p.date!).sort();
    return { accountId: file.name, source: file.format, firstDay: days[0], lastDay: days.at(-1)!, isIncluded: true };
  });
  const today = spans.map((span) => span.lastDay).sort().at(-1)!;
  const marks = (homeAtImport?: string) => {
    const payments = GERMAN_LEDGER.flatMap((file) => file.payments).map((p) => ({ ...p, homeAtImport }));
    const sorted = sortPayments(payments, { categories: all, phoneCoverage: { today, importSpans: spans } });
    const source = buildDashboardSource({
      today, categories,
      transactions: payments.map((p, i) => ({ id: p.id, externalId: p.externalId, accountId: p.account!, date: p.date!,
        amount: p.amount!, currency: p.currency!, description: p.description!, counterparty: p.counterparty, raw: p.raw,
        category: all.find((c) => c.id === sorted[i].categoryId)?.name.en ?? null, categorySource: sorted[i].source,
        ...p.paysBack ? { paysBack: p.paysBack } : {} })),
      phoneLedger: { importSpans: spans, excludedPaymentIds: [], transferContext: payments, accounts: [] },
    });
    return source.transactions.map(({ id, paypalTopUp, counted, paidBack }) => ({ id, paypalTopUp, counted, paidBack }))
      .filter((t) => t.paypalTopUp || t.counted !== undefined || t.paidBack !== undefined);
  };
  const before = marks();
  assert.deepEqual(before, [
    { id: "made-up/giro#1", paypalTopUp: true, counted: undefined, paidBack: undefined },
    { id: "made-up/giro#2", paypalTopUp: undefined, counted: -30, paidBack: 30 },
    { id: "made-up/giro#3", paypalTopUp: undefined, counted: 0, paidBack: undefined },
    { id: "made-up/giro#4", paypalTopUp: true, counted: undefined, paidBack: undefined },
  ]);
  for (const home of ["EUR", "GBP", "USD"]) assert.deepEqual(marks(home), before, home);
});

test("wages paid by shops take precedence in English scope, with no change for refunds or direct deposits", () => {
  for (const homeAtImport of ["USD", "GBP"]) {
    for (const description of ["MCDONALDS WAGES", "STARBUCKS PAYROLL", "LIDL SALARY", "ALDI NET PAY"]) {
      assert.equal(sortOne({ description, amount: 800, homeAtImport }).categoryId, "salary");
      assert.notEqual(sortOne({ description, amount: -800, homeAtImport }).categoryId, "salary");
      assert.notEqual(sortOne({ description, amount: 800, homeAtImport: "EUR" }).categoryId, "salary");
    }
    for (const reason of ["refund", "reimbursement", "return", "reversal"]) {
      assert.equal(sortOne({ description: "STARBUCKS PAYROLL " + reason, amount: 10, homeAtImport }).categoryId, "coffee-snacks");
    }
    assert.equal(sortOne({ description: "DIRECT DEP", amount: 800, homeAtImport }).categoryId, null);
  }
});

test("qualified utility, insurance, fuel and transit names keep the shorter shops distinct", () => {
  for (const homeAtImport of ["GBP", "USD"]) {
    for (const [description, expected] of [["PEPCO DES BILL", "utilities"], ["PEPCO PAYMENT", "utilities"],
      ["PEPCO PAYMENTUS", "utilities"], ["PEPCO 12 WARSZAWA", "shopping"], ["HUMANA INC", "insurance"],
      ["HUMANA INSURANCE", "insurance"], ["HUMANA", "clothes"], ["TESCO PAY AT PUMP", "car-fuel"],
      ["TESCO STORES 1234", "groceries"], ["MTA*NYCT PAYGO", "bus-train"], ["SUBWAY", "eating-out"], ["MTA", null]] as const) {
      assert.equal(sortOne({ description, amount: -40, homeAtImport }).categoryId, expected, description);
    }
  }
  assert.equal(sortOne({ description: "PEPCO PAYMENT", amount: -40, homeAtImport: "EUR" }).categoryId, "shopping");
});
