export const mtPage = (index: number, opening: string, closing: string, total = "90,00") =>
  `:20:QUARZ${index}\n:25:12030000/0000202051\n:60F:C260301${opening}100,00\n:61:2603020302D10,00NMSCNONREF\n:62F:C260302${closing}${total}\n-\n`;

export function statementCases(fixture: string) {
  const first = fixture.replace(/<Stmt>[\s\S]*?<\/Stmt>/g, (stmt, offset) =>
    offset === fixture.indexOf("<Stmt>") ? stmt : "");
  const explicit = first.replace("<Amt>40", '<Amt Ccy="EUR">40');
  const available = '<Bal><Tp><CdOrPrtry><Cd>CLAV</Cd></CdOrPrtry></Tp><Amt Ccy="USD">40.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>';
  const addAvailable = (xml: string) => xml.replace("</Acct>", "</Acct>" + available);
  const noEndpoints = (xml: string) => xml.replace(/<Bal>[\s\S]*?<\/Bal>/g, "");
  const noCurrency = noEndpoints(explicit).replace("<Ccy>EUR</Ccy>", "");
  const closingOnly = mtPage(4, "GBP", "GBP").replace(/^:60F:.*\n/m, "").replace("NONREF", "QUARZ4");
  return {
    available: addAvailable(explicit),
    mismatch: addAvailable(explicit).replace(">1040.00", ">1041.00"),
    inherited: addAvailable(first),
    foreignClosing: explicit.replace('Ccy="EUR">1040', 'Ccy="GBP">1040'),
    intermediate: explicit.replace("<Cd>CLBD</Cd></CdOrPrtry>", "<Cd>CLBD</Cd></CdOrPrtry><SubTp><Cd>INTM</Cd></SubTp>"),
    noCurrency,
    emptyGbp: noCurrency.replace("</BkToCstmrStmt>",
      "<Stmt><Acct><Id><IBAN>DE02120300000000202051</IBAN></Id><Ccy>GBP</Ccy></Acct></Stmt></BkToCstmrStmt>"),
    missing: noEndpoints(first).replace("<Ccy>EUR</Ccy>", ""),
    invalid: first.replace("<Amt>40", '<Amt Ccy="POS">40'),
    closingOnly,
    afterGbp: mtPage(1, "GBP", "GBP") + closingOnly,
    afterEur: mtPage(1, "EUR", "EUR") + closingOnly,
    funds: mtPage(1, "EUR", "EUR", "70,00").replace(":62F:", ":61:2603020302DP20,00NMSCNONREF\n:62F:"),
    matchingFunds: mtPage(1, "EUR", "EUR", "70,00").replace("D10", "DR10").replace(":62F:",
      ":61:2603020302DP20,00NMSCNONREF\n:62F:"),
  };
}

const reviewBalance = (type: string, amount: string, code: string) =>
  `<Bal><Tp><CdOrPrtry><Cd>${type}</Cd></CdOrPrtry></Tp><Amt Ccy="${code}">${amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>`;
const reviewStatement = (opening: string, booking = "") =>
  `<Document><BkToCstmrStmt><Stmt><Acct><Id><IBAN>DE02120300000000202051</IBAN></Id></Acct>${reviewBalance("OPBD", "100", opening)}${reviewBalance("CLBD", "110", "EUR")}${booking}</Stmt></BkToCstmrStmt></Document>`;
export const reviewStatementCases = {
  noDirection: reviewStatement("EUR", "<Ntry><Amt>10</Amt><BookgDt><Dt>2026-03-01</Dt></BookgDt></Ntry>"),
  emptyMismatch: reviewStatement("GBP"),
};
