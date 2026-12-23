// Odd and broken input: every reader either returns a result that holds the invariants (./testing/result-invariants.ts)
// or refuses with a coded error (docs/odd-input.md). Each case says which. All data is invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bankWorkbook, bankZip, type ExcelCell } from "../../eval/files/make-containers.js";
import { buildDashboard } from "./counting.js";
import * as engine from "./index.js";
import { readBankText as readBankTextUnfinished } from "./readers/read.js";
import { readReceipt as readReceiptUnfinished } from "./receipts/read.js";
import { buildDashboardSource } from "./source.js";
import { assertDay, assertName, assertReceipt, assertText, readOrRefusal, REFUSAL_CODES } from "./testing/result-invariants.js";

const utf8 = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));
const HEADER = ["Datum", "Empfänger", "Verwendungszweck", "Betrag", "Währung"];
const LAYOUT: engine.CsvLayout = { version: 1, name: "Fiktivbank", separator: ";", header: HEADER, dateFormat: "DD.MM.YYYY",
  numberFormat: "de", columns: { date: 0, counterparty: [1], text: [2], amount: 3, currency: 4 } };
const EN_LAYOUT: engine.CsvLayout = { ...LAYOUT, numberFormat: "en" };
const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
const table = (rows: string[][]) => [HEADER, ...rows].map((row) => row.map(cell).join(";")).join("\n");
// One odd row and one plain row, so the file stays readable when the odd row is skipped.
const PLAIN = ["06.02.2026", "Fiktiv Zweiter", "Text", "-1,00", "EUR"];
const csvWith = ({ date = "05.02.2026", name = "Fiktiv Markt", amount = "-5,00", plain = PLAIN } = {}) =>
  utf8(table([[date, name, name || "", amount, "EUR"], plain]));
// Both reader modes the app can use: with currency options, and without.
const readers = [(bytes: Uint8Array, saved: engine.CsvLayout[] = [LAYOUT]) => engine.readBankFile(bytes, saved, {}),
  (bytes: Uint8Array, saved: engine.CsvLayout[] = [LAYOUT]) => engine.readBankFile(bytes, saved)];

type Expect = string | { code: string } | "skipped";
// The odd row's amount as read, "skipped" when the row is left out and counted, or the refusal's code.
function expectAmount(bytes: Uint8Array, expected: Expect, saved = [LAYOUT], label = "") {
  for (const read of readers) {
    const result = readOrRefusal(() => read(bytes, saved));
    if (typeof expected === "object") { assert.equal(result, expected.code, label); continue; }
    assert.ok(typeof result === "object", `${label}: refused with ${String(result)}`);
    if (expected === "skipped") {
      assert.equal(result.transactions.length, 1, label);
      assert.equal(result.skipped, 1, label);
    } else assert.equal(result.transactions[0].amount, expected, label);
  }
}

const DE_AMOUNTS: [string, Expect][] = [
  ["9.999.999,99", "9999999.99"], ["-50.000.000,00", "-50000000.00"], ["0,00", "skipped"], ["0,01", "0.01"],
  ["999.999.999,99", "999999999.99"], ["1.000.000.000,00", { code: "amountLimit" }], ["-1.000.000.000,00", { code: "amountLimit" }],
  ["123456789012345678901234,00", { code: "amountLimit" }], ["1.234,56", "1234.56"], ["123,45-", "-123.45"],
  ["(12,34)", "-12.34"], ["+12,34", "12.34"], ["12,34 €", "12.34"], ["€12,34", "12.34"], ["EUR -12,34", "-12.34"],
  ["1 234,56", "1234.56"], ["12,3456", { code: "amountDecimals" }], ["NaN", "skipped"],
  ["Infinity", "skipped"], ["1e9", "skipped"], ["", "skipped"], ["-", "skipped"], ["+", "skipped"], ["1.234.56", "skipped"],
];
for (const [amount, expected] of DE_AMOUNTS) {
  test(`CSV amount ${JSON.stringify(amount)} (decimal comma): ${JSON.stringify(expected)}`, () => expectAmount(csvWith({ amount }), expected));
}
test("CSV amount \"12,345\" (decimal comma): with reader options it asks which mark the comma is", () => {
  const [asked, read] = readers.map((run) => run(csvWith({ amount: "12,345" })));
  assert.deepEqual([asked.transactions, asked.needsLayout?.unsure, asked.needsLayout?.preview[0].amount], [[], ["numberFormat"], "12.345"]);
  assert.equal(readers[0](csvWith({ amount: "12,345" }), [asked.needsLayout!.layout!]).transactions[0].amount, "12.345");
  assert.equal(read.transactions[0].amount, "12.345");
});
for (const [amount, expected] of [["1,234.56", "1234.56"], ["9,999,999.99", "9999999.99"], ["-50,000,000.00", "-50000000.00"],
  ["1,000,000,000.00", { code: "amountLimit" }], ["(12.34)", "-12.34"], ["12.34-", "-12.34"]] as [string, Expect][]) {
  test(`CSV amount ${JSON.stringify(amount)} (decimal point): ${JSON.stringify(expected)}`, () =>
    expectAmount(csvWith({ amount, plain: [...PLAIN.slice(0, 3), "-1.00", "EUR"] }), expected, [EN_LAYOUT]));
}

for (const [date, expected] of [["31.02.2026", "skipped"], ["00.00.0000", "skipped"], ["05.02.1999", "1999-02-05"],
  ["05.02.2027", "2027-02-05"], ["05.02.2026 13:45", "2026-02-05"], ["", "skipped"], ["gestern", "skipped"],
  ["01.01.1969", "skipped"], ["01.01.2101", "skipped"], ["05.02.26", { code: "unknown" }]] as [string, Expect][]) {
  test(`CSV date ${JSON.stringify(date)}: ${JSON.stringify(expected)}`, () => {
    for (const read of readers) {
      const result = readOrRefusal(() => read(csvWith({ date })));
      if (typeof expected === "object") assert.equal(result, expected.code);
      else if (expected === "skipped") assert.deepEqual(typeof result === "object" && [result.transactions.length, result.skipped], [1, 1]);
      else assert.equal(typeof result === "object" && result.transactions[0].bookingDate, `${expected}T00:00:00.000Z`);
    }
  });
}

const DKB_HEADER = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
const dkb = (date: string, amount: string) => utf8(`${DKB_HEADER}\n"${date}";"${date}";"Gebucht";"Erika Mustermann";"Fiktiv Markt";"Einkauf";"Ausgang";"";"${amount}";"";"";""\n"06.02.26";"06.02.26";"Gebucht";"Erika Mustermann";"Fiktiv Zweiter";"Text";"Ausgang";"";"-1,00";"";"";""`);
test("a known bank with two-digit years reads them in this century; its amounts follow the same limit", () => {
  const file = readOrRefusal(() => engine.readBankFile(dkb("05.02.26", "-99.999.999,99"), [], {}));
  assert.deepEqual(typeof file === "object" && [file.bank?.id, file.transactions[0].bookingDate, file.transactions[0].amount],
    ["dkb", "2026-02-05T00:00:00.000Z", "-99999999.99"]);
  assert.equal(readOrRefusal(() => engine.readBankFile(dkb("05.02.26", "1.000.000.000,00"), [], {})), "amountLimit");
  assert.equal(readOrRefusal(() => engine.readBankFile(dkb("05.02.2026", "-5,00"), [], {})), "unknown"); // four digits in a two-digit column
});

// Names: what the CSV, VR Bank, PayPal, CAMT and MT940 readers and the receipt reader make of each.
const NAMES: [string, string, string | null][] = [
  ["300 characters", "Fiktiv ".repeat(43), "Fiktiv ".repeat(43).trim()], ["one 60-letter word", "A".repeat(60), "A".repeat(60)],
  ["emoji", "Café 🥨 👨‍👩‍👧", "Café 🥨 👨‍👩‍👧"], ["Arabic", "متجر خيالي", "متجر خيالي"], ["Hebrew", "חנות בדיונית", "חנות בדיונית"],
  ["Chinese", "虚构商店", "虚构商店"], ["capitals", "FIKTIV MARKT", "FIKTIV MARKT"], ["only digits", "1234567890", "1234567890"],
  ["only punctuation", "!!!---...", "!!!---..."], ["empty", "", null], ["only blanks", "   ", null],
  ["a zero-width space", "Fiktiv\u200B Markt", "Fiktiv Markt"], ["a tab and a line break", "Fiktiv\tMarkt\nZeile", "Fiktiv Markt Zeile"],
  ["a NUL byte", "Fiktiv\u0000Markt", "Fiktiv Markt"], ["a direction override", "\u202EFiktiv Markt", "Fiktiv Markt"],
  ["only invisible characters", "\u200B\u200E\uFEFF", null],
];
const VR_HEADER = "IBAN Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;Buchungstext;Verwendungszweck;Betrag;Währung;Soll/Haben;Saldo nach Buchung";
const PAYPAL_HEADER = "Datum,Name,Typ,Währung,Brutto,Netto,Transaktionscode,Auswirkung auf Guthaben,Absender E-Mail-Adresse";
const camt = ({ amount = "12.34", date = "<Dt>2026-02-05</Dt>", name = "Fiktiv Markt", direction = "DBIT", value = "" } = {}) => `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>DE45760501010000987654</IBAN></Id><Ccy>EUR</Ccy></Acct><Ntry><Amt Ccy="EUR">${amount}</Amt>${direction ? `<CdtDbtInd>${direction}</CdtDbtInd>` : ""}<Sts><Cd>BOOK</Cd></Sts><BookgDt>${date}</BookgDt>${value ? `<ValDt><Dt>${value}</Dt></ValDt>` : ""}<AcctSvcrRef>FICT-1</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Cdtr><Pty><Nm>${name}</Nm></Pty></Cdtr></RltdPties><RmtInf><Ustrd>Einkauf</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
const xmlText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\u0000/g, "");
const mt940 = ({ amount = "3,20", date = "260205", text = "Fiktiv Markt" } = {}) => `:20:STARTUMSE\n:25:76050101/0000987654\n:28C:00001/001\n:60F:C260101EUR100,00\n:61:${date}${date.slice(2)}DR${amount}NMSCNONREF\n:86:005?00KARTENZAHLUNG?20${text.replace(/[\n?]/g, " ")}\n:62F:C260205EUR100,00\n-`;
const nameReaders: [string, (name: string) => Uint8Array, (file: engine.BankFile) => string | null | undefined][] = [
  ["CSV", (name) => csvWith({ name }), (file) => file.transactions[0].counterparty],
  ["VR Bank", (name) => utf8(`${VR_HEADER}\n;03.02.2026;04.02.2026;${cell(name)};Lastschrift;Einkauf;12,34;EUR;S;987,66\n;05.02.2026;;Fiktiv Zweiter;Gutschrift;Text;1,00;EUR;H;988,66`),
    (file) => file.transactions[0].counterparty],
  ["PayPal", (name) => utf8(`${PAYPAL_HEADER}\n03.02.2026,${cell(name)},Allgemeine Zahlung,EUR,"-1,00","-1,00",FICT-1,Debit,\n04.02.2026,Fiktiv Zweiter,Rückzahlung,EUR,"3,50","3,50",FICT-2,Credit,`),
    (file) => file.transactions[0].counterparty],
  ["CAMT", (name) => utf8(camt({ name: xmlText(name) })), (file) => file.transactions[0].counterparty],
  ["MT940", (text) => utf8(mt940({ text })), (file) => file.transactions[0].description.replace(/^KARTENZAHLUNG ?/, "")],
];
for (const [label, name, expected] of NAMES) {
  test(`a name with ${label} is ${expected === null ? "left out" : "shown"} by every reader`, () => {
    for (const [reader, make, nameOf] of nameReaders) {
      for (const read of readers) {
        const file = readOrRefusal(() => read(make(name)));
        assert.ok(typeof file === "object", `${reader}: refused with ${String(file)}`);
        const shown = nameOf(file);
        if (reader === "MT940" || reader === "PayPal") { if (expected !== null) assert.equal(shown, expected, reader); }
        else if (reader === "CAMT" && label === "a NUL byte") assert.equal(shown, "FiktivMarkt", reader); // XML cannot hold NUL
        else assert.equal(shown ?? null, expected, reader);
      }
    }
    const reading = engine.readReceipt({ observations: [name, "05.02.2026", "SUMME EUR 2,50"].map((text, i) =>
      ({ text, x: 0.05, y: 0.05 + i * 0.03, width: 0.9, height: 0.02 })) });
    assertReceipt(reading);
  });
}

test("a name of 1 MB is cut to the name limit, on a character boundary", () => {
  const file = readOrRefusal(() => engine.readBankFile(csvWith({ name: "🥨".repeat(1 << 19) }), [LAYOUT], {}));
  assert.ok(typeof file === "object");
  assert.equal(Array.from(file.transactions[0].counterparty!).length, engine.NAME_LIMIT);
  assert.equal(file.transactions[0].counterparty, "🥨".repeat(engine.NAME_LIMIT));
});

test("a name of 1,001 two-unit characters is cut to 1,000", () => {
  const file = readOrRefusal(() => engine.readBankFile(csvWith({ name: "🥨".repeat(engine.NAME_LIMIT + 1) }), [LAYOUT], {}));
  assert.equal(typeof file === "object" && file.transactions[0].counterparty, "🥨".repeat(engine.NAME_LIMIT));
});

test("card lines keep their spacing, so a town of several words gives the same shop key before and after the check", () => {
  for (const town of ["Bad Fiktivstadt", "Fiktivstadt am Main", "Fiktivstadt"]) {
    const line = `Fiktiv Laden          DEU ${town}            EUR   12,34 Umsatz vom 15.02.2025 Debitkarte`;
    const text = `${VR_HEADER}\n;17.02.2025;17.02.2025;;Kartenzahlung;${cell(line)};-12,34;EUR;S;987,66`;
    const key = (file: engine.BankFile) => engine.merchantKey({ description: file.transactions[0].description, amount: -12.34 });
    for (const options of [undefined, {}]) {
      const before = readBankTextUnfinished(text, [], options), after = engine.readBankText(text, [], options);
      assert.equal(after.transactions[0].description, line, town);
      assert.equal(key(after), key(before), town);
      assert.equal(key(after), "fiktiv laden", town);
    }
  }
});

test("the check leaves a receipt's clean rows as the reader made them, spaces included", () => {
  const input = { observations: ["FIKTIV MARKT", "Brot      2,50", "Milch  1,00", "SUMME EUR 3,50"].map((text, i) =>
    ({ text, x: 0.05, y: 0.05 + i * 0.03, width: 0.9, height: 0.02 })) };
  const reading = engine.readReceipt(input);
  assertReceipt(reading);
  assert.deepEqual(reading.rows, readReceiptUnfinished(input).rows);
});

// VR Bank's file read through its known layout: dates and amounts in the layout's formats, with and without options.
const vrRow = (date: string, amount: string, { value = date, balance = "987,66", sign = "S" } = {}) =>
  ["", date, value, "Fiktiv Markt", "Lastschrift", "Einkauf", amount, "EUR", sign, balance].join(";");
const VR_CASES: [string, string[], { dates: string[]; values?: (string | null)[]; amounts: string[]; balances?: (string | null)[] }][] = [
  ["unpadded ISO dates", [vrRow("2026-2-3", "12,34"), vrRow("2026-2-5", "1,00", { sign: "H" })],
    { dates: ["2026-02-03", "2026-02-05"], amounts: ["-12.34", "1.00"] }],
  ["day-first dates with dashes", [vrRow("03-02-2026", "12,34"), vrRow("05-02-2026", "1,00")],
    { dates: ["2026-02-03", "2026-02-05"], values: ["2026-02-03", "2026-02-05"], amounts: ["-12.34", "-1.00"] }],
  ["padded and unpadded ISO dates", [vrRow("2026-02-03", "12,34"), vrRow("2026-2-5", "1,00")],
    { dates: ["2026-02-03", "2026-02-05"], amounts: ["-12.34", "-1.00"] }],
  ["a value date the format cannot read", [vrRow("03.02.2026", "12,34", { value: "irgendwann" }), vrRow("05.02.2026", "1,00")],
    { dates: ["2026-02-03", "2026-02-05"], values: [null, "2026-02-05"], amounts: ["-12.34", "-1.00"] }],
  ["a grouped whole number", [vrRow("03.02.2026", "1.234"), vrRow("05.02.2026", "1,00")],
    { dates: ["2026-02-03", "2026-02-05"], amounts: ["-1234.00", "-1.00"] }],
  ["a balance that cannot be read", [vrRow("03.02.2026", "12,34", { balance: "n/a" }), vrRow("05.02.2026", "1,00", { balance: "1.234,5" })],
    { dates: ["2026-02-03", "2026-02-05"], amounts: ["-12.34", "-1.00"], balances: [null, "1234.50"] }],
];
for (const [label, rows, expected] of VR_CASES) {
  test(`VR Bank: ${label} are read in the layout's format, and no valid booking is lost`, () => {
    for (const options of [undefined, {}]) {
      const where = `${label}, ${options ? "with" : "without"} options`;
      const file = readOrRefusal(() => engine.readBankText([VR_HEADER, ...rows].join("\n"), [], options));
      assert.ok(typeof file === "object", `${where}: refused with ${String(file)}`);
      assert.equal(file.bank?.id, "volksbank", where);
      assert.deepEqual(file.transactions.map((t) => t.bookingDate.slice(0, 10)), expected.dates, where);
      assert.deepEqual(file.transactions.map((t) => t.amount), expected.amounts, where);
      if (expected.values) assert.deepEqual(file.transactions.map((t) => t.valueDate?.slice(0, 10) ?? null), expected.values, where);
      if (expected.balances) assert.deepEqual(file.transactions.map((t) => t.balance ?? null), expected.balances, where);
      assert.equal(file.skipped ?? 0, 0, where);
    }
  });
}

// PayPal in German and English: the amount cell is read strictly in the export's number format, slash dates in the
// file's own order. Each case: the first row's amount and date as read, or the refusal's code.
const paypalDe = (amount: string, date = "03.02.2026") =>
  `${PAYPAL_HEADER}\n${date},Fiktiv Markt,Allgemeine Zahlung,EUR,"${amount}","${amount}",FICT-1,Debit,\n04.02.2026,Fiktiv Zweiter,Rückzahlung,EUR,"3,50","3,50",FICT-2,Credit,`;
const PAYPAL_EN_HEADER = "Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID,Reference Txn ID";
const paypalEnRow = (date: string, amount: string, id: string, currency = "USD") =>
  `"${date}","10:00:00","CET","Fiktiv Markt","Express Checkout Payment","Completed","${currency}","${amount}","0.00","${amount}","${id}",""`;
const paypalEn = (amount: string, { date = "02/03/2026", second = "02/04/2026", plain = "-1.00", currency = "USD" } = {}) =>
  [PAYPAL_EN_HEADER, paypalEnRow(date, amount, "QZ1", currency), paypalEnRow(second, plain, "QZ2")].join("\n");
const PAYPAL_CASES: [string, string, Expect, string?][] = [
  ["de -9.999.999,99", paypalDe("-9.999.999,99"), "-9999999.99"], ["de -50.000.000,00", paypalDe("-50.000.000,00"), "-50000000.00"],
  ["de beyond the limit", paypalDe("-1.000.000.000,00"), { code: "amountLimit" }], ["de empty amount", paypalDe(""), { code: "unknown" }],
  ["de blank amount", paypalDe("   "), { code: "unknown" }], ["de NaN", paypalDe("NaN"), { code: "unknown" }],
  ["de text", paypalDe("abc"), { code: "unknown" }], ["de 1e9", paypalDe("1e9"), { code: "unknown" }],
  ["de misgrouped -1.23.4,56", paypalDe("-1.23.4,56"), { code: "unknown" }], ["de misgrouped 1.2,34", paypalDe("1.2,34"), { code: "unknown" }],
  ["de 31.02.", paypalDe("-1,00", "31.02.2026"), { code: "unknown" }], ["de text date", paypalDe("-1,00", "gestern"), { code: "unknown" }],
  ["de 1969", paypalDe("-1,00", "01.01.1969"), { code: "unknown" }], ["de a year of 0001", paypalDe("-1,00", "01.02.0001"), { code: "unknown" }],
  ["de a three-digit year", paypalDe("-1,00", "03.02.026"), { code: "unknown" }], ["de a date with extra digits", paypalDe("-1,00", "03.02.20265"), { code: "unknown" }],
  ["de a two-digit year", paypalDe("-1,00", "03.02.26"), "-1.00", "2026-02-03"], ["de a date with a time", paypalDe("-1,00", "03.02.2026 10:00"), "-1.00", "2026-02-03"],
  ["en 1,234.56", paypalEn("1,234.56"), "1234.56", "2026-02-03"], ["en JPY without decimals", paypalEn("-1,234", { currency: "JPY" }), "-1234.00"],
  ["en misgrouped 12,3,4.5", paypalEn("12,3,4.5"), { code: "unknown" }], ["en empty amount", paypalEn(""), { code: "unknown" }],
  ["en with decimal commas throughout", paypalEn("-12,34", { plain: "-1,00" }), "-12.34"],
  ["en day-first slash dates", paypalEn("-1.00", { date: "04/02/2026", second: "13/02/2026" }), "-1.00", "2026-02-04"],
  ["en month-first slash dates", paypalEn("-1.00", { date: "02/04/2026", second: "02/13/2026" }), "-1.00", "2026-02-04"],
  ["en slash dates in both orders", paypalEn("-1.00", { date: "13/02/2026", second: "02/13/2026" }), { code: "unknown" }],
  ["en slash dates all 12 or below", paypalEn("-1.00", { date: "03/02/2026", second: "04/02/2026" }), "-1.00", "2026-03-02"],
];
for (const [label, text, expected, date] of PAYPAL_CASES) {
  test(`PayPal ${label}: ${JSON.stringify(expected)}`, () => {
    for (const read of readers) {
      const result = readOrRefusal(() => read(utf8(text), []));
      if (typeof expected === "object") { assert.equal(result, expected.code, label); continue; }
      assert.ok(typeof result === "object", `${label}: refused with ${String(result)}`);
      assert.equal(result.transactions[0].amount, expected, label);
      if (date) assert.equal(result.transactions[0].bookingDate.slice(0, 10), date, label);
    }
  });
}

test("CAMT: a signed, unreadable or out-of-range entry is skipped and counted; an amount beyond the limit refuses", () => {
  for (const [input, expected] of [[{ amount: "999999999.99" }, "-999999999.99"], [{ amount: "1000000000.00" }, { code: "amountLimit" }],
    [{ amount: "-5.00" }, "skipped"], [{ amount: "NaN" }, "skipped"], [{ amount: "1e9" }, "skipped"], [{ amount: "" }, "skipped"],
    [{ amount: "12.3456" }, { code: "amountDecimals" }], [{ date: "<Dt>2026-02-31</Dt>" }, "skipped"], [{ date: "<Dt>0000-00-00</Dt>" }, "skipped"],
    [{ date: "<Dt>2200-01-01</Dt>" }, "skipped"], [{ date: "<Dt>gestern</Dt>" }, "skipped"], [{ date: "<Dt>1999-01-01</Dt>" }, "-12.34"],
    [{ date: "<DtTm>2026-02-05T23:45:00+02:00</DtTm>" }, "-12.34"], [{ direction: "" }, "skipped"], [{ direction: "dbit" }, "skipped"],
    [{ direction: "CRDT" }, "12.34"], [{ date: "<Dt>2026-02-31</Dt>", value: "2026-02-05" }, "skipped"],
    [{ date: "<Dt>0000-00-00</Dt>", value: "2026-02-05" }, "skipped"], [{ date: "", value: "2026-02-05" }, "-12.34"],
  ] as [Parameters<typeof camt>[0], Expect][]) {
    for (const read of readers) {
      const result = readOrRefusal(() => read(utf8(camt(input)), []));
      if (typeof expected === "object") assert.equal(result, expected.code, JSON.stringify(input));
      else if (expected === "skipped") assert.deepEqual(typeof result === "object" && [result.transactions.length, result.skippedBookedCount], [0, 1], JSON.stringify(input));
      else assert.equal(typeof result === "object" && result.transactions[0].amount, expected, JSON.stringify(input));
    }
  }
});

// The older readers the website calls: a result whose amounts, dates and names hold the rules, or a coded refusal.
type OlderFile = ReturnType<typeof engine.parseCamt>;
function olderOrRefusal(read: () => OlderFile): OlderFile | string {
  let file: OlderFile;
  try { file = read(); }
  catch (error) {
    const code = (error as { code?: unknown }).code;
    assert.ok(error instanceof Error && error.name === "BankFileError" && typeof code === "string" && REFUSAL_CODES.has(code),
      `not a coded refusal: ${String(error)}`);
    return code as string;
  }
  file.transactions.forEach((t, i) => {
    assert.match(t.amount, /^-?\d+(?:\.\d+)?$/, `payment ${i} amount`);
    assertDay(t.bookingDate, `payment ${i} booking date`);
    if (t.valueDate) assertDay(t.valueDate, `payment ${i} value date`);
    assertName(t.description, `payment ${i} description`);
    if (t.counterparty) assertName(t.counterparty, `payment ${i} counterparty`);
  });
  return file;
}
const withValueDate = (day: string) => camt().replace("</BookgDt>", `</BookgDt><ValDt><Dt>${day}</Dt></ValDt>`);
const OLDER_CASES: [string, () => OlderFile, string | { code: string }, Partial<{ bookingDate: string; valueDate: string | null }>?][] = [
  ["parseCamt: a day the calendar does not have", () => engine.parseCamt(camt({ date: "<Dt>2024-02-30</Dt>" })), { code: "unknown" }],
  ["parseCamt: a text date", () => engine.parseCamt(camt({ date: "<Dt>gestern</Dt>" })), { code: "unknown" }],
  ["parseCamt: no date and no reference", () => engine.parseCamt(camt({ date: "" }).replace("<AcctSvcrRef>FICT-1</AcctSvcrRef>", "")), { code: "unknown" }],
  ["parseCamt: a year beyond the range", () => engine.parseCamt(camt({ date: "<Dt>2200-01-01</Dt>" })), { code: "unknown" }],
  ["parseCamt: a whole-number amount", () => engine.parseCamt(camt({ amount: "100" })), "-100"],
  ["parseCamt: a date with a time", () => engine.parseCamt(camt({ date: "<DtTm>2026-02-05T23:45:00+02:00</DtTm>" })), "-12.34",
    { bookingDate: "2026-02-05T21:45:00.000Z" }],
  ["parseCamt: a date with a zone", () => engine.parseCamt(camt({ date: "<Dt>2026-02-05Z</Dt>" })), "-12.34",
    { bookingDate: "2026-02-05T00:00:00.000Z" }],
  ["parseCamt: a date with an offset", () => engine.parseCamt(camt({ date: "<Dt>2026-02-05+01:00</Dt>" })), "-12.34",
    { bookingDate: "2026-02-05T00:00:00.000Z" }],
  ["parseCamt: a value date the calendar does not have", () => engine.parseCamt(withValueDate("2026-13-01")), "-12.34", { valueDate: null }],
  ["parseCamt: a DOCTYPE", () => engine.parseCamt(`<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "b">]>${camt()}`), { code: "camt" }],
  ["parseCamt: XML that is no statement", () => engine.parseCamt("<Document><Foo/></Document>"), { code: "camt" }],
  ["parseCamt: text that is no XML", () => engine.parseCamt("Datum;Betrag\n03.02.2026;1,00"), { code: "camt" }],
  ["parseVrBankCsv: a broken quote", () => engine.parseVrBankCsv(`${VR_HEADER}\n;03.02.2026;;"Fiktiv;Lastschrift;Einkauf;12,34;EUR;S;1,00`), { code: "unknown" }],
  ["parseVrBankCsv: missing columns", () => engine.parseVrBankCsv("Foo;Bar\na;b"), { code: "headerMismatch" }],
  ["parseVrBankCsv: a whole-number amount", () => engine.parseVrBankCsv(`${VR_HEADER}\n;03.02.2026;03.02.2026;Fiktiv Markt;Lastschrift;Einkauf;12;EUR;S;100`), "-12"],
  ["parseVrBankCsv: unpadded ISO dates", () => engine.parseVrBankCsv(`${VR_HEADER}\n;2026-2-3;2026-2-4;Fiktiv Markt;Lastschrift;Einkauf;12,34;EUR;S;100`), "-12.34",
    { bookingDate: "2026-02-03T00:00:00.000Z", valueDate: "2026-02-04T00:00:00.000Z" }],
  ["parsePaypalCsv: a broken quote", () => engine.parsePaypalCsv(`${PAYPAL_HEADER}\n03.02.2026,"Fiktiv,Allgemeine Zahlung,EUR,"-1,00","-1,00",FICT-1,Debit,`), { code: "unknown" }],
  ["parsePaypalCsv: missing columns", () => engine.parsePaypalCsv("Datum,Name\n03.02.2026,Fiktiv"), { code: "headerMismatch" }],
  ["parsePaypalCsv: an empty amount", () => engine.parsePaypalCsv(paypalDe("")), { code: "unknown" }],
  ["parsePaypalCsv: a name with a NUL and a line break", () => engine.parsePaypalCsv(paypalDe("-1,00").replace("Fiktiv Markt", '"Fiktiv\u0000Markt\nZeile"')), "-1.00"],
];
for (const [label, read, expected, dates] of OLDER_CASES) {
  test(`${label}: ${JSON.stringify(expected)}`, () => {
    const result = olderOrRefusal(read);
    if (typeof expected === "object") { assert.equal(result, expected.code, label); return; }
    assert.ok(typeof result === "object", `${label}: refused with ${String(result)}`);
    assert.equal(result.transactions[0].amount, expected, label);
    if (dates?.bookingDate) assert.equal(result.transactions[0].bookingDate, dates.bookingDate, label);
    if (dates && "valueDate" in dates) assert.equal(result.transactions[0].valueDate ?? null, dates.valueDate, label);
  });
}

test("MT940: amounts follow the limit; a day the calendar does not have is skipped; years are this century's", () => {
  for (const [input, expected] of [[{ amount: "99999999,99" }, "-99999999.99"], [{ amount: "1000000000,00" }, { code: "amountLimit" }],
    [{ date: "260231" }, "skipped"], [{ date: "000000" }, "skipped"], [{ date: "990205" }, "-3.20"]] as [Parameters<typeof mt940>[0], Expect][]) {
    for (const read of readers) {
      const result = readOrRefusal(() => read(utf8(mt940(input)), []));
      if (typeof expected === "object") assert.equal(result, expected.code);
      else if (expected === "skipped") assert.equal(typeof result === "object" && result.transactions.length, 0);
      else assert.equal(typeof result === "object" && result.transactions[0].amount, expected);
    }
  }
});

// Each wrapped reader on its own, with and without currency options.
const WRAPPED: [string, (options?: engine.ReaderOptions) => engine.BankFile, (result: engine.BankFile | string, label: string) => void][] = [
  ["readCsv: beyond the limit", (o) => engine.readCsv(table([["05.02.2026", "Fiktiv Markt", "Text", "1.000.000.000,00", "EUR"], PLAIN]), LAYOUT, o),
    (r, l) => assert.equal(r, "amountLimit", l)],
  ["readCsv: NaN and 31.02. are skipped", (o) => engine.readCsv(table([["05.02.2026", "Fiktiv Markt", "Text", "NaN", "EUR"],
    ["31.02.2026", "Fiktiv Markt", "Text", "-1,00", "EUR"], PLAIN, ["07.02.2026", "Fiktiv Dritter", "Text", "-2,00", "EUR"],
    ["08.02.2026", "Fiktiv Vierter", "Text", "-3,00", "EUR"]]), LAYOUT, o), (r, l) => assert.deepEqual(typeof r === "object" && [r.transactions.length, r.skipped], [3, 2], l)],
  ["readCsv: a name with a zero-width space and a NUL", (o) => engine.readCsv(table([["05.02.2026", "Fiktiv\u200B Markt\u0000", "Text", "-5,00", "EUR"], PLAIN]), LAYOUT, o),
    (r, l) => assert.equal(typeof r === "object" && r.transactions[0].counterparty, "Fiktiv Markt", l)],
  ["readCamt: beyond the limit", (o) => engine.readCamt(camt({ amount: "1000000000.00" }), o), (r, l) => assert.equal(r, "amountLimit", l)],
  ["readCamt: no direction", (o) => engine.readCamt(camt({ direction: "" }), o),
    (r, l) => assert.deepEqual(typeof r === "object" && [r.transactions.length, r.skippedBookedCount], [0, 1], l)],
  ["readCamt: a direction override in a name", (o) => engine.readCamt(camt({ name: "\u202EFiktiv Markt" }), o),
    (r, l) => assert.equal(typeof r === "object" && r.transactions[0].counterparty, "Fiktiv Markt", l)],
  ["readMt940: beyond the limit", (o) => engine.readMt940(mt940({ amount: "1000000000,00" }), o), (r, l) => assert.equal(r, "amountLimit", l)],
  ["readMt940: 31.02. is skipped", (o) => engine.readMt940(mt940({ date: "260231" }), o), (r, l) => assert.equal(typeof r === "object" && r.transactions.length, 0, l)],
];
for (const [label, read, check] of WRAPPED) {
  test(label, () => { for (const options of [undefined, {}]) check(readOrRefusal(() => read(options)), `${label}, options ${JSON.stringify(options)}`); });
}

test("guessCsvLayout and readingsOfUnknownFile: the header, column headers and samples a picker shows are clean", () => {
  const header = ["Da\u202Etum", "Empfänger\tName", "Verwendungszweck", "Betrag", "Wäh\u200Brung"].join(";");
  const text = [header, `05.02.2026;Fiktiv\u0000Markt;${"x".repeat(1 << 20)};-5,00;EUR`, "06.02.2026;\u200BFiktiv Zweiter;Text\u202E;-1,00;EUR",
    "07.02.2026;Fiktiv Dritter;Text;-2,00;EUR"].join("\n");
  for (const options of [undefined, {}]) {
    const where = `options ${JSON.stringify(options)}`;
    const guess = engine.guessCsvLayout(text, options);
    guess.header.forEach((h, i) => assertText(h, `${where}: header ${i}`));
    for (const column of guess.columns) {
      assertText(column.header, `${where}: column ${column.index} header`);
      column.samples.forEach((sample, j) => assertText(sample, `${where}: column ${column.index} sample ${j}`));
    }
    assert.ok(guess.columns.some((c) => c.header === "Empfänger Name"), where);
    guess.preview.forEach((t, i) => { assertName(t.description, `${where}: preview ${i}`); if (t.counterparty) assertName(t.counterparty, `${where}: preview ${i}`); });
    readOrRefusal(() => engine.readBankFile(utf8(text), [], options)); // a layout to confirm: its header and columns are checked too
    const readings = engine.readingsOfUnknownFile(utf8(text), [], options);
    assert.ok(readings.length > 0, where);
    for (const reading of readings) reading.preview.forEach((t, i) => assertName(t.description, `${where}: reading preview ${i}`));
  }
});

test("Excel and ZIP: the same limit and names hold for tables inside containers", () => {
  const header = ["Booking Date", "Payee", "Description", "Amount", "Currency"];
  const workbook = (amount: ExcelCell) => new Uint8Array(bankWorkbook([header, ["2026-02-05", "Fiktiv\u200B Markt", "Einkauf", amount, "EUR"],
    ["2026-02-06", "Fiktiv Zweiter", "Text", { value: "-1", type: "number" }, "EUR"]]));
  // An unknown table: the person confirms the guessed layout, and the import reads with it.
  const layout = engine.readBankFile(workbook({ value: "-12.5", type: "number" }), [], {}).needsLayout!.layout!;
  expectAmount(workbook({ value: "-12.5", type: "number" }), "-12.50", [layout], "Excel -12.5");
  expectAmount(workbook({ value: "1E9", type: "number" }), { code: "amountLimit" }, [layout], "Excel 1E9");
  expectAmount(workbook({ value: "1E300", type: "number" }), { code: "amountLimit" }, [layout], "Excel 1E300");
  expectAmount(workbook("NaN"), "skipped", [layout], "Excel NaN");
  const file = readOrRefusal(() => engine.readBankFile(workbook({ value: "-12.5", type: "number" }), [layout], {}));
  assert.equal(typeof file === "object" && file.transactions[0].counterparty, "Fiktiv Markt");
  assert.equal(readOrRefusal(() => engine.readBankFile(new Uint8Array(bankZip({ "a.xml": camt({ amount: "1000000000.00" }) })), [], {})), "amountLimit");
  const zipped = readOrRefusal(() => engine.readBankFile(new Uint8Array(bankZip({ "a.xml": camt({ name: "Fiktiv\u200B Markt" }) })), [], {}));
  assert.equal(typeof zipped === "object" && zipped.transactions[0].counterparty, "Fiktiv Markt");
});

const H = HEADER.join(";"), ROW1 = "05.02.2026;Fiktiv Markt;Einkauf;-5,00;EUR", ROW2 = "06.02.2026;Fiktiv Zweiter;Text;-1,00;EUR";
const FILES: [string, Uint8Array, (result: engine.BankFile | string) => void][] = [
  ["empty", new Uint8Array(), (r) => assert.equal(r, "empty")],
  ["only blanks and line breaks", utf8(" \n\n"), (r) => assert.equal(r, "empty")],
  ["only the header", utf8(H + "\n"), (r) => assert.equal(r, "noTable")],
  ["a header with no known bank", utf8("Foo;Bar;Baz\na;b;c\n"), (r) => assert.equal(r, "noTable")],
  ["a missing column", utf8(`${HEADER.slice(0, 4).join(";")}\n05.02.2026;Fiktiv Markt;Einkauf;-5,00\n06.02.2026;Fiktiv Zweiter;Text;-1,00`),
    (r) => assert.equal(typeof r === "object" && r.needsLayout?.preview.length, 2)],
  ["an extra column", utf8(`${H};Notiz\n${ROW1};x\n${ROW2};y`), (r) => assert.equal(typeof r === "object" && r.needsLayout?.preview.length, 2)],
  ["columns in another order", utf8("Betrag;Datum;Empfänger;Verwendungszweck;Währung\n-5,00;05.02.2026;Fiktiv Markt;Einkauf;EUR\n-1,00;06.02.2026;Fiktiv Zweiter;Text;EUR"),
    (r) => assert.deepEqual(typeof r === "object" && r.needsLayout?.preview.map((t) => t.amount), ["-5.00", "-1.00"])],
  ["mixed line endings", utf8(`${H}\r\n${ROW1}\n${ROW2}\r07.02.2026;Fiktiv Dritter;Text;-2,00;EUR\r\n`),
    (r) => assert.deepEqual(typeof r === "object" && r.transactions.map((t) => t.amount), ["-5.00", "-1.00", "-2.00"])],
  ["a byte order mark", utf8(`\uFEFF${H}\n${ROW1}\n${ROW2}`), (r) => assert.equal(typeof r === "object" && r.transactions.length, 2)],
  ["Latin-1 instead of UTF-8", new Uint8Array(Buffer.from(`${H}\n05.02.2026;Bäckerei Größe;Brötchen;-5,00;EUR\n${ROW2}`, "latin1")),
    (r) => assert.deepEqual(typeof r === "object" && [r.encoding, r.transactions[0].counterparty], ["windows-1252", "Bäckerei Größe"])],
  ["a broken quote", utf8(`${H}\n05.02.2026;"Fiktiv Markt;Einkauf;-5,00;EUR\n${ROW2}`), (r) => assert.equal(r, "unknown")],
  ["a line of 1 MB", utf8(`${H}\n05.02.2026;Fiktiv Markt;${"x".repeat(1 << 20)};-5,00;EUR\n${ROW2}`),
    (r) => assert.equal(typeof r === "object" && r.transactions[0].description.length, engine.NAME_LIMIT)],
  ["the same booking twice", utf8(`${H}\n${ROW1}\n${ROW1}\n${ROW2}`), (r) => assert.equal(typeof r === "object" && r.transactions.length, 3)],
  ["rows out of date order", utf8(`${H}\n${ROW2}\n${ROW1}\n01.01.2026;Fiktiv Erster;Text;-3,00;EUR`),
    (r) => assert.deepEqual(typeof r === "object" && r.transactions.map((t) => t.bookingDate.slice(0, 10)), ["2026-02-06", "2026-02-05", "2026-01-01"])],
];
for (const [label, bytes, check] of FILES) {
  test(`a file with ${label}`, () => { for (const read of readers) check(readOrRefusal(() => read(bytes))); });
}

test("a file of 100,000 rows imports within the time box", (t) => {
  const rows = Array.from({ length: 100_000 }, (_, i) => `${String(1 + (i % 28)).padStart(2, "0")}.${String(1 + (i % 12)).padStart(2, "0")}.2025;Fiktiv Laden ${i % 97};Einkauf ${i};-${1 + (i % 500)},${String(i % 100).padStart(2, "0")};EUR`);
  const bytes = utf8([H, ...rows].join("\n"));
  const started = performance.now();
  const file = engine.readBankFile(bytes, [LAYOUT], {});
  const ms = performance.now() - started;
  t.diagnostic(`100,000 rows: ${Math.round(ms)} ms`);
  assert.equal(file.transactions.length, 100_000);
  assert.ok(ms < 30_000, `took ${ms} ms`);
});

test("receipts: a total beyond the limit or finer than three decimals is not found; names are cleaned", () => {
  const read = (...texts: string[]) => engine.readReceipt({ observations: texts.map((text, i) => ({ text, x: 0.05, y: 0.05 + i * 0.03, width: 0.9, height: 0.02 })) });
  for (const [texts, total] of [[["FIKTIV MARKT", "SUMME EUR 9.999.999,99"], 9999999.99], [["FIKTIV MARKT", "SUMME EUR 1.000.000.000,00"], null],
    [["FIKTIV MARKT", "SUMME EUR NaN"], null], [["FIKTIV MARKT", "SUMME 1e9"], null], [["FIKTIV MARKT", "SUMME EUR 0,01"], 0.01],
    [["FIKTIV MARKT", "SUMME EUR 12.345.678,91"], 12345678.91], [["FIKTIV MARKT", "SUMME EUR 16.777.216,01"], 16777216.01]] as [string[], number | null][]) {
    const reading = read(...texts);
    assertReceipt(reading);
    assert.equal(reading.total, total, texts.join(" / "));
  }
  // A register code's time must be a real calendar day within the readable years, else the code gives no date.
  const code = (time: string) => `V0;FIKTIV-1;Kassenbeleg-V1;Beleg^2.50_0.00_0.00_0.00_0.00^2.50:Bar;13;44131;${time};${time};ecdsa-plain-SHA384;unixTime;U0lH;S0VZ`;
  for (const [time, date] of [["2026-02-05T11:30:00.000Z", "2026-02-05"], ["2026-02-31T11:30:00.000Z", null], ["1900-01-15T11:30:00.000Z", null],
    ["2026-13-01T11:30:00.000Z", null]] as [string, string | null][]) {
    const reading = engine.readReceipt({ observations: [{ text: "FIKTIV MARKT", x: 0.05, y: 0.05, width: 0.9, height: 0.02 }], codes: [code(time)] });
    assertReceipt(reading);
    assert.deepEqual([reading.date, reading.total], [date, 2.5], time);
  }
  const odd = read("Fik\u200Btiv\u0000 Markt", "31.02.2026", "SUMME EUR 2,50");
  assertReceipt(odd);
  assert.deepEqual([odd.rows[0], odd.date], ["Fiktiv  Markt", null]); // the NUL becomes a space next to the written one
  for (const input of [undefined, { observations: null }, { observations: [] }, { observations: [{ text: null, x: NaN, y: Infinity, width: -1, height: 0 }] }]) {
    assertReceipt(engine.readReceipt(input as unknown as engine.ReceiptInput));
  }
});

// ── A seeded generator: random files from the pieces above ───────────────────────────────────────────────────

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => { state = (state + 0x6d2b79f5) >>> 0; let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  return { next, pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] };
}
// Each cell is odd with a small chance, so that most files still import and their totals get checked.
const GEN_AMOUNTS = { plain: ["-12,34", "-1.080,00", "2.500,00", "-0,99", "-36,4", "17"], odd: DE_AMOUNTS.map(([amount]) => amount) };
const GEN_DATES = { plain: ["05.02.2026", "29.02.2024", "31.12.2025", "01.01.2026"],
  odd: ["31.02.2026", "00.00.0000", "05.02.26", "05.02.1999", "05.02.2027", "05.02.2026 13:45", "", "gestern"] };
const GEN_NAMES = { plain: ["Fiktiv Markt", "Fiktiv Stadtwerke"], odd: NAMES.map(([, name]) => name).concat("x".repeat(2000)) };

function generatedFile(seed: number): { bytes: Uint8Array; text: string; saved: engine.CsvLayout[] } {
  const r = random(seed);
  const count = 1 + Math.floor(r.next() * 25);
  const format = r.pick(["csv", "csv", "paypal", "camt"] as const);
  const cellOf = (pool: { plain: string[]; odd: string[] }) => r.pick(r.next() < 0.04 ? pool.odd : pool.plain);
  const rows = Array.from({ length: count }, () => ({ date: cellOf(GEN_DATES), name: cellOf(GEN_NAMES), amount: cellOf(GEN_AMOUNTS) }));
  if (r.next() < 0.2) rows.push({ ...rows[0] }); // the same booking twice
  let text: string;
  if (format === "csv") text = [H, ...rows.map((row) => [row.date, row.name, row.name, row.amount, "EUR"].map(cell).join(";"))].join(r.pick(["\n", "\r\n", "\r"]));
  else if (format === "paypal") text = [PAYPAL_HEADER, ...rows.map((row, i) => `${row.date},${cell(row.name)},Allgemeine Zahlung,EUR,${cell(row.amount)},${cell(row.amount)},FICT-${seed}-${i},Debit,`)].join("\n");
  else {
    const iso = (date: string) => /^(\d\d)\.(\d\d)\.(\d{4})/.test(date) ? date.replace(/^(\d\d)\.(\d\d)\.(\d{4}).*$/, "$3-$2-$1") : date;
    const entry = camt({ amount: "AMOUNT", date: "DATE", name: "NAME" });
    const [head, tail] = [entry.slice(0, entry.indexOf("<Ntry>")), entry.slice(entry.indexOf("</Ntry>") + 7)];
    const ntry = entry.slice(entry.indexOf("<Ntry>"), entry.indexOf("</Ntry>") + 7);
    text = head + rows.map((row, i) => ntry.replace("AMOUNT", row.amount.replace(/\./g, "").replace(",", ".")).replace("DATE", `<Dt>${iso(row.date)}</Dt>`)
      .replace("NAME", xmlText(row.name)).replace("FICT-1", `FICT-${i}`)).join("") + tail;
  }
  if (r.next() < 0.2) text = "\uFEFF" + text;
  return { bytes: utf8(text), text, saved: format === "csv" ? [LAYOUT] : [] };
}

test("500 generated files each import with the invariants or refuse with a code; totals equal their parts", (t) => {
  const started = performance.now();
  const category = { name: "Uncategorised", icon: "Tag", color: "#123456", excludeFromTotals: false };
  const outcomes = new Map<string, number>();
  for (let seed = 1; seed <= 500; seed++) {
    const { bytes, text, saved } = generatedFile(seed);
    try {
      const result = readOrRefusal(() => engine.readBankFile(bytes, saved, {}));
      const outcome = typeof result === "string" ? result : result.needsLayout ? "needsLayout" : "imported";
      outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
      if (typeof result === "string" || result.needsLayout) continue;
      // A third decimal in a two-decimal currency is a known limit (docs/odd-input.md): the counting rounds it.
      if (result.transactions.some((p) => /\.\d\d[1-9]/.test(p.amount))) continue;
      const transactions = result.transactions.map((p) => ({ id: p.externalId, externalId: p.externalId, date: p.bookingDate.slice(0, 10),
        amount: Number(p.amount), currency: p.currency, description: p.description, category: category.name }));
      const d = buildDashboard(buildDashboardSource({ categories: [category], today: "2027-12-31", transactions }));
      const cents = (sign: number) => transactions.reduce((sum, p) => sum + (Math.sign(p.amount) === sign ? Math.round(Math.abs(p.amount) * 100) : 0), 0);
      assert.equal(Math.round(d.total.expense * 100), cents(-1), `spending total of ${JSON.stringify(transactions.map((p) => p.amount))}`);
      assert.equal(Math.round(d.total.income * 100), cents(1), "income total");
    } catch (error) {
      assert.fail(`seed ${seed}: ${(error as Error).message}\n${text.slice(0, 4000)}`);
    }
  }
  t.diagnostic(`500 files in ${Math.round(performance.now() - started)} ms: ${JSON.stringify(Object.fromEntries(outcomes))}`);
});
