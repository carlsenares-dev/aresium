# Odd and broken input

The readers take whatever a bank file, a PayPal export, an Excel or ZIP file or a receipt can hold, including
damaged and hostile files. For every input the engine does one of two things:

- it returns a result that holds the rules below, or
- it refuses with a `BankFileError` whose `code` the app words in its own language (`src/engine/readers/errors.ts`).

It never throws any other error (the older `parse…` readers included: missing columns are `headerMismatch`, a file
that is no CAMT statement or no XML `camt`, a table the CSV parser cannot read `unknown`), never hangs, and never hands a screen a value it cannot show. A receipt is never
refused: a total the engine cannot count is not found (`total: null`), and the person types it.

The public readers (`readBankFile`, `readBankText`, `readCsv`, `readCamt`, `readMt940`, `guessCsvLayout`,
`readingsOfUnknownFile`, `readReceipt` and the older `parse…` readers) pass their result through one check,
`src/engine/readers/finish.ts`, on the way out. The tests in `src/engine/odd-input.test.ts` read odd input with
every reader and check each result with `src/engine/testing/result-invariants.ts`, including 500 files from a
seeded generator.

## What every result holds

**Amounts** (`amount`, `balance`, a receipt's `total`) are plain decimal strings (`"-1234.56"`; a receipt's total
is a number; the older `parse…` readers give an amount as the file wrote it, which may be a whole number such as
`"100"`, and that counts too):

- below `AMOUNT_LIMIT`, 1,000,000,000 units of their currency: at most 999,999,999.99. A file with a larger
  payment or balance is refused with `amountLimit`, never rounded or cut.
- with at most three decimals that count (`"12.30"`, `"-1.234"`; trailing zeros such as Trade Republic's
  `"-100.000000"` are fine). A file with a finer amount is refused with `amountDecimals`: such a number was read
  in the wrong number format.
- never `NaN`, `Infinity`, an exponent (`1e9`), empty or only a sign. A CSV row whose amount cannot be read is
  skipped and counted in `skipped` (most rows unreadable: refused with `unknown`); a PayPal row refuses the file
  (`unknown`); a CAMT entry is skipped and counted in `skippedBookedCount`. A VR Bank balance that cannot be read is
  left out (`null`), as in every CSV.

A cell may write its amount as `1.234,56` or `1,234.56` (by the layout's number format), with a trailing minus
(`123,45-`), in parentheses for a negative, with a plus sign, a currency sign or code inside the cell, or with
blanks between the digits. VR Bank's file is read in its layout's number format (`1.234` is 1234.00). PayPal reads the
Net (else Gross) cell strictly in the export's number format: German headers write `1.234,56`, others `1,234.56`,
and a file whose every amount reads only in the other format is read in that one; an empty, blank or misgrouped
amount refuses the file, and `1,234` in an English export (a currency without decimals) is 1234. A CAMT amount is an
unsigned decimal; a signed one is skipped, and so is an entry without a direction (`CdtDbtInd` `CRDT` or `DBIT`).

Known limit (trigger: a file whose number format gives a two-decimal currency a third decimal (`"12,345"` read as 12.345 EUR,
as in a file whose format is set by a three-decimal currency such as KWD): it imports that amount, and the counting
rounds it to cents per payment. The rounding treats the signs differently (`-2.675` gives -2.67, `2.675` gives 2.68),
so a payment and its refund with a third decimal can differ by a cent.

**Dates** are real calendar days between `FIRST_YEAR` 1970 and `LAST_YEAR` 2100 (`src/engine/dates.ts`). A day the
calendar does not have (31.02.), `00.00.0000`, text or a year outside the range is never read as another day or as
today: a CSV row or CAMT or MT940 entry with such a date is skipped and counted, and a PayPal row refuses the
file. A CAMT entry whose written booking date cannot be read is skipped and counted; its value date stands in only
when the booking date is missing. The older `parseCamt` refuses such a file (`unknown`). A date is whole: only the
end, a space, `T` or a comma may follow it (`03.02.20265` is no date). A time after the date is ignored. A year
written with four digits is that year (`0001` is out of range). PayPal's slash dates are day-first or month-first by
the file's own dates: a first part above 12 anywhere means day-first, a second part above 12 month-first, both refuse
the file. A receipt's register code gives no date when its day is not a real one in the range. A two-digit year is read as 20YY where the bank writes two digits; a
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

What the "change a column" picker shows of a layout guess or reading (its `header`, each column's `header` and
`samples`) is cleaned the same way. A layout's own `header` stays as the file wrote it, since saved layouts are found
by their header (compared without spacing or punctuation).

Names are cleaned after the payment ids are made, so the ids of existing imports never change. The preview of a
layout the person still has to confirm shows the amounts as that layout reads them (a wrong number format shows
there), with names cleaned; the import refuses what breaks the rules.

**Ids** are the same for the same input, and differ for the same booking written twice in one file.

## Files

An empty file is refused with `empty`, a header without payment rows with `noTable`, a broken quote with `unknown`.
A header no known bank uses, a missing or extra column or columns in another order come back as `needsLayout` for
the person to confirm. Mixed line endings, a byte order mark and Latin-1 (Windows-1252) text are read. Rows keep the
file's order. 100,000 rows import in about a second on a laptop.

## Known limits

Each names its trigger and its harm.

- **Totals in floating point.** Trigger: a dashboard source without a phone ledger (no `accounts`), which counts in
  decimal euros instead of whole cents. Harm: with many additions a total can be off by cents from sums of about 10^9
  (100,000 debits of 99,999.99 come to 9,999,998,999.98); smaller totals stay exact. The app's phone ledger counts in
  whole cents.
- **Add-on and fee columns.** Trigger: a layout with a fee or add-on column and an amount with more than five
  decimals. Harm: each part is cut after five decimals before they are summed, so the finer digits are lost (less
  than 0.00001) instead of refusing the file with `amountDecimals`; and `amountLimit` is checked on the summed
  amount, so a cell beyond the limit whose fee brings it below imports.
- **A third decimal in a two-decimal currency** is rounded per payment, with the signs rounded differently (above).
- **A file with "Debit Amount" and "Credit Amount" imported twice under two layouts.** With reader options, one clear pair
  of such labels is read as money out and money in (`readers/money-pair.ts`); a layout saved for the file with one of the
  two as its only amount still reads it as it was confirmed. Trigger: that layout is gone and the file is imported again
  with the pair. Harm: a debit first read as +12.00 is now -12.00 with another id, so the wrong row stays beside the right
  one until the first import is deleted. A first import that was corrected to money out keeps its ids, and the second one
  adds the money that came in. The exception is a first import that used the money-in column as the text, for want of a text
  column: its debits get new ids and count twice.
- **Marks that contradict "Debit Amount" and "Credit Amount", among other words or in one direction only.** Trigger: a
  column such as "Direction" with `Credit` beside the debits and also `Reversal`, or with `Credit` in every row; only a
  column of nothing but marks, for both directions, speaks against the pair. Harm: the first reading follows the labels.
  The one with the sides swapped comes after it.
- **"Debit Amount" and "Credit Amount" beside another amount column that the balance moves by.** Trigger: "Net Amount"
  after the pair, or "Local Amount", in the same currency or another. Harm: the pair is offered first, although the
  account is kept in the other amounts; those are a later reading or none, and then the person picks the column.
- **A refund among the debits without a minus sign.** Trigger: a money-out column written with minus signs (`-18.00`), and
  in it a refund as `12.00`. Every layout with money out and money in reads both as spending, bare "Debit" and "Credit"
  too. Harm: the refund counts as spending, and without a question when the layout is saved. A file with only money out,
  all with a minus, keeps its one amount column and reads such a refund right, but a layout saved from it misses the money
  in that a later file has in the other column.
- **A running balance under a heading the reader doesn't know**, beside "Debit Amount" and "Credit Amount". Trigger: "Book
  value" or "Available" instead of "Balance". Harm: the payments are read without their balances.
- **Whole numbers under "Debit Amount" and "Credit Amount" in a currency with decimals.** Trigger: more than half of the
  amounts on one side are written without decimals (`12`, `1.500`; zeros don't count), whatever currency
  the label names; or the file is in yen while the currency of the reader options is the euro. Harm: the two are not read
  as a pair. No amount column is guessed, or only one of them, so the payments of the other side are missing until the
  person picks the columns.
- **"Debit Amount" and "Credit Amount" read without reader options.** The rule for the pair is off. Harm: the guess takes
  one of the two as the only amount, so money in is missing or spending reads as income. With money both ways the first
  reading offered is the two columns as a pair, the left one as money out.
- **PayPal slash dates where every day is 12 or below** are read month-first, as before: a day-first file with only
  such days swaps day and month.
- **Characters that draw as blank.** Trigger: a lone surrogate (from a damaged UTF-16 file) or a character that shows
  as nothing (Hangul fillers, the Braille blank, tag characters, which flag emoji need). Harm: they are kept, so a
  name made only of them is not empty but shows blank or as a replacement character. The line and paragraph
  separators U+2028 and U+2029 are kept too.
- **Damaged or hand-edited files** that real exports don't produce. Harm: a booking can import silently under a wrong
  day, side or amount, or be left out, and the totals show it:
  - a PayPal row without a transaction ID is left out without being counted; a blank Net with a filled Gross imports
    the Gross; rows the reader drops (memos, holds) still count when the file's slash-date order is decided;
  - a CAMT booking date with extra characters after the day (`2026-02-031`) is read as that day; an empty or
    repeated `BookgDt` date lets the value date stand in; a file cut off right after a whole entry reads as complete;
  - the older `parseCamt` reads an entry without an amount as 0 and one without `CdtDbtInd` as money in;
  - a VR Bank file with day-first slash dates and mixed line endings counts the rows after the first as skipped; a
    VR Bank or PayPal header that differs from the export only in case or spacing can refuse with an error without
    a code;
  - a value date written in another format than the booking date is dropped (the payment keeps its booking date).
