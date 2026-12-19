// VR Bank CSV files have German dates and numbers. Column titles vary by bank.
// Missing required columns produce a typed error with a localized message.
import { parse } from "csv-parse/sync";
import { sha1 } from "./sha1.js";
import { currencyCode, parseAmount, parseDateFlexible, pick } from "./util.js";
import type { NormalizedTxn, ParsedFile } from "./types.js";
import { ImportFileError } from "./errors.js";

export const COLS = {
  ownIban: ["IBAN Auftragskonto", "Auftragskonto", "Kontonummer Auftragskonto"],
  booking: ["Buchungstag", "Buchung", "Buchungsdatum"],
  value: ["Valutadatum", "Wertstellung", "Valuta"],
  name: [
    "Name Zahlungsbeteiligter",
    "Beguenstigter/Zahlungspflichtiger",
    "Begünstigter/Zahlungspflichtiger",
    "Auftraggeber/Empfänger",
    "Empfänger/Zahlungspflichtiger",
    "Zahlungsbeteiligter",
  ],
  bookingText: ["Buchungstext", "Buchungsart", "Umsatzart", "Vorgang"],
  purpose: ["Verwendungszweck", "Vorgang/Verwendungszweck", "Verwendungszweck 1"],
  amount: ["Betrag", "Umsatz", "Betrag (EUR)"],
  currency: ["Waehrung", "Währung"],
  sign: ["Soll/Haben", "S/H", "Soll-/Haben", "Soll-/Habenkennzeichen"],
  balance: ["Saldo nach Buchung", "Saldo"],
};

// Count semicolons and commas in the header to choose the delimiter.
function detectDelimiter(content: string): string {
  const firstLine = content.split(/\r?\n/)[0] ?? "";
  return (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
}

// `readDate` reads a booking or value date cell (an invalid Date when it cannot); the layout reader passes one for the
// layout's own date format (../read.ts).
export function parseVrBankCsv(content: string, readDate: (cell: string) => Date = parseDateFlexible): ParsedFile {
  const rows = parse(content, {
    columns: true,
    delimiter: detectDelimiter(content),
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
    trim: true,
  }) as Record<string, string>[];

  if (rows.length === 0) {
    return { source: "bank", account: { name: "VR Bank", currency: "EUR" }, transactions: [] };
  }

  const headers = Object.keys(rows[0]);
  const hasAmount = COLS.amount.some((c) => headers.includes(c));
  const hasDate = COLS.booking.some((c) => headers.includes(c));
  if (!hasAmount || !hasDate) {
    throw new ImportFileError("bankColumns");
  }

  let iban: string | undefined;
  let currency = "EUR";
  const transactions: NormalizedTxn[] = [];

  for (const row of rows) {
    const rawAmount = pick(row, COLS.amount);
    if (rawAmount === undefined) continue; // skip summary/blank rows
    let amount = parseAmount(rawAmount);
    const sh = pick(row, COLS.sign);
    if (sh && /^(s|d|soll)/i.test(sh) && !amount.startsWith("-")) amount = `-${amount}`;

    iban = iban || pick(row, COLS.ownIban);
    const ccy = currencyCode(pick(row, COLS.currency)) ?? "EUR";
    currency = ccy;
    const bookingDate = readDate(pick(row, COLS.booking) ?? "");
    if (Number.isNaN(bookingDate.getTime())) continue; // a row without a readable booking date is no booking
    const valueRaw = pick(row, COLS.value);
    const valueDate = valueRaw ? readDate(valueRaw) : null;
    const purpose = pick(row, COLS.purpose) || pick(row, COLS.bookingText) || "(no description)";
    const counterparty = pick(row, COLS.name) || null;
    const balanceRaw = pick(row, COLS.balance);

    const externalId = sha1(`${bookingDate.toISOString()}|${amount}|${purpose}|${counterparty ?? ""}`)
      .slice(0, 24);

    transactions.push({
      externalId,
      bookingDate,
      valueDate: valueDate && !Number.isNaN(valueDate.getTime()) ? valueDate : null,
      amount,
      balance: balanceRaw ? parseAmount(balanceRaw) : null,
      currency: ccy,
      description: purpose,
      counterparty,
      raw: row,
    });
  }

  return {
    source: "bank",
    account: { name: iban ? `VR Bank ••${iban.slice(-4)}` : "VR Bank", iban, currency },
    transactions,
  };
}
