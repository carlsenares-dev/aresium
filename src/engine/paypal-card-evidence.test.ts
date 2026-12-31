import assert from "node:assert/strict";
import { test } from "node:test";
import { readCamt, readMt940 } from "./index.js";
import {
  bill, both, HOMES, line, OWN_TRANSFERS, paypalFile, paypalRow, purchase, type Booking, type Home, type Result,
} from "./testing/card-bill-files.js";

const day = "2026-10-03", due = "2026-11-05";
const books = (home: Home, bank = 0) => purchase(home, { code: "Books", shop: "Books", day, cents: 1000, bank });
const groceries = purchase("EUR", { code: "Groceries", shop: "Groceries", day, cents: 1000 });
const statement = (home: Home) => bill(home, "B1", due, 50000);
const other = (home: Home) => bill(home, "B2", "2026-11-08", 45000);

function count(home: Home, bank: Booking[], paypal = books(home), ids?: (key: string) => string) {
  const start = line("giro", "start", "2026-10-01", 100, "From own account", { chosen: OWN_TRANSFERS });
  return both([paypalFile(paypal), { bookings: [start, ...bank] }], { home, ids });
}

function full(result: Result, net: number) {
  assert.equal(result.net, net);
  assert.deepEqual(result.bills, {});
  assert.deepEqual(result.offer, {});
}

function reduced({ today, answered }: ReturnType<typeof count>, net = 50000) {
  assert.equal(answered.net, net);
  assert.deepEqual(answered.bills, { "giro/B1": { counted: 49000, parts: { "pp/Books": 1000 } } });
  assert.equal(today.offer.giro?.cents, 1000);
}

for (const first of ["Books", "Groceries"]) test(`one card debit fits both deposits, ${first} first`, () => {
  const refund = paypalRow("EUR", { code: "R", day: "2026-10-12", cents: 1000, type: "Rückzahlung", reference: "Books" });
  const debit = line("giro", "D", "2026-10-05", -1000, "PAYPAL *GROCERIES");
  const { answered } = count("EUR", [debit, statement("EUR")], [...books("EUR"), ...groceries, refund],
    (key) => key === "pp/" + first + "-card" ? "0" : key);
  assert.deepEqual(answered.board.pairs, [{ bank: "giro/D", purchase: "pp/" + first, unambiguous: false }]);
  full(answered, 51000);
});

for (const direct of [false, true]) test(`a bank deposit wins the pair with ${direct ? "a direct debit" : "a card debit"}`, () => {
  const debit = line("giro", "D", "2026-10-05", -1000, direct ? "PayPal Europe" : "PAYPAL *SHOP");
  const { answered } = count("EUR", [debit, statement("EUR")], [...books("EUR", 1000), ...groceries]);
  assert.equal(answered.board.pairs?.[0].purchase, "pp/Books");
  if (direct) assert.equal(answered.net, 51000);
  else full(answered, 52000);
});

for (const [type, reference] of [
  ["Payment Refund referenced to an Authorization transaction", "AUTH1"],
  ["General Reversal"], ["Chargeback"], ["Rückzahlung an Käufer"], ["Rückbuchung einer Zahlung"],
  ["Teilweise Rückerstattung"], ["Stornierung der Zahlung", "UNKNOWN"],
]) test(`money back with no known reference: ${type}`, () => {
  const refund = paypalRow("GBP", { code: "R", day: "2026-10-20", type, cents: 1000, reference });
  full(count("GBP", [bill("GBP", "B1", due, 49000)], [...books("GBP"), refund]).answered, 49000);
});

test("money from a friend leaves the deduction alone", () => {
  const gift = paypalRow("GBP", { code: "G", day: "2026-10-20", type: "Mobile Payment", name: "Robin", cents: 1000 });
  reduced(count("GBP", [statement("GBP")], [...books("GBP"), gift]), 49000);
});

for (const format of ["MT940", "CAMT"]) {
  function read(type: string, purpose: string, second = false): Booking {
    const date = second ? "08" : "05", amount = second ? 450 : 500;
    const file = format === "MT940"
      ? readMt940(`:20:SAMPLE
:25:12345678/123456
:28C:1/1
:60F:C261101EUR1000,00
:61:2611${date}D${amount},00NDDTNONREF
:86:005?00${type}?20${purpose}
:62F:C261130EUR${1000 - amount},00`)
      : readCamt(`<Document><BkToCstmrStmt><Stmt><Acct><Ccy>EUR</Ccy></Acct>
        <Ntry><Amt Ccy="EUR">${amount}.00</Amt><CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><Dt>2026-11-${date}</Dt></BookgDt>
        <NtryDtls><TxDtls><RmtInf><Ustrd>${purpose}</Ustrd></RmtInf></TxDtls></NtryDtls>
        <AddtlNtryInf>${type}</AddtlNtryInf></Ntry></Stmt></BkToCstmrStmt></Document>`);
    const [row] = file.transactions;
    assert.equal(row.description, purpose);
    return line("giro", second ? "B2" : "B1", row.bookingDate.slice(0, 10), Number(row.amount) * 100, row.description,
      { name: row.counterparty, raw: row.raw as Booking["raw"] });
  }
  const first = () => read("KREDITKARTENABRECHNUNG", "Referenz 100200");
  test(`${format} booking type identifies a bill moved out of the totals`, () => {
    full(count("EUR", [{ ...first(), chosen: OWN_TRANSFERS }, read("LASTSCHRIFT", "Kreditkartenabrechnung", true)]).answered, 46000);
  });
  test(`${format} booking type identifies a counted bill`, () => reduced(count("EUR", [first()])));
  test(`${format} annual fee in the type rules out a bill in the purpose`, () => {
    full(count("EUR", [read("JAHRESGEBUEHR", "Visa Abrechnung")]).answered, 51000);
  });
}

for (const name of ["BARCLAYS", "CAPITAL ONE", "DISCOVER", "AMERICAN EXPRESS"]) {
  test(`monthly transfers to ${name} savings leave the question open when the app sorted them`, () => {
    const transfers = (chosenBy: string) => ["09", "10", "11", "12"].map((month) =>
      line("giro", month, `2026-${month}-28`, -20000, `TRANSFER TO ${name} SAVINGS`, { chosen: OWN_TRANSFERS, chosenBy }));
    for (const source of ["starter", "structural"]) reduced(count("GBP", [...transfers(source), statement("GBP")]));
    full(count("GBP", [...transfers("manual"), statement("GBP")]).answered, 51000);
  });
}
for (const text of ["TRANSFER TO BARCLAYCARD", "SAVINGS CREDIT CARD PAYMENT", "DIRECT DEBIT MASTERCARD"]) {
  test(`possible bill moved out: ${text}`, () => {
    full(count("GBP", [bill("GBP", "B1", due, 50000, { text, chosen: OWN_TRANSFERS }), other("GBP")]).answered, 46000);
  });
}

for (const type of ["SEPA-Lastschrift", "girocard", "Kartenumsatz", "SEPA-ELV-Lastschrift"]) {
  test(`two debit card purchases collected by PayPal Europe together: ${type}`, () => {
    const text = type === "SEPA-Lastschrift" ? "PAYPAL *COMBINED" : "COMBINED";
    const debit = line("giro", "D", "2026-10-05", -1500, text, { name: "PayPal Europe", raw: { Type: type } });
    const five = purchase("EUR", { code: "Five", day, cents: 500 });
    full(count("EUR", [debit, statement("EUR")], [...books("EUR"), ...five]).answered, 51500);
  });
}

test("Gebührenfrei is part of the card's name", () => {
  reduced(count("EUR", [bill("EUR", "B1", due, 50000, { name: "Advanzia Bank S.A.", text: "Gebührenfrei Mastercard Gold",
    raw: { Typ: "Basislastschrift" } })]));
});
for (const place of ["Osnabrück", "Saarbrücken"]) test(`a bill from Sparkasse ${place}`, () => {
  reduced(count("EUR", [{ ...statement("EUR"), name: "Sparkasse " + place }]));
});
for (const text of ["Rücklastschrift", "Zurückgegeben"]) test(`${text} still rules out a bill`, () => {
  full(count("EUR", [{ ...statement("EUR"), raw: { Typ: text } }]).answered, 51000);
});

for (const home of HOMES) for (const name of ["American Express", "Barclaycard", "Advanzia", "MBNA"]) {
  test(`${home} debit card wording does not hide a bill from ${name}`, () => {
    for (const currency of [...HOMES, "CHF"]) {
      const moved = bill(home, "B1", due, 50000, { currency, name, text: "Payment", raw: { Type: "Visa Debit" }, chosen: OWN_TRANSFERS });
      full(count(home, [moved, other(home)]).answered, 46000);
    }
  });
}

const credit = (type: string, reference?: string) =>
  paypalRow("GBP", { code: "credit", day: "2026-10-20", type, cents: 1000, reference, name: "Robin" });

const unfamiliar = [
  "NORDLICHT SERVICE 4711", "ZAHLUNG 11/26", "WESTMERE SETTLEMENT", "BETRAG OKTOBER", "KONTO 371",
  "MONATSPOSTEN", "Bluefin Services", "Account sweep 472", "SALDO 31.10", "EINZUG 0008",
  "LINDE FINANZ", "South Pier 42", "MANDAT 918", "AUTOMATIC COLLECTION", "SOLLSTELLUNG",
  "Umsätze Oktober", "QUARZ CLEARING", "Hafenbank 317", "Kundenreferenz 431", "Fälliger Betrag",
];
for (const home of HOMES) for (const chosenBy of ["manual", "learned"]) for (const cards of [1, 2]) {
  test(`${home} ${cards} card(s), ${chosenBy} exclusion of a bill with unfamiliar wording`, () => {
    // The following statement is either the next month's bill or a different card's bill.
    const next = bill(home, "B2", cards === 1 ? "2026-12-03" : "2026-11-08", 45000);
    for (const text of unfamiliar) {
      const first = bill(home, "B1", due, 50000, { text, chosen: OWN_TRANSFERS, chosenBy });
      full(count(home, [first, next]).answered, 46000);
    }
  });
}

test("a shop purchase that reads like a bill beside an unfamiliar excluded bill", () => {
  const first = bill("GBP", "B1", due, 50000, { text: unfamiliar[0], chosen: "own-pots" });
  const shop = line("giro", "shop", "2026-11-08", -10000, "CREDIT CARD PURCHASE AT QUARZMARKT");
  full(count("GBP", [first, shop]).answered, 11000);
});

for (const text of ["FIRST SAVINGS EPAY", "DEBIT MASTERCARD 4711 MONATSRECHNUNG", "UEBERWEISUNG ROBIN QUARZ",
  "Savings Barclaycard", "PAYMENT BY VISA DEBIT", "SAVINGS DIRECT DEBIT", "Sparplan Tagesgeld Lastschrift",
  "Sparplan Tagesgeld", "FIRST SAVINGS CC", "FIRST SAVINGS BANK CARD SERVICES", "DISCOVER SAVER", "VISA KARTENUMSATZ OKTOBER"]) {
  test(`no words explain a debit that the person excluded: ${text}`, () => {
    // An unknown source is no sign that the app sorted it.
    for (const chosenBy of ["manual", "single", "apart", "learned", "receipt", "another"]) {
      const moved = line("giro", "D", "2026-10-28", -20000, text, { chosen: OWN_TRANSFERS, chosenBy });
      full(count("GBP", [moved, statement("GBP")]).answered, 51000);
    }
  });
}

// A card on the bank account pays at PayPal in words that name neither, and the person moves that line out as a duplicate.
for (const home of HOMES) for (const Type of ["Card payment", "VISA Debit", "Debit Mastercard", "DEBIT_CARD", "girocard"]) {
  test(`${home} purchase paid with a debit card, its bank line moved out: ${Type}`, () => {
    for (const text of ["PP*LANTERNFEN", "PYPL*LANTERNFEN", "LANTERNFEN"]) for (const chosenBy of ["manual", "single", "learned"]) {
      const debit = line("giro", "D", "2026-10-05", -1000, text, { raw: { Type }, chosen: OWN_TRANSFERS, chosenBy });
      full(count(home, [debit, statement(home)]).answered, 51000);
    }
  });
}

for (const Type of ["Card payment", "VISA Debit"]) test(`an unfamiliar card company paid by ${Type} and moved out`, () => {
  for (const text of ["Aqua", "NEWDAY LTD AQUA", "VANQUIS BANK LTD", "TESCO BANK", "HALIFAX CARD SERVICES"]) {
    const own = bill("GBP", "B1", due, 50000, { text, raw: { Type }, chosen: OWN_TRANSFERS });
    full(count("GBP", [own, other("GBP")]).answered, 46000);
  }
});

// PayPal collects from the account what it paid for: no card's bill. After the last day of PayPal's file it can't have a match.
for (const text of ["PayPal Europe S.a.r.l. et Cie S.C.A", "PAYPAL PAYMENT 4REF0001 DDR", "PAYPAL INST XFER"]) {
  test(`a PayPal collection moved out: ${text}`, () => {
    for (const chosenBy of ["manual", "learned"]) {
      const collected = (date: string) => line("giro", "D", date, -3000, text, { chosen: OWN_TRANSFERS, chosenBy });
      reduced(count("GBP", [statement("GBP"), collected("2026-12-01")]));
      // On a day that PayPal's file covers it should have one, so it may be the bill of PayPal's own card.
      full(count("GBP", [statement("GBP"), collected("2026-10-05")]).answered, 51000);
    }
  });
}

test("a bill that friends paid back in part still counts, so it stops nothing", () => {
  const shared = line("giro", "dinner", "2026-10-20", -4000, "VISA LARK KITCHEN", { raw: { Type: "Lastschrift" } });
  const back = line("giro", "back", "2026-10-22", 2000, "Robin Quarz", { paysBack: [{ payment: "giro/dinner", cents: 2000 }] });
  const { answered } = count("GBP", [shared, back, statement("GBP")]);
  assert.deepEqual(answered.bills["giro/B1"], { counted: 49000, parts: { "pp/Books": 1000 } });
});

test("the own bill was paid back in part: another bill gets smaller and the sum is right", () => {
  // Spent: 500 on the bill with the purchase in it, 450 on the other one. Paid back: 200.
  for (const [cents, net] of [[20000, 75000], [50000, 45000]]) {
    const back = line("giro", "back", "2026-11-06", cents, "Robin Quarz", { paysBack: [{ payment: "giro/B1", cents }] });
    const { today, answered } = count("GBP", [statement("GBP"), back, other("GBP")]);
    assert.deepEqual([today.net, answered.net], [net + 1000, net]);
    assert.deepEqual(answered.bills, { "giro/B2": { counted: 44000, parts: { "pp/Books": 1000 } } });
  }
});

test("the bill of PayPal's own card pairs with a purchase of its amount and still stops the deduction", () => {
  const big = purchase("GBP", { code: "Desk", shop: "Desk", day: "2026-11-03", cents: 50000, bank: 50000 });
  const card = line("giro", "B1", due, -50000, "PAYPAL CREDIT CARD PAYMENT", { chosen: OWN_TRANSFERS });
  const debit = line("giro", "D", "2026-11-06", -50000, "PayPal Europe", { raw: { Type: "Direct Debit" } });
  full(count("GBP", [card, debit, other("GBP")], [...books("GBP"), ...big]).answered, 96000);
});

test("a refund that names a withdrawal names no purchase", () => {
  const out = paypalRow("GBP", { code: "out", day: "2026-10-19", cents: -2000, type: "User Initiated Withdrawal" });
  full(count("GBP", [bill("GBP", "B1", due, 49000)], [...books("GBP"), out, credit("Payment Refund", "out")]).answered, 49000);
});

test("a refund that names a payment received names no purchase", () => {
  const received = paypalRow("GBP", { code: "received", day: "2026-10-19", cents: 1, type: "General Payment" });
  full(count("GBP", [bill("GBP", "B1", due, 49000)], [...books("GBP"), received, credit("Payment Refund", "received")]).answered, 48999);
});

test("a manual expense in another currency is outside only because of the currency", () => {
  reduced(count("GBP", [line("giro", "D", due, -5000, unfamiliar[2], { currency: "USD", chosen: "own-cards" }), statement("GBP")]));
});

for (const type of ["Payment Returned", "Rueckzahlung an Karte", "General Reversal", "Quartz correction",
  "Mobile Payment Adjustment", "Chained Payment or Refund", ""]) {
  test(`an unexplained PayPal credit can have lowered a bill: ${JSON.stringify(type)}`, () => {
    for (const ref of [undefined, "unknown"]) {
      full(count("GBP", [bill("GBP", "B1", due, 49000)], [...books("GBP"), credit(type, ref)]).answered, 49000);
    }
  });
}

for (const type of [
  "Mobile Payment", "General Payment", "Website Payment", "Express Checkout Payment", "Mass Payment",
  "Subscription Payment", "Preapproved Payment Bill User Payment", "Preapproved payment from a user for a recurring bill",
  "eBay Auction Payment", "eBay-Auktionszahlung", "Credit Card Payment", "Standard Web Checkout Payment", "Postage Payment",
  "Gift Certificate Payment (Purchase)", "Third-party Auction Payment", "Virtual Terminal Payment", "Donation Payment",
  "Third-party Payout", "POS Payment", "Generic Instrument Funded Payment", "Business Payment",
  "Allgemeine Zahlung", "Handyzahlung", "PayPal Express-Zahlung", "Website-Zahlung", "Spendenzahlung",
  "Zahlung im Einzugsverfahren mit Zahlungsrechnung",
]) test(`a received payment leaves the bill deduction alone: ${type}`, () => {
  const incoming = paypalRow("GBP", { code: "in", day: "2026-10-20", cents: 1000, type }, type.includes("ahlung") ? "de" : "en");
  reduced(count("GBP", [statement("GBP")], [...books("GBP"), incoming]), 49000);
});

test("a payment name in a note or description cannot explain a blank type", () => {
  const incoming = credit("");
  incoming.text = "General Payment";
  incoming.raw!.Note = "General Payment";
  full(count("GBP", [bill("GBP", "B1", due, 49000)], [...books("GBP"), incoming]).answered, 49000);
});
