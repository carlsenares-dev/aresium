// Payment services: card processors, wallets and pay-later services. A bank prints their name where a shop's would
// be, alone ("SUMUP", "Klarna Bank AB (publ)") or before the seller ("SUMUP *BAECKEREI FIKTIV"). This is the one list
// of their names; the readers of it below each take the part they need.
//
// - `prefixes`: spellings printed before the seller with "*" or "_" (merchant.ts, SHOP_PROCESSOR_PREFIX; shop list,
//   local places and payment purposes read the bank text after it). Shop identities read it after every name here.
// - `receipt`: spellings receipt matching cuts out of a bank text as whole words before it compares shop names
//   (receipts/match.ts).
// All spellings are lower case, in shopWords form (words separated by single spaces). The names of a service's companies
// ("Stripe Payments Europe") are not listed: SERVICE_COMPANY_WORDS says which words can stand beside a service's name.
type Service = { prefixes?: readonly string[]; receipt?: readonly string[] };

const SERVICES: readonly Service[] = [
  { prefixes: ["paypal"], receipt: ["paypal"] },
  // SPC is a SumUp descriptor.
  { prefixes: ["sumup", "spc"], receipt: ["sumup"] },
  { prefixes: ["sq"], receipt: ["sq"] }, // Square
  { prefixes: ["iz", "izettle", "zettle"], receipt: ["zettle", "izettle"] },
  { prefixes: ["stripe"], receipt: ["stripe"] },
  { prefixes: ["adyen"], receipt: ["adyen"] },
  { prefixes: ["klarna"], receipt: ["klarna"] },
  { prefixes: ["nexi"], receipt: ["nexi"] },
  { prefixes: ["worldline"], receipt: ["worldline"] },
  ...["concardis", "payone", "elavon", "telecash", "ingenico", "mollie", "ccv", "unzer", "computop", "fiserv", "vr payment",
    "global payments", "first data", "viva wallet", "apple pay", "google pay"].map((name) => ({ receipt: [name] })),
];

/** Every spelling printed before a seller with "*" or "_". */
export const SERVICE_PREFIXES: readonly string[] = SERVICES.flatMap((service) => service.prefixes ?? []);

/** Every spelling receipt matching cuts out of a bank text, as its words. */
export const RECEIPT_SERVICE_WORDS: readonly (readonly string[])[] =
  SERVICES.flatMap((service) => service.receipt ?? []).map((name) => name.split(" "));

/** Every spelling of a service's name. */
export const SERVICE_NAMES: ReadonlySet<string> = new Set(SERVICES.flatMap((service) =>
  [...service.prefixes ?? [], ...service.receipt ?? []]));

// Too short to mean the service beside other words ("SQ Payments" can be anyone); alone or before "*" they do.
const SHORT_NAMES: ReadonlySet<string> = new Set(["sq", "iz", "spc"]);
/** The spellings that name the service also beside company words. */
export const SERVICE_FULL_NAMES: readonly string[] = [...SERVICE_NAMES].filter((name) => !SHORT_NAMES.has(name));

/**
 * The words that can stand beside a service's name in a name of one of its companies ("Klarna Bank AB (publ) German
 * Branch"), in shopWords form. Any other word makes the text a shop's. The legal forms that shop identities take off
 * every name (LEGAL_FORMS in shop-identity.ts) count too; here are only those that stay in other names.
 */
export const SERVICE_COMPANY_WORDS: readonly string[] = [
  "publ", "et", "cie", "s c a", "sca", "spa", "sa", "bv", "nv", "srl", // legal forms
  "bank", "payment", "payments", "financial", "services", "technology", "e com", "ecom", "by",
  "eu", "europe", "uk", "germany", "german", "deutschland",
  "branch", "niederlassung",
];

/** A pattern alternative for each spelling, longest first; the words of a spelling may be separated by any spaces. */
export function serviceAlternatives(names: Iterable<string>): string {
  return [...new Set(names)].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map((name) => name.split(" ").join(String.raw`\s+`)).join("|");
}
