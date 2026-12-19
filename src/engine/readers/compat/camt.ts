// Parser for ISO 20022 CAMT bank statements (camt.052 intraday / camt.053 end-of-day).
import { XMLParser } from "fast-xml-parser";
import { sha1 } from "./sha1.js";
import { currencyCode, parseAmount, parseDateFlexible } from "./util.js";
import { BankFileError } from "../errors.js";
import type { NormalizedTxn, ParsedFile } from "./types.js";
import { ImportFileError } from "./errors.js";
import { parseXml, xmlEntities } from "../xml-entities.js";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false, // keep IBANs / amounts as strings
  entityDecoder: xmlEntities,
});

function arr<T>(x: T | T[] | undefined | null): T[] {
  if (x === undefined || x === null) return [];
  return Array.isArray(x) ? x : [x];
}

// fast-xml-parser renders <Amt Ccy="EUR">1.23</Amt> as { "@_Ccy": "EUR", "#text": "1.23" }.
function textOf(node: unknown): string {
  if (node && typeof node === "object" && "#text" in (node as Record<string, unknown>)) {
    return String((node as Record<string, unknown>)["#text"]);
  }
  return node == null ? "" : String(node);
}

// A <Dt> or <DtTm> as a Date, or null when its day is not a real calendar day between FIRST_YEAR and LAST_YEAR
// (2024-02-30 is never read as 1 March). A date without a time may carry a zone (2026-02-05Z, 2026-02-05+01:00):
// it is that written day.
function camtDate(value: unknown): Date | null {
  const text = textOf(value).trim();
  const day = /^(\d{4}-\d{2}-\d{2})(?:(?:Z|[+-]\d{2}:\d{2})?$|T)/.exec(text)?.[1];
  if (!day || Number.isNaN(parseDateFlexible(day).getTime())) return null;
  if (!text.includes("T")) return new Date(`${day}T00:00:00Z`);
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseCamt(xml: string): ParsedFile {
  const doc = parseXml(parser, xml);
  const root = doc.Document;
  if (!root) throw new ImportFileError("camtDocument");

  // camt.053 → BkToCstmrStmt/Stmt ; camt.052 → BkToCstmrAcctRpt/Rpt
  const container = root.BkToCstmrStmt || root.BkToCstmrAcctRpt;
  if (!container) throw new ImportFileError("camtType");
  const statements = arr(container.Stmt || container.Rpt);

  const transactions: NormalizedTxn[] = [];
  let iban: string | undefined;
  let currency = "EUR";

  for (const stmt of statements) {
    iban = iban || stmt?.Acct?.Id?.IBAN;
    currency = currencyCode(stmt?.Acct?.Ccy) ?? currency;

    for (const ntry of arr(stmt.Ntry)) {
      const isDebit = ntry.CdtDbtInd === "DBIT";
      const amount = `${isDebit ? "-" : ""}${parseAmount(textOf(ntry.Amt))}`;
      const ccy = currencyCode(ntry.Amt && typeof ntry.Amt === "object" ? ntry.Amt["@_Ccy"] : undefined);

      const bookingDate = camtDate(ntry.BookgDt?.Dt || ntry.BookgDt?.DtTm || ntry.ValDt?.Dt);
      if (!bookingDate) throw new BankFileError("unknown", "A payment's date could not be read. Check the file's date format.");
      const valueDate = ntry.ValDt?.Dt ? camtDate(ntry.ValDt.Dt) : null;

      // One entry can bundle several TxDtls (batch booking); use the first for details.
      const tx = arr(ntry.NtryDtls?.TxDtls)[0];
      const remittance =
        arr(tx?.RmtInf?.Ustrd).map(textOf).join(" ").trim() ||
        textOf(ntry.AddtlNtryInf).trim() ||
        "(no description)";

      // Counterparty: for money out it's the creditor, for money in the debtor.
      const creditor = tx?.RltdPties?.Cdtr?.Nm;
      const debtor = tx?.RltdPties?.Dbtr?.Nm;
      const counterpartyRaw = (isDebit ? creditor : debtor) || creditor || debtor;
      const counterparty = counterpartyRaw ? String(counterpartyRaw) : null;

      const ref =
        ntry.AcctSvcrRef || tx?.Refs?.AcctSvcrRef || tx?.Refs?.EndToEndId || tx?.Refs?.TxId;
      const externalId =
        ref && ref !== "NOTPROVIDED"
          ? String(ref)
          : sha1(`${bookingDate.toISOString()}|${amount}|${remittance}|${counterparty ?? ""}`)
              .slice(0, 24);

      transactions.push({
        externalId,
        bookingDate,
        valueDate,
        amount,
        currency: ccy || currency,
        description: remittance,
        counterparty,
        raw: ntry,
      });
    }
  }

  return {
    source: "bank",
    account: { name: iban ? `VR Bank ••${iban.slice(-4)}` : "VR Bank", iban, currency },
    transactions,
  };
}
