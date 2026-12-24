// Errors carry a code; the app words them in its own language.
export type BankFileErrorCode = "empty" | "noTable" | "headerMismatch" | "camt" | "mt940" | "zip" | "unknown"
  | "zipLimit" | "zipEncrypted" | "zipAccounts" | "zipNoBankFile" | "zipLayout" | "xlsx" | "xls"
  // A payment's amount is at or beyond AMOUNT_LIMIT, or has more than three decimals (./finish.ts).
  | "amountLimit" | "amountDecimals";
export type RefusalDetails = {
  reason: "mixedHeader" | "conflictingUnit" | "componentCurrency" | "componentAmount" | "accountCurrency" | "duplicateBooking"
    // PayPal's 10- or 15-column download, without a transaction code or without gross and net (isPaypalShortLayout).
    | "paypalShortLayout"
    // A PayPal payment's date or amount that can't be read. For dates in both orders, `row` is the first that contradicts
    // an earlier one.
    | "paypalDate" | "paypalAmount"
    // A ZIP with PayPal's file beside a bank's, and one whose PayPal file (`member`) has dates that read both ways.
    | "mixedArchive" | "paypalDateInArchive"
    // A ZIP with files in several formats: CAMT, MT940 or two tables with other headings, or an Excel file or a ZIP (`member`).
    | "severalFormats"
    // An Excel file with payment tables on several sheets.
    | "severalSheets";
  column?: string;
  row?: number;
  component?: "fee" | "addAmount";
  booking?: string;
  member?: string;
};

export class BankFileError extends Error {
  declare readonly details?: RefusalDetails;

  constructor(readonly code: BankFileErrorCode, message: string, details?: RefusalDetails) {
    super(message);
    this.name = "BankFileError";
    if (details) this.details = details;
  }
}


export function differentDuplicate(booking: string, member?: string): never {
  throw new BankFileError("unknown", "Two statements give different payments with the same id. Import the statements separately and check them.",
    member === undefined ? undefined : { reason: "duplicateBooking", member, booking });
}
