# Merchant keys and shop identities

A category the person sets on a payment is learned under the payment's **merchant key** (`merchantKey`,
`src/engine/sorting/merchant.ts`): who was paid, as the bank prints it, in lower case, with booking words, numbers,
dates, legal forms and a trailing town removed. Stored keys never change.

**Shop identities** (`shopIdentities`, `src/engine/sorting/shop-identity.ts`) group the keys of one shop, so a choice
learned on one key also sorts the shop's other spellings: a known shop from the shop list, the same words in another
order, the same first and last words, a cut-off name, and a card descriptor ("FIKTIVA* CLOUD") with its plain shop.
An identity depends on the set of keys it is given.

## Payment services

Card processors, wallets and pay-later services print their own name where a shop's would be. Their names are one
list, `src/engine/sorting/services.ts`.

- A **service-only key** names a payment service and no shop: the service's name or company name alone (`sumup`,
  `sumup payments`, `klarna bank ab (publ)`, `stripe payments europe`), or its prefix followed by nothing that names a
  seller (`sumup *12`, `sumup _`). `serviceOnlyKeys(keys)` tells which keys these are, so an app can leave them
  unlearned: a choice under such a key would sort every shop paid through that service. Such a key is its own
  identity and joins nothing. The empty key (bare PayPal) is not one: nothing is ever learned under it.
- A **service descriptor** ("SUMUP *BAECKEREI FIKTIV") keeps to its own shop. Plain keys are grouped first without
  descriptors, so a descriptor never joins or renames plain groups. A descriptor takes a plain group's identity only
  when the same rules put its seller (the text after the prefix) into exactly that group; otherwise descriptors group
  by their sellers alone, also across services. Two shops behind one service never share an identity.

A service-only key is not re-keyed by a seller, because no export the engine reads names the shop behind such a key.
That stays so until an export shows two sellers behind one such key that a field the engine reads tells apart; then
such payments get an identity made of the service and the seller, kept apart from the grouping rules above.
