# Reporting problems and ideas

Thank you for helping. The most useful things are a bank file the engine reads wrong, a payment it sorts wrong, and a
bank it doesn't know yet: please open an issue. Pull requests are open only to the maintainer, so describe the change you
would like instead of sending code.

## Never post real bank data

Everything on GitHub is public, and edits and deleted comments can survive elsewhere. So please:

- never attach a real export, receipt or screenshot of your account, not even a shortened one;
- rebuild the case with invented names, towns, amounts, dates and account numbers, and keep what matters: the header
  line, the number and date formats, the separators, the encoding, odd spaces and cut-off words;
- check that the invented file still shows the problem before you post it.

If a problem can only be shown with real data, describe it in words instead. Report a security or privacy problem
[privately](SECURITY.md), not as an issue.

## Changing your own copy

The engine is under [AGPL-3.0-only](LICENSE).

1. Use Node.js 24, then run what CI runs:
   ```sh
   npm ci
   npm run typecheck
   npm test -- --test-concurrency=1
   npm run engine
   ```
2. If sorting changes, compare `npm run eval:sorting` before and after. For readers, do the same with
   `npm run eval:files`.

Test data is invented, like everything else here: made-up towns such as Quarzstadt and round amounts. The engine has no
network access and few dependencies.
