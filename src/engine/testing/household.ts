import type { CaseRow } from "./currency-cases.js";

// The household records money in and out in signed home cents. Only the statements
// have extra bookings for funding, exchange, settlement and internal transfers.
export type Home = "EUR" | "GBP" | "USD";
export type File = "bank" | "paypal" | "second" | "card";
export type Way = "bank" | "funded" | "noReference" | "balance" | "dollars" | "refund" | "withdrawn"
  | "paypalCard" | "iban" | "ukCard" | "usCard" | "unmatched";
export type Event = {
  item: string;
  way: Way;
  day: string;
  cents: number;
  booked?: string;
  refundOf?: string;
  /** A bank event records the other spending on this bill. Its statement includes the card charges too. */
  bill?: string;
  cardCents?: number;
  dollars?: number;
};

export type Row = CaseRow & { account: File; event: Event };
export type Entry = { id: string; month: string; cents: number };

export function counterpart(e: Event): File | undefined {
  if (e.way === "bank") return;
  if (e.way === "iban") return "second";
  if (e.way === "ukCard" || e.way === "usCard") return "card";
  return "paypal";
}

/** The receipt book, independent of the statement rows, sorting and transfer rules.
 * When a statement is off, the bank can only report its own booking date.
 * An IBAN move stays internal even then. The other account is still known.
 */
export function truth(events: Event[], off?: File): Entry[] {
  const entries: Entry[] = [];
  for (const e of events) {
    if (e.way === "iban" || (e.way === "bank" && off === "bank")) continue;
    if (e.way === "paypalCard" && off === "paypal") {
      const bill = events.find((b) => b.item === e.bill);
      if (bill) entries.push({ id: bill.item + "/bank", month: bill.day.slice(0, 7), cents: -(e.cardCents ?? -e.cents) });
      continue;
    }
    const bank = e.way === "bank" || e.way === "unmatched" || counterpart(e) === off;
    if (bank && (e.way === "balance" || e.way === "refund")) continue;
    const day = bank ? e.booked ?? e.day : e.day;
    entries.push({ id: e.item + (bank ? "/bank" : "/payment"), month: day.slice(0, 7), cents: e.cents });
  }
  return entries;
}

export function statements(events: Event[], home: Home): Row[] {
  const rows: Row[] = [];
  const charges = new Map<string, number>();
  for (const e of events) if (e.way === "paypalCard" && e.bill) {
    charges.set(e.bill, (charges.get(e.bill) ?? 0) + (e.cardCents ?? -e.cents));
  }
  for (const event of events) {
    const { item, way, day, cents, booked = day } = event;
    function write(account: File, role: string, date: string, amount: number, description: string, extra: Partial<CaseRow> = {}) {
      const id = item + "/" + role;
      rows.push({ id, externalId: id, date, amount: amount / 100, currency: home, homeAtImport: home,
        source: account === "paypal" ? "paypal" : "bank", description, ...extra, account, event });
    }
    function paypal(role: string, type: string, amount: number, reference?: string, currency: string = home) {
      const name = role === "payment" ? item : null;
      write("paypal", role, day, amount, name ?? type, {
        currency, counterparty: name, raw: { Type: type, ...(way === "paypalCard" ? { Status: "Completed" } : {}), "Transaction ID": item + "/" + role, "Reference Txn ID": reference ?? "" },
      });
    }
    if (way === "bank") {
      const wording = home === "EUR" ? "Kreditkartenabrechnung" : home === "GBP" ? "Barclaycard payment" : "Payment to Chase card";
      write("bank", "bank", booked, cents - (charges.get(item) ?? 0), charges.has(item) ? wording : item);
    } else if (way === "iban") {
      const first = "DE09000000000000000001", second = "DE79000000000000000002";
      write("bank", "bank", day, cents, "Payment", { accountIban: first, counterpartyIban: second });
      write("second", "credit", booked, -cents, "Payment", { accountIban: second, counterpartyIban: first });
    } else if (way === "ukCard" || way === "usCard") {
      // German card bills are omitted because the engine does not recognise them yet.
      const uk = way === "ukCard";
      write("card", "payment", day, cents, item);
      write("card", "credit", booked, -cents, uk ? "Payment by Direct Debit" : "Payment Thank You");
      write("bank", "bank", booked, cents, uk ? "Barclaycard payment" : "Payment to Chase card");
    } else if (way === "refund") {
      paypal("payment", "Payment Refund", cents, event.refundOf && event.refundOf + "/payment");
    } else if (way === "withdrawn") {
      paypal("payment", "General Payment", cents);
      paypal("withdrawal", "General Withdrawal", -cents);
      write("bank", "bank", booked, cents, "PAYPAL");
    } else {
      const reference = item + "/payment";
      if (way === "dollars" || event.dollars) {
        const dollars = event.dollars ?? Math.round(cents * 1.2);
        paypal("payment", "Express Checkout Payment", dollars, undefined, "USD");
        paypal("exchange-in", "General Currency Conversion", -dollars, reference, "USD");
        paypal("exchange-out", "General Currency Conversion", cents, reference);
      } else if (way !== "unmatched") {
        paypal("payment", "Express Checkout Payment", cents);
      }
      if (way === "paypalCard") {
        paypal("funding", "General Card Deposit", event.cardCents ?? -cents, reference);
        continue;
      }
      if (way !== "balance" && way !== "unmatched") {
        paypal("funding", "Bank Deposit to PayPal Account", -cents, way === "noReference" ? undefined : reference);
      }
      if (way !== "balance") write("bank", "bank", booked, cents, "PAYPAL *" + item);
    }
  }
  return rows;
}
