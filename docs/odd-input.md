# Odd and broken input

The readers take whatever a bank file, a PayPal export, an Excel or ZIP file or a receipt can hold, including
damaged and hostile files. For every input the engine does one of two things:

- it returns a result that holds the rules below, or
- it refuses with a `BankFileError` whose `code` the app words in its own language (`src/engine/readers/errors.ts`).

It never throws any other error, never hangs, and never hands a screen a value it cannot show. A receipt is never
refused: a total the engine cannot count is not found (`total: null`), and the person types it.

The public readers (`readBankFile`, `readBankText`, `readCsv`, `readCamt`, `readMt940`, `guessCsvLayout`,
`readingsOfUnknownFile`, `readReceipt` and the older `parse…` readers) pass their result through one check,
`src/engine/readers/finish.ts`, on the way out. The tests in `src/engine/odd-input.test.ts` read odd input with
every reader and check each result with `src/engine/testing/result-invariants.ts`, including 500 files from a
seeded generator.

## What every result holds

**Amounts** (`amount`, `balance`, a receipt's `total`) are plain decimal strings (`"-1234.56"`; a receipt's total
is a number):

- below `AMOUNT_LIMIT`, 1,000,000,000 units of their currency: at most 999,999,999.99. A file with a larger
  payment or balance is refused with `amountLimit`, never rounded or cut. Sums of 90,000 payments at the limit
  still count exactly in cents.
- with at most three decimals that count (`"12.30"`, `"-1.234"`; trailing zeros such as Trade Republic's
  `"-100.000000"` are fine). A file with a finer amount is refused with `amountDecimals`: such a number was read
  in the wrong number format.
- never `NaN`, `Infinity`, an exponent (`1e9`), empty or only a sign. A CSV row whose amount cannot be read is
  skipped and counted in `skipped` (most rows unreadable: refused with `unknown`); a PayPal row refuses the file
  (`unknown`); a CAMT entry is skipped and counted in `skippedBookedCount`.

A cell may write its amount as `1.234,56` or `1,234.56` (by the layout's number format), with a trailing minus
(`123,45-`), in parentheses for a negative, with a plus sign, a currency sign or code inside the cell, or with
blanks between the digits. A CAMT amount is an unsigned decimal; a signed one is skipped.

Known limit: a file whose number format gives a two-decimal currency a third decimal (`"12,345"` read as 12.345 EUR,
as in a file whose format is set by a three-decimal currency such as KWD) imports that amount, and the counting
rounds it to cents.

**Dates** are real calendar days between `FIRST_YEAR` 1970 and `LAST_YEAR` 2100 (`src/engine/dates.ts`). A day the
calendar does not have (31.02.), `00.00.0000`, text or a year outside the range is never read as another day or as
today: a CSV row or CAMT or MT940 entry with such a date is skipped and counted, and a PayPal row refuses the
file. A time after the date is ignored. A two-digit year is read as 20YY where the bank writes two digits; a
four-digit year in a two-digit column refuses the file (`unknown`, mixed date formats).

**Names** (`description`, `counterparty`, the account's name, a receipt's shop and rows) are text a screen can show:

- no control characters (a tab, line break or NUL becomes a space) and no invisible characters (zero-width space,
  word joiner, byte order mark, soft hyphen, direction marks and overrides). The zero-width joiner and non-joiner
  stay, as emoji and several scripts need them.
- no leading or trailing blanks, at most `NAME_LIMIT` (1,000) characters, cut on a character boundary. Each control
  character becomes one space, and runs of spaces inside a name stay as the file wrote them: card lines separate the
  shop from a town of several words with them, receipt rows line up their prices with them, and sorting reads them
  (`merchantKey`). A screen that wants single spaces collapses them itself; that is the app's job.
- never empty: an empty description becomes `"(no description)"`, an empty counterparty `null`, an empty account
  name `"Bank"`.

Names are cleaned after the payment ids are made, so the ids of existing imports never change. The preview of a
layout the person still has to confirm shows the amounts as that layout reads them (a wrong number format shows
there), with names cleaned; the import refuses what breaks the rules.

**Ids** are the same for the same input, and differ for the same booking written twice in one file.

## Files

An empty file is refused with `empty`, a header without payment rows with `noTable`, a broken quote with `unknown`.
A header no known bank uses, a missing or extra column or columns in another order come back as `needsLayout` for
the person to confirm. Mixed line endings, a byte order mark and Latin-1 (Windows-1252) text are read. Rows keep the
file's order. 100,000 rows import in about a second on a laptop.
