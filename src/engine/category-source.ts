// Who decided a stored category. The app stores the source as text beside the category; an unknown one is nobody's choice.
//
//   manual    the person, which also teaches the shop's name
//   single    the person, for this payment only
//   apart     the person, for a bank payment that counts besides a purchase in PayPal's file (./paypal-pairs.ts)
//   receipt   the receipt joined to the payment

const BY_THE_PERSON = new Set(["manual", "single", "apart"]);

/** The person chose this payment's category. */
export const chosenByHand = (source: string | null | undefined): boolean => source != null && BY_THE_PERSON.has(source);

/** The person or a receipt decided the category: neither sorting nor another file's days take it away. */
export const isDecided = (source: string | null | undefined): boolean => chosenByHand(source) || source === "receipt";
