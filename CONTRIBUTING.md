# Contributing

Thank you for helping. The most useful things are a bank file the engine reads wrong, a payment it sorts wrong, and a
bank it doesn't know yet.

## Never post real bank data

Everything on GitHub is public, and edits and deleted comments can survive elsewhere. So please:

- never attach a real export, receipt or screenshot of your account, not even a shortened one;
- rebuild the case with invented names, towns, amounts, dates and account numbers, and keep what matters: the header
  line, the number and date formats, the separators, the encoding, odd spaces and cut-off words;
- check that the invented file still shows the problem before you post it.

If a problem can only be shown with real data, describe it in words instead.

## Code changes

1. Open an issue first for anything bigger than a small fix, so we agree on the direction before you spend time on it.
2. Use Node.js 24, then run what CI runs:
   ```sh
   npm ci
   npm run typecheck
   npm test -- --test-concurrency=1
   npm run engine
   ```
3. Add a test that fails without your change. Test data is invented, like everything else here: use made-up towns such
   as Quarzstadt and round amounts.
4. If sorting changes, run `npm run eval:sorting` before and after, and put both results into the pull request. For
   readers, do the same with `npm run eval:files`.

The engine stays free of network access and new dependencies unless there is a strong reason.

## Licence of your contribution

The engine is under [AGPL-3.0-only](LICENSE). The same code ships inside the Aresium app in the App Store, whose terms
don't fit that licence for code by others. So by opening a pull request you confirm that the change is your own work,
license it under AGPL-3.0-only, and also allow the Aresium maintainer to distribute it as part of the Aresium app under
other terms.
