// Errors carry a code; the app words them in its own language.
export type BankFileErrorCode = "empty" | "noTable" | "headerMismatch" | "camt" | "mt940" | "zip" | "unknown"
  | "zipLimit" | "zipEncrypted" | "zipAccounts" | "zipNoBankFile" | "zipLayout" | "xlsx" | "xls"
  // A payment's amount is at or beyond AMOUNT_LIMIT, or has more than three decimals (./finish.ts).
  | "amountLimit" | "amountDecimals";
export type RefusalDetails = {
  reason: "mixedHeader" | "conflictingUnit" | "componentCurrency" | "componentAmount" | "accountCurrency" | "duplicateBooking";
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
