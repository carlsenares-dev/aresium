# Aresium engine

Reads your bank's own export files, sorts the payments into categories, and counts where the money goes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/engine-dark.svg">
  <img src="docs/images/engine-light.svg" alt="A bank export on the left, the same payments sorted into categories in the middle, the month counted on the right" width="100%">
</picture>

This is the engine of **[Aresium](https://aresium.de/app)**, a personal finance app for the iPhone. The app runs it on the
phone itself: no bank login, no account, and no server sees your payments. The app's code is in
[empire-ios](https://github.com/carlsenares-dev/empire-ios).

- **Reads what banks export.** CSV, Excel, CAMT, MT940 and ZIP files, from 17 banks and services, and from unknown ones after
  you confirm the columns.
- **Sorts without sending anything out.** Rules, a list of German shops and an optional nationwide places list decide;
  payments imported under a GBP or USD home also get a list of UK and US shops and words, after the German one.
  Corrections teach it your own shops. A payment it isn't sure about stays unsorted instead of being guessed.
- **Counts honestly.** Transfers between your own accounts don't count as spending, money paid back reduces the expense
  it belongs to, and fixed costs are found on their own.
- **One plain TypeScript library.** No network access and no database: files and settings go in, results come out.

## Bank exports

Known layouts cover American Express, Barclays (easybank), C24, comdirect
(including Visa), Commerzbank, Consorsbank, Deutsche Bank, DKB (including Visa),
ING, N26, PayPal, Postbank, Revolut, Sparkasse, Targobank, Trade Republic, and
cooperative banks using Atruvia exports, including Sparda-Banken.

The engine reads CSV, CAMT.052, CAMT.053, CAMT.054, MT940, Excel (.xlsx), and ZIP
archives of supported exports. An unfamiliar table may require column
confirmation. Pass the confirmed layout back to the reader to import the file.

What the readers do with odd and broken files (limits for amounts, dates and names, and which files they refuse):
[docs/odd-input.md](docs/odd-input.md).

How a learned category reaches a shop's other payments, and why payment services such as SumUp or Klarna keep to
the shop they were paid for: [docs/merchant-keys.md](docs/merchant-keys.md).

## Try it

With Node.js 24:

```sh
npm ci
npx tsx examples/count-a-month.ts
```

This reads [examples/june.csv](examples/june.csv), sorts its five payments and prints the totals, the ones in the picture
above. Give it the path of one month's export from your own bank to see what the engine makes of it; nothing leaves your
computer. The totals cover the whole file, so a longer export is added up over all its months.

The heart of [the example](examples/count-a-month.ts):

```ts
let file = readBankFile(bytes);
if (file.needsLayout?.layout) {
  // An unknown bank: the engine proposes what each column means. An app asks the person; the example just accepts it.
  file = readBankFile(bytes, [file.needsLayout.layout]);
}

const payments = file.transactions.map((row) => ({ ...row, date: row.bookingDate, amount: Number(row.amount) }));
const sorted = sortPayments(payments, { categories: DEFAULT_CATEGORIES });
```

For more than one account, months, fixed costs and paybacks, prepare a ledger with `buildDashboardSource` and count it with
`buildDashboard`. They take the reference day, accounts, categories and payments as inputs.

## Build and test

```sh
npm ci
npm run typecheck
npm test -- --test-concurrency=1
npm run engine
```

The build writes `dist/aresium-engine.js`, the bundle the iPhone app runs, with package notices, an invented household
and timing inputs beside it.

## Where things are

| Folder | What it holds |
|---|---|
| [src/engine](src/engine) | The engine: [readers](src/engine/readers) for bank files, [sorting](src/engine/sorting), [receipts](src/engine/receipts), counting, and the tests beside the code |
| [eval](eval) | Two evaluations with invented data: reading files and sorting payments |
| [examples](examples) | The example above and its file |
| [scripts](scripts) | The bundle build and the builders for the shop and places lists |
| [data](data) | The inputs of those lists, each with its source and licence |

## How well it works

Two evaluations with invented data. They measure the rules, not how well your own payments would be sorted.

- **[Reading files](eval/files/README.md):** 246 generated files. All 223 readable ones are read right, the 23 broken or
  foreign ones are refused, and none is read wrong. One limit: a file that was opened and saved again in Excel can lose the
  details that recognise a payment, so importing it next to the original can add payments twice.
- **[Sorting payments](eval/sorting/README.md):** 1,209 generated payments. 942 are sorted the way the generator meant and 189 rightly stay unsorted; 44 get another
  category and 34 stay unsorted although they had one. The generator knows one kind of shop per name: it files Lidl under
  its charging stations, so "groceries" counts as wrong there.

```sh
npm run eval:files
npm run eval:sorting
npm run shops
npm run local-places -- --pack-only
```

The shop builder writes both shop lists from the checked-in pinned Name Suggestion Index input. The
places builder can pack the checked-in nationwide snapshot or rebuild from the
source extract described in the [places build metadata](data/local-places/build.json).

## Problems and ideas

A bank file that isn't read right, a payment sorted wrong, a bank that is missing: please open an issue, with invented
data instead of your own. [CONTRIBUTING.md](CONTRIBUTING.md) says how, [SECURITY.md](SECURITY.md) how to report
something privately.

## Licence

The engine is licensed under [AGPL-3.0-only](LICENSE). Name Suggestion Index
brand data is [BSD-3-Clause](data/name-suggestion-index/LICENSE.md).
The [OpenStreetMap places data](data/local-places/LICENSE.md) is ODbL 1.0.
`npm run engine` writes notices for bundled packages to
`dist/engine-licences.json`.
