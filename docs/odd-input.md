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
  skipped and counted in `skipped` (most rows unreadable: refused with `unknown`), with reader options also in
  `skippedBookedCount` (below); a PayPal row refuses the file
  (`unknown`); a CAMT entry is skipped and counted in `skippedBookedCount`. A VR Bank balance that cannot be read is
  left out (`null`), as in every CSV.

**Unread bookings.** With reader options a CSV or Excel file says in `skippedBookedCount`, as CAMT and MT940 files do,
how many bookings it left out: rows with a readable date and an amount that is blank or cannot be read, and rows whose
date cell starts with a digit but is no date in the file's format, beside a readable amount. With money out and money
in apart, an amount that is written and cannot be read counts whatever the other side says; a blank, a dash, `n/a` or a
currency on its own is no amount, and beside `0.00` a zero booking. No booking: a row whose status is left out
(pending, declined), one without an amount that names a balance, a total or a sum ("Beginning balance as of
09/01/2026", "Saldovortrag", "Endbestand", a cell with only "Übertrag"), a row without a date, a zero amount, a blank
line and a line of text. A missing count means none, and a ZIP adds up its members' counts.

**The tables a file was read from.** With reader options the file names in `tables` each CSV, Excel or PayPal table it was
read from: the heading row as the file writes it (`header`), its `separator` and, for a table without headings, its number
of `columns`. A ZIP names its table once for each spelling of the headings, in the order of the members' names. CAMT and
MT940 have none, and a file that still needs a layout names none.

**A ZIP has one format.** With reader options a bank's ZIP is refused (`zipAccounts`, `severalFormats`) when its files have
several: CAMT, MT940 or a table, or two tables whose separators or headings differ (however they are spelled). Two files
of one account name some payments differently, so an app that imports one of them again has to know which format it had
before. The files themselves decide, so one without a booking counts, and one that only repeats another file's bookings.
A ZIP with an Excel file or another ZIP beside its files is refused for the same reason, with the `member`; without
reader options these are left out. Several PayPal files may have different columns.

**PayPal rows the reader can't place.** With reader options PayPal's file says in `paypalRows` what it is unsure about;
it reads as without the report, and the field is missing when there is nothing to say:

- `withoutId`: how many rows it left out because they have no transaction code;
- `notCompleted`: how many payments it read per other status than `Completed` or `Abgeschlossen`. PayPal's own deposits from the
  bank or card and withdrawals to it are left out: they count in no total, and deposits often stay `Pending`;
- `unknownTypes`: per type and currency how many payments it read, and their total, under a type that is no payment,
  refund, deposit, withdrawal or conversion it knows (`src/engine/readers/paypal-rows.ts`). They count as payments.

Memo rows, authorizations, reserves and the hold for an open authorization with its release moved no money: they are
left out and never reported. PayPal's English holds (`General Account Hold`, `Account Hold for Open Authorization`,
`Account Hold for ACH Deposit`, `Hold on Available Balance`, `Temporary Hold on Available Balance`) and `Reversal of
General Account Hold`, which releases them, are left out with reader options only. A blank status or type is `""`; a
file without such a column reports none.

The German general hold (`Allgemeine Einbehaltung`) and its release (`Rückbuchung allgemeiner Einbehaltung`) are
both left out. A statement with neither `Type` nor `Typ` can put holds and releases under `Beschreibung` or
`Description`. A blank cell in an existing type column still leaves the description free for ordinary text.
This check leaves the rules for naming payments, funding and currency conversion unchanged.

**PayPal in a ZIP.** With reader options a ZIP with a PayPal file and a bank file is refused (`zipAccounts`,
`mixedArchive`), and so is one with a PayPal file whose dates read both ways (`zipLayout`, `paypalDateInArchive`, with
the `member`): the person imports that file on its own and answers for it. Several PayPal files read together, a payment
that two of them hold once, and `paypalRows` adds up over them in the same way. PayPal's files name no account, so two
people's files in one ZIP read as one account. When the files write their dates in different orders the result has no
`dateOrder`.

A cell may write its amount as `1.234,56` or `1,234.56` (by the layout's number format), with a trailing minus
(`123,45-`), in parentheses for a negative, with a plus sign, a currency sign or code inside the cell, or with
blanks between the digits. VR Bank's file is read in its layout's number format (`1.234` is 1234.00). PayPal reads the
Net (else Gross) cell strictly in the file's number format. Without reader options that is the one of its headers, `1.234,56`
under German ones and `1,234.56` under others, or the other one where every amount reads only in that. With them the payments
settle it (below). An empty, blank or misgrouped amount refuses the file. A CAMT amount is an unsigned decimal; a signed one
is skipped, and so is an entry without a direction (`CdtDbtInd` `CRDT` or `DBIT`).

Known limit (trigger: a two-decimal currency with a third decimal, `12,345` as 12.345 EUR, where the person confirmed that
reading, other payments prove the format, or the file is read without reader options): it imports that amount, and the counting
rounds it to cents per payment. The rounding treats the signs differently (`-2.675` gives -2.67, `2.675` gives 2.68), so a payment
and its refund with a third decimal can differ by a cent.

**Dates** are real calendar days between `FIRST_YEAR` 1970 and `LAST_YEAR` 2100 (`src/engine/dates.ts`). A day the
calendar does not have (31.02.), `00.00.0000`, text or a year outside the range is never read as another day or as
today: a CSV row or CAMT or MT940 entry with such a date is skipped and counted, and a PayPal row refuses the file. A
CAMT entry whose written booking date cannot be read is skipped and counted; its value date stands in only when the
booking date is missing. The older `parseCamt` refuses such a file (`unknown`). A date is whole: only the end, a space,
`T` or a comma may follow it (`03.02.20265` is no date). A time after the date is ignored. A year written with four
digits is that year (`0001` is out of range). PayPal's slash dates are day-first or month-first by the file's own dates:
a first part above 12 anywhere means day-first, a second part above 12 month-first, both refuse the file. With reader
options PayPal's file says in `dateOrder` how its dates were read and in `dateOrderFrom` why: `file` (its own dates show
it; dates with dots count as day-first), `answer` (they read both ways and the caller passed `answeredDateOrder`, which
never overrules the file) or `default` (month-first for want of an answer: ask the person). Both are missing when every
date has the year first. A refusal for a PayPal date or amount then names its `row` (the table's rows counted from 0,
blank ones too; a cell with a line break inside stays one row, as in a spreadsheet) and `column` (`paypalDate`,
`paypalAmount`); for dates in both orders that is the first one that contradicts an earlier one. A receipt's register
code gives no date when its day is not a real one in the range. A two-digit year is read as 20YY where the bank writes
two digits; a four-digit year in a two-digit column refuses the file (`unknown`, mixed date formats). Slash dates with
a two-digit year (`12/31/27`) are not read: a file with no other dates is refused with `noTable`. With reader options
a CSV may write its dates with English month names (`13 Nov 2026`, `3-Sept-2026`), in a file without a column of other
dates, and a damaged date in an unknown CSV says nothing about the order of its slash dates: `dateFormat` stays in `unsure`
while both orders read the same rows.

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

**Unknown bank tables.** With `defaultCurrency` GBP or USD, `DR` means money out alongside `CR` for money in.
`Trans. Date` and `Transaction Date` name the payment day. `Post Date` and `Posting Date` name the second date even
when printed first. Among the four ordinary readings, the guess comes first, then any open date order and number
format, then reversed amounts before alternative text or posting dates. Reversal needs a single amount column,
no direction marks and no confirming balance. The reader skips duplicates. Currency choices remain separate.

An IBAN heading that names the other party overrides repetition when guessing. A saved layout keeps its mapping.
A fresh guess can give a payment a different id because the other party's IBAN enters the payment id.

**Card bills.** After pairs by IBAN or both accounts' transfer wording, a bank debit naming a card payment and a credit
acknowledging it can pair within five days. They need different accounts, equal amounts in the same non-euro currency,
a GBP or USD home at import on both sides and just one possible partner each. The debit names a credit card, a card
company or a payment to a card. A loan in the type column stops it unless the text names a credit card or Chase's own
card, whose bill Chase files as a loan payment. The credit holds only words a card's own file writes about a bill it
received. Any other word, such as a person's name, an order or "invoice", leaves it as income. So does a type of its
bank that is neither a payment nor a credit.
With only the bank file, a card payment still counts as spending. The dashboard rechecks stored card pairs against the
payments included through today. When either file is switched off, the remaining side counts again unless another
transfer rule applies. Switching the file back on restores the pair. Hand-set categories stay put.
The credit's account must look like a card: the bills it acknowledges are more than everything else it received plus
the card bills it paid itself. All stored rows of the account say what it is, also later ones and those of a file that
is switched off.
Known limit where neither row counts: an account whose nameless credits ("Payment received") are more than its other
money in looks like a card. One of them can pair with an equal bill within five days if that bill's card file is
missing.
Known limits where both rows count until the person sorts them as Own transfers: a card whose refunds, cash back and
other credits reach its paid bills, two equal bills within five days (also when one of the files is switched off
later), another nameless credit of that amount on any account, one bill paid in several parts that the card adds up, a
confirmation code with letters and no "ref" before it, and wordings outside the lists.

**A payment through PayPal that stands in two files.** A phone dashboard finds these pairs at every count, whatever the
categories are (`src/engine/paypal-pairs.ts`), and lists them in `pairs`. The bank's line counts as the person sorted it,
unless one row of PayPal's file proves that it is the same money. Every doubt means no pair: then the line counts, and
`paypalMatched` says that it may count twice.

1. **A purchase and the bank's debit for it.** The purchase counts, the debit is an own transfer in this view. PayPal's deposit
   row, money from the bank or a card, is the proof: the bank books its amount zero to ten days after it, on another account.
   - Its type column says that it is one. The same words in a note or any other cell prove nothing,
     and neither does a row without a type.
   - It names a purchase that counts as money out, or without a reference stands for an equal one on its account and day that
     no other deposit names. That purchase is included, in the home currency (or by its conversion row) and in a category
     inside the totals. Its own status isn't asked.
   - It is completed or pending (`Pending`, `Ausstehend`, `Wird bearbeitet`): PayPal's downloads leave some pending for good,
     and the bank's debit is the proof. One that failed, was denied, cancelled, reversed or removed, or whose status is
     unknown, is not enough.
   - A deposit from a card never pairs with a direct debit. The text says that it is one (`PayPal Europe`,
     `PAYPAL INST XFER`, `PAYPAL PAYMENT … DDR`, `PAYPAL … ECHECK`), or the bank's type for a line that names PayPal as payee
     (`SEPA-Lastschrift`). `PAYPAL *SHOP` is a card's line whatever its type is: German banks book debit cards as a
     Lastschrift too.
2. **Several deposits that name one purchase** prove a debit each while those in the purchase's currency together cost no more
   than it. If they cost more, something was tried again and the purchase has no pair. A single deposit is enough whatever its
   amount.
3. **One to one, as many as possible.** Every debit, deposit, credit and withdrawal stands in one pair at most, over all files.
   Where debits compete, one that counts nowhere without a pair goes first (its category is outside the totals, or nobody
   sorted it on a covered day), then one that nobody sorted by hand, then the earlier day, then the id. So no payment leaves
   the totals for a line that wasn't in them. `unambiguous` says that neither side had another candidate, and that no two
   debits of one purchase have different categories by hand or by a receipt.
4. **In no pair:** a line that the person lets count besides the purchase (`apart`), one under Cash by hand, one that a cash
   entry names, and one with a repayment link or that a link names. What is stored decides, also where the counting ignores
   the link or the entry. Only a link from PayPal's own deposit is none. If such a line counts nowhere, its deposit still
   proves no other line.
5. **A withdrawal and the bank's credit for it** are both own transfers when the credit counts nowhere anyway. The withdrawal is
   completed or pending, the amounts are equal, and the bank books it zero to ten days later. A credit that counts keeps
   counting, because it can be the only row of its income: the sale can be missing from PayPal's file.

**`paypalMatched`** changes no total. A covered bank debit without a pair counts as before: not when nobody sorted it, and in
its category when a person or a receipt did. For a debit it is true in a pair, and when a deposit without a debit fits, or a
counted purchase none of whose deposits has one, from three days after the debit back to 45 days before it. It is false for the
other debits on covered days. A debit on other days gets an answer only when it is true, for a deposit of its amount in the ten
days before. For a credit from PayPal that counts it is true when a withdrawal of its amount lies in the ten days before, each
withdrawal for one credit, and never false.

`Allgemeine Gutschrift auf Kreditkarte` in the type column is PayPal's deposit from a card, no income. The same words in
any other cell say nothing.

Known limits where both rows count, as they do without pairs, and `paypalMatched` names the bank's line:

- A payment that was tried again: a purchase of 10 with two deposits of 10.
- A deposit without a reference beside one that names the purchase. When it is only a part of the purchase, `paypalMatched`
  doesn't name the debit either.
- A credit from PayPal that the person or a receipt sorted as income, or that nobody sorted after PayPal's last days, beside the
  sale in PayPal's file.
- A line kept out by a repayment link or a cash entry that the counting ignores.
- A payment with a card whose row has a cell that is only `DD`, or starts with `Lastschrift` or `Direct debit`.

A shop's refund to a card has PayPal's name too, so it can be named in the place of a withdrawal of its amount.

Known limits that nothing names:

- Two people pay the same amount through PayPal within these days. The total is right as long as the purchase's own debit
  is in an imported file and fits its deposit, though the pair can be the other person's line. If that debit is in no file, was
  booked after the ten days, or never came because PayPal's deposit is still pending, the other person's line steps back, and
  one payment is missing from the totals until the person lets it count.
- A collection that came back and was repeated under one deposit counts beside its purchase when the repeated debit was
  sorted by hand, and `paypalMatched` is false for it.
- A withdrawal with a fee inside its amount, a refund that both files hold and a purchase in a foreign currency without its
  conversion rows have no pair. Of two conversion rows in the home currency for one purchase only the first is its cost.
- A line that lost a learned category to Own transfers when PayPal's file came is Uncategorised when that file is switched
  off.

**PayPal purchases paid by card when the bank shows only the bill.**

PayPal shows a purchase of 10 in October. In November the bank takes 500 for the card, including that 10.
The files do not say which card paid. Until you choose an account, spending is 10 in October and 500 in November.

Choose the account only if **it pays every card you use at PayPal and you import none of those cards' own files**.
Now the purchase still counts as 10 at the same shop in October. The bill counts as 490 in its own category in
November. The bank still booked 500 and every balance stays the same. Bills on other accounts stay as they were.
The setting for money paid back works separately. The engine works it out again whenever you count.

Choose No if you pay the cards from different accounts, even if one of those accounts is missing. Also choose No
if you import the card's own file. In pounds and dollars the ordinary card pairs can then take care of the bill.
In euros the bill and the card's credit still both count. If the paying account changes, a new choice applies to
the whole history. Older purchases can still count twice where the new account had no bills. Spending can
also be **too low**. Suppose you switched in July and never imported the old account. A £10 purchase in
March can come off another card's £100 April bill on the new account. You see £100 in all instead of £110.

**When money comes off a bill**

- PayPal must show a completed deposit from a card in the home currency. Its type and reference must identify
  the funding and one purchase. That purchase must count once, with a clear conversion if needed. Only completed
  deposits count towards the cost. Together in each currency they must not exceed it.
- Money coming back can already have made a later bill smaller. We leave the bills alone for that purchase if
  any money in at PayPal names the purchase, its deposit or either side of the conversion. The deposit and
  conversion themselves do not count as money back. If a credit names no transaction or one missing from
  your files, we allow for a possible refund unless PayPal's type identifies a payment received, such as
  “Mobile Payment” or “Handyzahlung”. An unexplained credit rules out a purchase in the same currency
  if it is no larger than the purchase and arrives on its day or up to 180 days later. Even rows in a
  PayPal file you left out count as evidence.
- A stored repayment link or a match to a bank line can rule out a deduction. So can an unmatched card payment
  to PayPal on any account from three days before the deposit through 45 days after it. One such line can cover
  several purchases. Even with “PayPal Europe” as the payee, “PAYPAL *SHOP”, “girocard”, “Kartenumsatz”
  or “SEPA-ELV-Lastschrift” can mean a card payment.
- The bill must count as spending in the home currency. In euros the bank must use clear words such as
  “Kreditkartenabrechnung” or “Ausgleich Kreditkarte”, or show a direct debit to a recognised card company.
  A card number alone is too little. Fees, interest, cash, loans and refunds do not qualify. Cash entries and
  repayments can also rule out a bill.
- The bill must fall 14 to 62 days after the deposit in euros, 21 to 62 days after it otherwise. Included files
  must cover the days from deposit to bill. Up to seven blank days between files are fine.
- We check for gaps on the paying account from the earlier of the purchase and deposit days through 100 days
  after the deposit. A file left out, a missing booking or a longer gap between files anywhere in this time
  stops the deduction, even after an earlier bill. Missing balances alone do not matter. We treat deleted
  bookings as back when one included file covers the whole deleted stretch from its first day to its last.
- Over those same days, **any debit you put in a category outside the totals** stops the deduction, whatever its
  words and currency. This includes choices the app learned from you. It could be the very bill that holds the
  purchase, and no word rules that out. The one exception is PayPal's own collection, such as “PayPal Europe” or
  “PAYPAL INST XFER”, on a day outside your PayPal file. Choosing a category that counts, such as Groceries, stops nothing.
- A debit the app itself keeps outside the totals only stops the deduction if its words suggest a card bill.
  For example, “Ausgleich Visa” or a bill mentioning interest can stop a deduction even though neither can
  receive one. This also covers “PAYPAL CREDIT CARD PAYMENT”. A bank line paired with PayPal rules out the
  deposits it could have paid and leaves other purchases alone. A bill that somebody paid back in part never gets
  smaller, but it still counts, so it stops nothing.
- The earliest deposits come off the earliest eligible bills first. A purchase can take 4 off one bill and
  6 off another. A bill stops at zero. Anything that finds no room still counts as before.

**Why the question may not appear**

If you move a transfer, a savings plan or a top-up on the paying account to Own transfers or to savings by hand,
it might be a card bill as far as we can tell. We leave the bills alone for purchases in the affected period. If no
purchases qualify, there is no question to answer. Transfers the app recognises by itself don't matter.

**Where the result can be off**

- No file gives the statement closing day. A purchase can come off a neighbouring bill or another card's bill
  on the same account. That can shift spending between months or even years. Until the purchase's own bill arrives,
  the total can be low by that purchase.
- Unrecognised bills count in full. Minimum payments and instalments can leave too little room before the last
  eligible day. An unexplained credit may have nothing to do with the purchase. In all these cases spending can
  stay too high.
- An unpaired direct debit to PayPal for exactly the amount of a purchase can rule it out, even when the
  debit paid for something else. That purchase can then count twice.
- On accounts in pounds and dollars, “CREDIT CARD PURCHASE” or “payment … card ending in 1234” can make
  a purchase look like a bill. The purchase can then count too little.
- A bill in unfamiliar words may be outside the totals because of its currency or because the app's
  savings list put it there. Another bill on the account can then count too little. This can also happen
  with an excluded bill paid more than 100 days after the deposit, or when PayPal's own card bill looks
  like an ordinary direct debit (“PAYPAL PAYMENT … DDR”). The same goes for an unfamiliar bill that the app took
  for a transfer because another of your accounts received the same amount in the same days.

**Receipts.** At a USD home, assumed or inferred USD suggests month first if the slip gives no other currency.
For this check, a currency symbol counts on its own. A code needs an adjacent price or currency label.
An ambiguous date still needs checking. A different cash amount in the same currency without a change line makes
the printed total uncertain. A register code takes precedence. A zero or negative code total leaves the amount
empty and keeps the code's date.

When the total isn't clear, the rows get a second look. It closes the space behind a decimal mark ("17, 48" reads 17.48)
when the currency stands beside the number; anything else can be a house number, a quantity, a time or a day. In a tax
table's total row it takes the gross, not the net. What the second look finds is a better guess, never a sure total, and a
total that was clear at the first look never changes. A date with spaces behind its dots is read from a row without words
when the receipt has no other date, and is never sure. A photo turned by more than about two degrees can mix neighbouring
rows. The total can then be missing, uncertain or wrong, so it is always shown for a check before saving.

**The number format, with reader options,** is settled only by the cells the imported amounts are read from, in the rows that
become payments. Balances, fees, times, notes, other amounts and rows that are left out have no say, nor has the currency of
anything else.

- A cell that reads in one format only proves it: `-12,50`, `1,234,567`, and `0,500` or `1234,567`, where the mark can't
  separate thousands. A single mark before exactly three last digits (`2,100`) speaks for thousands, except in a currency with
  three decimals (BHD, IQD, JOD, KWD, LYD, OMR, TND), where it says nothing.
- The format is settled when a payment proves it and none proves or speaks for the other one.
- In an unknown CSV or Excel file that isn't settled, `unsure` has `numberFormat` as soon as the other format gives a payment
  another amount, and both readings are offered, with that payment first in each preview. The reading with thousands comes
  first, or the one with decimals where only a currency with three can be meant. Where the payments contradict each other, the
  format that most of them prove comes first, then the one of `hints.decimalMark`, then the decimal comma.
- A currency without decimals reads `2,100` and `2.100` as 2100 in either format, so it is never the reason for a question.
- Where every payment reads alike in both, the balance's decimals, then the hint, then the decimal comma name the format. A
  guess that finds no amount column (`layout` null, as for whole amounts under a heading without a currency) names the likely
  one in its own `numberFormat`.
- A saved layout or a known bank's asks in the same way (`needsLayout` with `numberFormat` in `unsure`) where a payment proves or
  speaks for the other format. Both readings are offered as far as they can be read, and the confirmed one reads the file. A
  ZIP with such a file is refused (`zipLayout`). `commaGrouping` `"currency"` in the confirmed layout says that the person
  chose against what a payment shows; it asks again only for a file that settles the other format.
- A PayPal file is never asked about. `-1,234` and `-1.234` are 1234 in it, whatever the language of its headings. Payments that
  contradict each other refuse it, and so does a single mark before three digits in a currency that has three decimals or
  can't be read, unless another payment proves the format (`paypalAmount`, with the `row`).

A plain number in an Excel cell counts as the text it would be in a CSV, with a decimal point, and that point is never taken for
a thousands mark: a cell with the value 1.234 is given as `1.2340`, which proves the decimal point. Beside payments such as
`-12,50` the file therefore asks, leaves the payment out with a count (`skippedBookedCount`) or is refused, as for `-12.50`.
Without reader options it stays `1.234`.

**Ids** are the same for the same input, and differ for the same booking written twice in one file.

## Files

An empty file is refused with `empty`, a header without payment rows with `noTable`, a broken quote with `unknown`.
A header no known bank uses, a missing or extra column or columns in another order come back as `needsLayout` for
the person to confirm. Mixed line endings, a byte order mark and Latin-1 (Windows-1252) text are read. Rows keep the
file's order. 100,000 rows import in about a second on a laptop.

**Excel files with several tables.** With reader options an Excel file with payment tables on more than one sheet is
refused (`xlsx`, `severalSheets`): the person saves each sheet as its own file. Without them the first one is read. A
sheet of notes is no table while it has no line of three or more headings with a date in the next five lines. A sheet
after the payments that can't be read, such as a summary with formulas, is no table; one before them refuses the file
(`xlsx`), as it may hide payments. A sheet part that the workbook lists twice is read once.

**How large a workbook may be,** with and without reader options. A sheet where no row has two filled cells can't hold a payment
and is skipped, whatever its size; a cell with nothing but formatting or blanks isn't filled. Any other sheet can come to
`XLSX_MAX_CELLS` (1,000,000) cells and `XLSX_MAX_TEXT` (25 MB) of text, with its rows filled up to one width: a row with a cell in
the last column is 16,384 cells wide. All those sheets together can come to `XLSX_MAX_FILE_CELLS` (3,000,000) cells and 25 MB of
text, and all sheets of the file, skipped ones too, can write 3,000,000 cells, empty ones included. All of this is counted before a
table is built. A workbook beyond a limit is refused (`xlsx`), with reader options also where that comes after the payments, as
it might hide more of them.

**PayPal's short layouts.** PayPal's file is read as PayPal when its header has a transaction code and a gross or net
amount. With reader options its two shorter layouts are refused (`unknown`, `paypalShortLayout`), in a file, a ZIP and
Excel, and also when the person confirmed such a layout before: ten columns without a transaction code, and fifteen
without gross and net. Read as an unknown bank they would count a deposit as income beside its purchase.
`isPaypalShortLayout` says it of a header row: all of `Date`, `Time`, `Time zone`, `Name`, `Type`, `Status`, `Currency`,
`Amount`, `Receipt ID` and `Balance`, in any order.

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
- **A workbook that keeps the parser busy.** Trigger: a small Excel file that unpacks to some 48 MB of tags that hold no cells, or
  one with close to three million written cells. Harm: every tag is parsed before anything can be counted, which takes 10 to 20
  seconds on a laptop and longer on a phone; then the file is read or refused as usual. A sheet with formulas counts only up to its
  first formula, so a file with several of them can write more cells than the limit and take that long although it is read.
- **A workbook with more than three full sheets.** Trigger: four sheets that could hold payments with a million cells each, as
  when a few cells far to the right widen thousands of rows. Harm: it is refused although a person may see a small table; saved
  as its own file, the sheet with the payments is read.
- **A sheet whose numbers a spreadsheet converted.** Trigger: a German file opened in a spreadsheet with English settings, which
  turns `-2.10` into a number, or a text like `2,100` into 2100, before it is saved as Excel. Harm: the reader sees only the
  number that was saved. Beside cells left as text it asks, or refuses PayPal's file, though the original was clear. A name or a
  payment text that is only a number with three decimals (`1.234`) shows as `1.2340` with reader options, unless the bank is known
  and the column is one of its texts; the payment then has another id than from a CSV of the same file.
- **Payments that prove both formats** (`-12,50`, `-3.50` and `-4.20` in one column). Trigger: a file put together from two.
  Harm: an unknown file has no amount column to offer, unless nearly all payments are written in one format; that one is then
  taken, and the others count as unread bookings (`skippedBookedCount`). A saved layout that can read only the smaller part of the
  file refuses it.
- **A layout confirmed against its file.** Trigger: the person takes `2,100` as 2.10, and a later file has only groups like it.
  Harm: they are read in the same way without a question, since the later file looks like the one that was answered for. Trigger: a
  payment proves the other format. Harm: where nothing speaks for the confirmed one, the person is asked again; otherwise the
  payments of the other format are left out with a count.
- **Another column in the other number format.** Trigger: `Original Amount (USD)` with `-14.05`, or a time `14.05`, beside payments
  such as `-12,50`. Harm: the right amount column can be missing from the offered readings, so the person picks it by hand.
- **A PayPal row without a currency.** Trigger: a blank `Currency` cell. Harm: the payment counts in the home currency. It refuses
  the file only when its own amount is open (`-1,234`) and no other payment settles the number format.
- **Zeros and a zero before the mark.** Trigger: a yen amount `0,500`, or a PayPal payment of `0,00`. Harm: the first reads as 500
  yen, and the second counts as proof of its number format, so it can settle the other payments' or refuse the file.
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
- **Whole numbers under "Debit Amount" and "Credit Amount" in a currency with decimals.** Trigger: with GBP or USD as the
  `defaultCurrency` of the reader options, no amount on either side is written with decimals (UK banks write some whole
  amounts as `500` beside `250.00`, so one amount with decimals on either side is enough); with another one, more than half
  of the amounts on one side have none (`12`, `1.500`; zeros don't count), whatever currency the label names, or the file
  is in yen while the reader options say euro. Harm: the two are not read as a pair. No amount column is guessed, or only
  one of them, so the payments of the other side are missing until the person picks the columns.
- **An unreadable amount under "Debit Amount" or "Credit Amount".** With GBP or USD as `defaultCurrency` one such cell, or
  up to a tenth of the rows, leaves the pair as it is and its row is counted in `skippedBookedCount`. Trigger: more of
  them, one beside a filled cell on the other side, or another `defaultCurrency`. Harm: as above.
- **"Debit Amount" and "Credit Amount" read without reader options.** The rule for the pair is off. Harm: the guess takes
  one of the two as the only amount, so money in is missing or spending reads as income. With money both ways the first
  reading offered is the two columns as a pair, the left one as money out.
- **PayPal slash dates where every day is 12 or below** are read month-first without an answer (`dateOrderFrom` is
  `default`; without reader options nothing says so): a day-first file with only such days swaps day and month.
- **Two changes to a card file.** Each alternative changes one thing. A file needing both a different date order and
  reversed amounts has no single reading that fixes both.
- **A card bill at the start of an export.** A payment can pair even when the purchases it pays for predate the export.
  Those purchases are then missing from spending.
- **A card bill put under Own transfers by hand before the card's file comes.** A hand-set category never pairs. The card's
  credit then counts as income until it is put under Own transfers too.
- **A withdrawal the bank's text doesn't name.** Put under Cash withdrawals by hand it pays for cash entries. Later ones that
  its taught name sorts do too when they read the same but for words with digits, and one chosen by hand is among the counted
  payments. Otherwise (another machine's words, no words at all, the first one's file left out or deleted) cash spent from
  them counts besides them.
- **Earlier automatic categories.** A payment already sorted by the starter list keeps that category after an
  update or an overlapping import. For example, an older building society loan payment under Savings & investing
  stays out of spending until recategorised, even though a newly imported loan payment counts.
- **A damaged booking date beside a value date.** Trigger: reader options and an unknown bank's file with one booking date that
  can't be read, while every value date can. Harm: the reading by value date, which has that payment too, may no longer be offered.
- **A grouped amount and one a thousandth of it.** Trigger: a layout confirmed, with reader options, from a file without
  any decimals (`2,100`), and then `-2,100` and `-2.10` on the same day with the same text, in two separate imports. Harm: both
  get the same id, so an app that merges by id loses one of them. In one file their ids differ.
- **A dated row without an amount whose payee names a balance or a total.** Trigger: reader options and a payee such as
  "Total" or "New Balance" beside a blank amount. Harm: the row is taken for a line about the account and is missing from
  `skippedBookedCount`.
- **PayPal's activity and statement downloads of the same days in one ZIP.** Trigger: reader options, and a payment that the
  two files describe differently. Harm: the ZIP is refused (`duplicateBooking`): import them one after the other.
- **An Excel sheet that only a saved layout recognises.** Trigger: reader options and another sheet with a table of its own.
  Harm: the sheet is left out, and nothing says so.
- **An extra Excel sheet with headings and dates.** Trigger: reader options, and beside the payments a sheet with three or more
  headings and a date in the next five lines, such as a list of notes by day. Harm: it counts as a second table, so the file is
  refused (`severalSheets`): save the sheet with the payments as its own file.
- **An Excel sheet that can't be read, after the payments.** Trigger: a second sheet with payments and a formula in it. Harm:
  its payments are left out, and nothing says so.
- **An unknown bank's file with thousands of named columns.** Trigger: reader options and a header row of 2,000 names, in a CSV
  or in Excel. Harm: the guess takes time by the square of their number: 1,000 columns take seconds, 10,000 several minutes.
- **PayPal's file saved again by a spreadsheet** that took some dates for the other order. Trigger: a day-first file
  opened in a month-first spreadsheet turns `05/11/2026` into a year-first `2026-05-11` and leaves `30/11/2026` as text.
  Harm: both read, the first on a wrong day.
- **Characters that draw as blank.** Trigger: a lone surrogate (from a damaged UTF-16 file) or a character that shows
  as nothing (Hangul fillers, the Braille blank, tag characters, which flag emoji need). Harm: they are kept, so a
  name made only of them is not empty but shows blank or as a replacement character. The line and paragraph
  separators U+2028 and U+2029 are kept too.
- **Damaged or hand-edited files** that real exports don't produce. Harm: a booking can import silently under a wrong
  day, side or amount, or be left out, and the totals show it:
  - a PayPal row without a transaction ID is left out (without reader options nothing says so); a blank Net with a filled
    Gross imports the Gross; rows the reader drops (memos, holds) still count when the file's slash-date order is
    decided;
  - a CAMT booking date with extra characters after the day (`2026-02-031`) is read as that day; an empty or
    repeated `BookgDt` date lets the value date stand in; a file cut off right after a whole entry reads as complete;
  - the older `parseCamt` reads an entry without an amount as 0 and one without `CdtDbtInd` as money in;
  - a VR Bank file with day-first slash dates and mixed line endings counts the rows after the first as skipped; a
    VR Bank or PayPal header that differs from the export only in case or spacing can refuse with an error without
    a code;
  - a value date written in another format than the booking date is dropped (the payment keeps its booking date).
