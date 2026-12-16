// Bank CSV layouts. Sources point to parser implementations at fixed revisions.
// Each profile describes any assumptions about columns or variants under unconfirmed.
// Fictional statements for each layout live in src/engine/fixtures/banks/.
import type { BankProfile } from "./profiles.js";

const GH = "https://github.com/";
export const TRADE_REPUBLIC_MATCH = ["datetime", "date", "category", "type", "amount", "currency", "transaction_id"] as const;

export const BANK_PROFILES: readonly BankProfile[] = [
  {
    id: "sparkasse-camt",
    bank: "Sparkasse",
    variant: "CSV-CAMT V2 / V8",
    sources: [
      `${GH}omarkohl/ofxstatement-sparkasse-freiburg/blob/9e3213ce80bd73084b233cea2b925fd0b93d3a04/src/ofxstatement/plugins/germany_sparkasse_freiburg.py`,
    ],
    separator: ";",
    match: ["Auftragskonto", "Buchungstag", "Valutadatum", "Buchungstext", "Verwendungszweck", "Kundenreferenz (End-to-End)",
      "Beguenstigter/Zahlungspflichtiger", "Kontonummer/IBAN", "Betrag", "Info"],
    dateFormat: ["DD.MM.YY", "DD.MM.YYYY"],
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Valutadatum", amount: "Betrag", counterparty: ["Beguenstigter/Zahlungspflichtiger"],
      text: ["Verwendungszweck"], kind: "Buchungstext", iban: "Kontonummer/IBAN", accountIban: "Auftragskonto",
      currency: "Waehrung", status: "Info",
    },
    skipStatus: ["vorgemerkt"],
  },
  {
    id: "sparkasse-mt940",
    bank: "Sparkasse",
    variant: "CSV-MT940",
    sources: [],
    unconfirmed: "No verified format source. This layout expects the year in each booking date. Rows with day and month alone are skipped.",
    separator: ";",
    match: ["Auftragskonto", "Buchungstag", "Valutadatum", "Buchungstext", "Verwendungszweck", "Beguenstigter/Zahlungspflichtiger",
      "Kontonummer", "BLZ", "Betrag", "Info"],
    dateFormat: ["DD.MM.YY", "DD.MM.YYYY"],
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Valutadatum", amount: "Betrag", counterparty: ["Beguenstigter/Zahlungspflichtiger"],
      text: ["Verwendungszweck"], kind: "Buchungstext", iban: "Kontonummer", accountIban: "Auftragskonto",
      currency: "Waehrung", status: "Info",
    },
    skipStatus: ["vorgemerkt"],
  },
  {
    // Sparda files identify the bank in the account holder’s bank column.
    id: "volksbank",
    bank: "VR Bank", // Volksbanken and Raiffeisenbanken
    variant: "Atruvia CSV, since 2022",
    sources: [
      `${GH}Fjanks/beancount-importer-volksbank/blob/6d3d0539a1b17f9959abf49f6475a0416e448a57/beancount_importer_volksbank/__init__.py`,
    ],
    unconfirmed: "Sparda variants are assumed to use the same columns.",
    separator: ";",
    match: ["IBAN Auftragskonto", "Buchungstag", "Name Zahlungsbeteiligter", "Betrag"],
    bankInColumn: { column: "Bankname Auftragskonto", names: ["Sparda-Bank"] },
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Valutadatum", amount: "Betrag", sign: "Soll/Haben", counterparty: ["Name Zahlungsbeteiligter"],
      text: ["Verwendungszweck"], kind: "Buchungstext", iban: "IBAN Zahlungsbeteiligter", accountIban: "IBAN Auftragskonto",
      balance: "Saldo nach Buchung", currency: ["Waehrung", "Währung"],
    },
    reader: "vrbank",
  },
  {
    id: "volksbank-2021",
    bank: "VR Bank", // Volksbanken and Raiffeisenbanken
    variant: "Fiducia CSV, 2021–2022",
    sources: [
      `${GH}Fjanks/beancount-importer-volksbank/blob/6d3d0539a1b17f9959abf49f6475a0416e448a57/beancount_importer_volksbank/__init__.py`,
    ],
    unconfirmed: "The number of preamble and total rows may vary.",
    separator: ";",
    match: ["Buchungstag", "Valuta", "Textschlüssel", "Primanota", "Zahlungsempfänger", "Vorgang/Verwendungszweck", "Umsatz", "Soll/Haben"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Valuta", amount: "Umsatz", sign: "Soll/Haben", counterparty: ["Zahlungsempfänger"],
      text: ["Vorgang/Verwendungszweck"], iban: "ZahlungsempfängerIBAN", currency: "Währung", status: "Kundenreferenz",
    },
    skipStatus: ["anfangssaldo", "endsaldo"], // the opening and closing balance lines below the table
  },
  {
    id: "volksbank-classic",
    bank: "VR Bank", // Volksbanken and Raiffeisenbanken
    variant: "Fiducia CSV, until 2021",
    sources: [
      `${GH}Fjanks/beancount-importer-volksbank/blob/6d3d0539a1b17f9959abf49f6475a0416e448a57/beancount_importer_volksbank/__init__.py`,
    ],
    separator: ";",
    match: ["Buchungstag", "Valuta", "Auftraggeber/Zahlungsempfänger", "Empfänger/Zahlungspflichtiger", "Vorgang/Verwendungszweck", "Umsatz"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Valuta", amount: "Umsatz", sign: 12, // the S/H column has a blank name
      counterparty: ["Empfänger/Zahlungspflichtiger"], text: ["Vorgang/Verwendungszweck"], iban: "IBAN",
      currency: "Währung", status: "Kundenreferenz",
    },
    skipStatus: ["anfangssaldo", "endsaldo"],
  },
  {
    id: "ing",
    bank: "ING",
    variant: "Umsatzanzeige",
    sources: [
      `${GH}siddhantgoel/beancount-ing/blob/c2e77c50c367e8adfa5d46d7a7c1c192109dd2f9/beancount_ing/ec.py`,
    ],
    unconfirmed: "The Referenz column has no uniqueness guarantee and is excluded from ids.",
    separator: ";",
    match: ["Buchung", "Auftraggeber/Empfänger", "Buchungstext", "Verwendungszweck", "Betrag"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchung", valueDate: ["Wertstellungsdatum", "Valuta"], amount: "Betrag", counterparty: ["Auftraggeber/Empfänger"],
      text: ["Verwendungszweck"], kind: "Buchungstext", balance: "Saldo",
      currency: ["Währung (2)", "Währung"], // with a balance, the first "Währung" is the balance's
    },
  },
  {
    id: "dkb",
    bank: "DKB",
    variant: "Girokonto, since 2023",
    sources: [],
    unconfirmed: "No verified format source. Column names and formats need confirmation.",
    separator: [";", ","],
    match: ["Buchungsdatum", "Wertstellung", "Status", "Zahlungspflichtige*r", "Zahlungsempfänger*in", "Verwendungszweck", "Umsatztyp"],
    dateFormat: ["DD.MM.YY", "DD.MM.YYYY"],
    numberFormat: "de",
    columns: {
      date: "Buchungsdatum", valueDate: "Wertstellung", amount: ["Betrag (€)", "Betrag"], payer: "Zahlungspflichtige*r",
      payee: "Zahlungsempfänger*in", text: ["Verwendungszweck"], iban: "IBAN", status: "Status",
    },
    skipStatus: ["vorgemerkt"],
  },
  {
    id: "dkb-old",
    bank: "DKB",
    variant: "Girokonto, until 2023",
    sources: [
      `${GH}siddhantgoel/beancount-dkb/blob/311828e3760e8091d450cc3fc52afa714fa9b376/beancount_dkb/extractors/ec.py`,
    ],
    separator: ";",
    match: ["Buchungstag", "Wertstellung", "Buchungstext", "Auftraggeber / Begünstigter", "Verwendungszweck", "Kontonummer", "BLZ", "Betrag (EUR)"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Wertstellung", amount: "Betrag (EUR)", counterparty: ["Auftraggeber / Begünstigter"],
      text: ["Verwendungszweck"], kind: "Buchungstext", iban: "Kontonummer", status: "Buchungstext",
    },
    skipStatus: ["tagessaldo"], // balance lines, not payments
  },
  {
    id: "dkb-visa",
    bank: "DKB Visa",
    variant: "Kreditkarte, since 2023",
    sources: [],
    unconfirmed: "No verified format source. Date format and purchase signs are assumed to follow the current account layout.",
    separator: [";", ","],
    match: ["Belegdatum", "Wertstellung", "Status", "Beschreibung", "Umsatztyp", ["Betrag (€)", "Betrag"]],
    dateFormat: ["DD.MM.YY", "DD.MM.YYYY"],
    numberFormat: "de",
    columns: {
      date: "Belegdatum", valueDate: "Wertstellung", amount: ["Betrag (€)", "Betrag"], counterparty: ["Beschreibung"],
      status: "Status",
    },
    skipStatus: ["vorgemerkt"],
  },
  {
    id: "dkb-visa-old",
    bank: "DKB Visa",
    variant: "Kreditkarte, until 2023",
    sources: [
      `${GH}siddhantgoel/beancount-dkb/blob/311828e3760e8091d450cc3fc52afa714fa9b376/beancount_dkb/extractors/credit.py`,
    ],
    separator: ";",
    match: ["Umsatz abgerechnet und nicht im Saldo enthalten", "Wertstellung", "Belegdatum", "Beschreibung", "Betrag (EUR)"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: { date: "Belegdatum", valueDate: "Wertstellung", amount: "Betrag (EUR)", counterparty: ["Beschreibung"] },
  },
  {
    id: "comdirect",
    bank: "comdirect",
    variant: "Girokonto",
    sources: [
      `${GH}leolabs/you-need-a-parser/blob/cacad521a503c0b905bd350cffe4a6dec6930ee7/packages/ynap-parsers/src/de/comdirect/comdirect.ts`,
      `${GH}pb-/beancount-comdirect/blob/4df0fec5906b91e0072c2381e3790fcd325359c7/beancount_comdirect/accounts.py`,
    ],
    separator: ";",
    match: ["Buchungstag", "Wertstellung (Valuta)", "Vorgang", "Buchungstext", "Umsatz in EUR"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: { date: "Buchungstag", valueDate: "Wertstellung (Valuta)", amount: "Umsatz in EUR", text: ["Buchungstext"], kind: "Vorgang" },
    labelledText: {
      labels: ["Auftraggeber", "Empfänger", "Zahlungspflichtiger", "Kto/IBAN", "BLZ/BIC", "Buchungstext", "Ref"],
      counterparty: ["Empfänger", "Zahlungspflichtiger", "Auftraggeber"],
      text: ["Buchungstext"],
    },
  },
  {
    id: "comdirect-visa",
    bank: "comdirect Visa",
    variant: "Kreditkarte",
    sources: [],
    unconfirmed: "No verified format source. Only the card section is supported. A combined file has multiple accounts.",
    separator: ";",
    match: ["Buchungstag", "Umsatztag", "Vorgang", "Referenz", "Buchungstext", "Umsatz in EUR"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: { date: "Umsatztag", valueDate: "Buchungstag", amount: "Umsatz in EUR", counterparty: ["Buchungstext"], status: "Buchungstag" },
    skipStatus: ["offen"],
  },
  {
    id: "commerzbank",
    bank: "Commerzbank",
    sources: [
      `${GH}siddhantgoel/beancount-commerzbank/blob/604772fcb4e7dc26cf0382990622247cba758e7d/beancount_commerzbank/ec.py`,
    ],
    separator: ";",
    match: ["Buchungstag", "Wertstellung", "Umsatzart", "Buchungstext", "Betrag", "Währung"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Wertstellung", amount: "Betrag", text: ["Buchungstext"], kind: "Umsatzart",
      currency: "Währung", accountIban: ["IBAN Kontoinhaber", "IBAN Auftraggeberkonto"], // the account's own IBAN
    },
    labelledText: { labels: ["End-to-End-Ref", "Mandatsref", "Gläubiger-ID"], counterparty: [], text: [""] },
  },
  {
    id: "deutsche-bank",
    bank: "Deutsche Bank",
    variant: "since 2023 at Postbank, 2025 at Deutsche Bank",
    sources: [],
    unconfirmed: "No verified format source. Column names and formats need confirmation.",
    separator: ";",
    match: ["Buchungstag", "Wert", "Umsatzart", "Begünstigter / Auftraggeber", "Verwendungszweck", "IBAN / Kontonummer", "Betrag", "Soll", "Haben"],
    bankInPreamble: ["Postbank", "Deutsche Bank"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Wert", amount: "Betrag", counterparty: ["Begünstigter / Auftraggeber"],
      text: ["Verwendungszweck"], kind: "Umsatzart", iban: "IBAN / Kontonummer", currency: "Währung",
    },
  },
  {
    id: "deutsche-bank-old",
    bank: "Deutsche Bank",
    variant: "until 2025",
    sources: [
      `${GH}BananaAccounting/Germany/blob/ff42561a7dbe2a70a7791bb9aba993eebdb48b98/importApps/deutschebank_import_bank_statement_csv/ch.banana.germany.import.deutschebank.js`,
    ],
    separator: ";",
    match: ["Buchungstag", "Wert", "Umsatzart", "Begünstigter / Auftraggeber", "Verwendungszweck", "IBAN", "Soll", "Haben"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungstag", valueDate: "Wert", debit: "Soll", credit: "Haben", counterparty: ["Begünstigter / Auftraggeber"],
      text: ["Verwendungszweck"], kind: "Umsatzart", iban: "IBAN", currency: "Währung",
    },
  },
  {
    id: "deutsche-bank-old-en",
    bank: "Deutsche Bank",
    variant: "until 2025, English",
    sources: [],
    unconfirmed: "No verified format source. Column names and formats need confirmation.",
    separator: ";",
    match: ["Booking date", "Value date", "Transaction Type", "Beneficiary / Originator", "Payment Details", "Debit", "Credit"],
    dateFormat: "MM/DD/YYYY",
    numberFormat: "en",
    columns: {
      date: "Booking date", valueDate: "Value date", debit: "Debit", credit: "Credit", counterparty: ["Beneficiary / Originator"],
      text: ["Payment Details"], kind: "Transaction Type", iban: "IBAN", currency: "Currency",
    },
  },
  {
    id: "postbank-old",
    bank: "Postbank",
    variant: "Umsatzauskunft, until 2023",
    sources: [],
    unconfirmed: "No verified format source. Column names and formats need confirmation.",
    separator: ";",
    // The booked table (the upcoming payments above it have no value date and no balance column).
    match: ["Buchungsdatum", "Wertstellung", "Umsatzart", "Buchungsdetails", "Auftraggeber", "Empfänger", "Betrag (€)", "Saldo (€)"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungsdatum", valueDate: "Wertstellung", amount: "Betrag (€)", payer: "Auftraggeber", payee: "Empfänger",
      text: ["Buchungsdetails"], kind: "Umsatzart", balance: "Saldo (€)",
    },
  },
  {
    id: "n26",
    bank: "N26",
    variant: "since 2023",
    sources: [],
    unconfirmed: "No verified format source. Only the English column names are specified.",
    separator: ",",
    match: ["Booking Date", "Value Date", "Partner Name", "Partner Iban", "Type", "Payment Reference", "Amount (EUR)"],
    dateFormat: "YYYY-MM-DD",
    numberFormat: "en",
    columns: {
      date: "Booking Date", valueDate: "Value Date", amount: "Amount (EUR)", counterparty: ["Partner Name"], iban: "Partner Iban",
      text: ["Payment Reference"],
    },
  },
  {
    id: "n26-old",
    bank: "N26",
    variant: "until 2023",
    sources: [
      `${GH}siddhantgoel/beancount-n26/blob/e53796b58805f8396be4002ac373e0e89f613c58/beancount_n26/__init__.py`,
    ],
    unconfirmed: "The German date and number columns accept either format.",
    separator: ",",
    match: [["Date", "Datum"], ["Payee", "Empfänger"], ["Account number", "Kontonummer"], ["Transaction type", "Transaktionstyp"],
      ["Payment reference", "Verwendungszweck"], ["Amount (EUR)", "Betrag (EUR)"]],
    dateFormat: ["YYYY-MM-DD", "DD.MM.YYYY"],
    numberFormat: "either",
    columns: {
      date: ["Date", "Datum"], amount: ["Amount (EUR)", "Betrag (EUR)"], counterparty: [["Payee", "Empfänger"]],
      iban: ["Account number", "Kontonummer"], text: [["Payment reference", "Verwendungszweck"]],
    },
  },
  {
    id: "revolut",
    bank: "Revolut",
    sources: [
      `${GH}kelvan/money_parser_rs/blob/31343cbc104ff50e947c924f056af96b5c959fd8/src/locale/revolut.rs`,
      `${GH}martinzoeller/revolut-grab-exporter/blob/3c172232391bdaaca8fd83e9fdc72d5c14d31036/internal/infrastructure/csv/reader.go`,
    ],
    unconfirmed: "Only completed and abgeschlossen identify booked rows.",
    separator: ",",
    match: [["Type", "Art"], ["Product", "Produkt"], ["Started Date", "Datum des Beginns"], ["Completed Date", "Datum des Abschlusses"],
      ["Description", "Beschreibung"], ["Amount", "Betrag"], ["State", "Status"]],
    dateFormat: "YYYY-MM-DD",
    numberFormat: "en",
    columns: {
      date: ["Started Date", "Datum des Beginns"], valueDate: ["Completed Date", "Datum des Abschlusses"],
      amount: ["Amount", "Betrag"], fees: [["Fee", "Gebühr"]], counterparty: [["Description", "Beschreibung"]],
      balance: ["Balance", "Kontostand"], currency: ["Currency", "Währung"], status: ["State", "Status"],
    },
    keepStatus: ["completed", "abgeschlossen"], // pending, reverted and declined rows moved no money (yet)
  },
  {
    id: "trade-republic",
    bank: "Trade Republic",
    variant: "Transaktionsexport, since 2026",
    sources: [
      `${GH}portfolio-performance/portfolio/blob/2a0ef52a93882c0845596b2c6b834e54f592b7ec/name.abuchen.portfolio/src/name/abuchen/portfolio/datatransfer/traderepublic/TradeRepublicCSVExtractor.java`,
    ],
    unconfirmed: "The semicolon variant omits the merchant category code.",
    separator: [",", ";"],
    match: [...TRADE_REPUBLIC_MATCH],
    dateFormat: "YYYY-MM-DD",
    numberFormat: "en",
    columns: {
      date: "date", valueDate: "value_date", amount: "amount", addAmounts: ["fee", "tax"], counterparty: ["counterparty_name", "name"],
      iban: "counterparty_iban", text: ["payment_reference", "description"], currency: "currency",
      reference: "transaction_id",
    },
  },
  {
    id: "consorsbank",
    bank: "Consorsbank",
    sources: [],
    unconfirmed: "No verified format source. Column names and formats need confirmation.",
    separator: ";",
    match: ["Buchung", "Valuta", "Sender / Empfänger", ["IBAN", "IBAN / Konto-Nr."], "Buchungstext", "Verwendungszweck",
      ["Betrag", "Betrag in EUR"]],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchung", valueDate: "Valuta", amount: ["Betrag", "Betrag in EUR"], counterparty: ["Sender / Empfänger"],
      iban: ["IBAN", "IBAN / Konto-Nr."], text: ["Verwendungszweck"], kind: "Buchungstext", currency: "Währung",
    },
  },
  {
    id: "c24",
    bank: "C24",
    variant: "Smartkonto",
    sources: [
      `${GH}anydef/finreport/blob/bb6aea2c1d14731880d37e94b69d331021b99da8/finreport-rs/c24-csv/src/parser.rs`,
    ],
    separator: ",",
    match: ["Transaktionstyp", "Buchungsdatum", "Betrag", "Zahlungsempfänger", "Verwendungszweck", "Beschreibung"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungsdatum", amount: "Betrag", counterparty: ["Zahlungsempfänger"], iban: "IBAN",
      text: ["Verwendungszweck", "Beschreibung"], kind: "Transaktionstyp",
    },
  },
  {
    id: "amex",
    bank: "American Express",
    sources: [
      `${GH}Galaxy102/openbank-transactions-to-hibiscus/blob/a1c79ef55b38e991a06588267c2a00cb79ead0ca/loaders/amex.py`,
    ],
    unconfirmed: "Pending rows and English column titles need confirmation.",
    separator: ",",
    match: ["Datum", "Beschreibung", "Karteninhaber", "Konto #", "Betrag", "Betreff"],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "de",
    columns: { date: "Datum", amount: "Betrag", counterparty: ["Beschreibung"], reference: "Betreff" },
    invertSign: true, // purchases are positive, payments to the card negative
  },
  {
    id: "targobank",
    bank: "Targobank",
    variant: "Girokonto",
    sources: [
      `${GH}Notausstieg0309/MoneyWatch/blob/200101565c93e35ff8a72df8cf3d7a933b2024e4/src/moneywatch/import_plugins/targobank.py`,
    ],
    separator: ";",
    match: [],
    headerless: { columnCount: 7, ibanColumn: 6 },
    dateFormat: "DD.MM.YYYY",
    numberFormat: "either", // allow both -5,00 and -5.00
    columns: { date: 0, text: [1], debit: 2, credit: 3, accountIban: 6 },
  },
  {
    id: "barclays",
    bank: "Barclays",
    variant: "Excel export",
    sources: [
      `${GH}sercxanto/go-homebank-csv/blob/5c20f3ed964ceca073fa832f54406703729399ae/pkg/parser/barclaycard.go`,
    ],
    unconfirmed: "The first Buchungsdatum column is assumed to be the purchase date.",
    separator: [";", ","],
    match: ["Referenznummer", "Buchungsdatum", "Betrag", "Beschreibung", "Typ", "Status", "Kartennummer"],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "de",
    columns: {
      date: "Buchungsdatum", valueDate: "Buchungsdatum (2)", amount: "Betrag", counterparty: ["Beschreibung"],
      text: [["Details", "Händlerdetails"]], kind: "Typ", reference: "Referenznummer", status: "Status",
    },
    skipStatus: ["vorgemerkt"],
  },
];

// The currencies declared by exports whose layouts have no currency column.
const euroExports = new Set([
  "dkb", "dkb-old", "dkb-visa", "dkb-visa-old", "comdirect", "comdirect-visa", "postbank-old",
  "n26", "n26-old", "c24", "amex", "targobank", "barclays",
]);

export const declaredProfileCurrency = (id: string | undefined): string | undefined =>
  id !== undefined && euroExports.has(id) ? "EUR" : undefined;
