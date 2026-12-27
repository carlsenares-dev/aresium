# UK and US bank files and PayPal files

CSV files in the layouts UK and US banks and PayPal give for download. **Every row is made up**: names, shops' towns,
references, account numbers and amounts. Only the layout is copied: the header names and their order, the lines above
the header, quoting, line endings, date and amount formats, and which column carries the sign.

No bank here describes its CSV layout on its own help pages, so the layouts come from public parsers, their
documentation and their test files. "Confirmed" means that a linked source shows it.

The main files hold September and October 2026. Each has a second file (`*.2.csv`) from 18 October to 14 November; the
rows both files share are the same lines.

Each file has its answer beside it (`<file>.read.json`): the first reading with the options of its own country, or the
refusal, written and checked by `scripts/currency-fixtures.ts`. That script also makes ZIP and Excel files of these files;
they have only their answers here.

## Layouts

| File | Confirmed | Assumed |
|---|---|---|
| `monzo.csv`, `monzo.2.csv` | The 18 columns, day first, a signed `Amount` in the account's currency beside the shop's `Local amount`, a negative `Money Out`: [bank2hledger](https://github.com/AfonsoNeto/bank2hledger/blob/main/crates/bank2hledger/src/profiles/monzo_csv.rs), and with two more columns (`Balance`, `Balance currency`) [hledger's Monzo rules](https://github.com/simonmichael/hledger/blob/main/examples/csv/banking/monzo.csv.rules). CRLF line endings: every line of bank2hledger's [test file](https://github.com/AfonsoNeto/bank2hledger/blob/main/crates/bank2hledger/tests/fixtures/monzo-sample.csv) | Oldest row first; the text of a pot transfer |
| `lloyds.csv`, `lloyds.2.csv` | Header with a last comma ([a test file's header](https://github.com/Metasaura/ofxstatement-lloyds/blob/main/tests/sample-statement.csv)), sort code after an apostrophe, debit and credit both positive, newest first, the type codes and card, faster-payment and foreign-purchase texts: [ofxstatement-lloyds](https://github.com/Metasaura/ofxstatement-lloyds/blob/main/src/ofxstatement_lloyds/plugin.py), [lloyds](https://github.com/ggirtsou/lloyds/blob/master/main.go), [full-fledged-hledger](https://github.com/adept/full-fledged-hledger/blob/master/02-getting-data-in/import/lloyds/lloyds.rules) | That the rows have no last comma; which amounts come without decimals: here every credit of the first file (`2150`, `15`) and some debits (`950`, `40`), next to `64.00` |
| `barclays-uk.csv` | The six columns and a signed `Amount`: [moany](https://github.com/alunwcom-products/moany/blob/main/src/main/java/com/alunw/moany/model/BarclaysCsvStatementV1.java) | Seen in a public sample only: a TAB before every `Number` but the first, `Memo` as the payee padded to 22 characters, a TAB, the reference and a TAB, a last line of one TAB, newest first |
| `barclays-uk.whole.csv` | | The rows of `barclays-uk.csv` with `-50` and `-2.9` for `-50.00` and `-2.90`, as a spreadsheet writes numbers |
| `chase.csv`, `chase.2.csv` | Checking: the header, month first, quoted `Description`, one more comma in the rows than in the header, `Details` and `Type`: [plutus](https://github.com/nickjj/plutus/blob/main/src/importers/README.md), [radish](https://github.com/jonstokes/radish/blob/master/spec/interactors/import_chase_csv_spec.rb), [buffet](https://github.com/nicholasbs/buffet/blob/master/lib/buffet/csv_parser.rb). The type `LOAN_PMT` of a payment to Chase's own card: [beancount-starter](https://github.com/ArthurFDLR/beancount-starter/blob/main/ledger/banking/chase-checking.bean) | CRLF; the texts of a foreign purchase, its fee and a transfer to another bank |
| `chase-card.csv` | Purchases negative, payments positive without a `Category`, an empty `Memo`: [plutus](https://github.com/nickjj/plutus/blob/main/src/importers/README.md), [beancount-multitool](https://github.com/rlan/beancount-multitool/blob/main/docs/institutions/chase_sp_card.md), [Banana's Chase import](https://github.com/BananaAccounting/Universal/blob/master/extensions/import/chase/ch.banana.uni.import.chase.js), [go-ynabler](https://github.com/mschilli/go-ynabler/blob/master/chase.go) | A refund's type `Return`; the texts of payments and foreign purchases |
| `bofa.csv`, `bofa.2.csv` | Five summary lines and a blank line above the header, an opening-balance row without an amount, quoted amounts with thousands separators, oldest first: [Banana's Bank of America import](https://github.com/BananaAccounting/USA/blob/master/ImportExtensions/bank_of_america_import_bank_statement/ch.banana.america.import.boa.js), [go-ynabler](https://github.com/mschilli/go-ynabler/blob/master/bofa.go), [buffet](https://github.com/nicholasbs/buffet/blob/master/lib/buffet/csv_parser.rb). The text of a card purchase: [Pennyful](https://github.com/VishruthR/Pennyful/blob/main/src-tauri/src/importers/bank_of_america.rs) | CRLF; the texts of refunds and the foreign fee |
| `paypal-gb.csv`, `paypal-gb.2.csv` | The 41 columns with UK labels: the header line of a public parser's test file from 2020. `Transaction ID`, `Gross`, `Fee`, `Net` and `Reference Txn ID` are in every download of PayPal's [Activity Download report](https://developer.paypal.com/reports/activity-download) today | That a personal account in the UK downloads this layout today; day-first dates (PayPal says only that the format follows the account's country); LF line endings |
| `paypal-us.csv` | The 41 columns with US labels: [hledger's PayPal rules](https://github.com/simonmichael/hledger/blob/main/examples/csv/other/paypal-2018.csv.rules). `MM/DD/YYYY` for US accounts: PayPal's report page. The hledger rules show unpadded dates (`1/1/2018`) for 2018 | That a personal account in the US downloads this layout today |
| `paypal-gb-15.csv` | | 15 columns without `Gross` and `Net`; seen in public samples only, and in no current PayPal page |
| `paypal-gb-short.csv`, `paypal-us-short.csv` | The 10 columns with `Time zone`: [accountmerge](https://github.com/huin/accountmerge/blob/master/src/importers/paypal_csv.rs), and the same columns in [paypal-history](https://github.com/cmbuckley/paypal-history/blob/main/lib/Parser/Csv.php) | `TimeZone` and month-first dates in the US |
| `uk-month-names.csv` | Nationwide's current account: three account lines and a blank line above the header, dates such as `13 Nov 2026`, money out and money in apart, both positive and with a pound sign: [accountmerge](https://github.com/huin/accountmerge/blob/master/src/importers/nationwide_csv.rs), [tally](https://github.com/tinkermesomething/tally/blob/main/tests/bank-formats.test.ts), whose test also has the Windows-1252 encoding | CRLF; newest first; the transaction types and texts |

PayPal's help pages for the [UK](https://www.paypal.com/uk/cshelp/article/how-do-i-view-and-download-statements-and-reports-help145)
and the [US](https://www.paypal.com/us/cshelp/article/how-do-i-view-and-download-statements-and-reports-help145) offer the
activity as CSV and name no columns. The report page lists 86 columns; those it selects by default are nearly the 41 here.
It writes some labels differently (`Invoice Number Text`, `Address Line 2 / District / Neighborhood`) and adds
`CounterParty Status`, switched off by default. The files keep the labels the parsers show.

## How banks print a PayPal payment

| Text | Where it was seen |
|---|---|
| `PAYPAL *SHOP   (its phone number)   GB` (card, UK) | [app-finance](https://github.com/nonatech-uk/app-finance/blob/main/src/cleaning/rules.py) for First Direct; with a shorter number in [money-map](https://github.com/roshanichede/money-map/blob/main/backend/app/merchants.py) |
| `PAYPAL INST XFER SHOP WEB ID: PAYPALSI77` (Chase) | the generators of made-up statements in [hyphenate-JarvisERP](https://github.com/GeneticAlgorithms/hyphenate-JarvisERP/blob/main/jarvis/world/generator.py) and [ledgerlens](https://github.com/Lukietoo/ledgerlens/blob/main/ledgerlens/synth.py), both with a number in the shop's place |
| `PAYPAL DES:INST XFER ID:SHOP INDN:NAME CO ID:PAYPALSI77 WEB` (Bank of America) | [Pennyful's import test](https://github.com/VishruthR/Pennyful/blob/main/src-tauri/src/importers/bank_of_america.rs), with `CO ID:PAYPALS` |
| `CHECKCARD PAYPAL *SHOP` (card, US) | the made-up sample data of [WhoAteMyPaycheck](https://github.com/cyrus-is/WhoAteMyPaycheck/blob/main/sample-data/labeled/messy-variants.csv) |
| `PAYPALINST XFER` (bank, US), in no file here | [PayPal's page](https://www.paypal.com/us/brc/article/how-to-update-merchant-name-for-customers-credit-card-statements) on what customers see on their statements |
| `ORIG CO NAME:PAYPAL`, then `ORIG ID:`, `DESC DATE:` or `CO ENTRY DESCR:` (Chase), in no file here | several public Chase downloads and statements, for payments (`INST XFER`) and for money from PayPal (`TRANSFER`) |
| `CHECKCARD 0922 PAYPAL *SHOP` (card, Bank of America), in no file here | public Bank of America downloads |
| `PYPL *SHOP` and `PP*SHOP` (card), in no file here | the prefixes [actual-clerk](https://github.com/mr-valente/actual-clerk/blob/main/src/actual_clerk/domain/merchants.py) removes |
| `PAYPAL PAYMENT` (direct debit, UK) and `PAYPAL` (money from PayPal, UK) | **assumed**, in no public source |

The engine recognises all of these as PayPal's lines but `PYPL *SHOP` and `PP*SHOP`: beside PayPal's own file such a
purchase counts twice. `PP*SHOP` stays out on purpose: PayPal's card reader in a shop prints it too, and that purchase is in
no PayPal file of the person who paid, so it would count nowhere. `uk-us-counting.test.ts` lists every text and tests that limit.

## Sums

Added up from the raw rows, without the engine, in two ways that agree for every file: from the amount column, and from a
second place in the same file (Monzo's `Money Out` and `Money In`; the running balance, row by row, for Lloyds, Chase, Bank
of America, PayPal and the month names; Bank of America's summary block too). Barclays and the Chase card have no second
place: there the text was read once by column and once by pattern. The day is the first date column; no row's second date
falls in another month.

| File | Month | Money in | Money out | Rows |
|---|---|---:|---:|---:|
| `monzo.csv` | 2026-09 | 1,250.49 | 2,213.63 | 11 |
| | 2026-10 | 1,309.70 | 826.49 | 14 |
| `monzo.2.csv` | 2026-10 | 1,294.70 | 256.45 | 8 |
| | 2026-11 | 0.00 | 595.63 | 6 |
| `lloyds.csv` | 2026-09 | 2,395.00 | 1,154.98 | 12 |
| | 2026-10 | 2,365.00 | 1,623.24 | 13 |
| `lloyds.2.csv` | 2026-10 | 2,350.00 | 61.95 | 7 |
| | 2026-11 | 0.42 | 1,068.89 | 6 |
| `barclays-uk.csv`, `barclays-uk.whole.csv` | 2026-09 | 1,380.00 | 744.15 | 8 |
| | 2026-10 | 1,400.00 | 734.84 | 9 |
| `paypal-gb.csv`, in GBP | 2026-09 | 1,399.47 | 1,372.62 | 14 |
| | 2026-10 | 56.57 | 48.97 | 11 |
| `paypal-gb.csv`, in USD | 2026-09 | 25.00 | 25.00 | 2 |
| | 2026-10 | 25.00 | 25.00 | 2 |
| `paypal-gb.2.csv`, in GBP | 2026-10 | 19.60 | 12.00 | 3 |
| | 2026-11 | 20.47 | 20.47 | 6 |
| `paypal-gb.2.csv`, in USD | 2026-10 | 25.00 | 25.00 | 2 |
| `uk-month-names.csv` | 2026-09 | 1,580.00 | 844.26 | 6 |
| | 2026-10 | 1,604.99 | 796.29 | 7 |
| | 2026-11 | 0.00 | 752.15 | 2 |
| `chase.csv` | 2026-09 | 2,570.00 | 2,365.84 | 11 |
| | 2026-10 | 7,369.50 | 2,493.43 | 14 |
| `chase.2.csv` | 2026-10 | 2,450.00 | 396.35 | 6 |
| | 2026-11 | 2,450.00 | 1,803.73 | 5 |
| `chase-card.csv` | 2026-09 | 420.00 | 1,453.24 | 6 |
| | 2026-10 | 330.25 | 269.29 | 8 |
| `bofa.csv` | 2026-09 | 1,875.00 | 1,562.92 | 8 |
| | 2026-10 | 4,062.30 | 1,445.94 | 10 |
| `bofa.2.csv` | 2026-10 | 1,875.00 | 84.80 | 4 |
| | 2026-11 | 1,875.00 | 1,296.94 | 4 |
| `paypal-us.csv` | 2026-09 | 1,302.97 | 1,302.97 | 12 |
| | 2026-10 | 22.97 | 22.97 | 6 |

The three PayPal files without `Gross` and `Net` are refused and have no sums. Bank of America's opening-balance row
is not counted as a row.

## The files of one person together

UK: `monzo`, `lloyds`, `barclays-uk` (not the whole-amount copy) and `paypal-gb`, each with its second file, a shared row
once, counted in GBP. US: `chase`, `chase-card`, `bofa` and `paypal-us`, counted in USD.

| Set | Month | Income | Spending |
|---|---|---:|---:|
| UK | 2026-09 | 5,072.49 | 4,032.91 |
| | 2026-10 | 5,060.80 | 3,213.07 |
| | 2026-11 | 0.42 | 1,669.01 |
| US | 2026-09 | 4,445.00 | 4,962.00 |
| | 2026-10 | 11,451.80 | 3,898.41 |
| | 2026-11 | 4,325.00 | 3,100.67 |

Left out of these totals:

- the banks' PayPal lines within three days of the PayPal file's first and last day, as the PayPal purchase counts instead:
  1,258.99, 9.99 and 9.99 on Monzo in the three months, 43.99, 5.99 and 5.99 on Lloyds, 4.49 and 4.49 on Barclays, 53.99
  and 11.99 on Chase in the first two months, 1,183.99 and 3.99 on the Chase card, 64.99 and 6.99 on Bank of America;
- PayPal's own deposits from the bank or card, which mirror those lines;
- the 45.00 moved from PayPal to Lloyds on 28 and 29 September, on both sides;
- both sides of the Chase card bill (420.00 in September and 310.25 in October), each with one matching partner
  on another account within five days. Taken alone, each file still includes its side of the bill.
- Monzo's pot transfers (100.00 out in September, 50.00 in in October);
- PayPal's USD rows, which are in another currency.

Counted, and worth knowing:

- the US November lines for the two monthly subscriptions (11.99 on Chase, 6.99 on Bank of America): the PayPal file ends in
  October, so the bank line is their only record;
- the purchase for 25.00 USD from a GBP balance counts as its GBP conversion row (20.15 out in September), its refund as
  the other one (19.60 in in October);
- refunds count as income;
- **twice, once as spending and once as income:** the moves from Monzo to Lloyds (200.00 in September and in October) and from
  Chase to Bank of America (300.00 in October). These files name no account on the other side.
