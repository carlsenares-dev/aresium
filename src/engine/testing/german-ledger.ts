import type { PaymentLink } from "../counting.js";
import type { TransferPayment } from "../sorting/transfers.js";

// A made-up German ledger for scripts/sorting-parity.ts and the tests: a current account and a PayPal export over the
// same weeks. The bank's PayPal lines fall inside the export's dates (PayPal top-ups, own transfers) and outside them
// (the only record of a purchase), and a friend's share of a shop comes back as a payback link. Every name, reference
// and amount is invented.

export type LedgerRow = TransferPayment & { id: string; externalId: string; paysBack?: PaymentLink[] };
export type LedgerFile = { name: string; format: "bank" | "paypal"; payments: LedgerRow[] };

const row = (file: string, index: number, source: "bank" | "paypal", date: string, amount: number, counterparty: string,
  description: string, extra: Partial<LedgerRow> = {}): LedgerRow => ({
  id: `${file}#${index}`, externalId: `${file}-${index}`, source, account: file, date, amount, currency: "EUR",
  counterparty, description, ...extra,
});

const giro = "made-up/giro";
const paypal = "made-up/paypal";

export const GERMAN_LEDGER: readonly LedgerFile[] = [
  { name: giro, format: "bank", payments: [
    row(giro, 0, "bank", "2026-02-02", 2100, "Quarzline GmbH", "Gehalt Februar"),
    row(giro, 1, "bank", "2026-02-04", -18.9, "PayPal Europe S.a.r.l. et Cie S.C.A", "PP.4711.PP . Ihr Einkauf bei Märchenladen"),
    row(giro, 2, "bank", "2026-02-05", -60, "REWE Markt", "Kartenzahlung Quarzstadt"),
    row(giro, 3, "bank", "2026-02-06", 30, "Anna Beispiel", "Anteil Einkauf", { paysBack: [{ payment: `${giro}#2`, amount: 30 }] }),
    row(giro, 4, "bank", "2026-02-09", -25, "PayPal Europe S.a.r.l. et Cie S.C.A", "PP.4712.PP . Ihr Einkauf bei Quarzladen"),
    row(giro, 5, "bank", "2026-02-10", -80, "Stadtwerke Quarzstadt", "Abschlag Strom"),
    row(giro, 6, "bank", "2026-03-20", -12, "PayPal Europe S.a.r.l. et Cie S.C.A", "PP.4713.PP . Ihr Einkauf bei Fiktivladen"),
    row(giro, 7, "bank", "2026-03-27", 2100, "Quarzline GmbH", "Gehalt März"),
  ] },
  { name: paypal, format: "paypal", payments: [
    row(paypal, 0, "paypal", "2026-02-03", -18.9, "Märchenladen", "Märchenladen"),
    row(paypal, 1, "paypal", "2026-02-04", 18.9, "Märchenladen", "Bankgutschrift auf PayPal-Konto"),
    row(paypal, 2, "paypal", "2026-02-08", -25, "Quarzladen", "Quarzladen"),
    row(paypal, 3, "paypal", "2026-02-09", 25, "Quarzladen", "Bankgutschrift auf PayPal-Konto"),
  ] },
];
