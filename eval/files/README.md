# Bank-file evaluation

The bank headers exercise supported formats. All payment rows are fictional.
[The generator](make.ts) constructs new cases or rewrites the format of a
fictional parser fixture. [The container generator](make-containers.ts) uses
the same inputs for archive and workbook cases. Each case lists its origin
and expected payments or refusal.

Run `npm run eval:files` to score the source or
`npm run eval:files -- --engine dist/aresium-engine.js` to score a built bundle.
The tests verify that the generator reproduces the checked-in cases.
