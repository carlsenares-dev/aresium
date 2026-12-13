# Sorting evaluation

The cases combine constructed amounts and payment text with shop names,
payment purposes and linked transactions. Brand cases use the pinned
[name-suggestion-index release](LICENSE.md) and hand-written shop rules.
[The renderer](render.ts) formats a case as a card, bank or payment service row.

The checked-in labels are **the generator's answers**. Each case lists a
preferred category and any other acceptable categories. An unclear or personal
case can be right when left unsorted. The score measures agreement with those
answers. It does not measure accuracy on a person's ledger or agreement with
independent reviewers.

[The model](model.ts) hashes each case to check that its label still applies.
It splits cases by a hash of the id stem so linked sides and twins stay together.
The held-back set gets aggregate scores only. Different stems can display the
same payment text, so this split does not guarantee unseen descriptions.

Run `npm run eval:sorting` to score the source or
`npm run eval:sorting -- --engine dist/aresium-engine.js` to score the bundle.
