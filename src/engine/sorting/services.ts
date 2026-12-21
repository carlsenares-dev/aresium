// Payment services: card processors, wallets and pay-later services. A bank prints their name where a shop's would
// be, alone ("SUMUP", "Klarna Bank AB (publ)") or before the seller ("SUMUP *BAECKEREI FIKTIV"). This is the one list
// of their names; the readers of it below each take the part they need.
//
// - `prefixes`: spellings printed before the seller with "*" or "_" (merchant.ts, SHOP_PROCESSOR_PREFIX; shop list,
//   local places, payment purposes and shop identities read the bank text after it).
// - `receipt`: spellings receipt matching cuts out of a bank text as whole words before it compares shop names
//   (receipts/match.ts).
// - `companies`: further names of the company that name the service alone, without legal suffixes (those are removed
//   before comparing).
// All spellings are lower case, in shopWords form (words separated by single spaces).
type Service = { prefixes?: readonly string[]; receipt?: readonly string[]; companies?: readonly string[] };

const SERVICES: readonly Service[] = [
  { prefixes: ["paypal"], receipt: ["paypal"], companies: ["paypal europe"] },
  // SPC is a SumUp descriptor.
  { prefixes: ["sumup", "spc"], receipt: ["sumup"], companies: ["sumup payments"] },
  { prefixes: ["sq"], receipt: ["sq"] }, // Square
  { prefixes: ["iz", "izettle", "zettle"], receipt: ["zettle", "izettle"] },
  { prefixes: ["stripe"], receipt: ["stripe"], companies: ["stripe payments", "stripe payments europe"] },
  { prefixes: ["adyen"], receipt: ["adyen"] },
  { prefixes: ["klarna"], receipt: ["klarna"], companies: ["klarna bank"] },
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

/** Every name that names a service alone: its spellings and its company names, without legal suffixes. */
export const SERVICE_BARE_NAMES: ReadonlySet<string> = new Set(SERVICES.flatMap((service) =>
  [...service.prefixes ?? [], ...service.receipt ?? [], ...service.companies ?? []]));

/** A pattern alternative for each spelling, longest first; the words of a spelling may be separated by any spaces. */
export function serviceAlternatives(names: Iterable<string>): string {
  return [...new Set(names)].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map((name) => name.split(" ").join(String.raw`\s+`)).join("|");
}
