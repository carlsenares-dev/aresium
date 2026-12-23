import type { CsvLayout } from "../readers/types.js";

export const csvLayout = (header: string, columns: CsvLayout["columns"] = { date: 0, text: [1], amount: 2 }): CsvLayout =>
  ({ version: 1, separator: ",", header: header.split(","), dateFormat: "YYYY-MM-DD", numberFormat: "en", columns });

export const csv = (header: string, ...cells: string[]) =>
  [header, ...cells.map((row, i) => `2026-03-${i + 2 < 10 ? "0" : ""}${i + 2},Quarzmarkt,${row}`)].join("\n");

export const dkb = (amount: string, currencies = "", codes = "") =>
  `Buchungsdatum;Wertstellung;Status;Zahlungspflichtige*r;Zahlungsempfänger*in;Verwendungszweck;Umsatztyp;${amount}${currencies}
02.03.2026;02.03.2026;Gebucht;Quarzmarkt;Kieselbogen;Einkauf;Lastschrift;-100,00${codes}`;

export const vr = (header: string, amount: string, code: string) =>
  `IBAN Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;Buchungstext;Verwendungszweck;${header};WÄHRUNG;Soll/Haben;Saldo nach Buchung
;03.02.2026;04.02.2026;Quarzmarkt;Lastschrift;Einkauf;${amount};${code};S;`;

export const revolut = (code: string, fee: string, amount = "-100.00") =>
  `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
Card Payment,Current,2026-03-02,2026-03-02,Quarzmarkt,${amount},${fee},${code},COMPLETED,900.00`;

export const ing = (columns: string, cells: string) =>
  `Buchung;Valuta;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;${columns}
02.03.2026;02.03.2026;Quarzmarkt;Lastschrift;Einkauf;${cells}`;

const preamble = "Account,Currency,USD\n";
const gbp = "Date,Description,Amount (GBP)";
const currency = "Date,Description,Amount,Currency";
const mixed = "Date,Description,Amount (GBP/NZD)";
const split = "Date,Description,Debit (EUR),Credit (GBP/NZD)";
const balance = "Date,Description,Amount (GBP),Balance";

export const csvCases = {
  savedPreamble: "\n" + preamble + csv(gbp, "10.00"),
  bomPreamble: "\uFEFF\r\n\r\n" + (preamble + csv(gbp, "10.00")).replace(/\n/g, "\r\n"),
  guessedPreamble: preamble + csv(gbp, "10.00", "12.00"),
  invalidCell: csv(currency, "10.00,GBP", "12.00,N/A"),
  symbolCell: csv(currency, "10.00,GBP", "12.00,€"),
  symbols: csv(currency, "10.00,€", "12.00,£"),
  carry: csv(currency, "10.00,USD", "12.00,N/A", "14.00,"),
  channel: csv(gbp + ",Channel", "10.00,ALL", "12.00,TRY"),
  original: csv("Date,Description,Amount (EUR),Original Currency", "10.00,USD"),
  words: csv("Date,Description,Amount for all items", "10.00"),
  all: csv("Date,Description,Amount (ALL)", "10.00"),
  bgnCell: csv(currency, "10.00,BGN"),
  bgnHeader: csv("Date,Description,Amount (BGN)", "10.00"),
  bgnInline: csv(gbp, "10.00 BGN"),
  choices: csv(currency + ",Transaction Currency,Payee,Value date", "10.00,GBP,CHF,Kieselbogen,2026-03-05", "12.00,GBP,CHF,Kieselbogen,2026-03-06"),
  sameChoices: csv(currency + ",Transaction Currency,Payee,Value date", "10.00,GBP,GBP,Kieselbogen,2026-03-05", "12.00,GBP,GBP,Kieselbogen,2026-03-06"),
  wise: csv("Date,Description,Source amount (after fees),Source currency,Target amount (after fees),Target currency", "10.00,GBP,12.00,EUR"),
  monzo: csv(currency + ",Local amount,Local currency", ",GBP,12.00,EUR"),
  dkb: dkb("Betrag", ";Währung", ";GBP"),
  dkbChoices: dkb("Betrag", ";Währung;Transaction Currency", ";GBP;CHF"),
  dkbPlain: dkb("Betrag"),
  dkbHeader: dkb("Betrag (USD)"),
  mixedInline: csv(mixed, "10.00 GBP", "12.50 GBP"),
  splitUnused: csv(split, "10.00,", "12.00,"),
  splitUsed: csv(split, "10.00,", ",12.50 GBP"),
  mixedBlank: csv(mixed + ",Currency", "10.00,GBP", "12.00,"),
  mixedSymbol: csv("Date,Description,Amount (EUR/£),Currency", "10.00,"),
  mixedUsd: csv("Date,Description,Amount (EUR/USD),Currency", "10.00,"),
  equivalent: csv("Date,Description,Amount (GBP/£)", "10.00"),
  conflicting: csv("Date,Description,Amount (EUR),Currency", "GBP 10.00 USD,"),
  resolved: csv("Date,Description,Amount (EUR),Currency", "GBP 10.00 USD,CHF"),
  vrCode: vr("Betrag", "100,00", "GBP"),
  vrHeader: vr("Betrag (£)", "100,00", ""),
  vrInline: vr("Betrag", "INR -100.00", ""),
  feeForeign: revolut("GBP", "2.00 EUR"),
  feeMatching: revolut("INR", "2.00 INR"),
  feeId: revolut("INR", "0.00"),
  addAmount: "\n" + csv(currency + ",Tax (GBP)", "-100.00,GBP,-2.00"),
  addAmountForeign: "\n" + csv(currency + ",Tax (GBP)", "-100.00,EUR,-2.00"),
  feeProposed: revolut("", "2.00 EUR"),
  ingEuroSymbol: ing("Saldo;Währung;Betrag;Währung", "900,00;€;-10,00;GBP"),
  ingPoundSymbol: ing("Saldo;Währung;Betrag;Währung", "900,00;£;-10,00;GBP"),
  ingOnlyBalance: ing("Saldo;Währung;Betrag", "900,00;USD;-10,00"),
  ingReversed: ing("Betrag;Währung;Saldo;Währung", "-10,00;GBP;900,00;EUR"),
  balanceHeader: csv(balance + " (EUR)", "10.00,900.00"),
  balanceInline: csv(balance, "10.00,900.00 €"),
  balanceLabels: csv("Date,Description,Amount,Balance,Balance Currency,Payment Currency", "10.00,900.00,EUR,GBP"),
  balanceConflict: csv("Date,Description,Amount,Balance,Balance Currency,Payment Currency", "10.00,900.00 €,GBP,GBP"),
  balanceProposed: csv("Date,Description,Amount,Balance (EUR)", "10.00,900.00"),
  balanceForeignFit: csv(balance + " (EUR)", "10.00,100.00", "10.00,110.00"),
  balanceForeignMiss: csv(balance + " (EUR)", "10.00,100.00", "10.00,111.00"),
  balanceMatchingFit: csv(balance + " (GBP)", "10.00,100.00", "10.00,110.00"),
  balanceMatchingMiss: csv(balance + " (GBP)", "10.00,100.00", "10.00,111.00"),
  damaged: csv(gbp, '"10.00'),
  twoTables: csv(gbp, "10.00") + "\n" + csv(gbp, "12.00"),
  empty: "",
};

const splitLayout = csvLayout(split, { date: 0, text: [1], debit: 2, credit: 3 });
export const savedCsvCases = {
  words: { ...csvLayout("Date,Description,Amount for all items"), profile: "dkb" },
  savedPreamble: csvLayout(gbp),
  bomPreamble: csvLayout(gbp),
  splitUnused: splitLayout,
  splitUsed: splitLayout,
  mixedBlank: csvLayout(mixed + ",Currency", { date: 0, text: [1], amount: 2, currency: 3 }),
  mixedSymbol: csvLayout("Date,Description,Amount (EUR/£),Currency", { date: 0, text: [1], amount: 2, currency: 3 }),
  mixedUsd: csvLayout("Date,Description,Amount (EUR/USD),Currency", { date: 0, text: [1], amount: 2, currency: 3 }),
  addAmount: csvLayout(currency + ",Tax (GBP)", { date: 0, text: [1], amount: 2, currency: 3, addAmounts: [4] }),
  addAmountForeign: csvLayout(currency + ",Tax (GBP)", { date: 0, text: [1], amount: 2, currency: 3, addAmounts: [4] }),
  twoTables: csvLayout(gbp),
  damaged: csvLayout(gbp),
  conflicting: csvLayout("Date,Description,Amount (EUR),Currency", { date: 0, text: [1], amount: 2, currency: 3 }),
  resolved: csvLayout("Date,Description,Amount (EUR),Currency", { date: 0, text: [1], amount: 2, currency: 3 }),
} satisfies Partial<Record<keyof typeof csvCases, CsvLayout>>;

export const revolutReview = (rows: string, fee = "Fee", extra = "") =>
  "Type,Product,Started Date,Completed Date,Description,Amount," + fee + ",Currency,State" + extra + "\n" + rows;

export const reviewCsvCases = {
  vrShortSign: "IBAN Auftragskonto;Buchungstag;Name Zahlungsbeteiligter;Betrag;S/H;Verwendungszweck;Währung\nDE02120300000000202051;01.03.2026;Shop;12,00;S;Test;GBP",
  vrLongSign: "IBAN Auftragskonto;Buchungstag;Name Zahlungsbeteiligter;Betrag;Soll-/Habenkennzeichen;Verwendungszweck;Währung\nDE02120300000000202051;01.03.2026;Shop;10,00;S;Test;GBP",
  grouped: 'Date,Description,Amount,Currency\n2026-03-01,Shop,"-1,200",JPY\n2026-03-02,Shop,"250,000",KRW',
  groupedWithDecimals: 'Date,Description,Amount,Currency\n2026-03-01,Shop,"-1,200",GBP\n2026-03-02,Shop,"250,000.00",GBP',
  repeatedGrouping: 'Date,Description,Amount,Currency\n2026-03-01,Shop,"-1,200",GBP\n2026-03-02,Shop,"250,000,000",GBP',
  blankCurrency: csv("Date,Description,Amount (GBP),Currency", "10.00,"),
  currentCurrency: csv("Date,Description,Amount (GBP),Currency", "10.00,USD"),
  originalCurrency: csv("Date,Description,Amount (EUR),Original Currency", "10.00,USD"),
  accountCurrency: csv("Date,Description,Amount (EUR),Account Currency", "10.00,USD"),
  channelCurrency: csv("Date,Description,Amount (EUR),Channel", "10.00,ALL", "12.00,TRY"),
  localSplit: csv("Date,Description,Amount,Currency,Local amount,Local currency", "10.00,GBP,,", ",GBP,110.00,EUR"),
  targetAmount: csv("Date,Description,Source amount,Source currency,Target amount,Target currency", "10.00,GBP,100.00,EUR", "10.00,GBP,110.00,EUR"),
  feeCurrency: revolutReview("Card,Current,2026-03-01,2026-03-01,Shop,-100.00,2.00,GBP,COMPLETED,EUR", "Fee", ",Fee Currency"),
  zeroFee: revolutReview("Card,Current,2026-03-01,2026-03-01,Shop,2.00,2.00 GBP,GBP,COMPLETED\nCard,Current,2026-03-02,2026-03-02,Shop,9.00,0.00,,COMPLETED"),
  qualifiedFee: revolutReview("Card,Current,2026-03-01,2026-03-01,Shop,-100.00,2.00,GBP,COMPLETED", "Fee (GBP)"),
  excludedText: "Date,Merchant,Amount,Original Currency\n2026-03-01,Shop,10.00,USD",
  mixedQualifiers: csv("Date,Description,Amount (GBP) / (USD)", "12.00"),
  mixedSymbols: csv("Date,Description,Amount £/€", "12.00"),
  mixedResolved: csv("Date,Description,Amount £/€,Currency", "12.00,EUR"),
  paymentQualified: csv("Date,Description,Payment Amount (EUR),Currency", "10.00,GBP"),
  twoBalances: csv("Date,Description,Amount (GBP),Balance,Balance Currency,Running Balance,Running Balance Currency", "-10.00,100.00,GBP,123.00,EUR"),
  leadingSignFee: revolutReview("Card,Current,2026-03-01,2026-03-01,Shop,-10.00,-EUR 2.00,GBP,COMPLETED"),
  leadingSignFeeMatching: revolutReview("Card,Current,2026-03-01,2026-03-01,Shop,-10.00,-GBP 2.00,GBP,COMPLETED"),
  headerlessLeadingSkip: ",2026-03-01,Shop,0.00 GBP\n2026-03-02,2026-03-02,Shop,11.00 GBP",
  decimalBalance: "Date;Description;X (GBP);Balance (EUR)\n2026-03-01;Shop;10.01;100,00\n2026-03-02;Shop;11.02;111,02",
  crossCurrencyBalances: csv("Date,Description,Amount,Currency,Balance,Balance Currency", "9.00,GBP,100.00,GBP", "10.00,USD,110.00,USD"),
  secondBinding: csv("Date,Description,Amount (GBP/NZD),Currency,Transaction Currency", "10.00,NZD,GBP", "11.00,,GBP"),
  zeroFeeDebitNext: revolutReview("Card,Current,2026-03-01,2026-03-01,Shop,10.00,10.00 GBP,GBP,COMPLETED\nCard,Current,2026-03-02,2026-03-02,Shop,-8.00,0.00,,COMPLETED"),
  paymentPlain: csv("Date,Description,Payment Amount,Currency", "10.00,GBP"),
  inlineForeignFee: revolutReview("Card,Current,2026-03-01,2026-03-01,Shop,-100.00,2.00 EUR,GBP,COMPLETED"),
};

export const reviewSavedCases = {
  twoBalances: csvLayout(reviewCsvCases.twoBalances.split("\n")[0], { date: 0, text: [1], amount: 2, balance: 5 }),
  originalCurrency: csvLayout(reviewCsvCases.originalCurrency.split("\n")[0], { date: 0, text: [1], amount: 2, currency: 3 }),
  accountCurrency: csvLayout(reviewCsvCases.accountCurrency.split("\n")[0], { date: 0, text: [1], amount: 2, currency: 3 }),
  channelCurrency: csvLayout(reviewCsvCases.channelCurrency.split("\n")[0], { date: 0, text: [1], amount: 2, currency: 3 }),
  currentCurrency: csvLayout(reviewCsvCases.currentCurrency.split("\n")[0]),
};

export function* currencyHeaderCases() {
  const headings = [["Amount"], ["Payment Amount (EUR)"], ["Betrag"], ["Debit", "Credit"], ["Source Amount", "Target Amount"]];
  for (const amounts of headings) for (const extra of ["", "Value Date", "Total Fees", "Summe Punkte", "Credit Note", "Fee", "Balance"]) {
    for (const label of ["", "Currency", "Währung", "scoped", "competing"]) {
      const split = amounts[0] === "Debit";
      const scoped = amounts[0] === "Source Amount";
      const labels = label === "scoped" ? (scoped ? ["Source Currency", "Target Currency"] : ["Amount Currency"])
        : label === "competing" ? ["Currency", "Transaction Currency"] : label ? [label] : [];
      const header = ["Date", "Description", ...amounts, ...(extra ? [extra] : []), ...labels];
      const data = ["2026-03-02", "Quarzmarkt", split ? "10.00" : "-10.00", ...(split ? [""] : scoped ? ["-20.00"] : []),
        ...(extra ? [extra === "Value Date" ? "2026-03-03" : "50.00"] : []), ...labels.map(() => "GBP")];
      const columns: CsvLayout["columns"] = { date: 0, text: [1], ...(split ? { debit: 2, credit: 3 } : { amount: 2 }),
        ...(extra === "Balance" ? { balance: 2 + amounts.length } : {}) };
      const rows = split ? [data, ["2026-03-03", data[1], "", "11.00", ...data.slice(4)]] : [data];
      yield { name: [...amounts, extra, label].join("/"), header, rows, columns, split,
        ambiguous: label === "competing" || (scoped && (label === "Currency" || label === "Währung")),
        stated: Boolean(label) || amounts[0] === "Payment Amount (EUR)",
        code: label ? "GBP" : "EUR" };
    }
  }
}

export const mapCsvCases = {
  movingBalance: csv("Date,Description,Amount,Currency,Stand", "-10.00,GBP,100.00", "-12.00,GBP,88.00"),
  groupingProposal: csv("Date,Description,Amount", '"-1,200"'),
  groupingChoices: csv("Date,Description,Amount,Currency,CCY", '"-1,234",JPY,KWD'),
  groupingConflict: "Date;Description;Amount;Currency\n2026-03-02;Quarzmarkt;-1,200;JPY\n2026-03-03;Quarzmarkt;-12,50;EUR",
  balanceChoices: csv("Date,Description,Amount (GBP),Balance,Balance Currency,Balance CCY", "-10.00,50.00,GBP,EUR"),
  fiveLabels: csv("Date,Description,Amount,Currency,Currency Code,CCY,Währung,Payment Currency", "-10.00,GBP,EUR,USD,CHF,JPY"),
};

export const inertHeadings = ["Value Date", "Total Fees", "Summe Punkte", "Credit Note", "Tax Office", "Inventory Currency", "Source Cost", "Balance Note"];

export function currencyDigitCase(code: string, source: "cell" | "header" | "default" | "choice" | "vote") {
  const stated = source === "cell" || source === "vote";
  const amount = source === "header" ? `Amount (${code})` : "Amount";
  const header = ["Type", "Product", "Started Date", "Completed Date", "Description", amount, "Fee",
    ...(stated ? ["Currency"] : []), "State", "Balance"];
  const balance = code === "KWD" ? '"2,051"' : '"2,000"';
  const record = (date: string, value: string, unit: string) =>
    ["Card Payment", "Current", date, date, "Quarzmarkt", value, '"0,250"', ...(stated ? [unit] : []), "COMPLETED", balance];
  const first = record("2026-03-02", code === "KWD" ? '"-1,234"' : '"-1,200"', source === "cell" ? code : "");
  const rows = source === "vote" ? [first, record("2026-03-03", "-10", code)] : [first];
  const layout = csvLayout(header.join(","), { date: 3, amount: 5, fees: [6], counterparty: [4], balance: header.length - 1 });
  return { text: [header, ...rows].map((row) => row.join(",")).join("\n"), layout,
    options: source === "default" ? { defaultCurrency: code } : source === "choice" ? { assumedCurrency: code } : {} };
}

export function currencyDuplicateCase(code: string, reference = true) {
  const base = ["Date", "Description", "Amount", "Balance", ...(reference ? ["Reference"] : [])];
  const row = ["2026-03-02", "Quarzmarkt", '"-1,200"', '"2,000"', ...(reference ? ["QZ-1"] : [])];
  const named = [...base, "Currency"];
  const columns = { date: 0, text: [1], amount: 2, balance: 3, ...(reference ? { reference: 4 } : {}) };
  const make = (header: string[], data: string[]) => `IBAN,DE02120300000000202051\n${header.join(",")}\n${data.join(",")}`;
  return {
    entries: [["a.csv", make(base, row)], ["b.csv", make(named, [...row, code])]] as const,
    saved: [{ ...csvLayout(base.join(","), columns), name: "Quarzkonto", numberFormat: "de" as const, commaGrouping: "currency" as const },
      { ...csvLayout(named.join(","), columns), name: "Kieselkonto" }],
  };
}

export function* groupingReviewCases() {
  const codes = ["JPY", "KRW", "KWD", "BHD", "EUR", "GBP"];
  for (const [i, first] of codes.entries()) for (const second of codes.slice(i + 1)) {
    for (const source of ["stated", "first proposed", "second proposed"] as const) {
      for (const [a, b] of [["1,200", "1,234"], ["1,234", "1,200"], ["1,200", "12,50"], ["12,50", "1,234"], ["12,50", "12,50"]]) {
        const firstCell = source === "first proposed" ? "N/A" : first;
        const secondCell = source === "second proposed" ? "N/A" : second;
        const options = source === "stated" ? {} : { assumedCurrency: source === "first proposed" ? first : second };
        const text = csv("Date,Description,Amount,Currency", `"-${a}",${firstCell}`, `"-${b}",${secondCell}`);
        const profile = revolutReview([
          `Card,Current,2026-03-02,2026-03-02,Quarzmarkt,"-${a}",0,${firstCell},COMPLETED`,
          `Card,Current,2026-03-03,2026-03-03,Kieselbogen,"-${b}",0,${secondCell},COMPLETED`,
        ].join("\n"));
        yield { name: `${first}/${second} ${a}/${b} ${source}`, codes: [first, second], amounts: [a, b], options, text, profile };
      }
    }
  }
}

export const componentPlaceholderCases = (() => {
  const header = "Date,Description,Amount,Fee,Adjustment";
  const values = ["-", "–", "—", "--", "n/a", "N/A", " N/a ", "  —  "];
  const text = [header, ...values.map((value, i) =>
    `2026-03-${10 + i},Quarzmarkt,-100.00,"${value}","${values.at(-1 - i)}"`),
    "2026-03-20,Kieselbogen,-100.00,2.00,3.00"].join("\n");
  const layout = csvLayout(header, { date: 0, text: [1], amount: 2, fees: [3], addAmounts: [4] });
  return { text, layout,
    unreadable: [
      { text: csv(header, "-100.00,offen,"), component: "fee", column: "Fee" },
      { text: csv(header, "-100.00,,n/a."), component: "addAmount", column: "Adjustment" },
    ] as const };
})();

export const confirmationCsvCases = {
  debitCurrency: csv("Date,Description,Debit (EUR),Credit (GBP),Debit Currency", "10.00,,USD", ",20.00,"),
  creditCurrency: csv("Date,Description,Debit (GBP),Credit (EUR),Credit Currency", "10.00,,", ",20.00,USD"),
  debitWithCode: csv("Date,Description,Debit (EUR),Credit (GBP),Debit Currency,Credit CCY", "10.00,,USD,", ",20.00,,CHF"),
  balanceSign: csv("Date,Description,Amount (GBP),Balance,Balance Currency,Balance CCY", "10.00,100.00,GBP,EUR", "10.00,110.00,GBP,EUR"),
  idVote: csv("Date,Description,Amount,Currency", '"-1,500",GBP', '-9 GBP,GBP').replace("Quarzmarkt", "Quarzmarkt 3.50"),
  profileIdVote: revolutReview([
    'Card,Current,2026-03-02,2026-03-02,Quarzmarkt,"-1,500",0,GBP,COMPLETED',
    'Card,Current,2026-03-03,2026-03-03,Kieselbogen,"KWD -12,50",0,KWD,COMPLETED',
  ].join("\n")),
  sharedFormat: csv("Date,Description,Amount", '"-1,500"'),
  unreadableFee: revolutReview('Card,Current,2026-03-02,2026-03-02,Quarzmarkt,-100,"2,50",GBP,COMPLETED'),
  damagedFee: revolutReview('Card,Current,2026-03-02,2026-03-02,Quarzmarkt,-100,offen,GBP,COMPLETED'),
  shape: csv("Date,Description,Amount (GBP),Fee,Fee Currency,Fee CCY", "-100.00,2.00,EUR,GBP"),
  undeclared: csv("Date,Description,Amount (GBP),Fee,Unit", "-100.00,2.00,EUR"),
  // Both headings carry the bank's own complete currency role.
  oldCurrency: "Date,Description,Amount,Currency,Payment Currency\n2026-03-02,Quarzmarkt,-100.00,GBP,USD",
};
