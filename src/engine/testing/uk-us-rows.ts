import type { TransferPayment } from "../sorting/transfers.js";

// Made-up payments as UK and US banks print them, for the sorting tests and scripts/sorting-parity.ts. Bank texts
// only: what each row should sort as is written in the tests. The texts follow the forms these banks' CSV layouts
// carry (Monzo's Name and Description, Lloyds' and Barclays' descriptions, Chase's and Bank of America's descriptions);
// every name of a person, employer, landlord, reference and town is invented. The rows carry no `homeAtImport`: a test
// adds it where it means an import made under a GBP or USD home.

export type MadeUpRow = { id: string; payment: TransferPayment };

// Monzo's personal CSV header, 18 columns.
const MONZO_COLUMNS = [
  "Transaction ID", "Date", "Time", "Type", "Name", "Emoji", "Category", "Amount", "Currency", "Local amount",
  "Local currency", "Notes and #tags", "Address", "Receipt", "Description", "Category split", "Money Out", "Money In",
] as const;

const twoDecimals = (amount: number) => amount.toFixed(2);

function monzo(id: string, date: string, type: string, name: string, description: string, amount: number,
  extra: { category?: string; local?: [number, string]; columns?: readonly string[] } = {}): MadeUpRow {
  const [localAmount, localCurrency] = extra.local ?? [amount, "GBP"];
  const cells: Record<string, string> = {
    "Transaction ID": `tx_0000Fict${id.replace(/\W/g, "").slice(-14).padStart(14, "0")}`,
    "Date": `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`, "Time": "12:30:00", "Type": type, "Name": name,
    "Emoji": "", "Category": extra.category ?? "General", "Amount": twoDecimals(amount), "Currency": "GBP",
    "Local amount": twoDecimals(localAmount), "Local currency": localCurrency, "Notes and #tags": "", "Address": "",
    "Receipt": "", "Description": description, "Category split": "",
    "Money Out": amount < 0 ? twoDecimals(amount) : "", "Money In": amount > 0 ? twoDecimals(amount) : "",
    "Balance": "1000.00", "Balance currency": "GBP",
  };
  const raw = Object.fromEntries((extra.columns ?? MONZO_COLUMNS).map((column) => [column, cells[column] ?? ""]));
  return { id, payment: { source: "bank", account: "monzo", date, amount, currency: "GBP", counterparty: name, description,
    externalId: raw["Transaction ID"], raw } };
}

// Lloyds: one description, the type in its own column, debit and credit apart.
function lloyds(id: string, date: string, type: string, description: string, amount: number): MadeUpRow {
  const raw = {
    "Transaction Date": `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`, "Transaction Type": type,
    "Sort Code": "'30-00-00", "Account Number": "00000000", "Transaction Description": description,
    "Debit Amount": amount < 0 ? twoDecimals(-amount) : "", "Credit Amount": amount > 0 ? twoDecimals(amount) : "",
    "Balance": "1000.00",
  };
  return { id, payment: { source: "bank", account: "lloyds", date, amount, currency: "GBP", description, raw } };
}

// Barclays: the payee padded to 22 characters, a TAB, the reference, a TAB.
function barclays(id: string, date: string, subcategory: string, payee: string, reference: string, amount: number): MadeUpRow {
  const memo = `${payee.padEnd(22, " ")}\t${reference}\t`;
  const raw = { Number: "0", Date: `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`,
    Account: "20-00-00 00000000", Amount: twoDecimals(amount), Subcategory: subcategory, Memo: memo };
  return { id, payment: { source: "bank", account: "barclays", date, amount, currency: "GBP", description: memo, raw } };
}

// Chase checking: one description, its Details and Type columns.
function chase(id: string, date: string, type: string, description: string, amount: number): MadeUpRow {
  const raw = { Details: amount < 0 ? "DEBIT" : "CREDIT", "Posting Date": `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}`,
    Description: description, Amount: twoDecimals(amount), Type: type, Balance: "1000.00", "Check or Slip #": "" };
  return { id, payment: { source: "bank", account: "chase", date, amount, currency: "USD", description, raw } };
}

// Chase credit card: purchases negative, a payment to the card positive.
function chaseCard(id: string, date: string, description: string, category: string, amount: number): MadeUpRow {
  const day = `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}`;
  const raw = { "Transaction Date": day, "Post Date": day, Description: description, Category: category,
    Type: amount < 0 ? "Sale" : "Payment", Amount: twoDecimals(amount), Memo: "" };
  return { id, payment: { source: "bank", account: "chase-card", date, amount, currency: "USD", description, raw } };
}

// Bank of America checking: one description.
function bofa(id: string, date: string, description: string, amount: number): MadeUpRow {
  const raw = { Date: `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}`, Description: description,
    Amount: twoDecimals(amount), "Running Bal.": "1,000.00" };
  return { id, payment: { source: "bank", account: "bofa", date, amount, currency: "USD", description, raw } };
}

const MONZO_15_COLUMNS = MONZO_COLUMNS.filter((column) => !["Category split", "Money Out", "Money In"].includes(column));
const MONZO_20_COLUMNS = [...MONZO_COLUMNS, "Balance", "Balance currency"];

export const UK_ROWS: readonly MadeUpRow[] = [
  // Monzo: the cleaned merchant name in Name, the card descriptor in Description.
  monzo("uk-monzo-sainsburys", "2026-11-02", "Card payment", "Sainsbury's", "SAINSBURYS S/MKTS      QUARZFORD     GBR", -23.45, { category: "Groceries" }),
  monzo("uk-monzo-tesco", "2026-11-03", "Card payment", "Tesco", "TESCO STORES 3297      QUARZFORD     GBR", -18.2, { category: "Groceries" }),
  monzo("uk-monzo-pret", "2026-11-03", "Card payment", "Pret A Manger", "PRET A MANGER          QUARZFORD     GBR", -6.85, { category: "Eating out" }),
  monzo("uk-monzo-boots", "2026-11-04", "Card payment", "Boots", "BOOTS 1234             QUARZFORD     GBR", -9.99, { category: "Shopping" }),
  monzo("uk-monzo-waitrose", "2026-11-05", "Card payment", "Waitrose & Partners", "WAITROSE 123           QUARZFORD     GBR", -31.4, { category: "Groceries" }),
  monzo("uk-monzo-asda", "2026-11-06", "Card payment", "Asda", "ASDA STORES 4567       QUARZFORD     GBR", -42.1, { category: "Groceries" }),
  monzo("uk-monzo-morrisons", "2026-11-07", "Card payment", "Morrisons", "WM MORRISONS STORE     QUARZFORD     GBR", -27.6, { category: "Groceries" }),
  monzo("uk-monzo-tfl", "2026-11-08", "Card payment", "Transport for London", "TFL TRAVEL CH          TFL.GOV.UK/CP GBR", -7.8, { category: "Transport" }),
  monzo("uk-monzo-whole-foods-abroad", "2026-11-09", "Card payment", "Whole Foods Market", "WHOLEFDS MKT #10234    LUMENVILLE    USA", -25.0,
    { category: "Groceries", local: [-31.5, "USD"] }),
  monzo("uk-monzo-salary", "2026-11-25", "Faster payment", "Quarzline Ltd", "SALARY NOV", 2100, { category: "Income" }),
  monzo("uk-monzo-rent", "2026-11-01", "Faster payment", "Quarzway Lettings Ltd", "MONTHLY RENT FLAT 2", -950, { category: "Bills" }),
  monzo("uk-monzo-water", "2026-11-10", "Direct Debit", "Thames Water", "THAMES WATER", -32.5, { category: "Bills" }),
  monzo("uk-monzo-council-tax", "2026-11-11", "Direct Debit", "Quarzford Borough Council", "COUNCIL TAX 12345678", -138, { category: "Bills" }),
  monzo("uk-monzo-tv-licence", "2026-11-12", "Direct Debit", "TV Licence", "TV LICENCE MBP", -14.5, { category: "Bills" }),
  monzo("uk-monzo-energy", "2026-11-13", "Direct Debit", "Octopus Energy", "OCTOPUS ENERGY", -85, { category: "Bills" }),
  monzo("uk-monzo-pot-out", "2026-11-14", "Pot transfer", "Savings", "pot_0000FictSavings01", -100, { category: "Savings" }),
  monzo("uk-monzo-pot-in", "2026-11-20", "Pot transfer", "Holiday", "pot_0000FictHoliday02", 50, { category: "Savings" }),
  monzo("uk-monzo-pot-words", "2026-11-15", "Faster payment", "Pot transfer Sam", "Pot transfer for the trip", -20, { category: "General" }),
  monzo("uk-monzo-pot-15-columns", "2026-11-16", "Pot transfer", "Savings", "pot_0000FictSavings03", -25,
    { category: "Savings", columns: MONZO_15_COLUMNS }),
  monzo("uk-monzo-pot-20-columns", "2026-11-17", "Pot transfer", "Savings", "pot_0000FictSavings04", -25,
    { category: "Savings", columns: MONZO_20_COLUMNS }),
  monzo("uk-monzo-to-lloyds", "2026-11-18", "Faster payment", "Sam Example", "TO LLOYDS", -200, { category: "Transfers" }),
  monzo("uk-monzo-uber", "2026-11-19", "Card payment", "Uber", "UBER *TRIP             HELP.UBER.COM GBR", -12.4, { category: "Transport" }),
  monzo("uk-monzo-friend", "2026-11-21", "Faster payment", "Alex Example", "Pizza and drinks", 15, { category: "General" }),
  monzo("uk-monzo-pot-paypal", "2026-11-22", "Pot transfer", "PayPal buffer", "pot_0000FictPaypal05", -40, { category: "Savings" }),
  monzo("uk-monzo-first-bus", "2026-11-22", "Card payment", "First Bus", "FIRST BUS 1234         QUARZFORD     GBR", -4.5, { category: "Transport" }),
  monzo("uk-monzo-rent-bicycle", "2026-11-23", "Faster payment", "Quarz Rent", "PAYMENT FOR BICYCLE", -15, { category: "General" }),

  // Lloyds: type codes in their own column, the description alone.
  lloyds("uk-lloyds-sainsburys", "2026-11-02", "DEB", "SAINSBURYS S/MKTS CD 1234", -18.4),
  lloyds("uk-lloyds-morrisons", "2026-11-03", "DEB", "WM MORRISONS STORE CD 1234", -22.15),
  lloyds("uk-lloyds-asda", "2026-11-04", "DEB", "ASDA STORES 4567 CD 1234", -37.8),
  lloyds("uk-lloyds-waitrose", "2026-11-05", "DEB", "WAITROSE 0123 CD 1234", -14.3),
  lloyds("uk-lloyds-tesco", "2026-11-06", "DEB", "TESCO STORES 3297 CD 1234", -11.05),
  lloyds("uk-lloyds-tesco-fuel", "2026-11-06", "DEB", "TESCO PFS 3297 CD 1234", -55),
  lloyds("uk-lloyds-boots", "2026-11-07", "DEB", "BOOTS 1234 CD 1234", -6.49),
  lloyds("uk-lloyds-boots-chemists", "2026-11-07", "DEB", "BOOTS THE CHEMISTS CD 1234", -4.2),
  lloyds("uk-lloyds-pret", "2026-11-08", "DEB", "PRET A MANGER CD 1234", -5.95),
  lloyds("uk-lloyds-costa", "2026-11-08", "DEB", "COSTA COFFEE 43012 CD 1234", -3.4),
  lloyds("uk-lloyds-tfl", "2026-11-09", "DEB", "TFL TRAVEL CH CD 1234", -8.1),
  lloyds("uk-lloyds-salary", "2026-11-28", "BGC", "QUARZLINE LTD SALARY", 2100),
  lloyds("uk-lloyds-net-pay", "2026-12-23", "BGC", "QUARZLINE LTD NET PAY DEC", 2150),
  lloyds("uk-lloyds-wages", "2026-11-14", "FPI", "QUARZ CAFE WAGES WK46", 240),
  lloyds("uk-lloyds-rent", "2026-11-01", "SO", "QUARZWAY LETTINGS RENT PAYMENT", -950),
  lloyds("uk-lloyds-room-rent", "2026-11-01", "FPO", "SAM EXAMPLE ROOM RENT NOV", -600),
  lloyds("uk-lloyds-bare-rent", "2026-11-01", "FPO", "SAM EXAMPLE RENT", -600),
  lloyds("uk-lloyds-british-gas", "2026-11-10", "DD", "BRITISH GAS", -64),
  lloyds("uk-lloyds-edf", "2026-11-10", "DD", "EDF ENERGY", -58),
  lloyds("uk-lloyds-ovo", "2026-11-10", "DD", "OVO ENERGY", -71),
  lloyds("uk-lloyds-water", "2026-11-11", "DD", "SEVERN TRENT WATER", -29.5),
  lloyds("uk-lloyds-council-tax", "2026-11-12", "DD", "QUARZFORD BC CTAX", -142),
  lloyds("uk-lloyds-council-tax-words", "2026-11-12", "DD", "QUARZFORD COUNCIL COUNCIL TAX", -142),
  lloyds("uk-lloyds-tv-licence", "2026-11-13", "DD", "TV LICENCE MBP", -14.5),
  lloyds("uk-lloyds-dvla", "2026-11-13", "DD", "DVLA-QZ12ABC", -16.63),
  lloyds("uk-lloyds-hmrc-out", "2026-11-14", "BP", "HMRC SELF ASSESSMENT", -420),
  lloyds("uk-lloyds-hmrc-in", "2026-11-15", "BGC", "HMRC TAX REFUND", 130),
  lloyds("uk-lloyds-bt", "2026-11-16", "DD", "BT GROUP PLC", -39.99),
  lloyds("uk-lloyds-virgin", "2026-11-16", "DD", "VIRGIN MEDIA", -45),
  lloyds("uk-lloyds-vodafone", "2026-11-16", "DD", "VODAFONE LTD", -22),
  lloyds("uk-lloyds-sky", "2026-11-16", "DD", "SKY DIGITAL", -30),
  lloyds("uk-lloyds-ee", "2026-11-16", "DD", "EE LIMITED", -18),
  lloyds("uk-lloyds-three", "2026-11-16", "DD", "THREE", -12),
  lloyds("uk-lloyds-giffgaff", "2026-11-16", "DEB", "GIFFGAFF CD 1234", -10),
  lloyds("uk-lloyds-amex", "2026-11-17", "DD", "AMERICAN EXPRESS", -310.2),
  lloyds("uk-lloyds-barclaycard", "2026-11-17", "DD", "BARCLAYCARD", -120),
  lloyds("uk-lloyds-to-monzo", "2026-11-18", "FPO", "SAM EXAMPLE TO MONZO", -200),
  lloyds("uk-lloyds-from-monzo", "2026-11-18", "FPI", "SAM EXAMPLE FROM MONZO", 200),
  lloyds("uk-lloyds-iceland", "2026-11-19", "DEB", "ICELAND 0123 CD 1234", -16.5),
  lloyds("uk-lloyds-next", "2026-11-19", "DEB", "NEXT RETAIL LTD CD 1234", -35),
  lloyds("uk-lloyds-greggs", "2026-11-20", "DEB", "GREGGS PLC CD 1234", -3.1),
  lloyds("uk-lloyds-co-op", "2026-11-20", "DEB", "CO-OP GROUP FOOD CD 1234", -8.75),
  lloyds("uk-lloyds-marks", "2026-11-21", "DEB", "M&S SIMPLY FOOD CD 1234", -12.4),
  lloyds("uk-lloyds-argos", "2026-11-21", "DEB", "ARGOS LTD CD 1234", -49.99),
  lloyds("uk-lloyds-trainline", "2026-11-22", "DEB", "TRAINLINE CD 1234", -24.6),
  lloyds("uk-lloyds-cash", "2026-11-22", "CPT", "LNK QUARZFORD CD 1234", -40),
  lloyds("uk-lloyds-paypal", "2026-11-23", "DEB", "PAYPAL *FICTIONSHOP CD 1234", -19.99),
  lloyds("uk-lloyds-hmrc-dir-dep", "2026-11-15", "BGC", "HMRC TAX REFUND DIR DEP", 95),
  lloyds("uk-lloyds-child-benefit", "2026-11-16", "BGC", "HMRC CHILD BENEFIT", 102.4),
  lloyds("uk-lloyds-sainsburys-bank", "2026-11-17", "DD", "SAINSBURYS BANK CREDIT CARD PAYMENT", -150),
  lloyds("uk-lloyds-tesco-bank", "2026-11-17", "DD", "TESCO BANK CREDIT CARD", -90),
  lloyds("uk-lloyds-asda-money", "2026-11-17", "DD", "ASDA MONEY", -60),
  lloyds("uk-lloyds-accessorize", "2026-11-19", "DEB", "ACCESSORIZE CD 1234", -12),

  // Barclays: the payee and the reference in Memo.
  barclays("uk-barclays-waitrose", "2026-11-13", "Card Purchase", "WAITROSE 123", "ON 13 NOV BCC", -28.4),
  barclays("uk-barclays-sainsburys", "2026-11-14", "Contactless Card Purchase", "SAINSBURYS S/MKTS", "ON 14 NOV CPM", -12.7),
  barclays("uk-barclays-water", "2026-11-15", "Direct Debit", "THAMES WATER", "TW0000123456", -32.5),
  barclays("uk-barclays-salary", "2026-11-28", "Counter Credit", "QUARZLINE LTD", "SALARY", 2100),
  barclays("uk-barclays-council-tax", "2026-11-16", "Direct Debit", "QUARZFORD BC", "COUNCIL TAX 1234", -142),
  barclays("uk-barclays-rent", "2026-11-01", "Funds Transfer", "QUARZWAY LETTINGS", "RENT PAYMENT", -950),
];

export const US_ROWS: readonly MadeUpRow[] = [
  // Chase checking.
  chase("us-chase-trader-joes", "2026-11-02", "DEBIT_CARD", "TRADER JOE S #130 LUMENVILLE CA", -54.3),
  chase("us-chase-whole-foods", "2026-11-03", "DEBIT_CARD", "WHOLEFDS MKT #10234 LUMENVILLE CA", -61.2),
  chase("us-chase-walmart", "2026-11-04", "DEBIT_CARD", "WAL-MART #1234 LUMENVILLE CA", -38.9),
  chase("us-chase-walmart-supercenter", "2026-11-05", "DEBIT_CARD", "WM SUPERCENTER #1234 LUMENVILLE CA", -72.4),
  chase("us-chase-walmart-plain", "2026-11-05", "DEBIT_CARD", "WALMART.COM", -24.99),
  chase("us-chase-target", "2026-11-06", "DEBIT_CARD", "TARGET 00012345 LUMENVILLE CA", -45.1),
  chase("us-chase-target-alone", "2026-11-06", "DEBIT_CARD", "TARGET 00012345", -19.5),
  chase("us-chase-target-online", "2026-11-07", "DEBIT_CARD", "TARGET.COM", -33),
  chase("us-chase-costco", "2026-11-08", "DEBIT_CARD", "COSTCO WHSE #0123 LUMENVILLE CA", -151.75),
  chase("us-chase-kroger", "2026-11-09", "DEBIT_CARD", "KROGER #123 LUMENVILLE OH", -47.3),
  chase("us-chase-comcast", "2026-11-10", "ACH_DEBIT", "COMCAST CABLE COMM", -89.99),
  chase("us-chase-xfinity", "2026-11-10", "ACH_DEBIT", "XFINITY MOBILE", -45),
  chase("us-chase-payroll", "2026-11-14", "ACH_CREDIT", "QUARTZLINE INC PAYROLL PPD ID: 9000000001", 2450),
  chase("us-chase-direct-dep", "2026-11-28", "ACH_CREDIT", "QUARTZLINE INC DIRECT DEP PPD ID: 9000000001", 2450),
  chase("us-chase-gusto", "2026-11-28", "ACH_CREDIT", "GUSTO PAY 123456 PPD ID: 9000000002", 1300),
  chase("us-chase-adp", "2026-11-28", "ACH_CREDIT", "ADP WAGE PAY PPD ID: 9000000003", 1250),
  chase("us-chase-paychex", "2026-11-28", "ACH_CREDIT", "PAYCHEX PAYROLL PPD ID: 9000000004", 1100),
  chase("us-chase-rent", "2026-11-01", "ACH_DEBIT", "LUMEN PARK APTS RENT PAYMENT WEB ID: 9000000005", -1650),
  chase("us-chase-bare-rent", "2026-11-01", "ACH_DEBIT", "LUMEN PARK APTS RENT", -1650),
  chase("us-chase-rent-a-car", "2026-11-12", "DEBIT_CARD", "QUARTZ RENT A CAR LUMENVILLE CA", -120),
  chase("us-chase-car-rental", "2026-11-12", "DEBIT_CARD", "LUMEN CAR RENTAL", -95),
  chase("us-chase-irs-out", "2026-11-15", "ACH_DEBIT", "IRS USATAXPYMT", -600),
  chase("us-chase-irs-in", "2026-11-16", "ACH_CREDIT", "IRS TREAS 310 TAX REF", 840),
  chase("us-chase-amex", "2026-11-17", "ACH_DEBIT", "AMERICAN EXPRESS ACH PMT M0000 WEB ID: 9000000006", -310.2),
  chase("us-chase-card-autopay", "2026-11-17", "ACCT_XFER", "Payment to Chase card ending in 0000 11/17", -420),
  chase("us-chase-discover", "2026-11-17", "ACH_DEBIT", "DISCOVER E-PAYMENT 0000 WEB ID: 9000000007", -150),
  chase("us-chase-citi", "2026-11-17", "ACH_DEBIT", "CITI CARD ONLINE PAYMENT 000000000000000 WEB ID: 9000000008", -75),
  chase("us-chase-zelle-out", "2026-11-18", "QUICKPAY_DEBIT", "Zelle payment to Sam Example JPM99FICT0001", -40),
  chase("us-chase-zelle-in", "2026-11-18", "QUICKPAY_CREDIT", "Zelle payment from Alex Example WFCT0FICT002", 25),
  chase("us-chase-venmo-out", "2026-11-19", "ACH_DEBIT", "VENMO PAYMENT 1000000001 WEB ID: 9000000009", -30),
  chase("us-chase-venmo-in", "2026-11-19", "ACH_CREDIT", "VENMO CASHOUT PPD ID: 9000000010", 60),
  chase("us-chase-transfer", "2026-11-20", "ACCT_XFER", "Online Transfer to SAV ...0000 transaction#: 1000000002", -500),
  chase("us-chase-verizon", "2026-11-21", "ACH_DEBIT", "VERIZON WIRELESS PAYMENTS PPD ID: 9000000011", -65),
  chase("us-chase-att", "2026-11-21", "ACH_DEBIT", "AT&T PAYMENT WEB ID: 9000000012", -55),
  chase("us-chase-spectrum", "2026-11-21", "ACH_DEBIT", "SPECTRUM", -70),
  chase("us-chase-pge", "2026-11-22", "ACH_DEBIT", "PGANDE WEB ONLINE", -98),
  chase("us-chase-duke", "2026-11-22", "ACH_DEBIT", "DUKE ENERGY PAYMENT", -110),
  chase("us-chase-coned", "2026-11-22", "ACH_DEBIT", "CON ED OF NY INTELL CK", -84),
  chase("us-chase-water", "2026-11-22", "ACH_DEBIT", "LUMENVILLE WATER UTILITY", -40),
  chase("us-chase-starbucks", "2026-11-23", "DEBIT_CARD", "STARBUCKS STORE 12345 LUMENVILLE CA", -6.45),
  chase("us-chase-shell", "2026-11-23", "DEBIT_CARD", "SHELL OIL 57444000 LUMENVILLE CA", -48),
  chase("us-chase-chevron", "2026-11-23", "DEBIT_CARD", "CHEVRON 0123456 LUMENVILLE CA", -52),
  chase("us-chase-cvs", "2026-11-24", "DEBIT_CARD", "CVS/PHARMACY #01234 LUMENVILLE CA", -14.2),
  chase("us-chase-walgreens", "2026-11-24", "DEBIT_CARD", "WALGREENS #1234 LUMENVILLE CA", -11.8),
  chase("us-chase-home-depot", "2026-11-25", "DEBIT_CARD", "THE HOME DEPOT #1234 LUMENVILLE CA", -63.1),
  chase("us-chase-amazon", "2026-11-25", "DEBIT_CARD", "AMZN Mktp US*FICT00001", -27.5),
  chase("us-chase-atm", "2026-11-26", "ATM", "ATM WITHDRAWAL 000000 11/26 LUMENVILLE CA", -60),
  chase("us-chase-fee", "2026-11-30", "FEE_TRANSACTION", "MONTHLY SERVICE FEE", -12),
  chase("us-chase-giant", "2026-11-26", "DEBIT_CARD", "GIANT FOOD #0123 LUMENVILLE MD", -33.3),
  chase("us-chase-soc-sec", "2026-11-03", "ACH_CREDIT", "SSA TREAS 310 XXSOC SEC PPD ID: 9000000020", 1450),
  chase("us-chase-soc-sec-direct-dep", "2026-11-03", "ACH_CREDIT", "SOC SEC DIRECT DEPOSIT", 1450),
  chase("us-chase-irs-direct-dep", "2026-11-16", "ACH_CREDIT", "IRS TREAS 310 TAX REF DIRECT DEPOSIT", 840),
  chase("us-chase-costco-visa", "2026-11-17", "ACH_DEBIT", "COSTCO ANYWHERE VISA PAYMENT", -210),
  chase("us-chase-walmart-card", "2026-11-17", "ACH_DEBIT", "CAPITAL ONE WALMART CARD PMT", -80),
  chase("us-chase-kroger-card", "2026-11-17", "ACH_DEBIT", "KROGER REWARDS WORLD ELITE MASTERCARD PMT", -70),
  chase("us-chase-bjs", "2026-11-08", "DEBIT_CARD", "BJS WHOLESALE CLUB 0437", -120.4),
  chase("us-chase-bjs-no-club", "2026-11-08", "DEBIT_CARD", "BJ'S WHOLESALE #0123 LUMENVILLE NJ", -64.2),
  chase("us-chase-sams", "2026-11-09", "DEBIT_CARD", "SAMS CLUB #8123 LUMENVILLE TX", -95.1),
  chase("us-chase-sams-fuel", "2026-11-09", "DEBIT_CARD", "SAMS CLUB FUEL #8123 LUMENVILLE TX", -40),
  chase("us-chase-walmart-gas", "2026-11-23", "DEBIT_CARD", "WALMART GAS STATION 0123", -38),
  chase("us-chase-att-mobility", "2026-11-21", "ACH_DEBIT", "ATT MOBILITY PAYMENT", -55),
  chase("us-chase-att-wireless", "2026-11-21", "ACH_DEBIT", "ATT WIRELESS AUTO PAY", -55),
  chase("us-chase-blue-cross", "2026-11-21", "ACH_DEBIT", "BLUE CROSS BLUE SHIELD PREMIUM PPD ID: 9000000021", -310),
  chase("us-chase-zelle-memo", "2026-11-18", "QUICKPAY_DEBIT", "Zelle payment to Quarz Accessorize Hire JPM99FICT0003", -25),
  chase("us-chase-venmo-memo", "2026-11-19", "ACH_DEBIT", "VENMO PAYMENT 1000000003 ACCESSORIZE WEB ID: 9000000009", -18),
  chase("us-chase-target-reference", "2026-11-06", "DEBIT_CARD", "TARGET 000123456", -19.5),

  // Chase credit card.
  chaseCard("us-card-trader-joes", "2026-11-02", "TRADER JOE S #130", "Groceries", -22.1),
  chaseCard("us-card-target", "2026-11-03", "TARGET 00012345", "Shopping", -41.0),
  chaseCard("us-card-kroger", "2026-11-04", "KROGER #123", "Groceries", -18.75),
  chaseCard("us-card-uber", "2026-11-05", "UBER *TRIP", "Travel", -14.3),
  chaseCard("us-card-netflix", "2026-11-06", "NETFLIX.COM", "Entertainment", -15.49),
  chaseCard("us-card-payment", "2026-11-20", "Payment Thank You-Mobile", "", 420),

  // Bank of America checking.
  bofa("us-bofa-kroger", "2026-11-03", "KROGER #0123 11/02 PURCHASE LUMENVILLE OH", -36.4),
  bofa("us-bofa-costco", "2026-11-04", "COSTCO WHSE #0123 LUMENVILLE OH", -98.6),
  bofa("us-bofa-payroll", "2026-11-14", "QUARTZLINE INC DES:PAYROLL ID:000000001 INDN:SAM EXAMPLE CO ID:9000000001 PPD", 2450),
  bofa("us-bofa-checkcard-target", "2026-11-05", "CHECKCARD 1105 TARGET 00012345 LUMENVILLE OH 00000000000000000000000", -27.9),
  bofa("us-bofa-comcast", "2026-11-10", "COMCAST DES:CABLE ID:000000001 INDN:SAM EXAMPLE CO ID:9000000013 WEB", -89.99),
  bofa("us-bofa-rent", "2026-11-01", "LUMEN PARK APTS DES:RENT PAYMENT ID:000000002 INDN:SAM EXAMPLE CO ID:9000000014 WEB", -1650),
  bofa("us-bofa-zelle", "2026-11-18", "Zelle Transfer Conf# fict00001; Sam Example", -40),
];

// German statement texts that hold English shop names or words. Without an import made under a GBP or USD home
// they must sort exactly as before; with one, the false friends (Rente, Bootsverleih, a target in a sentence) still do.
export const GERMAN_PROBE_ROWS: readonly MadeUpRow[] = [
  ["de-probe-opel-rent", "SQ *OPEL RENT", "SQ *OPEL RENT Quarzstadt", -45],
  ["de-probe-rente", "Deutsche Rentenversicherung", "Rente 11/2026", 1180],
  ["de-probe-rentenversicherung", "Deutsche Rentenversicherung Bund", "Beitrag Rentenversicherung", -120],
  ["de-probe-bootsverleih", "Bootsverleih am Quarzsee", "Kartenzahlung", -24],
  ["de-probe-boots-genitive", "Max Beispiel", "Anteil Reparatur des Boots", -60],
  ["de-probe-salaryman", "Salaryman GmbH", "Rechnung 2026-114", -89],
  ["de-probe-target-sentence", "Quarzwerk GmbH", "Bonus Target erreicht Q3", 500],
  ["de-probe-next-level", "Next Level Fitness GmbH", "Mitgliedsbeitrag November", -29.9],
  ["de-probe-iceland-trip", "Anna Beispiel", "Iceland Reise Anteil", -300],
  ["de-probe-giant", "Giant Fahrradhandel Quarzstadt", "Kartenzahlung", -15],
  ["de-probe-spectrum", "Spectrum Mobil GmbH", "Rechnung", -12],
  ["de-probe-three", "Three Little Pigs Bar", "Kartenzahlung", -18],
  ["de-probe-wages-word", "Max Beispiel", "Wages of fear DVD", -8],
  ["de-probe-water-word", "Water World Quarzstadt", "Eintritt", -14],
  ["de-probe-council", "Quarzstadt Council Hotel", "Rechnung", -110],
  ["de-probe-rent-a-car", "Rent a Car Quarzstadt", "Kartenzahlung", -80],
  ["de-probe-sainsburys-abroad", "", "SAINSBURYS S/MKTS QUARZFORD GBR", -12.3],
  ["de-probe-target-store", "TARGET 00012345", "Kartenzahlung", -20],
  ["de-probe-walmart", "WALMART", "Kartenzahlung", -35],
  ["de-probe-salary", "Quarzline Ltd", "Salary November", 2100],
  ["de-probe-payroll", "Quarzline Ltd", "Payroll November", 2100],
  ["de-probe-council-tax", "Quarzford Council", "Council Tax 2026", -120],
  ["de-probe-hmrc", "HMRC", "Self Assessment", -300],
  ["de-probe-thames-water", "Thames Water", "Lastschrift", -32],
  ["de-probe-trader-joes", "", "TRADER JOE S #130 LUMENVILLE CA", -20],
  ["de-probe-whole-foods", "", "WHOLEFDS MKT #10234 LUMENVILLE CA", -25],
].map(([id, counterparty, description, amount]) => ({ id: id as string, payment: {
  source: "bank" as const, account: "giro", date: "2026-11-10", amount: amount as number, currency: "EUR",
  counterparty: counterparty as string, description: description as string,
} }));

// The lines of the reading tests (src/engine/uk-us-reading.test.ts), also measured by scripts/sorting-parity.ts. Each
// row names the pieces it is made of (`cell`), so a test can say what it should sort as from them. All lines are on one
// made-up account, so no two of them ever pair as a transfer between accounts.
export type ReadingRow = MadeUpRow & { cell: readonly string[] };

const reading = (id: string, cell: readonly string[], description: string, amount = -20, counterparty?: string): ReadingRow =>
  ({ id, cell, payment: { source: "bank", account: "reading", date: "2026-11-10", amount, currency: "USD", description,
    ...counterparty === undefined ? {} : { counterparty } } });

/**
 * Probe lines for the scoped matcher, each on its own: card banks beside pay and investments, bank prefixes
 * before one-word names, co-branded card bills, fuel and pharmacy beside a chain, references beside a merchant, the
 * totals examples (who was paid in one field, the memo in the other), and the shops whose learned choice could spread.
 * `cell` is ["probe", the name the tests know it by].
 */
export const PROBE_ROWS: readonly ReadingRow[] = ([
  // Card banks beside pay and investments, and a shop paid with one.
  ["coinbase-capital-one", "COINBASE CAPITAL ONE DEBIT CARD", -500],
  ["coinbase-memo-capital-one", "CAPITAL ONE DEBIT CARD", -500, "COINBASE"],
  ["capital-one-payroll", "CAPITAL ONE PAYROLL", 3200],
  ["tesco-bank-salary", "TESCO BANK SALARY", 2100],
  ["capital-one-cafe", "CAPITAL ONE CAFE", -5],
  ["walmart-paid-with-capital-one", "PAID WITH CAPITAL ONE", -40, "WALMART"],
  // Bank prefixes before one-word names.
  ["checkcard-petsmart", "CHECKCARD 1105 PETSMART 0123 LUMENVILLE OH", -30],
  ["pos-purchase-petco", "POS PURCHASE PETCO 0123", -30],
  ["sq-petco", "SQ *PETCO", -30],
  ["paypal-petco", "PAYPAL *PETCO", -30],
  ["debit-card-purchase-petsmart", "DEBIT CARD PURCHASE PETSMART #0123", -30],
  ["checkcard-hannaford", "CHECKCARD 1105 HANNAFORD 0123 LUMENVILLE ME", -30],
  ["wordless-counterparty-petco", "PETCO 0123", -30, "*"],
  ["pos-debit-visa-check-card-costco", "POS DEBIT VISA CHECK CARD PURCHASE COSTCO WHSE #0123", -60],
  ["card-payment-to-tesco-stores", "CARD PAYMENT TO TESCO STORES 3297 ON 02 NOV", -20],
  ["visa-purchase-costco", "VISA PURCHASE COSTCO WHSE #0123", -70],
  ["tst-five-guys", "TST* FIVE GUYS 0123", -15],
  ["check-petco", "CHECK 1234 PETCO", -30],
  // Card bills: the shop's own card or bank, or a bill phrase beside the shop.
  ["citi-autopay-costco", "CITI AUTOPAY COSTCO", -120],
  ["citicards-cc-costco", "CITICARDS CC ONLINE PAYMENT COSTCO", -120],
  ["citicard-costco", "CITICARD ONLINE PAYMENT COSTCO", -75],
  ["kroger-rewards-mastercard-pmt", "KROGER REWARDS MASTERCARD PMT", -70],
  ["kroger-rewards-mastercard-payment", "KROGER REWARDS MASTERCARD PAYMENT", -70],
  ["kroger-mastercard", "KROGER MASTERCARD", -70],
  ["tesco-credit-card", "TESCO CREDIT CARD", -90],
  ["tesco-credit-card-payment", "TESCO CREDIT CARD PAYMENT", -90],
  ["tesco-bank-credit-card", "TESCO BANK CREDIT CARD", -90],
  ["tesco-cc", "TESCO CC", -90],
  ["marks-spencer-bank", "MARKS & SPENCER BANK", -50],
  ["comenity-macys", "COMENITY PAY MACYS", -60],
  ["sams-club-mc-payment", "SAMS CLUB MC PAYMENT", -80],
  ["synchrony-sams-club", "SYNCHRONY BANK SAMS CLUB", -80],
  ["wal-mart-card-pmt", "WAL-MART CARD PMT", -80],
  ["costco-visa-payment", "COSTCO VISA PAYMENT", -210],
  ["costco-payment", "COSTCO PAYMENT", -210],
  ["credit-card-payment-to-tesco", "CREDIT CARD PAYMENT TO TESCO", -90],
  ["credit-card-payment-costco", "CREDIT CARD PAYMENT COSTCO", -90],
  ["mastercard-payment-kroger", "MASTERCARD PAYMENT KROGER", -70],
  ["visa-payment-costco", "VISA PAYMENT COSTCO", -70],
  ["target-card-srvc", "TARGET CARD SRVC PAYMENT", -60],
  ["macys-credit-card-pymt", "MACYS CREDIT CARD PYMT", -60],
  ["sq-costco-visa-bar", "SQ *COSTCO VISA BAR", -12],
  ["west-bank-cafe", "WEST BANK CAFE", -6],
  ["card-factory", "CARD FACTORY 0123 CD 1234", -4],
  ["walmart-card-digits", "WALMART #1234 CARD 1234", -30],
  // Fuel and pharmacy beside a chain, in the forms banks print.
  ["samsclub-fuel", "SAMSCLUB FUEL 8123", -40],
  ["samsclub-number-fuel", "SAMSCLUB #8123 FUEL", -40],
  ["walmart-number-fuel", "WALMART #0123 FUEL", -40],
  ["wal-mart-number-fuel", "WAL-MART #0123 FUEL", -40],
  ["bjs-wholesale-gas", "BJS WHOLESALE GAS", -40],
  ["bjs-wholesale-club-fuel", "BJS WHOLESALE CLUB FUEL", -40],
  ["bjs-wholesale-club-gas", "BJ'S WHOLESALE CLUB GAS #0437", -40],
  ["bjs-wholesale-fuel", "BJ'S WHOLESALE FUEL", -40],
  ["bjs-fuel", "BJS FUEL #0437", -40],
  ["bjs-restaurant", "BJS RESTAURANTS 0453", -40],
  ["walmart-gasoline", "WALMART GASOLINE", -40],
  ["sams-club-gasoline", "SAMS CLUB GASOLINE", -40],
  ["sams-club-pharmacy", "SAMS CLUB PHARMACY #8123", -25],
  ["kroger-fuel-ctr", "KROGER #123 FUEL CTR", -40],
  ["walmart-gas-city", "WALMART 0123 GAS CITY IN", -40],
  ["british-gas", "BRITISH GAS", -60],
  // References and booking details beside a merchant's name.
  ["target-date-reference", "TARGET 11/05/2026 000123456", -20],
  ["target-iso-date-reference", "TARGET 2026-11-05 000123456", -20],
  ["boots-card-number", "BOOTS CARD NUMBER 1234567890123456", -9],
  ["card-number-first-petco", "CD 1234 PETCO 0123", -30],
  ["paypal-boots-reference", "PAYPAL *BOOTS 0123456789", -9],
  ["spectrum-reference", "SPECTRUM 0123456789", -70],
  // Single names with a category of their own.
  ["att-mobile-auto-pay", "ATT MOBILE AUTO PAY", -55],
  ["firstbus", "FIRSTBUS 1234 QUARZFORD", -4.5],
  // Payments to people that name a shop in their memo.
  ["zelle-gas-station", "ZELLE TO SAM EXAMPLE gas station money", -30],
  ["venmo-gas-station", "VENMO PAYMENT 1000000004 gas station", -30],
  ["zelle-subway-fare", "Zelle payment to Sam Example JPM99FICT0004 subway fare", -10],
  ["zelle-five-guys", "Zelle payment to Sam Example JPM99FICT0005 five guys dinner", -18],
  ["zelle-tesco-run", "Zelle payment to Sam Example JPM99FICT0006 Tesco run", -18],
  // Who was paid in one field and the memo in the other: what leaves the totals.
  ["totals-trade-republic-split", "REPUBLIC", -17, "TRADE"],
  ["totals-trade-republic", "TRADE REPUBLIC", -17],
  ["totals-trade-date-republic", "TRADE 11/05/2026 REPUBLIC", -17],
  ["totals-bank-deposit-split", "TO PP ACCOUNT", -17, "BANK DEPOSIT"],
  ["totals-umbuchung-flug", "FLUG", -17, "UMBUCHUNG"],
  ["totals-erasmus-etf", "PLUS ETF", 17, "ERASMUS"],
  ["totals-etsy-coinbase", "COINBASE POSTER", -17, "ETSY"],
  ["totals-coinbase", "COINBASE", -17],
  ["totals-coinbase-kantine", "KANTINE", -17, "COINBASE"],
  ["totals-zelle-etf", "ETF BOOK", -17, "ZELLE TO QUARZ"],
  ["totals-zelle-etf-one-field", "Zelle payment to Sam Example ETF book", -17],
  ["totals-venmo-umbuchung", "UMBUCHUNG", -17, "VENMO TO QUARZ"],
  ["totals-zelle-gas-station", "GAS STATION MONEY", -17, "ZELLE TO QUARZ"],
  ["totals-zelle-gas-station-one-field", "ZELLE TO QUARZ GAS STATION MONEY", -17],
  // Barclays: the payee padded to 22 characters, a TAB, the reference.
  ["totals-barclays-etf", `${"SAM EXAMPLE".padEnd(22, " ")}\tETF\t`, -17],
  // A card bill, a card loan and a bank's savings beside the shop of the same name, for learned choices.
  ["spread-tesco-cc", "TESCO CC", -120],
  ["spread-tesco-stores", "TESCO STORES 3297 QUARZFORD", -20],
  ["spread-tesco-bank-savings", "TESCO BANK SAVINGS", -200],
  ["spread-ikea-family-credit", "IKEA FAMILY CREDIT", -150],
  ["spread-ikea-store", "IKEA QUARZFORD", -80],
] as [name: string, description: string, amount: number, counterparty?: string][]).map(([name, description, amount, counterparty]) =>
  reading(`probe:${name}`, ["probe", name], description, amount, counterparty));

/**
 * What banks print before the merchant of a card purchase, with the separators they use: the purchase prefixes the
 * reading knows, a number and a date, and a processor's prefix.
 */
export const PURCHASE_PREFIXES: readonly string[] = [
  "", "CHECKCARD 1105 ", "CHECKCARD 1105 SQ *", "CHECK CARD 1105 ", "CHECK CARD PURCHASE ", "POS ", "POS PURCHASE ",
  "PURCHASE ", "DEBIT CARD PURCHASE ", "Debit Card Purchase - ", "VISA PURCHASE ", "CARD PAYMENT TO ", "CONTACTLESS ",
  "PURCHASE AUTHORIZED ON 11/05 ", "1234 02NOV26 , ", "SQ *", "PAYPAL *", "TST* ",
];

/** Merchants as card lines print them: one-word names of both lists, whole merchants, names of several words, rules. */
export const PREFIXED_NAMES: readonly string[] = [
  "PETSMART 0123 LUMENVILLE OH", "PETCO 0123", "HANNAFORD 0123 LUMENVILLE ME", "ACCESSORIZE", "TESCO STORES 3297",
  "TARGET 00012345 LUMENVILLE CA", "BOOTS 1234", "ICELAND 0123", "CHEVRON 0123456 LUMENVILLE CA",
  "PRET A MANGER", "DOLLAR GENERAL #1234", "KROGER #123 LUMENVILLE OH", "FIVE GUYS 0123", "COSTCO WHSE #0123",
  "WHOLEFDS MKT #10234",
];

/** Payments to people, with `{}` where a memo names a shop. */
export const PERSON_LINES: readonly string[] = [
  "Zelle payment to Sam Example JPM99FICT0007 {}", "ZELLE TO SAM EXAMPLE {}", "VENMO PAYMENT 1000000005 {} WEB ID: 9000000009",
  "VENMO *SAM EXAMPLE {}", "CASH APP*SAM EXAMPLE*{}", "ONLINE TRANSFER TO SAM EXAMPLE {}", "Zelle Transfer Conf# fict00002; Sam Example {}",
];
/** Shop names as a person writes them in a memo. */
export const MEMO_SHOPS: readonly string[] = [
  "PETCO", "ACCESSORIZE", "TESCO", "TARGET", "five guys dinner", "subway fare", "gas station money", "KROGER", "COSTCO",
  "PRET A MANGER", "DOLLAR GENERAL", "BOOTS",
];
/** Who was paid, as a payee field of its own, beside a memo that names a shop. */
export const PERSON_PAYEES: readonly string[] = ["ZELLE TO QUARZ", "VENMO TO SAM EXAMPLE", "CASH APP SAM EXAMPLE"];

/** Card banks and cards that carry a shop's name or print beside one. */
export const CARD_BANKS: readonly string[] = [
  "CAPITAL ONE", "TESCO BANK", "SAINSBURYS BANK", "CITI CARD", "M&S BANK", "ASDA MONEY", "BARCLAYCARD", "SYNCHRONY BANK",
];

/** A shop's name with words of a card bill, before or after it. */
export const CARD_WORDS: readonly string[] = [
  "CREDIT CARD", "CREDIT CARD PAYMENT", "CREDIT CARD PMT", "CARD PMT", "MASTERCARD", "REWARDS MASTERCARD PMT", "VISA",
  "VISA PAYMENT", "BANK", "CC PAYMENT", "MC PAYMENT", "AUTOPAY", "EPAYMENT", "CARD SRVC", "AMEX",
];
/** Card details beside a shop's name that are no card bill. */
export const CARD_DETAILS: readonly string[] = ["{} CD 1234", "{} CARD 1234", "{} CARD NUMBER ************1234", "VISA PURCHASE {}"];
/** Shops as bank lines name them: rules, a brand of the German list, a one-word brand of the English one. */
export const CARD_SHOPS: readonly string[] = ["TESCO", "KROGER", "COSTCO", "WALMART", "SAINSBURYS", "PETCO", "MACYS", "SAMS CLUB"];

/** A card bill's phrases. */
export const BILL_PHRASES: readonly string[] = [
  "CREDIT CARD PAYMENT", "CREDIT CARD PMT", "CC PAYMENT", "VISA PAYMENT", "MASTERCARD PAYMENT", "AUTOPAY", "EPAYMENT",
  "CARD SRVC",
];

/** Grocery and warehouse chains, spaced, joined and with the apostrophe banks print or leave out. */
export const FUEL_CHAINS: readonly string[] = [
  "SAMS CLUB", "SAMSCLUB", "SAM'S CLUB", "WALMART", "WAL-MART", "BJS WHOLESALE", "BJ'S WHOLESALE", "BJS", "KROGER",
  "COSTCO", "TESCO", "SAINSBURYS", "ASDA", "MORRISONS", "MEIJER",
];
export const FUEL_WORDS: readonly string[] = ["FUEL", "GAS", "GASOLINE", "PETROL", "PFS"];
export const PHARMACY_WORDS: readonly string[] = ["PHARMACY", "RX"];

/** Merchants and other names beside numbers: store numbers, references, dates and card numbers. */
export const NUMBER_NAMES: readonly string[] = ["TARGET", "BOOTS", "CHEVRON", "ICELAND", "KROGER", "PETCO"];
export const NUMBERS: readonly string[] = [
  "0012", "00012345", "000123456", "0001234567890", "11/05/2026 000123456", "2026-11-05 000123456", "11/05 00012345",
  "CARD NUMBER 1234567890123456", "CARD 1234", "CARD NUMBER ************1234", "CD 1234", "XXXXXXXXXXXX1234",
  "1234-5678-9012-3456",
];

const fill = (form: string, name: string) => form.replace("{}", name);

/** The generated lines: every combination of the pieces above, in both directions where the tests read both. */
export const MATRIX_ROWS: readonly ReadingRow[] = [
  ...PURCHASE_PREFIXES.flatMap((prefix) => PREFIXED_NAMES.map((name) =>
    reading(`prefix:${prefix}|${name}`, ["prefix", prefix, name], prefix + name))),
  ...PERSON_LINES.flatMap((form) => MEMO_SHOPS.map((shop) =>
    reading(`person:${form}|${shop}`, ["person", form, shop], fill(form, shop)))),
  ...PERSON_PAYEES.flatMap((payee) => MEMO_SHOPS.map((shop) =>
    reading(`person-payee:${payee}|${shop}`, ["person-payee", payee, shop], shop, -20, payee))),
  ...["PETCO 0123", "ACCESSORIZE", "TESCO STORES 3297", "TARGET 00012345", "BOOTS 1234"].map((name) =>
    reading(`check:${name}`, ["check", name], `CHECK 1234 ${name}`)),
  ...CARD_BANKS.flatMap((bank) => ([
    ["payroll", "in", `${bank} PAYROLL`, undefined, "PAYROLL", undefined, 3200],
    ["payroll", "out", `${bank} PAYROLL`, undefined, "PAYROLL", undefined, -3200],
    ["payroll-apart", "in", "QUARZLINE INC PAYROLL", bank, "QUARZLINE INC PAYROLL", undefined, 3200],
    ["salary", "in", `${bank} SALARY`, undefined, "SALARY", undefined, 2100],
    ["salary", "out", `${bank} SALARY`, undefined, "SALARY", undefined, -2100],
    ["coinbase", "out", `COINBASE ${bank} DEBIT CARD`, undefined, "COINBASE DEBIT CARD", undefined, -500],
    ["coinbase", "in", `COINBASE ${bank} DEBIT CARD`, undefined, "COINBASE DEBIT CARD", undefined, 500],
    ["coinbase-apart", "out", `${bank} DEBIT CARD`, "COINBASE", "DEBIT CARD", "COINBASE", -500],
    ["shop", "out", `WALMART PAID WITH ${bank}`, undefined, "WALMART", undefined, -40],
    ["shop", "in", `WALMART PAID WITH ${bank}`, undefined, "WALMART", undefined, 40],
    ["shop-apart", "out", `PAID WITH ${bank}`, "WALMART", "WALMART", undefined, -40],
    ["shop-apart", "in", `PAID WITH ${bank}`, "WALMART", "WALMART", undefined, 40],
    ["one-word-shop", "out", `PETCO 0123 PAID WITH ${bank}`, undefined, "PETCO 0123", undefined, -40],
    ["one-word-shop-apart", "out", `PAID WITH ${bank}`, "PETCO", "PETCO", undefined, -40],
    ["credit-card-payment", "out", `${bank} CREDIT CARD PAYMENT`, undefined, "CREDIT CARD PAYMENT", undefined, -90],
    ["credit-card-payment", "in", `${bank} CREDIT CARD PAYMENT`, undefined, "CREDIT CARD PAYMENT", undefined, 90],
  ] as const).flatMap(([word, way, description, counterparty, plain, plainCounterparty, amount]) => [
    reading(`bank:${bank}|${word}|${way}`, ["bank", bank, word, way, "with"], description, amount, counterparty),
    reading(`bank:${bank}|${word}|${way}|without`, ["bank", bank, word, way, "without"], plain, amount, plainCounterparty),
  ])),
  ...CARD_SHOPS.flatMap((shop) => [
    reading(`card:${shop}`, ["card", shop, "", "alone"], shop),
    ...CARD_WORDS.flatMap((words) => [
      reading(`card:${shop}|${words}|after`, ["card", shop, words, "after"], `${shop} ${words}`),
      reading(`card:${shop}|${words}|before`, ["card", shop, words, "before"], `${words} ${shop}`),
    ]),
    ...CARD_DETAILS.map((form) => reading(`card:${shop}|${form}`, ["card", shop, form, "detail"], fill(form, shop))),
  ]),
  ...["", "CHECKCARD 1105 ", "POS ", "DEBIT CARD PURCHASE ", "VISA PURCHASE ", "CARD PAYMENT TO "].flatMap((prefix) =>
    BILL_PHRASES.flatMap((bill) => ["TESCO", "KROGER", "PETCO"].flatMap((shop) => [
      reading(`bill:${prefix}|${bill}|${shop}|before`, ["bill", prefix, bill, shop], `${prefix}${bill} ${shop}`),
      reading(`bill:${prefix}|${bill}|${shop}|after`, ["bill", prefix, bill, shop], `${prefix}${shop} ${bill}`),
    ]))),
  ...FUEL_CHAINS.flatMap((chain) => [
    reading(`fuel:${chain}`, ["fuel", chain, "", "none"], chain, -40),
    reading(`fuel:${chain}|#0123`, ["fuel", chain, "", "number"], `${chain} #0123`, -40),
    ...[...FUEL_WORDS, ...PHARMACY_WORDS].flatMap((word) => [
      reading(`fuel:${chain}|${word}`, ["fuel", chain, word, "none"], `${chain} ${word}`, -40),
      reading(`fuel:${chain}|#0123 ${word}`, ["fuel", chain, word, "before"], `${chain} #0123 ${word}`, -40),
      reading(`fuel:${chain}|${word} 0123`, ["fuel", chain, word, "after"], `${chain} ${word} 0123`, -40),
    ]),
  ]),
  ...NUMBER_NAMES.flatMap((name) => NUMBERS.map((number) =>
    reading(`number:${name}|${number}`, ["number", name, number], `${name} ${number}`))),
];
