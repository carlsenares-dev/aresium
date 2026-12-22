// Files with "Debit Amount" and "Credit Amount" columns, by what each one holds: the ones the rule for a labelled pair
// (readers/money-pair.ts) reads as money out and money in, and the ones it leaves to the ordinary guess. Invented payments.
import { readBankText, readingsOfUnknownFile, type CsvLayout, type ReaderOptions } from "../index.js";

export type PairFile = {
  title: string;
  text: string;
  home?: string; // the currency of the reader options, EUR if left out
  layouts?: CsvLayout[]; // layouts saved before the file is read
};
export type ReadAsPair = PairFile & {
  columns: { debit: number; credit: number; balance?: number };
  amounts: string[];
  balances?: string[];
  currencies?: string[];
  sameAsOrdinary?: true; // money both ways with debit on the left: the ordinary guess has these payments in its first reading too
};

const lines = (...all: string[]) => all.join("\n") + "\n";
const DAYS = ["2026-02-03,Fiktiv Markt", "2026-02-04,Fiktiv Werke", "2026-02-05,Fiktiv Cafe", "2026-02-06,Fiktiv Laden"];
const table = (header: string, ...cells: string[]) => lines(`Date,Description,${header}`, ...cells.map((c, i) => `${DAYS[i]},${c}`));
const BOTH = ["12.00,", ",100.00", "3.50,"], READ = ["-12.00", "100.00", "-3.50"];
const PAIR = { debit: 2, credit: 3 };
const both = (title: string, text: string, columns: ReadAsPair["columns"] = PAIR): ReadAsPair =>
  ({ title, text, columns, amounts: READ, sameAsOrdinary: true });
// Beside a column of marks the ordinary guess takes one side only; with credit on the left it refuses the file.
const onlyAsPair = ({ sameAsOrdinary, ...file }: ReadAsPair): ReadAsPair => file;

// One bank's columns with money both ways, only out and only in: `row` writes a line from its two amounts and the balance.
function shape(
  title: string, header: string, columns: ReadAsPair["columns"], row: (day: number, out: string, inn: string, balance: string) => string, text = (v: string) => v,
): ReadAsPair[] {
  const file = (...cells: [string, string, string][]) => lines(header, ...cells.map(([out, inn, balance], i) => row(i + 3, text(out), text(inn), text(balance))));
  return [
    both(`${title}, money both ways`, file(["12.00", "", "1088.00"], ["", "100.00", "1188.00"], ["3.50", "", "1184.50"]), columns),
    { title: `${title}, only money out`, columns, amounts: ["-12.00", "-7.00", "-3.50"],
      text: file(["12.00", "", "1088.00"], ["7.00", "", "1081.00"], ["3.50", "", "1077.50"]) },
    { title: `${title}, only money in`, columns, amounts: ["12.00", "7.00", "3.50"],
      text: file(["", "12.00", "1112.00"], ["", "7.00", "1119.00"], ["", "3.50", "1122.50"]) },
  ];
}

export const READ_AS_PAIR: ReadAsPair[] = [
  ...shape("type, sort code and account before the text",
    "Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance",
    { debit: 5, credit: 6, balance: 7 }, (d, out, inn, balance) => `0${d}/02/2026,DEB,'00-00-00,00000000,FIKTIV MARKT ${d},${out},${inn},${balance}`),
  ...shape("account before the date, category and serial at the end",
    "Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial",
    { debit: 3, credit: 4, balance: 5 }, (d, out, inn, balance) => `000000000001,0${d}/02/2026,FIKTIV MARKT ${d},${out},${inn},${balance},OTHER,`),
  ...shape("a type of marks and a local amount in the same currency after the pair",
    "Posted Account,Posted Transactions Date,Description,Debit Amount,Credit Amount,Balance,Posted Currency,Transaction Type,Local Currency Amount,Local Currency",
    { debit: 3, credit: 4, balance: 5 },
    (d, out, inn, balance) => `000000-00000001,0${d}/02/2026,FIKTIV MARKT ${d},${out},${inn},${balance},EUR,${out ? "Debit" : "Credit"},${out || inn},EUR`).map(onlyAsPair),
  ...shape("value date, zero on the unused side, a long reference number and a closing balance",
    "Date,Narration,Value Date,Debit Amount,Credit Amount,Chq/Ref Number,Closing Balance",
    { debit: 3, credit: 4, balance: 6 }, (d, out, inn, balance) => `0${d}/02/2026,FIKTIV MARKT ${d},0${d}/02/2026,${out || "0.00"},${inn || "0.00"},000060350000000${d},${balance}`),
  ...shape("German, Umsatz Soll and Umsatz Haben", "Buchungstag;Verwendungszweck;Umsatz Soll;Umsatz Haben;Saldo",
    { ...PAIR, balance: 4 }, (d, out, inn, balance) => `0${d}.02.2026;Fiktiv Markt ${d};${out};${inn};${balance}`, (v) => v.replace(".", ",")),

  ...["Amount Debit,Amount Credit", "Soll Betrag,Haben Betrag", "Betrag Soll,Betrag Haben", "Withdrawal Amount,Deposit Amount", "Debit Amount (EUR),Credit Amount (EUR)"]
    .map((header) => both(header, table(header, ...BOTH))),
  both("no balance", table("Debit Amount,Credit Amount", ...BOTH)),
  onlyAsPair(both("credit on the left", table("Credit Amount,Debit Amount", ",12.00", "100.00,", ",3.50"), { debit: 3, credit: 2 })),
  { title: "credit on the left, more money in than out", text: table("Credit Amount,Debit Amount", "100.00,", ",12.00", "3.50,"),
    columns: { debit: 3, credit: 2 }, amounts: ["100.00", "-12.00", "3.50"] },
  both("zero on the unused side beside a long reference number", table("Debit Amount,Credit Amount,Reference No", "12.00,0.00,8000000001", "0.00,100.00,8000000002", "3.50,0.00,8000000003")),
  { title: "a row with only zeros", text: table("Debit Amount,Credit Amount", "12.00,0.00", "0.00,0.00", "0.00,100.00"), columns: PAIR, amounts: ["-12.00", "100.00"], sameAsOrdinary: true },
  { title: "a bare 0 on the unused side", text: table("Debit Amount,Credit Amount", "12.00,0", "0,100.00", "0,20.50", "0,30.00"),
    columns: PAIR, amounts: ["-12.00", "100.00", "20.50", "30.00"] },
  { title: "a bare 0 on the unused side, credit on the left, with a balance", columns: { debit: 3, credit: 2, balance: 4 },
    text: table("Credit Amount,Debit Amount,Balance", "0,12.00,88.00", "100.00,0,188.00", "20.50,0,208.50", "30.00,0,238.50"), amounts: ["-12.00", "100.00", "20.50", "30.00"] },
  { title: "only money out, a bare 0 as every credit", text: table("Debit Amount,Credit Amount", "12.00,0", "7.00,0", "3.50,0"),
    columns: PAIR, amounts: ["-12.00", "-7.00", "-3.50"] },
  both("a currency column", table("Debit Amount,Credit Amount,Currency", "12.00,,EUR", ",100.00,EUR", "3.50,,EUR")),
  both("one currency column for each side", table("Debit Amount,Debit Currency,Credit Amount,Credit Currency", "12.00,EUR,,", ",,100.00,EUR", "3.50,EUR,,"), { debit: 2, credit: 4 }),
  both("an amount column that is always empty", table("Amount,Debit Amount,Credit Amount", ",12.00,", ",,100.00", ",3.50,"), { debit: 3, credit: 4 }),
  both("a creditor id and a card number", table("Debit Amount,Credit Amount,Creditor ID,Credit Card No", "12.00,,4711,1234", ",100.00,,1234", "3.50,,4712,1234")),
  { title: "a pending row with both sides filled", columns: PAIR, amounts: ["-12.00", "100.00"],
    text: table("Debit Amount,Credit Amount,Status", "12.00,,booked", ",100.00,booked", "3.50,3.50,pending") },
  { title: "a pending row with a third decimal", columns: PAIR, amounts: ["-12.00", "350.00"], sameAsOrdinary: true,
    text: table("Debit Amount,Credit Amount,Status", "12.00,,booked", ",350.00,booked", ",1.200,pending") },
  both("a filtered list whose balance fits neither way", table("Debit Amount,Credit Amount,Balance", "12.00,,500.00", ",100.00,900.00", "3.50,,120.00"), { ...PAIR, balance: 4 }),
  { title: "whole balances that move with amounts in cents", columns: PAIR, amounts: ["-12.00", "100.00", "-3.00"], sameAsOrdinary: true,
    text: table("Debit Amount,Credit Amount,Balance", "12.00,,1088", ",100.00,1188", "3.00,,1185") },
  { title: "equal amounts whose balance fits both ways", home: "USD", columns: PAIR, amounts: ["-12.00", "-12.00", "-12.00"],
    text: table("Debit Amount,Credit Amount,Balance", "12.00,,112", "12.00,,124", "12.00,,136") },
  { title: "one balance column beside payments in two currencies", home: "JPY", columns: { ...PAIR, balance: 5 }, amounts: ["-20.00", "5.00", "-10.00"],
    currencies: ["JPY", "USD", "JPY"], sameAsOrdinary: true,
    text: table("Debit Amount,Credit Amount,Currency,Balance", "20.00,,JPY,1000", ",5.00,USD,1020", "10.00,,JPY,1010") },
  { title: "a closing balance on the last row only beside sequential numbers", columns: { ...PAIR, balance: 4 }, amounts: ["-12.00", "-1.00"],
    text: table("Debit Amount,Credit Amount,Balance,Transaction ID", "12.00,,,1000", "1.00,,87.00,1001") },
  { title: "transaction ids that rise by the amounts", columns: PAIR, amounts: ["-1.00", "-1.00"], text: table("Debit Amount,Credit Amount,Transaction ID", "1.00,,1000", "1.00,,1001") },
  { title: "a limit that rises by the amounts", columns: PAIR, amounts: ["-12.00", "-20.00"], text: table("Debit Amount,Credit Amount,Limit", "12.00,,1000", "20.00,,1020") },
  { title: "an exchange rate that falls by an amount", columns: PAIR, amounts: ["-12.00", "-0.10"], text: table("Debit Amount,Credit Amount,Exchange Rate", "12.00,,1.2000", "0.10,,1.1000") },
  { title: "a category that looks like a mark", columns: PAIR, amounts: ["-12.00", "-3.50", "-20.00"], text: table("Debit Amount,Credit Amount,Category", "12.00,,Credit", "3.50,,Shopping", "20.00,,") },
  onlyAsPair(both("marks that agree", table("Debit Amount,Credit Amount,Type", "12.00,,D", ",100.00,C", "3.50,,D"))),
  both("a minus on every debit", table("Debit Amount,Credit Amount", "-12.00,", ",100.00", "-3.50,")),
  { title: "a currency in the credit label only", columns: PAIR, amounts: ["150.00", "20.50"], currencies: ["USD", "USD"], text: table("Debit Amount,Credit Amount (USD)", ",150.00", ",20.50") },

  // Known limits: the labels decide, whatever the other column says.
  { title: "whole balances that rise with each debit under an unknown label", columns: PAIR, amounts: ["-12.00", "-3.50", "-20.00"],
    text: table("Debit Amount,Credit Amount,Available", "12.00,,112.00", "3.50,,115.50", "20.00,,135.50") },
  { title: "a balance under an unknown label", columns: PAIR, amounts: ["-12.00", "-20.00", "-5.50", "100.00"], sameAsOrdinary: true,
    text: table("Debit Amount,Credit Amount,Book value", "-12.00,,988.00", "-20.00,,968.00", "-5.50,,962.50", ",100.00,1062.50") },
  { title: "marks among other words that say the opposite", columns: PAIR, amounts: ["-12.00", "-100.00", "-3.50"],
    text: table("Debit Amount,Credit Amount,Direction", "12.00,,Credit", "100.00,,Credit", "3.50,,Reversal") },
  { title: "a balance that moves by a local amount", columns: { ...PAIR, balance: 7 }, amounts: READ,
    text: table("Debit Amount,Credit Amount,Currency,Local Amount,Local Currency,Balance", "12.00,,USD,-11.00,EUR,989.00", ",100.00,USD,92.00,EUR,1081.00", "3.50,,USD,-3.20,EUR,1077.80") },

  // A currency without decimals.
  { title: "whole yen", home: "JPY", columns: PAIR, amounts: ["-1200.00", "15000.00", "-350.00"], text: table("Debit Amount,Credit Amount", "1200,", ",15000", "350,") },
  { title: "whole yen with commas", home: "JPY", sameAsOrdinary: true, columns: PAIR, amounts: ["-1200.00", "15000.00", "-350.00"], text: table("Debit Amount,Credit Amount", '"1,200",', ',"15,000"', "350,") },
  { title: "whole yen, only money out, with a balance", home: "JPY", columns: { ...PAIR, balance: 4 }, amounts: ["-1200.00", "-350.00"],
    text: table("Debit Amount,Credit Amount,Balance", "1200,,8800", "350,,8450") },
  { title: "whole yen with commas in the balance", home: "JPY", columns: { ...PAIR, balance: 4 }, amounts: ["-12.00", "100.00", "-3.00"], balances: ["1088.00", "1188.00", "1185.00"],
    text: table("Debit Amount,Credit Amount,Balance", '12,,"1,088"', ',100,"1,188"', '3,,"1,185"') },
];

const HEADER = ["Date", "Description", "Debit Amount", "Credit Amount", "Currency"];
export const SAVED_FILE = table("Debit Amount,Credit Amount,Currency", "12.00,,EUR", ",100.00,EUR", "3.50,,EUR");
export const ONE_AMOUNT: CsvLayout = {
  version: 1, name: "Fiktivbank", separator: ",", header: HEADER,
  dateFormat: "YYYY-MM-DD", numberFormat: "en", columns: { date: 0, amount: 2, text: [1], currency: 4 },
};
const semicolons = (header: string, ...rows: string[]) => lines(`Date;Description;${header}`, ...rows);

export const LEFT_TO_THE_ORDINARY_GUESS: PairFile[] = [
  { title: "Debit,Credit", text: table("Debit,Credit", ...BOTH) },
  { title: "Debit,Credit with a balance the other way round", text: table("Debit,Credit,Balance", "12.00,,112.00", ",100.00,12.00", "3.50,,15.50") },
  { title: "an amount word on one side only", text: table("Debit,Credit Amount", ...BOTH) },
  { title: "Debit Amount alone", text: table("Debit Amount", "12.00", "100.00", "3.50") },
  { title: "Debit/Credit beside Credit Amount", text: table("Debit/Credit,Credit Amount", "12.00,", ",100.00", ",3.50") },
  { title: "Amount before the pair", text: table("Amount,Debit Amount,Credit Amount", "-12.00,12.00,", "100.00,,100.00", "-3.50,3.50,") },
  { title: "Amount after the pair", text: table("Debit Amount,Credit Amount,Amount", "12.00,,-12.00", ",100.00,100.00", "3.50,,-3.50") },
  { title: "Net Amount before the pair", text: table("Net Amount,Debit Amount,Credit Amount", "-12.10,12.00,", "99.00,,100.00", "-3.60,3.50,") },
  { title: "Original Amount before the pair", text: table("Original Amount,Debit Amount,Credit Amount", "-13.10,12.00,", "110.00,,100.00", "-3.80,3.50,") },
  { title: "whole numbers beside a fee in cents", text: table("Debit Amount,Credit Amount,Fee", "12,,0.40", ",100,0.10", "3,,0.20") },
  { title: "booked and original currency", text: table("Debit Amount,Credit Amount,Original Debit Amount,Original Credit Amount", "12.00,,13.00,", ",100.00,,110.00", "3.50,,3.80,") },
  { title: "two pairs with the same labels in two currencies", text: table("Debit Amount (EUR),Credit Amount (EUR),Debit Amount (USD),Credit Amount (USD)", "12.00,,13.00,", ",100.00,,110.00", "3.50,,3.80,") },
  { title: "before and after tax", text: table("Betrag Soll,Betrag Haben,Betrag Soll netto,Betrag Haben netto", "11.90,,10.00,", ",119.00,,100.00", "3.57,,3.00,") },
  { title: "both sides filled in every row", text: table("Debit Amount,Credit Amount", "100.00,90.00", "50.00,45.00") },
  { title: "both sides filled in one row", text: table("Debit Amount,Credit Amount", "12.00,", ",100.00", "3.50,1.00") },
  { title: "nothing but zeros", text: table("Debit Amount,Credit Amount", "0.00,0.00", "0.00,", ",0.00") },
  { title: "a cell that is no amount", text: table("Debit Amount,Credit Amount", "12.00,see note", ",100.00", "3.50,") },
  { title: "money in with a minus", text: table("Debit Amount,Credit Amount", "12.00,", ",-100.00", "3.50,") },
  { title: "money out with and without a minus", text: table("Debit Amount,Credit Amount", "12.00,", ",100.00", "-3.50,") },
  { title: "only money out, all with a minus", text: table("Debit Amount,Credit Amount", "-12.00,", "-3.50,") },
  { title: "only money out, all with a minus, a bare 0 as every credit", text: table("Debit Amount,Credit Amount", "-12.00,0", "-3.50,0") },
  { title: "only money out, all with a minus, with a balance", text: table("Debit Amount,Credit Amount,Balance", "-12.00,,988.00", "-3.50,,984.50") },
  { title: "only money out, all with a minus, a balance under an unknown label",
    text: table("Debit Amount,Credit Amount,Book value", "-12.00,,988.00", "-20.00,,968.00", "-5.50,,962.50", "-30.00,,932.50") },
  { title: "money out with a plus", text: table("Debit Amount,Credit Amount", "+12.00,", ",100.00", "+3.50,") },
  { title: "marks that say the opposite", text: table("Debit Amount,Credit Amount,D/C", "12.00,,C", ",100.00,D", "3.50,,C") },
  { title: "marks that say the opposite and another word in a pending row", text: table("Debit Amount,Credit Amount,Direction,Status", "12.00,,C,booked", ",100.00,D,booked", "3.50,,Reversal,pending") },
  { title: "a balance the other way round", text: table("Debit Amount,Credit Amount,Balance", "12.00,,112.00", ",100.00,12.00", "3.50,,15.50") },
  { title: "a balance the other way round, only money out", text: table("Debit Amount,Credit Amount,Balance", "12.00,,112.00", "3.50,,115.50") },
  { title: "whole balances the other way round beside amounts in cents", text: table("Credit Amount,Debit Amount,Balance", "100.00,,1000", ",20.00,1020", "150.00,,870") },
  { title: "whole balances with commas the other way round", text: table("Debit Amount,Credit Amount,Balance", '12.00,,"1,112"', ',100.00,"1,012"', '3.00,,"1,015"') },
  { title: "whole yen, a balance with commas the other way round", home: "JPY", text: table("Debit Amount,Credit Amount,Balance", '12,,"1,112"', ',100,"1,012"', '3,,"1,015"') },
  { title: "a currency in each label", text: table("Debit Amount (EUR),Credit Amount (USD)", ...BOTH) },
  { title: "a currency in each cell", text: table("Debit Amount,Credit Amount", "12.00 EUR,", ",100.00 USD", "3.50 EUR,") },
  { title: "a currency column for each side that differ", text: table("Debit Amount,Debit Currency,Credit Amount,Credit Currency", "12.00,EUR,,USD", ",EUR,100.00,USD", "3.50,EUR,,USD") },

  // Whole numbers in a currency with decimals.
  { title: "whole euros", text: table("Debit Amount,Credit Amount", "12,", ",1200", "3,") },
  { title: "whole euros, only money out", text: table("Debit Amount,Credit Amount", "12,", "3,") },
  { title: "whole euros with a bare 0 on the unused side", text: table("Debit Amount,Credit Amount", "12,0", "0,1200", "3,0") },
  { title: "whole euros with a dot and a bare 0 on the unused side", text: semicolons("Debit Amount;Credit Amount", "2026-01-03;Fiktiv Markt;-12,50;0", "2026-01-04;Fiktiv Werke;0;1.500", "2026-01-05;Fiktiv Cafe;-3,50;0") },
  { title: "whole euros with a comma", text: table("Debit Amount,Credit Amount", '"1,200",', ',"15,000"', "350,") },
  { title: "whole euros with a dot beside a date in the text", text: semicolons("Debit Amount;Credit Amount", "2026-01-03;Miete 24.12;1.200;", "2026-01-04;Refund;;350") },
  { title: "whole euros with a dot in a pending row", text: semicolons("Debit Amount;Credit Amount;Status", "2026-01-03;Rent;12;;booked", "2026-01-04;Refund;;350;booked", "2026-01-05;Coffee;;1.200;pending") },
  { title: "whole euros with whole balances", text: table("Debit Amount,Credit Amount,Balance", "12,,112", ",100,12") },
  { title: "a whole credit with a dot beside debits in cents", text: semicolons("Debit Amount;Credit Amount", "2026-01-03;Fiktiv Markt;-12,50;", "2026-01-04;Fiktiv Werke;;1.500", "2026-01-05;Fiktiv Cafe;-3,50;") },
  { title: "a whole credit with a dot and no text column", text: lines("Date;Payee;Debit Amount;Credit Amount", "2026-01-03;Fiktiv Markt;-12,50;", "2026-01-04;Fiktiv Werke;;1.500", "2026-01-05;Fiktiv Cafe;-3,50;") },
  { title: "a whole credit with a dot under a label with a currency", text: semicolons("Debit Amount (EUR);Credit Amount (EUR)", "2026-01-03;Fiktiv Markt;-12,50;", "2026-01-04;Fiktiv Werke;;1.500", "2026-01-05;Fiktiv Cafe;-3,50;") },
  { title: "a note in a pending row and no text column", text: lines("Date;Merchant;Debit Amount;Credit Amount;Status", "2026-02-03;Fiktiv Markt;-12,50;;booked", "2026-02-05;Fiktiv Cafe;-3,50;;booked", "2026-02-06;Fiktiv Werke;;Awaiting settlement;pending") },
  { title: "yen in a currency column, the reader options in euros", text: table("Debit Amount,Credit Amount,Currency", '"1,200",,JPY', ',"15,000",JPY', "350,,JPY") },

  // Layouts saved, known or shared before.
  { title: "a saved layout with one amount column", text: SAVED_FILE, layouts: [ONE_AMOUNT] },
  { title: "a saved layout corrected to money out", text: SAVED_FILE, layouts: [{ ...ONE_AMOUNT, invertSign: true }] },
  { title: "a saved pair with its sides swapped", text: SAVED_FILE, layouts: [{ ...ONE_AMOUNT, columns: { date: 0, debit: 3, credit: 2, text: [1], currency: 4 } }] },
  { title: "a known bank with currencies in its Debit and Credit labels", text: lines(
    "Booking date;Value date;Transaction Type;Beneficiary / Originator;Payment Details;IBAN;Debit (USD);Credit (USD)",
    "01/30/2024;01/30/2024;SEPA-Direct Debit;Fiktiv Strom;Abschlag;;-54.00;", "01/26/2024;01/26/2024;SEPA-Credit Transfer;Fiktiv Werke;Gehalt;;;1,800.00") },
  { title: "a shared layout with one signed amount", text: table("Amount,Currency", "-8.60,EUR", "120.50,EUR"),
    layouts: [{ ...ONE_AMOUNT, header: ["Date", "Description", "Amount", "Currency"], columns: { date: 0, amount: 2, text: [1], currency: 3 } }] },
];

export const optionsOf = ({ home = "EUR" }: PairFile): ReaderOptions => ({ defaultCurrency: home });

export type PairRecord = { asks: unknown; readings: string[]; payments: string[] } | { refused: string };

// What a person gets from a file: the guess, the readings offered, and the payments with their ids once the first reading
// is confirmed (or as a layout saved before reads them).
export function recordOf({ text, layouts = [] }: PairFile, options?: ReaderOptions): PairRecord {
  try {
    const first = readBankText(text, layouts, options);
    const offered = readingsOfUnknownFile(new TextEncoder().encode(text), layouts, options);
    const guess = first.needsLayout;
    const confirmed = guess && offered[0] ? readBankText(text, [JSON.parse(JSON.stringify(offered[0].layout))], options) : first;
    return {
      asks: guess ? { columns: guess.layout?.columns ?? null, numbers: guess.layout?.numberFormat, unsure: guess.unsure, missing: guess.missing, confidence: guess.confidence } : null,
      readings: offered.map(({ layout, reason, preview }) => [reason, JSON.stringify(layout.columns), layout.numberFormat, layout.commaGrouping, layout.invertSign, preview.map((t) => t.amount)].join(" ")),
      payments: confirmed.transactions.map((t) => [t.bookingDate, t.amount, t.currency, t.balance, t.counterparty, t.description, t.externalId].join("|")),
    };
  } catch (error) { return { refused: (error as { code?: string }).code ?? String(error) }; }
}

// What fixtures/debit-credit.json holds: every file without reader options, and with them where that stays the same.
export function recording(): string {
  const entry = (file: PairFile, withOptions: boolean) =>
    [file.title, { withoutOptions: recordOf(file), ...(withOptions ? { withOptions: recordOf(file, optionsOf(file)) } : {}) }];
  return JSON.stringify(Object.fromEntries([...READ_AS_PAIR.map((file) => entry(file, file.sameAsOrdinary === true)),
    ...LEFT_TO_THE_ORDINARY_GUESS.map((file) => entry(file, true))]), null, 1);
}
