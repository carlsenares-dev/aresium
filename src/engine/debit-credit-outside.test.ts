import assert from "node:assert/strict";
import { test } from "node:test";
import {
  guessCsvLayout, readBankText, readingsOfUnknownFile, shareableLayout,
  type BankTxn, type CsvLayout, type ReaderOptions,
} from "./index.js";

type Statement = {
  name: string;
  lines: string[];
  amounts: string[];
  totals: [spent: number, received: number];
  pair?: [debit: number, credit: number];
  withOptionsOnly?: true;
};

const csv = (lines: string[]) => lines.join("\n") + "\n";
const bytes = (text: string) => new TextEncoder().encode(text);
const options: ReaderOptions = { defaultCurrency: "EUR" };
const statements: Statement[] = [
  {
    name: "english-balance.csv",
    lines: [
      "Date,Description,Debit Amount,Credit Amount,Currency,Balance",
      "2026-03-11,Kitebell Books,12.40,,EUR,987.60",
      "2026-03-12,Fablemill Wages,0.00,1200.55,EUR,2188.15",
      "2026-03-13,Mothglade Cafe,3.75,0.00,EUR,2184.40",
    ],
    amounts: ["-12.40", "1200.55", "-3.75"],
    totals: [1615, 120055],
    pair: [2, 3],
  },
  {
    name: "signed-reordered.csv",
    lines: [
      "Amount Credit,Description,Date,Amount Debit",
      ',Foxglint Furniture,2026-03-11,"-1,204.75"',
      '"2,501.20",Fablemill Wages,2026-03-12,0',
      "0,Mothglade Cafe,2026-03-13,-5.30",
    ],
    amounts: ["-1204.75", "2501.20", "-5.30"],
    totals: [121005, 250120],
    pair: [3, 0],
  },
  {
    name: "umsatz-soll.csv",
    lines: [
      "Buchungstag;Verwendungszweck;Umsatz Soll;Umsatz Haben",
      "11.03.2026;Fabelmuehle Moebel;1.234,56;",
      "12.03.2026;Fabelmuehle Lohn;;2.000,21",
      "13.03.2026;Mottenhain Cafe;2,44;0,00",
    ],
    amounts: ["-1234.56", "2000.21", "-2.44"],
    totals: [123700, 200021],
    pair: [2, 3],
  },
  {
    name: "soll-betrag.csv",
    lines: [
      "Haben Betrag;Datum;Text;Soll Betrag",
      "2100;11.03.2026;Fabelmuehle Lohn;",
      "45;12.03.2026;Kieselstern Erstattung;0",
    ],
    amounts: ["2100.00", "45.00"],
    totals: [0, 214500],
    pair: [3, 0],
  },
  {
    name: "betrag-soll.csv",
    lines: [
      "Datum;Text;Betrag Soll;Betrag Haben",
      "11.03.2026;Mottenhain Cafe;12;0",
    ],
    amounts: ["-12.00"],
    totals: [1200, 0],
    pair: [2, 3],
  },
  {
    name: "direction-marker.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount;Direction",
      "2026-03-11;Kitebell Books;7.80;;D",
      "2026-03-12;Kitebell Refund;;7.80;C",
    ],
    amounts: ["-7.80", "7.80"],
    totals: [780, 780],
    pair: [2, 3],
  },
  {
    name: "itemised-fee.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount;Currency;Original Amount;Original Currency;Fee Amount;Balance",
      "2026-03-11;Kitebell Books;15.40;;EUR;16.50;USD;0.40;84.60",
      "2026-03-12;Foxglint Furniture;22.70;;EUR;24.60;USD;0.70;61.90",
    ],
    amounts: ["-15.40", "-22.70"],
    totals: [3810, 0],
    pair: [2, 3],
  },
  {
    name: "bare-labels.csv",
    lines: [
      "Date;Description;Debit;Credit;Currency",
      "2026-03-11;Kitebell Books;2.19;;EUR",
      "2026-03-12;Kitebell Refund;;1.07;EUR",
    ],
    amounts: ["-2.19", "1.07"],
    totals: [219, 107],
    pair: [2, 3],
  },
  {
    name: "transfer-list.csv",
    lines: [
      "Date;Description;Amount;Debit Amount;Credit Amount;Fee Amount;Balance;Currency",
      "2026-03-11;Cloudfen Transfer;-100.00;100.00;90.00;2.00;900.00;EUR",
      "2026-03-12;Cloudfen Transfer;-125.00;125.00;112.50;2.50;775.00;EUR",
    ],
    amounts: ["-100.00", "-125.00"],
    totals: [22500, 0],
  },
  {
    name: "booked-net.csv",
    lines: [
      "Date;Description;Amount;Debit Amount;Credit Amount;Tax Amount;Fee Amount;Balance;Currency",
      "2026-03-11;Cloudfen Dividend;16.75;;20.00;3.00;0.25;1016.75;EUR",
      "2026-03-12;Cloudfen Investment;-103.50;100.00;;3.00;0.50;913.25;EUR",
    ],
    amounts: ["16.75", "-103.50"],
    totals: [10350, 1675],
  },
  {
    name: "net-amount.csv",
    lines: [
      "Date;Description;Net Amount;Debit Amount;Credit Amount;Tax Amount;Fee Amount;Currency",
      "2026-03-11;Cloudfen Dividend;16.75;;20.00;3.00;0.25;EUR",
      "2026-03-12;Cloudfen Investment;-103.50;100.00;;3.00;0.50;EUR",
    ],
    amounts: ["16.75", "-103.50"],
    totals: [10350, 1675],
  },
  {
    name: "stated-currency-amount.csv",
    withOptionsOnly: true, // only reader options read the currency in the label
    lines: [
      "Date;Description;Amount (EUR);Debit Amount;Credit Amount;Original Currency;Balance",
      "2026-03-11;Kitebell Books;-9.80;10.71;;USD;90.20",
      "2026-03-12;Kitebell Refund;3.25;;3.55;USD;93.45",
    ],
    amounts: ["-9.80", "3.25"],
    totals: [980, 325],
  },
  {
    name: "booked-and-pending.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount;Currency;Status",
      "2026-03-11;Kitebell Books;12.31;;EUR;Booked",
      "2026-03-12;Kitebell Refund;;2.41;EUR;Booked",
      "2026-03-13;Cloudfen Transfer;100.00;90.00;EUR;Pending",
    ],
    amounts: ["-12.31", "2.41"],
    totals: [1231, 241],
    pair: [2, 3],
  },
  {
    name: "signed-with-marker.csv",
    lines: [
      "Datum;Text;Betrag;Debit Amount;Credit Amount;Soll/Haben",
      "11.03.2026;Mottenhain Cafe;5,20;5,20;;Soll",
      "12.03.2026;Fabelmuehle Erstattung;2,10;;2,10;Haben",
    ],
    amounts: ["-5.20", "2.10"],
    totals: [520, 210],
  },
  {
    name: "debit-only-label.csv",
    lines: [
      "Date;Description;Debit Amount;Balance;Currency",
      "2026-03-11;Kitebell Books;-13.20;86.80;EUR",
      "2026-03-12;Mothglade Cafe;-2.50;84.30;EUR",
    ],
    amounts: ["-13.20", "-2.50"],
    totals: [1570, 0],
  },
];

const conflictingStatements = [
  {
    name: "ambiguous-label.csv",
    lines: [
      "Date;Description;Debit/Credit;Credit Amount",
      "2026-03-11;Kitebell Books;-8.00;",
      "2026-03-12;Kitebell Refund;;3.00",
    ],
  },
  {
    name: "competing-pairs.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount;Amount Debit;Amount Credit;Currency;Original Currency",
      "2026-03-11;Kitebell Books;12.00;;13.50;;EUR;USD",
      "2026-03-12;Kitebell Refund;;4.00;;4.50;EUR;USD",
    ],
  },
  {
    name: "different-side-currencies.csv",
    lines: [
      "Date;Description;Debit Amount;Debit Currency;Credit Amount;Credit Currency",
      "2026-03-11;Kitebell Books;12.00;USD;;",
      "2026-03-12;Kitebell Refund;;;4.00;EUR",
    ],
  },
  {
    name: "opposite-balance.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount;Balance",
      "2026-03-11;Kitebell Books;12.00;;112.00",
      "2026-03-12;Kitebell Refund;;4.00;108.00",
    ],
  },
  {
    name: "mixed-debit-signs.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount",
      "2026-03-11;Kitebell Books;12.00;",
      "2026-03-12;Mothglade Cafe;-4.00;",
    ],
  },
  {
    name: "opposite-marker.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount;Direction",
      "2026-03-11;Kitebell Books;12.00;;C",
      "2026-03-12;Kitebell Refund;;4.00;D",
    ],
  },
  {
    name: "unreadable-booking.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount",
      ...Array.from({ length: 10 }, (_, i) => `2026-03-${i + 11};Kitebell Books;12.00;`),
      "2026-03-21;Mothglade Cafe;not an amount;",
    ],
  },
  {
    name: "amount-last.csv",
    lines: [
      "Date;Description;Debit Amount;Credit Amount;Amount",
      "2026-03-11;Kitebell Books;12.00;;-12.00",
      "2026-03-12;Kitebell Refund;;4.00;4.00",
    ],
  },
];

const savedStatement = {
  name: "saved-layout.csv",
  lines: [
    "Date,Description,Debit Amount,Credit Amount,Currency",
    "2026-03-11,Kitebell Books,12.00,,EUR",
    "2026-03-12,Fablemill Wages,,150.00,EUR",
  ],
};
const savedLayout: CsvLayout = {
  version: 1,
  name: "Cloudfen Bank",
  separator: ",",
  header: savedStatement.lines[0].split(","),
  dateFormat: "YYYY-MM-DD",
  numberFormat: "en",
  columns: { date: 0, text: [1], amount: 2, currency: 4 },
};

const profileStatement = {
  name: "profile-date.csv",
  lines: [
    ";;",
    "Umsätze Girokonto;Zeitraum: 30 Tage;",
    "Neuer Kontostand;1.102,64 EUR;",
    "",
    "Buchungstag;Wertstellung (Valuta);Vorgang;Buchungstext;Umsatz in EUR",
    "06.02.2026;06.02.2026;Lastschrift / Belastung;Empfänger: Kieselstern Werk Buchungstext: Holz;-36,40",
    "05.02.2026;05.02.2026;Kartenverfügung;Buchungstext: MOTTENHAIN CAFE;-3,21",
    "03.02.2026;03.02.2026;Übertrag / Überweisung;Auftraggeber: Fabelmuehle Werk Buchungstext: Lohn;142,25",
  ],
};

const sharedStatement = {
  name: "shared-layout.csv",
  lines: [
    "Date,Description,Amount,Currency",
    "2026-03-11,Kitebell Books,-8.60,EUR",
    "2026-03-12,Fablemill Wages,120.50,EUR",
  ],
};

function firstConfirmed(text: string, readerOptions?: ReaderOptions) {
  const [first] = readingsOfUnknownFile(bytes(text), [], readerOptions);
  assert.ok(first, "first reading");
  const layout: CsvLayout = JSON.parse(JSON.stringify(first.layout));
  const result = readBankText(text, [layout], readerOptions);
  assert.equal(result.needsLayout, undefined, "a confirmed reading imports directly");
  assert.deepEqual(result.transactions.slice(0, first.preview.length), first.preview);
  return result.transactions;
}

function totals(payments: BankTxn[]) {
  let spent = 0;
  let received = 0;
  for (const { amount } of payments) {
    const cents = Math.round(Number(amount) * 100);
    spent += Math.max(-cents, 0);
    received += Math.max(cents, 0);
  }
  return [spent, received];
}

function assertPayments(payments: BankTxn[], expected: Statement) {
  assert.deepEqual(payments.map((t) => t.amount), expected.amounts);
  assert.deepEqual(payments.map((t) => t.currency), payments.map(() => "EUR"));
  assert.deepEqual(totals(payments), expected.totals);
  assert.ok(payments.every((t) => t.externalId));
  assert.equal(new Set(payments.map((t) => t.externalId)).size, payments.length);
}

for (const statement of statements) {
  test(`${statement.name} confirms every booked amount in euros`, () => {
    const text = csv(statement.lines);
    if (!statement.withOptionsOnly) assertPayments(firstConfirmed(text), statement);
    assertPayments(firstConfirmed(text, options), statement);
  });
}

for (const invertSign of [false, true]) {
  const label = invertSign ? "money out" : "money in";
  test(`a saved single amount reads the same payments as ${label} on repeat import`, () => {
    const layout = { ...savedLayout, invertSign };
    const text = csv(savedStatement.lines);
    const first = readBankText(text, [layout]);
    assert.equal(first.needsLayout, undefined);
    assert.deepEqual(first.layout?.columns, savedLayout.columns);
    assert.deepEqual(first.transactions.map((t) => t.amount), [invertSign ? "-12.00" : "12.00"]);
    assert.ok(first.transactions[0].externalId);
    const saved: CsvLayout = JSON.parse(JSON.stringify(layout));
    const repeat = readBankText(text, [saved]);
    assert.equal(repeat.needsLayout, undefined);
    assert.deepEqual(repeat.layout?.columns, savedLayout.columns);
    assert.deepEqual(repeat.transactions, first.transactions);
    assert.deepEqual(readingsOfUnknownFile(bytes(text), [saved]), []);
  });
}

test("a confirmed pair preserves the corrected debit id and adds only the credit", () => {
  const text = csv(savedStatement.lines);
  const old = readBankText(text, [{ ...savedLayout, invertSign: true }]).transactions;
  const next = firstConfirmed(text);
  assert.deepEqual(old.map((t) => t.amount), ["-12.00"]);
  assert.deepEqual(next.map((t) => t.amount), ["-12.00", "150.00"]);
  assert.equal(next[0].externalId, old[0].externalId);
  assert.notEqual(next[1].externalId, old[0].externalId);
});

test("a debit confirmed as money in has a distinct id when confirmed as money out", () => {
  const text = csv(savedStatement.lines);
  const old = readBankText(text, [savedLayout]).transactions;
  const next = firstConfirmed(text);
  assert.deepEqual(old.map((t) => t.amount), ["12.00"]);
  assert.deepEqual(next.map((t) => t.amount), ["-12.00", "150.00"]);
  assert.equal(new Set([...old, ...next].map((t) => t.externalId)).size, 3);
});

test("a profile keeps its payment ids when its date format needs confirmation", () => {
  const normal = csv(profileStatement.lines);
  const ambiguous = normal.replace(/\b(\d{2})\.(\d{2})\.(\d{4})\b/g, "$1/$2/$3");
  const original = readBankText(normal);
  assert.ok(original.layout?.profile);
  assert.deepEqual(original.transactions.map((t) => t.amount), ["-36.40", "-3.21", "142.25"]);
  const question = readBankText(ambiguous);
  assert.equal(question.needsLayout?.layout?.profile, original.layout.profile);
  const reading = readingsOfUnknownFile(bytes(ambiguous)).find(({ layout }) => layout.dateFormat === "DD/MM/YYYY");
  assert.ok(reading);
  const confirmed = readBankText(ambiguous, [reading.layout]);
  assert.equal(confirmed.needsLayout, undefined);
  assert.deepEqual(confirmed.transactions.map((t) => [t.bookingDate, t.amount, t.externalId]),
    original.transactions.map((t) => [t.bookingDate, t.amount, t.externalId]));
  assert.deepEqual(readBankText(ambiguous, [reading.layout]).transactions, confirmed.transactions);
});

test("a shared signed amount layout keeps its payment ids on repeat import", () => {
  const text = csv(sharedStatement.lines);
  const layout: CsvLayout = {
    ...savedLayout, header: sharedStatement.lines[0].split(","),
    columns: { date: 0, text: [1], amount: 2, currency: 3 },
  };
  const shared = shareableLayout(layout);
  assert.ok(shared.ok, JSON.stringify(shared));
  const original = readBankText(text, [layout]);
  const confirmed = readBankText(text, [JSON.parse(JSON.stringify(shared.layout))]);
  assert.equal(confirmed.needsLayout, undefined);
  assert.deepEqual(confirmed.transactions.map((t) => t.amount), ["-8.60", "120.50"]);
  assert.deepEqual(confirmed.transactions, original.transactions);
});

for (const { name, lines, pair } of statements) {
  if (!pair) continue;
  test(`${name} guesses the debit and credit columns`, () => {
    for (const readerOptions of [undefined, options]) {
      const guessed = guessCsvLayout(csv(lines), readerOptions);
      assert.ok(guessed.layout);
      const { debit, credit, amount } = guessed.layout.columns;
      assert.deepEqual([debit, credit], pair);
      assert.equal(amount, undefined);
      assert.ok(!guessed.unsure.includes("sign"));
      assert.ok(!guessed.unsure.includes("amount"));
    }
  });
}

for (const { name, lines } of conflictingStatements) {
  test(`${name} does not guess a debit and credit pair`, () => {
    for (const readerOptions of [undefined, options]) {
      const columns = guessCsvLayout(csv(lines), readerOptions).layout?.columns;
      assert.ok(columns?.debit === undefined || columns?.credit === undefined, JSON.stringify(columns));
    }
  });
}
