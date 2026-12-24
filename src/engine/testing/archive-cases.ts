import { strToU8, zipSync } from "fflate";
import type { CsvLayout } from "../readers/types.js";
import { mtPage } from "./statement-cases.js";

export const camtMember = (entries: readonly (readonly [ref: string, amount: string, code: string | null])[]) =>
  `<Document><BkToCstmrStmt><Stmt><Acct><Id><IBAN>DE02120300000000202051</IBAN></Id></Acct>${entries.map(([ref, amount, code]) =>
    `<Ntry><Amt${code ? ` Ccy="${code}"` : ""}>${amount}</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-03-0${ref.slice(-1)}</Dt></BookgDt>
    <AcctSvcrRef>${ref}</AcctSvcrRef><AddtlNtryInf>Einkauf ${ref}</AddtlNtryInf></Ntry>`).join("")}</Stmt></BkToCstmrStmt></Document>`;

export function zipOrders(entries: readonly (readonly [name: string, text: string])[]): Uint8Array[] {
  return [entries, [...entries].reverse()].map((members) => {
    const repeated = new Set(members.map(([name]) => name)).size !== members.length;
    const bytes = zipSync(Object.fromEntries(members.map(([name, text], i) => [
      repeated ? String(i).padStart(strToU8(name).length, "0") : name, strToU8(text),
    ])));
    if (repeated) {
      // The writer accepts a name-to-bytes map. Give the local and directory entries the same name afterward.
      const fields = new DataView(bytes.buffer);
      let directory = fields.getUint32(bytes.length - 6, true);
      for (const [name] of members) {
        const nameBytes = strToU8(name);
        const local = fields.getUint32(directory + 42, true);
        bytes.set(nameBytes, local + 30);
        bytes.set(nameBytes, directory + 46);
        directory += 46 + nameBytes.length;
      }
    }
    return bytes;
  });
}

const iban = "DE02120300000000202051";
const ing = (balanceCode: string, balance = "900,00") => [
  "Buchung;Valuta;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung;Konto-IBAN",
  `02.03.2026;02.03.2026;Quarzmarkt;Lastschrift;Einkauf;${balance};${balanceCode};-10,00;GBP;${iban}`,
].join("\n");
const ingHeader = ing("EUR").split("\n")[0].split(";");
export const ingLayout: CsvLayout = {
  version: 1, header: ingHeader, separator: ";", dateFormat: "DD.MM.YYYY", numberFormat: "de",
  columns: { date: 0, valueDate: 1, counterparty: [2], text: [4], balance: 5, amount: 7, currency: 8, accountIban: 9 },
};
const csv = (column: string, day: number, amount: string) =>
  `Date,Description,${column},Account IBAN\n2026-03-0${day},Quarzmarkt ${day},${amount},${iban}`;
const suggestion = (column: string, code: string): CsvLayout => ({
  version: 1, header: ["Date", "Description", column, "Account IBAN"], separator: ",",
  dateFormat: "YYYY-MM-DD", numberFormat: "en", columns: { date: 0, text: [1], amount: 2, accountIban: 3 }, currency: code,
});
export const suggestions = [suggestion("Amount", "GBP"), suggestion("Sum", "USD")];
export const camtAccount = (text: string, code: string) => text.replace("</Acct>", `<Ccy>${code}</Ccy></Acct>`);

export function archiveCases(fixture: string) {
  const checked = fixture.replace(/<Stmt>[\s\S]*?<\/Stmt>/g, (stmt, offset) =>
    offset === fixture.indexOf("<Stmt>") ? stmt.replace("<Amt>40", '<Amt Ccy="EUR">40') : "");
  const unchecked = checked.replace(/<Bal>[\s\S]*?<\/Bal>/g, "");
  const camt = (ref: string, name: string) => camtMember([[ref, "12.00", "EUR"]])
    .replace("</Acct>", `<Svcr><FinInstnId><Nm>${name}</Nm></FinInstnId></Svcr></Acct>`);
  const first = camt("B-1", "Quarzbank").replace("</Stmt>",
    camt("A-1", "Quarzbank").match(/<Ntry>[\s\S]*?<\/Ntry>/)![0] + "</Stmt>");
  const second = camt("Z-1", "Zelvorn Bank");
  const distinct = camtMember([["QZ-1", "12.00", "EUR"]]);
  const open = camtMember([["QZ-2", "12.00", null]]);
  const feeCsv = (fee: string) => `Date,Description,Amount,Fee (EUR),Account IBAN,Reference
2026-03-01,Quarzmarkt,10.00 EUR,${fee},${iban},QZ-fee`;
  const withFee: CsvLayout = {
    version: 1, header: ["Date", "Description", "Amount", "Fee (EUR)", "Account IBAN", "Reference"], separator: ",",
    dateFormat: "YYYY-MM-DD", numberFormat: "en", columns: { date: 0, text: [1], amount: 2, fees: [3], accountIban: 4, reference: 5 },
  };
  return {
    named: { entries: [["z.xml", first], ["ä.xml", second]] },
    repeated: { entries: [["same.xml", first], ["same.xml", second]] },
    ingUnits: { entries: [["a.csv", ing("GBP")], ["b.csv", ing("EUR")]], saved: [ingLayout] },
    ingOtherBalance: { entries: [["a.csv", ing("GBP")], ["b.csv", ing("GBP", "910,00")]], saved: [ingLayout] },
    checked: { entries: [["a.xml", unchecked], ["b.xml", checked]] },
    suggestion: { entries: [["a.csv", csv("Amount", 1, "10.00")], ["b.csv", csv("Amount", 2, "20.00")]], saved: suggestions },
    suggestionVote: { entries: [["a.csv", csv("Amount", 1, "10.00")], ["b.csv", csv("Amount", 2, "20.00 USD")]], saved: suggestions },
    mtCodes: { entries: [["a.sta", mtPage(1, "EUR", "EUR")], ["b.sta", mtPage(2, "GBP", "GBP")]] },
    accountIds: { entries: [["a.xml", distinct], ["b.xml", open.replace(iban, "DE00111111111111111111")]] },
    missingId: { entries: [["a.xml", open.replace(`<Id><IBAN>${iban}</IBAN></Id>`, "")], ["b.xml", distinct]] },
    csvIds: { entries: [["a.csv", csv("Amount", 1, "10.00")], ["b.csv", csv("Sum", 2, "20.00").replace(iban, "DE72120300000000202052")]], saved: suggestions },
    noIdentities: { entries: [["a.xml", distinct.replace(`<Id><IBAN>${iban}</IBAN></Id>`, "")],
      ["b.xml", open.replace(`<Id><IBAN>${iban}</IBAN></Id>`, "")]] },
    duplicateAmount: { entries: [["a.xml", distinct], ["b.xml", distinct.replace(">12.00", ">13.00")]] },
    duplicateFee: { entries: [["a.csv", feeCsv("1.00")], ["b.csv", feeCsv("2.00")]], saved: [withFee] },
    duplicateParty: { entries: [["a.xml", distinct], ["b.xml", distinct.replace("Einkauf", "Lastschrift")]] },
  } satisfies Record<string, ArchiveCase>;
}

export type ArchiveCase = { entries: readonly (readonly [string, string])[]; saved?: CsvLayout[] };

const stated = camtMember([["QZ-1", "12.00", "GBP"], ["QZ-2", "24.00", "GBP"]]);
const eur = camtMember([["QZ-1", "12.00", "EUR"]]);
const usd = camtAccount(camtMember([["QZ-1", "12.00", "USD"]]), "EUR");
const gbp = camtMember([["QZ-2", "24.00", "GBP"]]);
const open = camtMember([["QZ-2", "24.00", null]]);

export const archiveOverlapCases = {
  statedDuplicate: { entries: [["a.xml", stated], ["b.xml", camtMember([["QZ-2", "24.00", null], ["QZ-3", "36.00", null]])]] },
  conflictingDuplicate: { entries: [["a.xml", camtMember([["QZ-1", "12.00", "EUR"], ["QZ-2", "24.00", "EUR"]])],
    ["b.xml", camtMember([["QZ-2", "24.00", "GBP"], ["QZ-3", "36.00", "EUR"], ["QZ-4", "6.00", "EUR"]])]] },
  differentVotes: { entries: [["a.xml", eur], ["b.xml", gbp]] },
  missingVote: { entries: [["a.xml", eur], ["b.xml", open]] },
  differentDeclarations: { entries: [["a.xml", usd], ["b.xml", camtAccount(camtMember([["QZ-2", "12.00", "USD"]]), "GBP")]] },
  sameDeclaration: { entries: [["a.xml", usd], ["b.xml", camtAccount(camtMember([["QZ-2", "12.00", "CHF"]]), "EUR")]] },
  missingDeclaration: { entries: [["a.xml", usd], ["b.xml", gbp]] },
} satisfies Record<string, ArchiveCase>;

const otherAccount = (ref: string, id = "78200") => camtMember([[ref, "12", "EUR"]])
  .replace(`<IBAN>${iban}</IBAN>`, `<Othr><Id>${id}</Id></Othr>`);
const partyAccount = (partyIban: string) => camtMember([["QZ-1", "12", "EUR"]]).replace("</Ntry>",
  `<NtryDtls><TxDtls><RltdPties><CdtrAcct><Id><IBAN>${partyIban}</IBAN></Id></CdtrAcct></RltdPties></TxDtls></NtryDtls></Ntry>`);
const otherIban = "DE72120300000000202052";
export const reviewArchiveCases = {
  otherIdentity: { entries: [["a.xml", camtMember([["QZ-1", "12", "EUR"]])], ["b.xml", otherAccount("QZ-2")]] },
  sameOther: { entries: [["a.xml", otherAccount("QZ-1")], ["b.xml", otherAccount("QZ-2")]] },
  normalizedOther: { entries: [["a.xml", otherAccount("QZ-1", "Quarz 78200")], ["b.xml", otherAccount("QZ-2", "quarz78200")]] },
  twoOtherStatements: { entries: [["a.xml", otherAccount("QZ-1").replace("</BkToCstmrStmt>",
    otherAccount("QZ-2", "LOCAL-999").match(/<Stmt>[\s\S]*?<\/Stmt>/)![0] + "</BkToCstmrStmt>")]] },
  declaredAccount: { entries: [["a.xml", otherAccount("QZ-1").replace("<Id><Othr><Id>78200</Id></Othr></Id>", "")],
    ["b.xml", camtMember([["QZ-2", "12", "EUR"]])]] },
  preambleIdentity: { entries: [["a.sta", mtPage(1, "EUR", "EUR").replace("12030000/0000202051", iban)],
    ["b.csv", `IBAN;${otherIban}\n` + ing("EUR").split("\n").map((row) => row.split(";").slice(0, -1).join(";")).join("\n")]] },
  duplicateIban: { entries: [["a.xml", partyAccount(iban)], ["b.xml", partyAccount(otherIban)]] },
} satisfies Record<string, ArchiveCase>;

const xmlText = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
export const workbookRows = (rows: string[][]) => '<worksheet><sheetData>' + rows.map((row) =>
  '<row>' + row.map((value) => `<c t="inlineStr"><is><t>${xmlText(value)}</t></is></c>`).join("") + '</row>').join("") + '</sheetData></worksheet>';
const headings = ["Date", "Description", "Amount (GBP)"];
const formulaSheet = '<worksheet><sheetData><row><c r="A1"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>';

/** An Excel file with these sheets, each its rows of text; "formula" is a sheet with a formula, which can't be read. */
export const sheetsWorkbook = (...sheets: (string[][] | "formula")[]): Uint8Array =>
  listedWorkbook(sheets.map((rows) => rows === "formula" ? formulaSheet : workbookRows(rows)), sheets.map((_, i) => i + 1));

/** An Excel file with these sheet parts as XML and a list of sheets, each naming its part by number from 1; `shared` is its one
 * shared string. Cells can have style 0 or 1, both without a number format. */
export function listedWorkbook(sheets: string[], listed: number[], shared = ""): Uint8Array {
  const each = (part: (n: number, sheet: number) => string) => listed.map((sheet, i) => part(i + 1, sheet)).join("");
  const parts = {
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<workbook><sheets>${each((n) => `<sheet name="Sheet ${n}" r:id="r${n}"/>`)}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${each((n, sheet) => `<Relationship Id="r${n}" Target="worksheets/sheet${sheet}.xml" Type="x/worksheet"/>`)}</Relationships>`,
    "xl/sharedStrings.xml": `<sst><si><t>${xmlText(shared)}</t></si></sst>`,
    "xl/styles.xml": '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="0"/></cellXfs></styleSheet>',
    ...Object.fromEntries(sheets.map((sheet, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet])),
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, strToU8(value)])));
}

/** The first sheet has only the header, the second the payments. */
export const twoSheetWorkbook = () => sheetsWorkbook([headings], [headings, ["2025-01-02", "Shop", "10.00"]]);
