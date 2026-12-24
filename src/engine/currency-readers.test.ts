import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { bankFixtures } from "../../scripts/bank-fixtures.js";
import { CURRENCY_FIXTURES, currencyAnswer, currencyFolder, fixtureInput } from "../../scripts/currency-fixtures.js";
import {
  buildDashboardSource, guessCsvLayout, HOME_CURRENCIES, readBankFile, readBankText, readCamt, readCsv, readingsOfUnknownFile, readMt940, type BankFile, type CsvLayout,
} from "./index.js";
import { archiveCases, archiveOverlapCases, camtMember, reviewArchiveCases, twoSheetWorkbook, zipOrders, type ArchiveCase } from "./testing/archive-cases.js";
import { shareableLayout } from "./readers/share.js";
import { BankFileError } from "./readers/errors.js";
import { readingCases } from "./testing/reading-cases.js";
import { mtPage, reviewStatementCases, statementCases } from "./testing/statement-cases.js";
import { paypalCsv, zipOf } from "./testing/currency-cases.js";

import { csvCases, csvLayout, reviewCsvCases, reviewSavedCases, savedCsvCases } from "./testing/csv-cases.js";

const json = (value: unknown) => JSON.parse(JSON.stringify(value));
const bytesOf = (text: string) => new TextEncoder().encode(text);
const banks = new URL("fixtures/banks/", import.meta.url);
const codes = (file: BankFile) => file.transactions.map((t) => [t.currency, t.currencyEvidence]);
const currencyFile = async (name: string) => new Uint8Array(await readFile(new URL(name, currencyFolder)));

// A made-up CSV read with a confirmed layout: Date, Description, Amount (with `amountHeader`), Currency.
const layoutFor = (amountHeader = "Amount", extra: Partial<CsvLayout> = {}): CsvLayout => ({
  version: 1, separator: ",", header: ["Date", "Description", amountHeader, "Currency"], dateFormat: "YYYY-MM-DD",
  numberFormat: "en", columns: { date: 0, amount: 2, text: [1], currency: 3 }, ...extra,
});
const csvOf = (amountHeader: string, rows: readonly (readonly [amount: string, currency: string])[]) =>
  [`Date,Description,${amountHeader},Currency`,
    ...rows.map(([amount, currency], i) => `2026-03-${String(i + 2).padStart(2, "0")},Quarzmarkt ${i + 1},${amount},${currency}`)].join("\n");

// Every bank file fixture: the banks' and the three beside them.
const allBankFiles = async () => [...(await bankFixtures()).map((name) => new URL(name, banks)),
  ...["camt.xml", "paypal.csv", "vrbank.csv"].map((name) => new URL(`fixtures/${name}`, import.meta.url))];

test("the currency fixtures read with options give their answers", async () => {
  const answers = (await readdir(currencyFolder)).filter((name) => name.endsWith(".read.json")).sort();
  assert.deepEqual(answers, CURRENCY_FIXTURES.map((f) => `${f.file}.read.json`).sort(), "an answer for every fixture");
  for (const fixture of CURRENCY_FIXTURES) {
    const answer = JSON.parse(await readFile(new URL(`${fixture.file}.read.json`, currencyFolder), "utf8"));
    assert.deepEqual(await currencyAnswer(fixture), answer, fixture.file);
    if (fixture.members) {
      const reversed = { ...fixture, members: [...fixture.members].reverse() };
      assert.equal(JSON.stringify(await currencyAnswer(fixture)), JSON.stringify(await currencyAnswer(reversed)), fixture.file);
    }
  }
});

test("without options no reader adds evidence, a summary or break codes", async () => {
  for (const url of await allBankFiles()) {
    const name = url.pathname.split("/").pop()!;
    const bytes = new Uint8Array(await readFile(url));
    let file: BankFile;
    try { file = readBankFile(bytes); } catch { continue; }
    assert.deepEqual(json(readBankFile(bytes, [], undefined)), json(file), name);
    assert.equal(file.currencyCheck, undefined, name);
    assert.ok(file.transactions.every((t) => t.currencyEvidence === undefined), name);
    assert.ok((file.statementProblems ?? []).every((p) => p.currencies === undefined), name);
  }
  for (const fixture of CURRENCY_FIXTURES) {
    const { bytes, layouts } = await fixtureInput(fixture);
    const file = readBankFile(bytes, layouts);
    assert.equal(file.currencyCheck, undefined, fixture.file);
    assert.ok(file.transactions.every((t) => t.currencyEvidence === undefined), fixture.file);
    assert.ok((file.statementProblems ?? []).every((p) => p.currencies === undefined), fixture.file);
    assert.ok(readingsOfUnknownFile(bytes).every((reading) => reading.currencyCheck === undefined), fixture.file);
  }
});

test("a EUR default gives every bank fixture its codes, every row stated; an assumed GBP changes no stated row", async () => {
  for (const url of await allBankFiles()) {
    const name = url.pathname.split("/").pop()!;
    const bytes = new Uint8Array(await readFile(url));
    let plain: BankFile;
    try { plain = readBankFile(bytes); } catch { continue; }
    const read = readBankFile(bytes, [], { defaultCurrency: "EUR" });
    assert.deepEqual(read.transactions.map((t) => t.currency), plain.transactions.map((t) => t.currency), name);
    assert.ok(read.transactions.every((t) => t.currencyEvidence === "stated"), name);
    assert.equal(read.account?.currency, plain.account?.currency, name);
    const stripRows = (rows: BankFile["transactions"]) => rows.map((t) => ({ ...t, currencyEvidence: undefined }));
    // PayPal's file also says how its dates were read (paypal-files.test.ts).
    assert.equal(read.dateOrderFrom !== undefined, read.format === "paypal", name);
    // And every table that was read says so (file-tables.test.ts).
    assert.equal(read.tables?.length, ["csv", "paypal"].includes(read.format) && !read.needsLayout ? 1 : undefined, name);
    const strip = (file: BankFile) => json({ ...file, dateOrder: undefined, dateOrderFrom: undefined, tables: undefined, currencyCheck: undefined, transactions: stripRows(file.transactions),
      ...(file.needsLayout ? { needsLayout: { ...file.needsLayout, currencyCheck: undefined, preview: stripRows(file.needsLayout.preview) } } : {}) });
    assert.deepEqual(strip(read), json(plain), name);
    assert.deepEqual(json(readBankFile(bytes, [], { assumedCurrency: "GBP" }).transactions), json(read.transactions), name);
  }
});

test("an assumed currency changes only the proposed rows", async () => {
  for (const fixture of CURRENCY_FIXTURES) {
    const { bytes, layouts } = await fixtureInput(fixture);
    const read = readBankFile(bytes, layouts, fixture.options);
    const assumed = readBankFile(bytes, layouts, { ...fixture.options, assumedCurrency: "CHF" });
    assert.equal(assumed.currencyCheck!.proposedFrom, "choice", fixture.file);
    assert.equal(assumed.currencyCheck!.proposed, "CHF", fixture.file);
    assert.deepEqual(assumed.currencyCheck!.votes, read.currencyCheck!.votes, fixture.file);
    read.transactions.forEach((row, i) => {
      const other = assumed.transactions[i];
      assert.equal(other.currencyEvidence, row.currencyEvidence, fixture.file);
      assert.equal(other.currency, row.currencyEvidence === "stated" ? row.currency : "CHF", fixture.file);
      assert.deepEqual({ ...other, currency: undefined }, { ...row, currency: undefined }, fixture.file);
    });
  }
});

test("a CSV row's currency comes from its currency cell, its amount, the column above, the header, then the profile", () => {
  const text = csvOf("Amount", [["-1.00", ""], ["£-2.00", ""], ["-3.00", ""], ["-4.00", "USD"], ["-5.00", ""], ["-6.00 EUR", ""],
    ["-7.00", ""], ["£-8.00", "CHF"], ["$-9.00", ""]]);
  const file = readCsv(text, layoutFor(), { defaultCurrency: "EUR" });
  assert.deepEqual(codes(file), [
    ["USD", "proposed"], // nothing stated yet: the file's own code (3 USD, 2 CHF, 1 GBP, 1 EUR)
    ["GBP", "stated"], // the amount's sign
    ["USD", "proposed"], // a sign does not carry on
    ["USD", "stated"], // the cell
    ["USD", "stated"], // the cell above carries on
    ["EUR", "stated"], // the amount's code beats the cell above
    ["USD", "stated"], // the cell above still carries on
    ["CHF", "stated"], // the cell beats the amount's sign
    ["CHF", "stated"], // "$" states nothing: the cell above
  ]);
  // The same rows with a header that names GBP: the header fills what neither the row nor the column above says.
  const headed = readCsv(text.replace("Amount", "Amount (GBP)"), layoutFor("Amount (GBP)"), { defaultCurrency: "EUR" });
  assert.deepEqual(codes(headed).slice(0, 3), [["GBP", "stated"], ["GBP", "stated"], ["GBP", "stated"]]);
  assert.deepEqual(codes(headed)[3], ["USD", "stated"], "the cell beats the header");
  assert.equal(headed.transactions[2].currency, "GBP");
  // "Amount (£)" names GBP too; a header naming two codes names none.
  assert.deepEqual(codes(readCsv(text.replace("Amount", "Amount (£)"), layoutFor("Amount (£)"), {}))[0], ["GBP", "stated"]);
  const both = "Amount (EUR / £)";
  assert.throws(() => readCsv(text.replace("Amount", both), layoutFor(both), {}), { code: "unknown" });
});

test("the bank profile's currency is the weakest evidence: a header and a row's own code beat it", () => {
  const rows = [["-1.00", ""], ["-2.00", "GBP"], ["-3.00 CHF", ""]] as const;
  assert.deepEqual(codes(readBankText(csvCases.dkbPlain, [], {})), [["EUR", "stated"]]);
  assert.deepEqual(codes(readBankText(csvCases.dkbHeader, [], {})), [["USD", "stated"]]);
  assert.deepEqual(codes(readBankText(csvCases.dkb, [], {})), [["GBP", "stated"]]);
  // Without options the profile's currency plays no part: the layout's code, else EUR, as always.
  const plain = readCsv(csvOf("Amount", rows), layoutFor("Amount", { profile: "dkb", currency: "GBP" }));
  assert.deepEqual(plain.transactions.map((t) => t.currency), ["GBP", "GBP", "GBP"]);
});

test("open rows get the person's choice, else the file's own code, else the saved layout's, else the default", () => {
  const stated = csvOf("Amount", [["-1.00", ""], ["-2.00", "USD"], ["-3.00", "USD"], ["-4.00", "CHF"]]);
  const open = csvOf("Amount", [["-1.00", ""], ["-2.00", ""]]);
  const saved = layoutFor("Amount", { currency: "GBP" });
  const check = (text: string, layout: CsvLayout, options: object) => {
    const file = readCsv(text, layout, options);
    return [file.transactions[0].currency, file.currencyCheck!.proposedFrom, file.currencyCheck!.fileCurrency];
  };
  assert.deepEqual(check(stated, saved, { assumedCurrency: "JPY", defaultCurrency: "SEK" }), ["JPY", "choice", "USD"]);
  assert.deepEqual(check(stated, saved, { defaultCurrency: "SEK" }), ["USD", "file", "USD"]);
  assert.deepEqual(check(open, saved, { defaultCurrency: "SEK" }), ["GBP", "layout", null]);
  assert.deepEqual(check(open, layoutFor(), { defaultCurrency: "SEK" }), ["SEK", "default", null]);
  assert.deepEqual(check(open, layoutFor(), {}), ["EUR", "default", null]);
  // A tie gives no file code: the layout's, and the account has no code.
  const tie = readCsv(csvOf("Amount", [["-1.00", ""], ["-2.00", "USD"], ["-3.00", "CHF"]]), saved, {});
  assert.deepEqual([tie.transactions[0].currency, tie.currencyCheck!.fileCurrency, tie.account?.currency], ["GBP", null, undefined]);
  assert.deepEqual(tie.currencyCheck!.votes, { CHF: 1, USD: 1 });
  // Without options the saved layout's code is every open row's, as always.
  assert.deepEqual(readCsv(open, saved).transactions.map((t) => t.currency), ["GBP", "GBP"]);
});

test("currency options are checked: codes are read in capitals, anything else is refused", () => {
  const text = csvOf("Amount", [["-1.00", ""]]);
  assert.equal(readCsv(text, layoutFor(), { defaultCurrency: " gbp " }).transactions[0].currency, "GBP");
  assert.equal(readCsv(text, layoutFor(), { assumedCurrency: "chf" }).transactions[0].currency, "CHF");
  for (const options of [{ defaultCurrency: "pounds" }, { assumedCurrency: "" }, { defaultCurrency: 12 }]) {
    assert.throws(() => readCsv(text, layoutFor(), options as object), /not a currency code/);
    assert.throws(() => readBankText(text, [layoutFor()], options as object), /not a currency code/);
  }
});

test("CAMT: an entry states its own code, else its statement's when the statement settles one, never another's", async () => {
  const bytes = await currencyFile("two-statements.camt053.xml");
  const file = readBankFile(bytes, [], { defaultCurrency: "SEK" });
  assert.deepEqual(file.transactions.map((t) => [t.externalId, t.currency, t.currencyEvidence]), [
    ["QUARZ-0001", "EUR", "stated"], ["QUARZ-0002", "EUR", "stated"], ["QUARZ-0003", "EUR", "stated"],
    ["QUARZ-0004", "GBP", "stated"], ["QUARZ-0005", "GBP", "stated"],
    // Its account says GBP and both balances EUR: the statement settles nothing, the entry is open.
    ["QUARZ-0006", "EUR", "proposed"],
  ]);
  assert.deepEqual(file.currencyCheck, { votes: { EUR: 3, GBP: 2 }, fileCurrency: "EUR", proposed: "EUR", proposedFrom: "file", proposedRows: 1 });
  assert.equal(file.account?.currency, "EUR");
  // Break codes: the settled code, else the statement's final codes. The GBP statement's balances do not add up.
  assert.deepEqual(file.statementProblems!.map((p) => [p.reason, p.currencies]),
    [["mismatch", ["GBP"]], ["skippedBooked", ["EUR"]]]);
  const chosen = readBankFile(bytes, [], { assumedCurrency: "CHF" });
  assert.deepEqual(chosen.statementProblems!.map((p) => p.currencies), [["GBP"], ["CHF"]]);
  assert.deepEqual(json(readCamt(new TextDecoder().decode(bytes), { defaultCurrency: "SEK" })), json({ ...file, encoding: undefined }));
  // Without options every entry without its own code has the last statement's account code, as always.
  assert.deepEqual(readBankFile(bytes).transactions.map((t) => t.currency), ["EUR", "GBP", "EUR", "GBP", "GBP", "GBP"]);
});

test("CAMT: one balance's code is enough to settle a statement; a missing code settles nothing", () => {
  const camt = (account: string, balance: string) => `<Document><BkToCstmrStmt><Stmt>
    <Acct><Id><IBAN>DE02120300000000202051</IBAN></Id>${account}</Acct>${balance}
    <Ntry><Amt>5.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-03-02</Dt></BookgDt><AcctSvcrRef>QUARZ-1</AcctSvcrRef></Ntry>
  </Stmt></BkToCstmrStmt></Document>`;
  const balance = (code: string) => `<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="${code}">10.00</Amt>
    <CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-03-03</Dt></Dt></Bal>`;
  const first = (text: string) => codes(readCamt(text, { defaultCurrency: "SEK" }))[0];
  assert.deepEqual(first(camt("", balance("GBP"))), ["GBP", "stated"]);
  assert.deepEqual(first(camt("<Ccy>GBP</Ccy>", "")), ["GBP", "stated"]);
  assert.deepEqual(first(camt("<Ccy>GBP</Ccy>", balance("GBP"))), ["GBP", "stated"]);
  assert.deepEqual(first(camt("<Ccy>GBP</Ccy>", balance("EUR"))), ["SEK", "proposed"]);
  assert.deepEqual(first(camt("", "")), ["SEK", "proposed"]);
});

test("MT940: a booking has its own statement's opening code; disagreeing balances leave the statement's rows open", async () => {
  const bytes = await currencyFile("two-statements.mt940.sta");
  const file = readBankFile(bytes, [], { defaultCurrency: "SEK" });
  assert.deepEqual(codes(file), [["EUR", "stated"], ["EUR", "stated"], ["GBP", "stated"], ["EUR", "proposed"]]);
  assert.deepEqual(file.statementProblems!.map((p) => [p.reason, p.currencies]), [["mismatch", ["GBP"]], ["mismatch", ["EUR"]]]);
  assert.deepEqual(json(readMt940(new TextDecoder().decode(bytes), { defaultCurrency: "SEK" })), json({ ...file, encoding: undefined }));
  // The open row's code is the file's own (EUR), not the GBP carried over from the statement before.
  assert.equal(readBankFile(bytes).transactions[3].currency, "EUR");
  assert.equal(readBankFile(bytes, [], { assumedCurrency: "CHF" }).transactions[3].currency, "CHF");
});

function inBothOrders({ entries, saved }: ArchiveCase, options: NonNullable<Parameters<typeof readBankFile>[2]> = {}) {
  const files = zipOrders(entries).map((bytes) => readBankFile(bytes, saved, options));
  assert.equal(JSON.stringify(files[0]), JSON.stringify(files[1]));
  return files[0];
}

function refusesInBothOrders({ entries, saved }: ArchiveCase, expected: object) {
  const refusals = zipOrders(entries).map((bytes) => {
    let refusal: BankFileError | undefined;
    assert.throws(() => {
      try { readBankFile(bytes, saved, {}); }
      catch (error) {
        if (error instanceof BankFileError) refusal = error;
        throw error;
      }
    }, expected);
    assert.ok(refusal);
    return JSON.stringify([refusal.code, refusal.message, refusal.details]);
  });
  assert.equal(refusals[0], refusals[1]);
}

test("ZIP: a duplicate keeps its stated reading in either order, and the vote counts the rows that are left", () => {
  const file = inBothOrders(archiveOverlapCases.statedDuplicate, { defaultCurrency: "SEK" });
  assert.deepEqual(file.transactions.map((t) => [t.externalId, t.currency, t.currencyEvidence]),
    [["QZ-1", "GBP", "stated"], ["QZ-2", "GBP", "stated"], ["QZ-3", "GBP", "proposed"]]);
  assert.deepEqual(file.currencyCheck!.votes, { GBP: 2 });
  assert.equal(file.account?.currency, "GBP");
});

test("ZIP: stated duplicate codes that differ are refused and undeclared members can vote differently", () => {
  refusesInBothOrders(archiveOverlapCases.conflictingDuplicate, {
    code: "unknown", message: /different payments with the same id/,
    details: { reason: "duplicateBooking", member: "b.xml", booking: "QZ-2" },
  });
  assert.deepEqual(inBothOrders(archiveOverlapCases.differentVotes).currencyCheck?.votes, { EUR: 1, GBP: 1 });
  assert.equal(inBothOrders(archiveOverlapCases.missingVote).transactions.length, 2);
});

test("readings of an unknown CSV carry the evidence of all their payments with options, and are the same readings", async () => {
  const bytes = await currencyFile("usd-column.csv");
  const plain = readingsOfUnknownFile(bytes);
  const read = readingsOfUnknownFile(bytes, [], { defaultCurrency: "SEK" });
  assert.ok(plain.length > 0);
  assert.deepEqual(read.map((r) => [r.layout, r.reason]), plain.map((r) => [r.layout, r.reason]));
  assert.deepEqual(read[0].currencyCheck, { votes: { EUR: 2, USD: 3 }, fileCurrency: "USD", proposed: "USD", proposedFrom: "file", proposedRows: 1 });
  assert.deepEqual(codes({ transactions: read[0].preview } as BankFile).slice(0, 3),
    [["USD", "proposed"], ["USD", "stated"], ["USD", "stated"]]);
  // The file read with that reading's layout and the same options gives the same check.
  assert.deepEqual(readBankFile(bytes, [read[0].layout], { defaultCurrency: "SEK" }).currencyCheck, read[0].currencyCheck);
  // A file that still needs its layout confirmed has no summary.
  const unknown = readBankFile(bytes, [], { defaultCurrency: "SEK" });
  assert.ok(unknown.needsLayout);
  assert.equal(unknown.currencyCheck, undefined);
});

test("PayPal: the file's code leaves out converted purchases and their conversion rows in the purchase's currency", async () => {
  const check = async (name: string) => readBankFile(await currencyFile(name), [], {});
  const summary = (file: BankFile) => [file.currencyCheck!.votes, file.currencyCheck!.fileCurrency, file.account?.currency];
  assert.deepEqual(summary(await check("paypal-usd-from-gbp.csv")), [{ GBP: 1 }, "GBP", "GBP"]);
  assert.deepEqual(summary(await check("paypal-eur-only.csv")), [{ EUR: 3 }, "EUR", "EUR"]);
  assert.deepEqual(summary(await check("paypal-gbp-three-votes.csv")), [{ GBP: 3 }, "GBP", "GBP"]);
  assert.deepEqual(summary(await check("paypal-tie.csv")), [{ EUR: 1, GBP: 1 }, null, undefined]);
  // A USD purchase with only its USD conversion row: neither votes; the open row gets the default.
  const usd = await check("paypal-usd-only.csv");
  assert.deepEqual(summary(usd), [{}, null, "EUR"]);
  assert.deepEqual(codes(usd), [["USD", "stated"], ["USD", "stated"], ["EUR", "proposed"]]);
  // Without options the account's code is the last row's, as always.
  assert.equal(readBankFile(await currencyFile("paypal-tie.csv")).account?.currency, "GBP");
});

test("a ZIP passes the options on to its member", async () => {
  const text = await readFile(new URL("fixtures/banks/dkb.csv", import.meta.url), "utf8");
  const file = readBankFile(zipOf({ "dkb.csv": text }), [], { assumedCurrency: "GBP" });
  assert.ok(file.transactions.length > 0);
  assert.ok(file.transactions.every((t) => t.currencyEvidence === "stated" && t.currency === "EUR"));
  assert.equal(file.currencyCheck!.proposedFrom, "choice");
});

test("a saved layout takes currency evidence from the current amount header", () => {
  for (const header of ["Amount", "Amount ($)"]) {
    assert.deepEqual(codes(readCsv(csvOf(header, [["12.50", ""]]), layoutFor("Amount (£)"), { assumedCurrency: "USD" })),
      [["USD", "proposed"]]);
  }
  assert.deepEqual(codes(readCsv(csvOf("Amount (£)", [["12.50", ""]]), layoutFor(), {})), [["GBP", "stated"]]);
});

test("split debit and credit rows take the code from their own amount column", () => {
  const csv = "Date,Description,Debit (EUR),Credit (GBP)\n2026-03-02,Quarzmarkt,10.00,\n2026-03-03,Quarzmarkt,,12.50";
  const layout = layoutFor("Amount", {
    header: ["Date", "Description", "Debit (EUR)", "Credit (GBP)"], columns: { date: 0, text: [1], debit: 2, credit: 3 },
  });
  assert.deepEqual(codes(readCsv(csv, layout, {})), [["EUR", "stated"], ["GBP", "stated"]]);
  assert.deepEqual(codes(readCsv(csv, layout)), [["EUR", undefined], ["EUR", undefined]]);
});

test("POS, ATM and N/A do not state a currency or take a carried code", () => {
  const csv = csvOf("Amount (GBP)", [["12", "USD"], ["13", "POS"], ["14", "ATM"], ["15", "N/A"], ["16", ""]]);
  assert.deepEqual(codes(readCsv(csv, layoutFor("Amount (GBP)"), {})),
    [["USD", "stated"], ["GBP", "stated"], ["GBP", "stated"], ["GBP", "stated"], ["USD", "stated"]]);
});

test("the options layout guess ignores non-currency codes even under a currency header", () => {
  for (const name of ["Channel", "Currency"]) {
    const bytes = bytesOf(csvOf("Amount", [["12.50 GBP", "POS"], ["13.50 GBP", "ATM"]]).replace(",Currency", `,${name}`));
    const [plain] = readingsOfUnknownFile(bytes);
    const [read] = readingsOfUnknownFile(bytes, [], {});
    assert.equal(plain.layout.columns.currency, 3);
    assert.equal(read.layout.columns.currency, undefined);
    assert.ok(read.preview.every((t) => t.currency === "GBP" && t.currencyEvidence === "stated"));
  }
});

test("ISO codes in amount headers and either end of amount cells are evidence with options", () => {
  const csv = csvOf("Amount (BHD)", [["10.00", ""], ["12.50 NZD", ""], ["INR 100", ""], ["¥1250", ""], ["-£12.50", ""]]);
  const layout = layoutFor("Amount (BHD)");
  const file = readCsv(csv, layout, {});
  assert.deepEqual(file.transactions.map((t) => [t.amount, t.currency, t.currencyEvidence]),
    [["10.00", "BHD", "stated"], ["12.50", "NZD", "stated"], ["100.00", "INR", "stated"], ["-12.50", "GBP", "stated"]]);
  assert.equal(file.skipped, 1);
  const plain = readCsv(csvOf("Amount (BHD)", [["10.00", ""], ["20.00", ""], ["12.50 NZD", ""], ["INR 100", ""]]), layout);
  assert.deepEqual(codes(plain), [["EUR", undefined], ["EUR", undefined]]);
  assert.equal(plain.skipped, 2);
  const bytes = bytesOf(csvOf("Amount", [["12.50 NZD", ""], ["INR 100.00", ""]]));
  assert.equal(readingsOfUnknownFile(bytes).length, 0);
  const [reading] = readingsOfUnknownFile(bytes, [], {});
  assert.equal(reading.preview.length, 2);
  assert.equal(readBankFile(bytes, [reading.layout], {}).transactions.length, 2);
});

test("an ING running balance is available only in the booking's currency", () => {
  const text = [
    "Buchung;Valuta;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung",
    "02.03.2026;02.03.2026;Quarzmarkt;Lastschrift;Einkauf;900,00;EUR;-10,00;GBP",
    "03.03.2026;03.03.2026;Quarzmarkt;Lastschrift;Einkauf;100,00;GBP;-10,00;GBP",
  ].join("\n");
  assert.deepEqual(readBankText(text).transactions.map((t) => t.balance), ["900.00", "100.00"]);
  assert.deepEqual(readBankText(text, [], {}).transactions.map((t) => t.balance), [null, "100.00"]);
});

test("ZIP compares declared CAMT account currencies before entry votes", () => {
  refusesInBothOrders(archiveOverlapCases.differentDeclarations, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "b.xml", column: "Acct/Ccy" },
  });
  const joined = inBothOrders(archiveOverlapCases.sameDeclaration);
  assert.deepEqual(joined.currencyCheck?.votes, { CHF: 1, USD: 1 });
  const undeclared = inBothOrders(archiveOverlapCases.missingDeclaration);
  assert.deepEqual(undeclared.currencyCheck?.votes, { GBP: 1, USD: 1 });
});

test("a stated PayPal conversion votes when its purchase is absent or has no code", () => {
  const leg = ["03/02/2026", "General Currency Conversion", "", "GBP", "-90.00", "QZ2", "QZ1"] as const;
  const purchase = ["03/02/2026", "Express Checkout Payment", "Quarzmarkt", "", "-120.00", "QZ1", ""] as const;
  const files = [[leg], [purchase, leg]].map((rows) => readBankText(paypalCsv(rows), [], {}));
  assert.deepEqual(files.map((file) => file.currencyCheck?.votes), [{ GBP: 1 }, { GBP: 1 }]);
  assert.ok(files.every((file) => file.transactions.every((t) => t.currency === "GBP")));
});

test("CAMT certifies a GBP statement before an EUR statement with options", () => {
  const bal = (type: string, code: string, amount: string) => `<Bal><Tp><CdOrPrtry><Cd>${type}</Cd></CdOrPrtry></Tp>
    <Amt Ccy="${code}">${amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>`;
  const stmt = (ref: string, code: string) => camtMember([[ref, "12.00", code]])
    .replace("</Acct>", `</Acct>${bal("OPBD", code, "100.00")}${bal("CLBD", code, "88.00")}`)
    .match(/<Stmt>.*<\/Stmt>/s)![0];
  const xml = `<Document><BkToCstmrStmt>${stmt("QZ-1", "GBP")}${stmt("QZ-2", "EUR")}</BkToCstmrStmt></Document>`;
  assert.equal(readCamt(xml).transactions[0].balanceChecked, undefined);
  const file = readCamt(xml, {});
  assert.deepEqual(file.transactions.map((t) => [t.balance, t.balanceChecked]), [["88.00", true], ["88.00", true]]);
  assert.equal(file.statementProblems, undefined);
});

test("MT940 certifies a GBP statement before an EUR statement with options", () => {
  const text = mtPage(1, "GBP", "GBP") + mtPage(2, "EUR", "EUR");
  assert.equal(readMt940(text).transactions[0].balanceChecked, undefined);
  assert.deepEqual(readMt940(text, {}).transactions.map((t) => [t.balance, t.balanceChecked]), [["90.00", true], ["90.00", true]]);
});

test("CAMT checks all three EUR balances when a booking uses its statement code", async () => {
  const bytes = await currencyFile("two-statements.camt053.xml");
  const file = readBankFile(bytes, [], {});
  assert.deepEqual(file.transactions.slice(0, 3).map((t) => [t.balance, t.balanceChecked]),
    [["1100.00", true], ["1060.00", true], ["1040.00", true]]);
  assert.ok(!file.statementProblems?.some((p) => p.reason === "skippedBooked" && p.firstDay === "2026-03-01"));
});

test("MT940 reports a break when the opening and closing currencies differ", () => {
  const text = mtPage(1, "EUR", "GBP");
  assert.equal(readMt940(text).statementProblems, undefined);
  assert.deepEqual(readMt940(text, { assumedCurrency: "CHF" }).statementProblems,
    [{ reason: "mismatch", firstDay: "2026-03-01", lastDay: "2026-03-02", currencies: ["CHF"] }]);
});

test("MT940 looks up problem bookings without scanning the full booking index per statement", () => {
  const count = 32;
  const text = Array.from({ length: count }, (_, i) => mtPage(i, i % 2 ? "GBP" : "EUR", i % 2 ? "GBP" : "EUR", "80,00")).join("");
  const flatMap = Array.prototype.flatMap;
  let visits = 0;
  const file = (() => {
    Object.defineProperty(Array.prototype, "flatMap", {
      value(this: unknown[], callback: (...args: unknown[]) => unknown, thisArg: unknown) {
        if (this.length !== count || !this.every((value) => typeof value === "number")) {
          return flatMap.call(this, callback, thisArg);
        }
        return flatMap.call(this, (...args) => { visits++; return callback.apply(thisArg, args); });
      },
    });
    try {
      return readMt940(text, {});
    } finally {
      Array.prototype.flatMap = flatMap;
    }
  })();
  assert.deepEqual(file.statementProblems?.map((p) => p.currencies),
    Array.from({ length: count }, (_, i) => [i % 2 ? "GBP" : "EUR"]));
  assert.ok(visits <= count, `${visits} visits to the booking index for ${count} bookings`);
});

test("a known cooperative bank reads a prefixed amount code with options", () => {
  const csv = [
    "IBAN Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;Verwendungszweck;Betrag;Währung",
    ";02.03.2026;02.03.2026;Quarzmarkt;Einkauf;INR -100,00;",
    ";03.03.2026;03.03.2026;Tavrix Hofladen;Einkauf;-20,00;EUR",
  ].join("\n");
  const plain = readBankText(csv);
  assert.equal(plain.transactions.length, 1);
  const read = readBankText(csv, [], {});
  assert.equal(read.bank?.id, "volksbank");
  assert.deepEqual(read.transactions.map((t) => [t.amount, t.currency]), [["-100.00", "INR"], ["-20.00", "EUR"]]);
  assert.equal(read.transactions[1].externalId, plain.transactions[0].externalId);
});

const guessed = (text: string, options: NonNullable<Parameters<typeof readBankText>[2]> = {}) => {
  const file = readBankText(text, [], options);
  return file.needsLayout?.layout ? readBankText(text, [file.needsLayout.layout], options) : file;
};

for (const name of ["savedPreamble", "bomPreamble"] as const) {
  test(`saved header keeps its checked row coordinates with ${name}`, () => {
    const text = csvCases[name], layout = savedCsvCases[name];
    const direct = readCsv(text, layout, {});
    assert.deepEqual(codes(direct), [["GBP", "stated"]]);
    assert.deepEqual(readBankText(text, [layout], {}), direct);
    assert.equal(direct.skipped, 0);
    assert.equal((direct.transactions[0].raw as Record<string, string>).Description, "Quarzmarkt");
  });
}

test("a date and amount header wins over an account currency preamble", () => {
  const text = csvCases.guessedPreamble;
  assert.equal(guessCsvLayout(text, {}).headerRow, 1);
  assert.deepEqual(codes(guessed(text)), [["GBP", "stated"], ["GBP", "stated"]]);
});

test("PayPal reads a table after a leading blank line", async () => {
  const text = new TextDecoder().decode(await currencyFile("paypal-tie.csv"));
  const file = readBankText("\n" + text, [], {});
  assert.deepEqual(file, readBankText(text, [], {}));
  assert.deepEqual(file.currencyCheck?.votes, { EUR: 1, GBP: 1 });
  assert.equal(file.currencyCheck?.fileCurrency, null);
});

test("checked CSVs refuse damaged files and a second payment table", () => {
  for (const name of ["damaged", "twoTables"] as const) {
    assert.throws(() => readBankText(csvCases[name], [savedCsvCases[name]], {}), { code: "unknown" });
  }
  assert.throws(() => readBankText(csvCases.empty, [], {}), { code: "empty" });
});

test("a valid currency cell keeps the binding through an invalid cell", () => {
  const file = guessed(csvCases.invalidCell, { assumedCurrency: "CHF" });
  assert.deepEqual(codes(file), [["GBP", "stated"], ["CHF", "proposed"]]);
  assert.deepEqual(file.currencyCheck?.votes, { GBP: 1 });
  assert.equal(file.currencyCheck?.proposedRows, 1);
});

for (const [name, expected] of [["symbolCell", ["GBP", "EUR"]], ["symbols", ["EUR", "GBP"]]] as const) {
  test(`currency cells read ${expected.join(" and ")} in one column`, () => {
    assert.deepEqual(codes(guessed(csvCases[name])), expected.map((code) => [code, "stated"]));
  });
}

test("invalid cells do not inherit or replace a retained row's carried code", () => {
  assert.deepEqual(codes(guessed(csvCases.carry, { assumedCurrency: "CHF" })),
    [["USD", "stated"], ["CHF", "proposed"], ["USD", "stated"]]);
});

test("channel values do not label a payment", () => {
  assert.deepEqual(codes(guessed(csvCases.channel)), [["GBP", "stated"], ["GBP", "stated"]]);
});

test("original currency does not label the booked amount", () => {
  assert.deepEqual(codes(guessed(csvCases.original)), [["EUR", "stated"]]);
});

test("a complete monetary qualifier states ALL", () => {
  assert.deepEqual(codes(guessed(csvCases.words, { assumedCurrency: "CHF" })), [["CHF", "proposed"]]);
  assert.deepEqual(codes(guessed(csvCases.all, { assumedCurrency: "CHF" })), [["ALL", "stated"]]);
});

for (const [name, label] of [["bgnCell", "a currency cell"], ["bgnHeader", "an amount header"], ["bgnInline", "an amount cell"]] as const) {
  test(`BGN is readable in ${label}`, () => {
    assert.deepEqual(codes(guessed(csvCases[name], { assumedCurrency: "CHF" })), [["BGN", "stated"]]);
    assert.equal(Object.hasOwn(HOME_CURRENCIES, "BGN"), false);
  });
}

for (const [code, options] of [["POS", { assumedCurrency: "POS" }], ["ATM", { defaultCurrency: "ATM" }]] as const) {
  test(`bank readers reject ${code} as a caller currency`, () => {
    const text = csvCases.invalidCell;
    assert.throws(() => readBankText(text, [], options), /not a currency code/);
    assert.throws(() => readBankFile(bytesOf(text), [], options), /not a currency code/);
    assert.throws(() => guessCsvLayout(text, options), /not a currency code/);
  });
}

test("source and target amounts each bind their own currency", () => {
  const readings = readingsOfUnknownFile(bytesOf(csvCases.wise), [], {});
  const pairs = readings.map(({ layout, preview }) => [layout.columns.amount, layout.columns.currency, preview[0].currency]);
  assert.ok(pairs.some((pair) => JSON.stringify(pair) === JSON.stringify([2, 3, "GBP"])));
  assert.ok(pairs.some((pair) => JSON.stringify(pair) === JSON.stringify([4, 5, "EUR"])));
  assert.ok(pairs.every(([amount, currency]) => amount === 2 ? currency === 3 : amount === 4 && currency === 5));
});

test("a blank booked column cannot lend its currency to a local amount", () => {
  const file = guessed(csvCases.monzo);
  assert.deepEqual(codes(file), [["EUR", "stated"]]);
  assert.equal(file.transactions[0].amount, "12.00");
});

for (const [name, label] of [["choices", "with different codes"], ["sameChoices", "with identical codes"], ["dkbChoices", "in a recognised profile"]] as const) {
  test(`currency bindings survive preview deduplication ${label}`, () => {
    const bytes = bytesOf(csvCases[name]);
    const file = readBankFile(bytes, [], {});
    assert.ok(file.needsLayout, name);
    const candidates = readingsOfUnknownFile(bytes, [], {});
    const bindings = new Set(candidates.map((reading) => reading.layout.columns.currency));
    assert.deepEqual([...bindings], name === "dkbChoices" ? [8, 9] : [3, 4], name);
    for (const { layout, preview } of candidates) {
      assert.deepEqual(codes(readBankFile(bytes, [layout], {})), codes({ format: "csv", transactions: preview }));
    }
  });
}

test("a profile name alone cannot state a currency", () => {
  const header = "Date,Description,Amount for all items";
  assert.deepEqual(codes(readCsv(csvCases.words, { ...csvLayout(header), profile: "dkb" }, { assumedCurrency: "CHF" })),
    [["CHF", "proposed"]]);
});

test("PayPal currency cells decode signs and leave blank cells open", () => {
  const text = paypalCsv([
    ["03/02/2026", "Express Checkout Payment", "Quarzmarkt", "£", "-10.00", "QZ1", ""],
    ["03/03/2026", "Express Checkout Payment", "Quarzmarkt", "", "-12.00", "QZ2", ""],
  ]);
  assert.deepEqual(codes(readBankText(text, [], { assumedCurrency: "CHF" })), [["GBP", "stated"], ["CHF", "proposed"]]);
});

test("mixed amount headers accept inline units on every payment", () => {
  assert.deepEqual(codes(guessed(csvCases.mixedInline)), [["GBP", "stated"], ["GBP", "stated"]]);
  assert.deepEqual(codes(guessed(csvCases.equivalent)), [["GBP", "stated"]]);
});

test("only the chosen debit or credit column supplies mixed header evidence", () => {
  assert.deepEqual(codes(readCsv(csvCases.splitUnused, savedCsvCases.splitUnused, {})), [["EUR", "stated"], ["EUR", "stated"]]);
  assert.deepEqual(codes(readCsv(csvCases.splitUsed, savedCsvCases.splitUsed, {})), [["EUR", "stated"], ["GBP", "stated"]]);
});

for (const [name, column, row] of [
  ["mixedBlank", "Amount (GBP/NZD)", 2], ["mixedSymbol", "Amount (EUR/£)", 1], ["mixedUsd", "Amount (EUR/USD)", 1],
] as const) {
  test(`${column} refuses a retained row without its own code`, () => {
    assert.throws(() => readCsv(csvCases[name], savedCsvCases[name], { assumedCurrency: "CHF" }),
      { code: "unknown", details: { reason: "mixedHeader", column, row } });
  });
}

test("conflicting inline units require a valid payment currency cell", () => {
  assert.throws(() => readCsv(csvCases.conflicting, savedCsvCases.conflicting, {}),
    { code: "unknown", details: { reason: "conflictingUnit", column: "Amount (EUR)", row: 1 } });
  assert.deepEqual(codes(readCsv(csvCases.resolved, savedCsvCases.resolved, {})), [["CHF", "stated"]]);
});

for (const [name, code] of [["vrCode", "GBP"], ["vrHeader", "GBP"], ["vrInline", "INR"]] as const) {
  test(`VR Bank reads the booked amount and currency with ${name}`, () => {
    const file = readBankFile(bytesOf(csvCases[name]), [], { assumedCurrency: "CHF" });
    assert.equal(file.bank?.id, "volksbank");
    assert.deepEqual(codes(file), [[code, "stated"]]);
    assert.equal(file.transactions[0].amount, "-100.00");
  });
}

test("whole-number JPY payments are offered without a saved layout", async () => {
  const text = new TextDecoder().decode(await currencyFile("jpy.csv"));
  const file = guessed(text);
  assert.deepEqual(codes(file), Array.from({ length: 3 }, () => ["JPY", "stated"]));
});

test("a foreign fee is refused with its source column and row", () => {
  assert.throws(() => readBankText(csvCases.feeForeign, [], {}),
    { code: "unknown", details: { reason: "componentCurrency", column: "Fee", row: 1, component: "fee" } });
});

test("a same-currency fee is included once and preserves the booking id", () => {
  const file = readBankText(csvCases.feeMatching, [], {});
  assert.equal(file.transactions[0].amount, "-102.00");
  assert.equal(file.transactions[0].externalId, readBankText(csvCases.feeId).transactions[0].externalId);
});

test("a fee on a proposed payment follows the final payment currency", () => {
  assert.equal(readBankText(csvCases.feeProposed, [], { assumedCurrency: "EUR" }).transactions[0].amount, "-102.00");
  assert.throws(() => readBankText(csvCases.feeProposed, [], { assumedCurrency: "GBP" }),
    { code: "unknown", details: { reason: "componentCurrency", column: "Fee", row: 1, component: "fee" } });
});

test("add-on currency details use the source row after a preamble", () => {
  const file = readCsv(csvCases.addAmount, savedCsvCases.addAmount, {});
  assert.equal(file.transactions[0].amount, "-102.00");
  assert.throws(() => readCsv(csvCases.addAmountForeign, savedCsvCases.addAmountForeign, {}),
    { code: "unknown", details: { reason: "componentCurrency", column: "Tax (GBP)", row: 2, component: "addAmount" } });
});

test("ING balance currency cells decode signs on their own", () => {
  assert.equal(guessed(csvCases.ingEuroSymbol).transactions[0].balance, null);
  assert.equal(guessed(csvCases.ingPoundSymbol).transactions[0].balance, "900.00");
});

for (const [name, label] of [
  ["balanceHeader", "its header"], ["balanceInline", "its inline unit"], ["balanceConflict", "conflicting units"],
] as const) {
  test(`a balance is omitted based on ${label}`, () => {
    const file = guessed(csvCases[name]);
    assert.deepEqual(codes(file), [["GBP", "stated"]]);
    assert.equal(file.transactions[0].balance, null);
  });
}

test("ING independently binds the currencies following the amount and balance", () => {
  const onlyBalance = guessed(csvCases.ingOnlyBalance, { assumedCurrency: "CHF" });
  assert.deepEqual(codes(onlyBalance), [["CHF", "proposed"]]);
  assert.equal(onlyBalance.transactions[0].balance, null);
  const reversed = guessed(csvCases.ingReversed);
  assert.deepEqual(codes(reversed), [["GBP", "stated"]]);
  assert.equal(reversed.transactions[0].balance, null);
});

test("the payment and balance labels bind separate currencies", () => {
  const file = guessed(csvCases.balanceLabels);
  assert.deepEqual(codes(file), [["GBP", "stated"]]);
  assert.equal(file.transactions[0].balance, null);
});

test("a proposed payment keeps a balance only in its final currency", () => {
  for (const [assumedCurrency, balance] of [["EUR", "900.00"], ["GBP", null]] as const) {
    const file = guessed(csvCases.balanceProposed, { assumedCurrency });
    assert.deepEqual(file.currencyCheck?.votes, {});
    assert.equal(file.transactions[0].balance, balance);
  }
});

test("only a same-currency balance can rule out the reverse sign", () => {
  const offered = (name: keyof typeof csvCases) =>
    readingsOfUnknownFile(bytesOf(csvCases[name]), [], {}).some(({ layout }) => layout.invertSign);
  assert.deepEqual([offered("balanceForeignFit"), offered("balanceForeignMiss")], [true, true]);
  assert.deepEqual([offered("balanceMatchingFit"), offered("balanceMatchingMiss")], [false, true]);
});

const statementInputs = async () => statementCases(await readFile(new URL("two-statements.camt053.xml", currencyFolder), "utf8"));
const allChecked = (file: BankFile) => assert.deepEqual(file.transactions.map((t) => [t.balance, t.balanceChecked]),
  [["1100.00", true], ["1060.00", true], ["1040.00", true]]);
const noCertification = (file: BankFile) => assert.ok(file.transactions.every((t) => t.balanceChecked === undefined));

test("CAMT certifies the EUR bookings and dashboard balance alongside a USD available balance", async () => {
  const file = readBankText((await statementInputs()).available, [], {});
  allChecked(file);
  assert.equal(file.statementProblems, undefined);
  const source = buildDashboardSource({
    today: "2026-03-06", categories: [], homeCurrency: "EUR",
    transactions: file.transactions.map((t) => ({
      id: t.externalId, externalId: t.externalId, accountId: "quarz", date: t.bookingDate, description: t.description,
      currency: t.currency, amount: Number(t.amount), balance: Number(t.balance), category: null,
    })),
  });
  assert.equal(source.balanceByDay?.["2026-03-06"], 1040);
});

test("CAMT reports the wrong booked total alongside a USD available balance", async () => {
  const file = readBankText((await statementInputs()).mismatch, [], {});
  assert.deepEqual(file.statementProblems, [{ reason: "mismatch", firstDay: "2026-03-01", lastDay: "2026-03-06", currencies: ["EUR"] }]);
  noCertification(file);
});

test("CAMT inherits EUR for a missing code alongside a USD available balance", async () => {
  const file = readBankText((await statementInputs()).inherited, [], { assumedCurrency: "CHF" });
  assert.deepEqual(codes(file), Array.from({ length: 3 }, () => ["EUR", "stated"]));
  assert.equal(file.statementProblems, undefined);
  allChecked(file);
});

test("CAMT reports a mismatch between EUR opening and GBP closing booked balances", async () => {
  const file = readBankText((await statementInputs()).foreignClosing, [], {});
  assert.deepEqual(file.statementProblems, [{ reason: "mismatch", firstDay: "2026-03-01", lastDay: "2026-03-06", currencies: ["EUR"] }]);
  noCertification(file);
});

test("CAMT leaves bookings uncertified when the only closing is intermediate", async () => {
  const file = readBankText((await statementInputs()).intermediate, [], {});
  noCertification(file);
  assert.equal(file.statementProblems, undefined);
});

test("CAMT ignores an empty GBP statement when checking the preceding EUR entries", async () => {
  const { noCurrency, emptyGbp, missing } = await statementInputs();
  const read = (xml: string) => readBankText(xml, [], {});
  assert.equal(read(noCurrency).statementProblems, undefined);
  assert.deepEqual(read(noCurrency), read(emptyGbp));
  assert.equal(read(missing).statementProblems, undefined);
  noCertification(read(missing));
});

test("CAMT keeps an invalid entry code proposed and reports an unchecked statement", async () => {
  const file = readBankText((await statementInputs()).invalid, [], { assumedCurrency: "CHF" });
  assert.deepEqual(codes(file), [["EUR", "stated"], ["CHF", "proposed"], ["EUR", "stated"]]);
  assert.deepEqual(file.statementProblems, [{ reason: "skippedBooked", firstDay: "2026-03-01", lastDay: "2026-03-06", currencies: ["EUR"] }]);
  noCertification(file);
});

test("MT940 keeps a closing-only booking proposed regardless of the preceding statement", async () => {
  const { closingOnly, afterGbp, afterEur } = await statementInputs();
  const files = [closingOnly, afterGbp, afterEur].map((text) => readBankText(text, [], { assumedCurrency: "CHF" }));
  for (const file of files) {
    const row = file.transactions.at(-1)!;
    assert.deepEqual([row.currency, row.currencyEvidence, row.balanceChecked], ["CHF", "proposed", undefined]);
    assert.equal(file.statementProblems, undefined);
    assert.deepEqual(row, files[0].transactions[0]);
  }
});

test("MT940 keeps only the booking with a contradictory funds code proposed", async () => {
  const { funds, matchingFunds } = await statementInputs();
  for (const text of [funds, matchingFunds]) {
    const file = readBankText(text, [], { assumedCurrency: "CHF" });
    assert.deepEqual(codes(file), [["EUR", "stated"], ["CHF", "proposed"]]);
    assert.deepEqual(file.statementProblems, [
      { reason: "skippedBooked", firstDay: "2026-03-01", lastDay: "2026-03-02", currencies: ["CHF", "EUR"] },
    ]);
    noCertification(file);
  }
});

const archiveInputs = async () => archiveCases(await readFile(new URL("two-statements.camt053.xml", currencyFolder), "utf8"));

test("ZIP takes the first account name and same-day order from entry name bytes", async () => {
  const file = inBothOrders((await archiveInputs()).named);
  assert.equal(file.account?.name, "Quarzbank ••2051");
  assert.deepEqual(file.transactions.map((t) => t.externalId), ["B-1", "A-1", "Z-1"]);
});

test("ZIP takes the first account name and same-day order from member bytes when names repeat", async () => {
  const file = inBothOrders((await archiveInputs()).repeated);
  assert.equal(file.account?.name, "Quarzbank ••2051");
  assert.deepEqual(file.transactions.map((t) => t.externalId), ["B-1", "A-1", "Z-1"]);
});

test("ZIP drops a duplicate ING balance with conflicting units", async () => {
  const file = inBothOrders((await archiveInputs()).ingUnits);
  assert.deepEqual(file.transactions.map((t) => t.balance), [null]);
});

test("ZIP keeps checked CAMT balances when another member has no balances", async () => {
  allChecked(inBothOrders((await archiveInputs()).checked));
});

test("ZIP uses the saved suggestion of its files' columns before the caller's default", async () => {
  const file = inBothOrders((await archiveInputs()).suggestion, { defaultCurrency: "CHF" });
  assert.deepEqual(codes(file), [["GBP", "proposed"], ["GBP", "proposed"]]);
  assert.equal(file.currencyCheck?.proposedFrom, "layout");
});

test("ZIP uses a choice over a saved suggestion", async () => {
  const file = inBothOrders((await archiveInputs()).suggestion, { defaultCurrency: "CHF", assumedCurrency: "NZD" });
  assert.deepEqual(codes(file), [["NZD", "proposed"], ["NZD", "proposed"]]);
  assert.equal(file.currencyCheck?.proposedFrom, "choice");
});

test("ZIP uses a surviving vote over a saved suggestion", async () => {
  const file = inBothOrders((await archiveInputs()).suggestionVote, { defaultCurrency: "CHF" });
  assert.deepEqual(codes(file), [["USD", "proposed"], ["USD", "stated"]]);
  assert.equal(file.currencyCheck?.proposedFrom, "file");
});

test("ZIP identifies the declared MT940 currency that differs", async () => {
  refusesInBothOrders((await archiveInputs()).mtCodes, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "b.sta", column: ":60F:" },
  });
});

test("ZIP identifies the declared CAMT or CSV identity that differs", async () => {
  const { accountIds, csvIds, missingId, noIdentities } = await archiveInputs();
  refusesInBothOrders(accountIds, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "b.xml", column: "Acct/Id" },
  });
  refusesInBothOrders(csvIds, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "b.csv", column: "Account IBAN", row: 1 },
  });
  assert.equal(inBothOrders(missingId).transactions.length, 2);
  refusesInBothOrders(noIdentities, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "a.xml", booking: "QZ-1" },
  });
});

test("ZIP identifies duplicates that disagree on amounts, payment fields or numeric balances", async () => {
  const { duplicateAmount, duplicateParty, duplicateFee, ingOtherBalance } = await archiveInputs();
  const conflicts: ArchiveCase[] = [duplicateAmount, duplicateParty, duplicateFee, ingOtherBalance];
  for (const input of conflicts) {
    const [first, second] = input.entries;
    const booking = readBankText(first[1], input.saved, {}).transactions[0].externalId;
    refusesInBothOrders(input, {
      code: "unknown", message: /different payments with the same id/,
      details: { reason: "duplicateBooking", member: second[0], booking },
    });
  }
});

function checkPreview(bytes: Uint8Array, candidate: { layout: CsvLayout; preview: BankFile["transactions"]; currencyCheck?: BankFile["currencyCheck"] },
  options: NonNullable<Parameters<typeof readBankFile>[2]>, label: string) {
  const full = readBankFile(bytes, [candidate.layout], options);
  assert.ok(full.currencyCheck, label);
  assert.deepEqual(candidate.preview, full.transactions.slice(0, 5), label);
  assert.deepEqual(candidate.currencyCheck, full.currencyCheck, label);
  return full;
}

test("inline NZD and INR appear in the guess and the offered previews", () => {
  const text = readingCases.inline;
  const bytes = bytesOf(text);
  const guess = guessCsvLayout(text, {});
  const unknown = readBankFile(bytes, [], {});
  assert.deepEqual(guess.preview.map((t) => [t.currency, t.currencyEvidence]), [["NZD", "stated"], ["INR", "stated"]]);
  assert.deepEqual(unknown.needsLayout, guess);
  for (const reading of readingsOfUnknownFile(bytes, [], {})) checkPreview(bytes, reading, {}, "inline units");
  checkPreview(bytes, { ...guess, layout: guess.layout! }, {}, "guess");
});

test("the sixth payment's vote settles all five preview rows unless the caller chooses CHF", () => {
  const text = readingCases.sixthVote;
  for (const [options, code, proposedFrom] of [[{}, "GBP", "file"], [{ assumedCurrency: "CHF" }, "CHF", "choice"]] as const) {
    const guess = guessCsvLayout(text, options);
    assert.deepEqual(guess.preview.map((t) => [t.currency, t.currencyEvidence]), Array.from({ length: 5 }, () => [code, "proposed"]));
    assert.deepEqual(guess.currencyCheck, { votes: { GBP: 1 }, fileCurrency: "GBP", proposed: code, proposedFrom, proposedRows: 5 });
    const first = readingsOfUnknownFile(bytesOf(text), [], options)[0];
    assert.deepEqual(first.preview, guess.preview);
    assert.deepEqual(first.currencyCheck, guess.currencyCheck);
  }
});

test("both ING date readings drop the balance in a different currency", () => {
  const text = readingCases.ingDates;
  const bytes = bytesOf(text);
  const guess = readBankFile(bytes, [], {}).needsLayout!;
  assert.equal(guess.preview[0].balance, null);
  const readings = readingsOfUnknownFile(bytes, [], {});
  assert.deepEqual(readings.map((r) => r.reason), [null, "dateFormat"]);
  for (const reading of [{ ...guess, layout: guess.layout! }, ...readings]) {
    const full = checkPreview(bytes, reading, {}, "ING dates");
    assert.equal(full.transactions[0].balance, null);
  }
});

test("the ZIP guess and all alternatives use the confirmed import's booking order", () => {
  const bytes = zipOf({ "march.csv": readingCases.container });
  const guess = readBankFile(bytes, [], {}).needsLayout!;
  const readings = readingsOfUnknownFile(bytes, [], {});
  assert.ok(readings.length);
  for (const candidate of [{ ...guess, layout: guess.layout! }, ...readings]) {
    assert.deepEqual(candidate.preview.map((t) => [t.currency, t.currencyEvidence]), [["NZD", "stated"], ["GBP", "stated"]]);
    checkPreview(bytes, candidate, {}, "single member");
  }
});

test("both equal amount columns are offered when their headers state GBP and EUR", () => {
  const readings = readingsOfUnknownFile(bytesOf(readingCases.differentColumns), [], {});
  assert.deepEqual(readings.filter((r) => r.reason === null || r.reason === "amount")
    .map((r) => [r.layout.columns.amount, ...r.preview.map((t) => t.currency)]),
  [[2, "GBP", "GBP"], [3, "EUR", "EUR"]]);
});

test("candidate readings compare codes after the first five payments even when the votes match", () => {
  const bytes = bytesOf(readingCases.sameFirstFive);
  const readings = readingsOfUnknownFile(bytes, [], {}).filter((r) => r.reason === null || r.reason === "amount");
  assert.deepEqual(readings.map((r) => r.layout.columns.amount), [2, 3]);
  assert.deepEqual(readings[0].preview.map((t) => [t.amount, t.currency, t.currencyEvidence]),
    readings[1].preview.map((t) => [t.amount, t.currency, t.currencyEvidence]));
  assert.deepEqual(readings[0].currencyCheck, readings[1].currencyCheck);
  assert.deepEqual(readings.map((r) => checkPreview(bytes, r, {}, "row six and seven").transactions.slice(5).map((t) => t.currency)),
    [["GBP", "USD"], ["USD", "GBP"]]);
});

test("the fixture guess uses the options to recognise whole-number JPY amounts", async () => {
  const fixture = CURRENCY_FIXTURES.find((entry) => entry.file === "jpy.csv")!;
  const { bytes, layouts } = await fixtureInput({ ...fixture, layout: undefined });
  assert.equal(layouts.length, 1);
  assert.deepEqual(readBankFile(bytes, layouts, fixture.options).transactions.map((t) => [t.amount, t.currency]),
    [["-1200.00", "JPY"], ["250000.00", "JPY"], ["-80000.00", "JPY"]]);
});

test("every offered fixture preview and currency check equal the confirmed import", async () => {
  const share = new URL("fixtures/share/", import.meta.url);
  const fixtures = new Map<string, Uint8Array>();
  for (const url of [...await allBankFiles(), ...(await readdir(share)).map((name) => new URL(name, share))]) {
    fixtures.set(url.pathname.split("/").pop()!, await readFile(url));
  }
  for (const fixture of CURRENCY_FIXTURES) fixtures.set(fixture.file, (await fixtureInput(fixture)).bytes);
  for (const [name, raw] of Object.entries(readingCases)) fixtures.set(name, bytesOf(raw));
  fixtures.set("single-member.zip", zipOf({ "march.csv": readingCases.container }));
  fixtures.set("many-rows.zip", zipOf({ "march.csv": readingCases.containerLong }));
  const required = new Set([
    "unknown-fiktivbank.csv", "unknown-english.csv", "usd-column.csv", "amount-signs.csv", "pound-header.csv",
    "uk-bank.csv", "jpy.csv", "normal-headerless.csv", "pending-row.csv", "titleline.csv", "undated-row.csv",
    "single-member.zip", "many-rows.zip", ...Object.keys(readingCases),
  ]);
  const evaluation = new URL("../../eval/files/cases/", import.meta.url);
  for (const name of (await readdir(evaluation)).filter((name) => name.endsWith(".case.json"))) {
    const { file, kind } = JSON.parse(await readFile(new URL(name, evaluation), "utf8")) as { file: string; kind: string };
    fixtures.set(file, await readFile(new URL(file, evaluation)));
    if (kind === "unknown-bank" || kind === "xlsx-unknown-bank") required.add(file);
  }
  for (const options of [{}, { defaultCurrency: "CHF" }, { assumedCurrency: "NZD" }]) for (const [name, bytes] of fixtures) {
    let offered: ReturnType<typeof readingsOfUnknownFile> = [];
    let unknown: BankFile | undefined;
    try { unknown = readBankFile(bytes, [], options); }
    catch (error) {
      if (required.has(name) || !(error instanceof BankFileError)) throw error;
    }
    try { offered = readingsOfUnknownFile(bytes, [], options); }
    catch (error) {
      if (required.has(name) || unknown || !(error instanceof BankFileError)) throw error;
    }
    const label = `${name} ${JSON.stringify(options)}`;
    const guess = unknown?.needsLayout;
    if (required.has(name) || guess?.layout) assert.ok(offered.length, label);
    if (guess) {
      assert.equal(unknown?.currencyCheck, undefined, label);
      if (guess.layout) checkPreview(bytes, { ...guess, layout: guess.layout }, options, label);
    }
    for (const candidate of offered) checkPreview(bytes, candidate, options, label);
  }
});

for (const name of ["vrShortSign", "vrLongSign"] as const) {
  test(`VR Bank ${name} keeps the debit and booking id`, () => {
    const bytes = bytesOf(reviewCsvCases[name]);
    const [main] = readBankFile(bytes).transactions;
    const [read] = readBankFile(bytes, [], {}).transactions;
    assert.deepEqual([read.amount, read.externalId, read.currency], [main.amount, main.externalId, "GBP"]);
    assert.ok(read.amount.startsWith("-"));
  });
}

test("single comma grouping is read in whole units", () => {
  for (const name of ["grouped", "groupedWithDecimals", "repeatedGrouping"] as const) {
    const raw = reviewCsvCases[name];
    const layout = guessCsvLayout(raw, {}).layout!;
    assert.deepEqual(readBankText(raw, [layout], {}).transactions.map((t) => t.amount),
      ["-1200.00", name === "repeatedGrouping" ? "250000000.00" : "250000.00"]);
  }
});

test("saved layout picks up a newly filled currency column", () => {
  const saved = guessCsvLayout(reviewCsvCases.blankCurrency, {}).layout!;
  assert.deepEqual(codes(readBankText(reviewCsvCases.currentCurrency, [saved], {})), [["USD", "stated"]]);
});

for (const name of ["originalCurrency", "accountCurrency", "channelCurrency"] as const) {
  test(`saved mapping excludes ${name} from payment currency evidence`, () => {
    const file = readBankText(reviewCsvCases[name], [reviewSavedCases[name]], {});
    assert.deepEqual(codes(file), file.transactions.map(() => ["EUR", "stated"]));
  });
}

test("split layouts bind each amount to its own currency", () => {
  const readings = readingsOfUnknownFile(bytesOf(reviewCsvCases.localSplit), [], {});
  assert.ok(readings.length);
  for (const { layout, preview } of readings) {
    assert.deepEqual(preview.map((t) => t.currency), ["GBP", "EUR"]);
    assert.deepEqual(readBankText(reviewCsvCases.localSplit, [layout], {}).transactions, preview);
  }
});

test("a foreign target amount cannot serve as a source running balance", () => {
  const readings = readingsOfUnknownFile(bytesOf(reviewCsvCases.targetAmount), [], {});
  assert.ok(readings.some(({ preview }) => preview.every((row) => row.currency === "EUR")));
  const source = readings.filter(({ preview }) => preview[0].currency === "GBP");
  assert.ok(source.length);
  assert.ok(source.every(({ preview }) => preview.every((row) => row.balance == null)));
});

test("a foreign fee currency cell identifies its column in the refusal", () => {
  assert.throws(() => readBankText(reviewCsvCases.feeCurrency, [], {}), {
    details: { reason: "componentCurrency", column: "Fee Currency", row: 1, component: "fee" },
  });
});

for (const name of ["zeroFee", "zeroFeeDebitNext"] as const) {
  test(`a fully offset booking in ${name} cannot vote or carry`, () => {
    const raw = reviewCsvCases[name];
    for (const text of [raw, raw.replace(/(\d\.00) GBP,GBP/, "$1,GBP")]) {
      const file = readBankText(text, [], { assumedCurrency: "CHF" });
      assert.equal(file.skipped, readBankText(text).skipped);
      assert.equal(file.skipped, 1);
      assert.deepEqual(codes(file), [["CHF", "proposed"]]);
      assert.deepEqual(file.currencyCheck?.votes, {});
    }
  });
}

test("a qualified fee changes the amount and preserves the booking id", () => {
  const raw = reviewCsvCases.qualifiedFee;
  const [main] = readBankText(raw).transactions;
  const [read] = readBankText(raw, [], {}).transactions;
  assert.deepEqual([read.amount, read.externalId], ["-102.00", main.externalId]);
});

test("an excluded currency column cannot enter the booking text or id", () => {
  const raw = reviewCsvCases.excludedText;
  const [main] = readBankText(raw, [guessCsvLayout(raw).layout!]).transactions;
  const [read] = readBankText(raw, [guessCsvLayout(raw, {}).layout!], {}).transactions;
  assert.deepEqual([read.description, read.externalId], [main.description, main.externalId]);
});

for (const name of ["mixedQualifiers", "mixedSymbols"] as const) {
  test(`unresolved ${name} requires a row currency`, () => {
    assert.throws(() => guessCsvLayout(reviewCsvCases[name], {}), {
      details: { reason: "mixedHeader", row: 1, column: reviewCsvCases[name].split("\n")[0].split(",")[2] },
    });
    assert.equal(guessCsvLayout(reviewCsvCases.mixedResolved, {}).preview[0].currency, "EUR");
  });
}

for (const name of ["paymentQualified", "paymentPlain"] as const) {
  test(`Currency binds to the sole amount in ${name}`, () => {
    assert.deepEqual(guessCsvLayout(reviewCsvCases[name], { assumedCurrency: "CHF" }).preview.map((t) =>
      [t.currency, t.currencyEvidence]), [["GBP", "stated"]]);
  });
}

test("each running balance uses its own currency column", () => {
  const raw = reviewCsvCases.twoBalances, layout = reviewSavedCases.twoBalances;
  assert.equal(readBankText(raw, [layout], {}).transactions[0].balance, null);
  const mappedBalanceCurrency = { ...layout, columns: { ...layout.columns, currency: 6 } };
  assert.equal(readBankText(raw, [mappedBalanceCurrency], {}).transactions[0].balance, null);
  const own = { ...layout, columns: { ...layout.columns, balance: 3 } };
  assert.equal(readBankText(raw, [own], {}).transactions[0].balance, "100.00");
});

test("a sign preceding the fee unit retains the amount and currency", () => {
  assert.throws(() => readBankText(reviewCsvCases.leadingSignFee, [], {}), {
    details: { reason: "componentCurrency", column: "Fee", row: 1, component: "fee" },
  });
  assert.equal(readBankText(reviewCsvCases.leadingSignFeeMatching, [], {}).transactions[0].amount, "-12.00");
});

test("a CAMT booking with no direction cannot certify a balance", () => {
  const file = readCamt(reviewStatementCases.noDirection, {});
  assert.equal(file.skippedBookedCount, 1);
  assert.equal(file.statementProblems?.[0].reason, "skippedBooked");
  assert.deepEqual(file.transactions, []);
});

test("an empty statement break carries no currency from the caller", () => {
  const file = readCamt(reviewStatementCases.emptyMismatch, { assumedCurrency: "CHF" });
  assert.equal(file.statementProblems?.[0].reason, "mismatch");
  assert.deepEqual(file.statementProblems?.[0].currencies, []);
});

for (const [name, bytes] of [["headerless file", bytesOf(reviewCsvCases.headerlessLeadingSkip)],
  ["two-sheet workbook", twoSheetWorkbook()]] as const) {
  test(`the offered ${name} layout confirms the same payments`, () => {
    const readings = readingsOfUnknownFile(bytes, [], {});
    assert.ok(readings.length);
    for (const { layout, preview, currencyCheck } of readings) {
      const file = readBankFile(bytes, [layout], {});
      assert.deepEqual(file.transactions.slice(0, 5), preview);
      assert.deepEqual(file.currencyCheck, currencyCheck);
    }
  });
}

test("a foreign balance cannot vote on the number format of an unfamiliar heading", () => {
  const guess = guessCsvLayout(reviewCsvCases.decimalBalance, {});
  assert.deepEqual(guess.preview.map((t) => [t.amount, t.currency, t.balance ?? null]), [["10.01", "GBP", null], ["11.02", "GBP", null]]);
});

test("balances across a change of currency cannot prove a payment sign", () => {
  const readings = readingsOfUnknownFile(bytesOf(reviewCsvCases.crossCurrencyBalances), [], {});
  assert.ok(readings.some(({ reason }) => reason === "invertSign"));
});

test("a refused currency binding leaves the valid binding available", () => {
  const raw = reviewCsvCases.secondBinding;
  assert.equal(guessCsvLayout(raw, {}).layout?.columns.currency, 4);
  const readings = readingsOfUnknownFile(bytesOf(raw), [], {});
  assert.ok(readings.length);
  assert.ok(readings.every(({ layout }) => layout.columns.currency === 4));
});

test("ZIP compares other CAMT account identities with IBAN declarations", () => {
  refusesInBothOrders(reviewArchiveCases.otherIdentity, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "b.xml", column: "Acct/Id/Othr/Id" },
  });
  refusesInBothOrders(reviewArchiveCases.twoOtherStatements, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "a.xml", column: "Acct/Id/Othr/Id" },
  });
});

test("ZIP accepts the same normalized CAMT account ID across members", () => {
  for (const input of [reviewArchiveCases.sameOther, reviewArchiveCases.normalizedOther]) {
    const file = inBothOrders(input);
    assert.equal(file.transactions.length, 2);
    assert.equal(file.account?.iban, undefined);
  }
});

test("ZIP takes its account from the member with an identity", () => {
  assert.equal(inBothOrders(reviewArchiveCases.declaredAccount).account?.iban, "DE02120300000000202051");
});

test("ZIP declares a CSV preamble IBAN", () => {
  refusesInBothOrders(reviewArchiveCases.preambleIdentity, {
    code: "zipAccounts", details: { reason: "accountCurrency", member: "b.csv", column: "IBAN", row: 0 },
  });
});

test("ZIP refuses duplicate CAMT bookings with conflicting counterparty IBANs", () => {
  refusesInBothOrders(reviewArchiveCases.duplicateIban, {
    code: "unknown", details: { reason: "duplicateBooking", booking: "QZ-1", member: "b.xml" },
  });
});

const feeCsv = (fee: string, reference: string) => `Date,Description,Amount,Fee,Currency,Account IBAN,Reference
2026-03-01,Quarzmarkt,-10.00,${fee},GBP,DE02120300000000202051,${reference}`;
const feeLayout: CsvLayout = { version: 1, header: feeCsv("", "").split("\n")[0].split(","), separator: ",", dateFormat: "YYYY-MM-DD", numberFormat: "en",
  columns: { date: 0, text: [1], amount: 2, fees: [3], currency: 4, accountIban: 5, reference: 6 } };
for (const entries of [[["bad.csv", feeCsv("2.00 EUR", "QZ-1")]],
  [["bad.csv", feeCsv("2.00 EUR", "QZ-1")], ["a.csv", feeCsv("2.00", "QZ-2")]]] as [string, string][][]) {
  test(`ZIP settlement names the member of a component refusal among ${entries.length} files`, () => {
    refusesInBothOrders({ entries, saved: [feeLayout] }, {
      code: "unknown", details: { reason: "componentCurrency", member: "bad.csv", column: "Fee", row: 1, component: "fee" },
    });
  });
}

test("a shared layout omits the saved currency choice", () => {
  const result = shareableLayout({ ...layoutFor("Amount (EUR)"), currency: "CHF" });
  assert.ok(result.ok);
  assert.equal(result.layout.currency, undefined);
  assert.equal(result.layout.header[2], "Amount (EUR)");
});
