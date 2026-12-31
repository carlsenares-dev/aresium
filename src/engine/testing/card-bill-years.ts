// Made-up years of people who pay by card at PayPal. A receipt book holds what was really spent, and says for every
// receipt on which lines of which files it stands. The totals to expect come from this book alone.
import {
  addDays, bill, daysBetween, keyOf, line, paypalRow, purchase, countedRow, random, wordsOf,
  type Booking, type Home, type Import, type Language, type Purchase,
} from "./card-bill-files.js";

/** One receipt. `cents` is negative for money that came in or back. */
export type Receipt = {
  cents: number;
  /** The row of PayPal's file that shows it whole. */
  paypal?: string;
  /** The lines of banks that show it, each with its part; a bill holds the parts of many receipts. */
  lines: { key: string; cents: number; isBill?: boolean }[];
  /** The purchase that this money comes back from. */
  of?: Receipt;
  /** A purchase whose deposits leave a doubt, so its part stays on the bill. */
  doubt?: true;
};
export type Year = { home: Home; receipts: Receipt[]; imports: Import[]; bills: Booking[]; /** The bank accounts. */ accounts: string[] };

export type Kind = {
  home: Home; cards: 1 | 2;
  /** Days between a statement's end and its payment. */
  pays: [number, number];
  /** A second bank with a card that isn't used at PayPal. */
  secondBank?: boolean;
  /** Purchases that come back, in part or whole, and deposits tried twice. */
  doubts?: boolean;
  /** Purchases with a debit card and by direct debit, whose lines stand in the bank's file. */
  bankLines?: boolean;
  /** Little is bought besides PayPal, so bills can be too small for what is taken off. */
  small?: boolean;
  files: "one" | "monthly" | "overlapping";
};

const FIRST = "2026-01-01", MONTHS = 12;
const WORDINGS: Record<Home, readonly string[]> = {
  EUR: ["Kreditkartenabrechnung", "KK-Abrechnung", "Ausgleich Visa 4711", "Abrechnung Ihrer Mastercard", "Kartenabrechnung"],
  GBP: ["Barclaycard payment", "CREDIT CARD PAYMENT", "AMERICAN EXPRESS", "MBNA PAYMENT"],
  USD: ["Payment to Chase card", "CREDIT CARD PAYMENT", "AMEX EPAYMENT ACH PMT", "CAPITAL ONE CRCARDPMT"],
};

type Card = { name: string; account: string; closes: number; pays: number; words: string; entries: { day: string; cents: number; receipt: Receipt }[] };

export function makeYear(seed: number, kind: Kind): Year {
  const mix = random(seed), { home } = kind, receipts: Receipt[] = [], pp: Booking[] = [], bank: Booking[] = [];
  const language: Language = home === "EUR" && mix.chance(0.8) ? "de" : "en", words = wordsOf(language);
  const card = (name: string, account: string): Card => ({ name, account, closes: mix.whole(1, 28), pays: mix.whole(...kind.pays), words: mix.pick(WORDINGS[home]), entries: [] });
  const cards = Array.from({ length: kind.cards }, (_, i) => card("c" + (i + 1), "giro")), foreign = card("other", "other");
  const last = addDays(FIRST, 364), dayIn = () => addDays(FIRST, mix.whole(0, 364));
  const price = (most: number) => mix.whole(1, most * 100);
  let count = 0;
  const code = (letter: string) => letter + String(++count).padStart(4, "0") + "-" + mix.whole(100, 999);
  const book = (one: Receipt) => { receipts.push(one); return one; };
  const onCard = (to: Card, day: string, cents: number, receipt: Receipt) => to.entries.push({ day: addDays(day, mix.whole(0, 2)), cents, receipt });

  // At PayPal.
  for (let i = mix.whole(10, 45); i > 0; i--) {
    const day = dayIn(), cents = price(kind.small ? 80 : 40), id = code("P"), used = mix.pick(cards);
    const bought = (more: Partial<Purchase>) => { const p = { code: id, day, cents, language, ...more }; pp.push(...purchase(home, p)); return countedRow(p, home); };
    const way = mix.whole(1, 12);
    if (way === 1) { book({ cents, paypal: bought({ card: 0 }), lines: [] }); continue; }
    if (way === 2 && kind.bankLines) {
      const at = bank.push(line("giro", code("L"), addDays(day, mix.whole(0, 6)), -cents, home === "USD" ? "PAYPAL INST XFER" : home === "GBP" ? "PAYPAL PAYMENT 4REF0001 DDR" : "PayPal Europe S.a.r.l. et Cie S.C.A"));
      book({ cents, paypal: bought({ card: 0, bank: cents }), lines: [{ key: keyOf(bank[at - 1]), cents }] });
      continue;
    }
    if (way === 3 && kind.bankLines) {
      const at = bank.push(line("giro", code("L"), addDays(day, mix.whole(0, 6)), -cents, "PAYPAL *LANTERNFEN"));
      book({ cents, paypal: bought({}), lines: [{ key: keyOf(bank[at - 1]), cents }] });
      continue;
    }
    const part = way === 4 ? mix.whole(1, cents) : cents;
    const doubt = !!kind.doubts && way >= 11;
    // Tried twice: PayPal's file has two finished deposits, the card was charged once.
    const twice = doubt && way === 11;
    const paid = mix.chance(0.2) ? addDays(day, 1) : day;
    const paypal = bought({ card: twice ? [part, part] : way === 5 && part > 1 ? [part - 1, 1] : part, ...(way === 6 ? { foreign: Math.round(cents * 1.15) + 1 } : {}),
      cardDay: paid });
    const receipt = book({ cents, paypal, lines: [], ...(doubt ? { doubt: true } : {}) });
    onCard(used, paid, part, receipt);
    if (doubt && !twice) {
      const back = mix.chance(0.5) ? cents : mix.whole(1, cents), on = addDays(day, mix.whole(1, 40)), refund = code("R");
      pp.push(paypalRow(home, { code: refund, day: on, cents: back, type: words.refund, reference: id, name: "Lanternfen" }, language));
      onCard(used, on, -back, book({ cents: -back, paypal: "pp/" + refund, lines: [], of: receipt }));
    }
  }
  // With the cards in shops: every ten days enough that a bill has room, or only now and then.
  for (const to of [...cards, ...(kind.secondBank ? [foreign] : [])]) for (let month = -1; month < MONTHS + 2; month++) {
    const start = addDays(FIRST, month * 30);
    for (let i = kind.small ? mix.whole(0, 1) : 3; i > 0; i--) {
      const cents = kind.small ? price(60) : mix.whole(40_000, 90_000), day = addDays(start, kind.small ? mix.whole(0, 29) : i * 10 - mix.whole(1, 10));
      onCard(to, day, cents, book({ cents, lines: [] }));
    }
  }
  // Every statement is paid in full from its account; one with nothing to pay goes into the next.
  const bills: Booking[] = [];
  for (const to of [...cards, ...(kind.secondBank ? [foreign] : [])]) {
    let open: Card["entries"] = [];
    const entries = [...to.entries].sort((a, b) => a.day.localeCompare(b.day));
    for (let y = 2025, m = 11; y * 12 + m <= 2027 * 12 + 6; m === 12 ? (y++, m = 1) : m++) {
      const closed = `${y}-${String(m).padStart(2, "0")}-${String(to.closes).padStart(2, "0")}`;
      while (entries.length && entries[0].day <= closed) open.push(entries.shift()!);
      const total = open.reduce((sum, one) => sum + one.cents, 0);
      if (total <= 0) continue;
      const booked = bill(home, code("B"), addDays(closed, to.pays), total, { account: to.account, text: to.words });
      bills.push(booked);
      for (const { cents, receipt } of open) receipt.lines.push({ key: keyOf(booked), cents, isBill: true });
      open = [];
    }
    // What stands against money that came back to the card is in no bill yet.
    for (const { cents, receipt } of open) receipt.lines.push({ key: to.account + "/not billed", cents, isBill: true });
  }
  bank.push(...bills);
  // Everyday lines, so that every file of the bank has a booking in its first and last days.
  const end = bank.map((b) => b.day).concat(last).sort().at(-1)!;
  for (const account of ["giro", ...(kind.secondBank ? ["other"] : [])]) for (let day = addDays(FIRST, -45); day <= addDays(end, 5); day = addDays(day, mix.whole(1, 3))) {
    const income = mix.chance(0.05), cents = income ? -250_000 : price(30);
    const own = line(account, code("E"), day, -cents, income ? "Gehalt Fernspire Werke" : "Quarzmarkt");
    bank.push(own);
    book({ cents, lines: [{ key: keyOf(own), cents }] });
  }
  return { home, receipts, bills, imports: [...filesOf(pp, mix.pick(["one", kind.files]), mix), ...["giro", "other"].flatMap((account) =>
    filesOf(bank.filter((b) => b.account === account), kind.files, mix))], accounts: ["giro", ...(kind.secondBank ? ["other"] : [])] };
}

function filesOf(rows: Booking[], files: Kind["files"], mix: ReturnType<typeof random>): Import[] {
  if (files === "one" || !rows.length) return rows.length ? [{ bookings: rows }] : [];
  const months = new Map<string, Booking[]>();
  for (const b of rows) months.set(b.day.slice(0, 7), [...(months.get(b.day.slice(0, 7)) ?? []), b]);
  const monthly = [...months].sort(([a], [b]) => a.localeCompare(b)).map(([, bookings]) => ({ bookings }));
  if (files === "monthly") return monthly;
  // Some downloads reach back into the month before.
  return monthly.map(({ bookings }, i) => i && mix.chance(0.5) ? { bookings: [...monthly[i - 1].bookings.slice(-4), ...bookings] } : { bookings });
}

// ---- What the book says about a view of the files ----

/** What the person did after importing, or what isn't there yet. */
export type Change = { imports: Import[]; today: string };
const LEAVES = new Set(["own-transfers", "savings-investing", "own-pots"]);

/**
 * From the receipts alone: `spent` is every receipt once, as far as a line that counts shows it. `twice` is what a purchase
 * at PayPal and a bill both show. `open` is what was paid while its bill, or a debit card's own line, is in no file
 * yet or comes after today.
 * `own` is the most that may be taken off for each purchase: its part on its own bill, or what is open of it.
 */
export function readBook({ receipts }: Year, { imports, today }: Change) {
  const stored = new Map<string, Booking>(), on = new Set<string>();
  for (const file of imports) for (const b of file.bookings) { stored.set(keyOf(b), b); if (!file.off) on.add(keyOf(b)); }
  const counts = (key: string) => on.has(key) && stored.get(key)!.day <= today && !LEAVES.has(stored.get(key)!.chosen ?? "");
  let spent = 0, twice = 0, open = 0, doubtful = 0;
  const own = new Map<string, number>();
  for (const one of receipts) {
    const shown = one.lines.filter(({ key }) => counts(key));
    if (!one.paypal || !counts(one.paypal)) { spent += shown.reduce((sum, { cents }) => sum + cents, 0); continue; }
    spent += one.cents;
    const billed = shown.filter((l) => l.isBill).reduce((sum, { cents }) => sum + cents, 0);
    // What came back lowers what stands twice only beside its purchase.
    if (one.of && !counts(one.of.paypal!)) continue;
    twice += billed;
    if (one.doubt || one.of) doubtful += billed;
    const waiting = one.lines.filter((l) => !stored.has(l.key) || stored.get(l.key)!.day > today).reduce((sum, { cents }) => sum + cents, 0);
    if (one.cents > 0) open += waiting;
    const purchase = one.of?.paypal ?? one.paypal;
    own.set(purchase, (own.get(purchase) ?? 0) + billed + (one.of ? 0 : waiting));
  }
  return { spent, twice, open, doubtful, own };
}
export { daysBetween };
