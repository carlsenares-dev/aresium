// The currencies a ledger can count in (its home currency). Every other code still works as a foreign currency.
//
// ISO 4217's currencies with their minor units (list one, without its funds such as CHE, CLF or UYI and without the
// codes that have no minor unit, such as XAU or XDR).
const ISO_4217: Readonly<Record<string, number>> = {
  AED: 2, AFN: 2, ALL: 2, AMD: 2, AOA: 2, ARS: 2, AUD: 2, AWG: 2, AZN: 2, BAM: 2, BBD: 2, BDT: 2, BHD: 3, BIF: 0,
  BMD: 2, BND: 2, BOB: 2, BRL: 2, BSD: 2, BTN: 2, BWP: 2, BYN: 2, BZD: 2, CAD: 2, CDF: 2, CHF: 2, CLP: 0, CNY: 2,
  COP: 2, CRC: 2, CUP: 2, CVE: 2, CZK: 2, DJF: 0, DKK: 2, DOP: 2, DZD: 2, EGP: 2, ERN: 2, ETB: 2, EUR: 2, FJD: 2,
  FKP: 2, GBP: 2, GEL: 2, GHS: 2, GIP: 2, GMD: 2, GNF: 0, GTQ: 2, GYD: 2, HKD: 2, HNL: 2, HTG: 2, HUF: 2, IDR: 2,
  ILS: 2, INR: 2, IQD: 3, IRR: 2, ISK: 0, JMD: 2, JOD: 3, JPY: 0, KES: 2, KGS: 2, KHR: 2, KMF: 0, KPW: 2, KRW: 0,
  KWD: 3, KYD: 2, KZT: 2, LAK: 2, LBP: 2, LKR: 2, LRD: 2, LSL: 2, LYD: 3, MAD: 2, MDL: 2, MGA: 2, MKD: 2, MMK: 2,
  MNT: 2, MOP: 2, MRU: 2, MUR: 2, MVR: 2, MWK: 2, MXN: 2, MYR: 2, MZN: 2, NAD: 2, NGN: 2, NIO: 2, NOK: 2, NPR: 2,
  NZD: 2, OMR: 3, PAB: 2, PEN: 2, PGK: 2, PHP: 2, PKR: 2, PLN: 2, PYG: 0, QAR: 2, RON: 2, RSD: 2, RUB: 2, RWF: 0,
  SAR: 2, SBD: 2, SCR: 2, SDG: 2, SEK: 2, SGD: 2, SHP: 2, SLE: 2, SOS: 2, SRD: 2, SSP: 2, STN: 2, SVC: 2, SYP: 2,
  SZL: 2, THB: 2, TJS: 2, TMT: 2, TND: 3, TOP: 2, TRY: 2, TTD: 2, TWD: 2, TZS: 2, UAH: 2, UGX: 0, USD: 2, UYU: 2,
  UZS: 2, VED: 2, VES: 2, VND: 0, VUV: 0, WST: 2, XAF: 0, XCD: 2, XCG: 2, XOF: 0, XPF: 0, YER: 2, ZAR: 2, ZMW: 2,
  ZWG: 2,
};

export const hasWholeCurrencyUnits = (code: string | undefined): boolean => code !== undefined && ISO_4217[code] === 0;

export const hasTwoDecimals = (code: string): boolean => (ISO_4217[code] ?? 2) === 2;

/** Whether an uppercase code is a currency in the ISO 4217 list. */
export const isIsoCurrency = (code: string): boolean => Object.hasOwn(ISO_4217, code);

/** Whether an uppercase code can be read from a payment file. */
export const isReadableCurrency = (code: string): boolean => isIsoCurrency(code) || code === "BGN";

/**
 * Codes with 2 decimals in ISO 4217 that the platforms' CLDR data formats with 0 (Intl.NumberFormat's
 * maximumFractionDigits for style "currency", and the iPhone's currency formatter). A total in them would be counted
 * in hundredths and shown in whole units, so they are no home currency. CLDR versions differ on some: RSD has 0
 * decimals in CLDR 47 and the iPhone's data but 2 in CLDR 48; COP, HUF, IDR and PKR have 0 in CLDR 48 and the iPhone's
 * data but 2 in CLDR 47. Measured by currencies.test.ts against the runtime's Intl.
 */
export const CLDR_DECIMALS_DIFFER: readonly string[] = Object.freeze([
  "AFN", "ALL", "COP", "HUF", "IDR", "IRR", "KPW", "LAK", "LBP", "MGA", "MMK", "PKR", "RSD", "SOS", "SYP", "YER",
]);

/**
 * The home currencies: code → decimals (0 or 2). ISO 4217's currencies with 0 or 2 minor units, without the codes
 * whose decimals CLDR gives differently (CLDR_DECIMALS_DIFFER). Three-decimal currencies (BHD, IQD, JOD, KWD, LYD,
 * OMR, TND) are no home currency either. Counting stays in hundredths in every home currency.
 */
export const HOME_CURRENCIES: Readonly<Record<string, 0 | 2>> = Object.freeze(Object.fromEntries(
  Object.entries(ISO_4217).filter(([code, decimals]) => (decimals === 0 || decimals === 2)
    && !CLDR_DECIMALS_DIFFER.includes(code)) as [string, 0 | 2][],
));

export const DEFAULT_HOME_CURRENCY = "EUR";

/**
 * The home currency of a counting input: none (undefined or null) gives EUR; a code is read trimmed and in capitals
 * (" gbp " is GBP), as every currency code the engine reads. Anything else that is not in HOME_CURRENCIES is refused.
 */
export function homeCurrency(value: unknown): string {
  if (value === undefined || value === null) return DEFAULT_HOME_CURRENCY;
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!Object.hasOwn(HOME_CURRENCIES, code)) {
    throw new Error(`homeCurrency ${JSON.stringify(value)} is not one of the home currencies (HOME_CURRENCIES)`);
  }
  return code;
}
