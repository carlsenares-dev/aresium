# Merchant keys and shop identities

A category the person sets on a payment is learned under the payment's **merchant key** (`merchantKey`,
`src/engine/sorting/merchant.ts`): who was paid, as the bank prints it, in lower case, with booking words, numbers,
dates, legal forms and a trailing town removed. Stored keys never change.

**Shop identities** (`shopIdentities`, `src/engine/sorting/shop-identity.ts`) group the keys of one shop, so a choice
learned on one key can also sort the shop's other spellings: a known shop from the shop list, the same words in another
order, the same first and last words (not for names that start with a payment service's name, see below), a cut-off
name, and a card descriptor ("FIKTIVA* CLOUD") with its plain shop.
An identity depends on the set of keys it is given.

A learned category that counts (spending, income, the person's own categories) reaches the shop's other spellings; where
several keys of one identity have such a choice, a key without its own takes that of the lexical first key. A learned
category that leaves the totals (Savings & investing, Own transfers) sorts only payments with exactly that merchant key,
under every home currency, and never keeps another key's counting choice from reaching the rest of the shop.
A payment with its own choice keeps it, even when the category is gone. A building society loan payment also skips
other keys' choices, as does a line that names no shop under a GBP or USD home (a payment to a shop's card).
A card bill with a unique matching credit on another account can be an own transfer before learned choices apply.
See [Card bills](odd-input.md) for the conditions.

## Payment services

Card processors, wallets and pay-later services print their own name where a shop's would be. Their names are one
list, `src/engine/sorting/services.ts`.

- A **service-only key** names a payment service and no shop: the service's name alone (`sumup`), its name with only
  words of its company names (`klarna bank ab (publ) german branch`, `sumup payments`, `stripe technology europe`), or
  either of these followed by "*" or "_" and nothing that names a seller: no letter or only such words (`sumup *12`,
  `sumup _`). The company words are one short list beside the services: legal forms, words such as bank, payments or
  services, and a few regions. The short spellings `sq`, `iz` and `spc` count only without such words.
  `serviceOnlyKeys(keys)` tells which keys these are, so an app can leave them unlearned: a choice under such a key
  would sort every shop paid through that service. Such a key joins no shop and no other name of the service; only
  keys that are the same without signs and legal forms at the end share an identity (`sumup` and `sumup _`). The empty
  key (bare PayPal) is not one: nothing is ever learned under it.
- A **service descriptor** ("SUMUP *BAECKEREI FIKTIV", "PAYONE *BAECKEREI FIKTIV") keeps to its own shop, for every
  service on the list. Plain keys are grouped first without descriptors, so a descriptor never joins or renames plain
  groups. A descriptor takes a plain group's identity only when the same rules put its seller (the text after "*" or
  "_") into exactly that group; otherwise descriptors group by their sellers alone, also across services. A seller
  on the shop list keeps its shop, and any other seller spelled like a plain key's name always goes with that key.
- Some banks print a descriptor **without the star** ("SumUp Baeckerei Lumkeldstern"). Such a key is a plain key, but
  its first word is the service, so it never joins another by equal first and last words. The other rules still apply.

Limits:

- A service's name with a word that is not on the list counts as a shop, also when it is a branch in a town
  (`klarna bank ab lumkeldstern`).
- A descriptor whose seller has a "*" itself (`stripe *zunderkrug* keramik`) may stay apart from its plain shop
  (`zunderkrug`).
- `sumup quarzkorb` and `sumup *quarzkorb` share an identity on their own. When the descriptor finds its shop's plain
  key (`quarzkorb`) or the same shop behind another service, it goes with those, and the key without the star may stay
  apart.

- A descriptor whose seller is spelled differently from its plain shop can leave it, or go with another one that fits
  as well, when a key that fits both is added: the rules look at all supplied keys together. A cut-off seller goes with
  the longest name it could be.
- Without the star the service's name counts toward the prefix rule's 12 characters, so a short name joins a longer one
  behind the same service (`sumup friseur`, `sumup friseur lumkeld`).
- A seller whose whole name is company words (`stripe *bank technology`) counts as the service alone.

A service-only key is not re-keyed by a seller, because no export the engine reads names the shop behind such a key.
That stays so until an export shows two sellers behind one such key that a field the engine reads tells apart; then
such payments get an identity made of the service and the seller, kept apart from the grouping rules above.
