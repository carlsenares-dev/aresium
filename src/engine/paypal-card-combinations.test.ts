import assert from "node:assert/strict";
import { test } from "node:test";
import { bill, HOMES, line, look, OWN_TRANSFERS, paypalFile, paypalRow, purchase, random } from "./testing/card-bill-files.js";

// The purpose of each payment is known before choosing how the bank describes it.
// An issuer's name on a fee or debit purchase can itself suggest a bill, so those
// two groups use ordinary banks and shops. Savings can name the card provider.
const statements = [
  {
    kind: "bill",
    payees: ["Nordlicht Bank", "Sparkasse Saarbrücken", "Juniper Financial"],
    texts: ["Kartenabrechnung Gold 7821", "Ausgleich Kreditkarte 5602", "Credit Card Payment ref 304", "Credit CRD 4517"],
    types: ["SEPA-Folgelastschrift", "Electronic payment", "Debit Mastercard"],
  },
  {
    kind: "bill",
    payees: ["MBNA Europe", "American Express Services", "Barclaycard UK", "Advanzia Bank S.A."],
    texts: ["Amount due 142", "Einzug vom Konto", "Transfer to account 352"],
    types: ["Basislastschrift", "Visa Debit", "Standing order"],
  },
  {
    kind: "debit purchase",
    payees: ["Robin's Cycles", "Grünwald Bäckerei", "Westmere Books"],
    texts: ["Contactless 7341", "Kasse 22", "Online order 908"],
    types: ["Mastercard Debit", "VISA Debitkartenumsatz", "Debit Visa", "Debit Master Card", "girocard"],
  },
  {
    kind: "savings",
    payees: ["Barclays Bank UK", "Capital One Bank", "Discover Bank", "American Express National Bank"],
    texts: ["Monthly savings", "Easy saver", "Cash ISA", "Umbuchung Tagesgeld", "Festgeld 123", "Mein Sparkonto", "Sparen"],
    types: ["Periodic payment", "SEPA-Basislastschrift", "Online transfer"],
  },
  {
    kind: "fee",
    payees: ["Flussbank", "Oak Quay Mutual", "Stadtsparkasse Osnabrück"],
    texts: ["Monthly account fee", "Jahresgebühr 371", "Kontoführungsentgelt", "Service fees"],
    types: ["Account charge", "Lastschrift Folge", "Serviceentgelt"],
  },
];

test("no words explain an excluded debit, and only bills get smaller", (t) => {
  let moved = 0, counted = 0;
  for (const home of HOMES) {
    const paypal = paypalFile(purchase(home, { code: "shop", day: "2026-10-03", cents: 1000 }));
    const start = line("giro", "start", "2026-10-01", 100, "From own account", { chosen: OWN_TRANSFERS });
    const later = bill(home, "later", "2026-11-08", 45000);
    for (const { kind, payees, texts, types } of statements) {
      for (const name of payees) for (const text of texts) for (const Type of types) {
        const label = [home, kind, name, text, Type].join(" | ");
        const first = line("giro", "first", "2026-11-05", -50000, text, { name, raw: { Type } });
        const run = (chosen: string) => look([paypal, { bookings: [start, { ...first, chosen }, later] }], { home, answer: "giro" });
        const outside = run(OWN_TRANSFERS);
        moved++;
        assert.equal(outside.net, 46000, label);
        if (kind === "bill") continue;
        // Count the first debit as spending too. If mistaken for a bill it will take the deduction first.
        const inside = run("own-cards");
        counted++;
        assert.equal(inside.net, 95000, label);
        assert.deepEqual(inside.bills, { "giro/later": { counted: 44000, parts: { "pp/shop": 1000 } } }, label);
      }
    }
  }
  t.diagnostic(`${moved} debits moved out, ${counted} non-bills counted as spending too`);
});

for (const reason of ["excluded debit", "PayPal credit"]) test("unknown wording on a random " + reason, () => {
  const mix = random(9127);
  for (const home of HOMES) for (let i = 0; i < 100; i++) {
    const text = Array.from({ length: mix.whole(2, 6) }, () => mix.whole(100000, 900000).toString(36)).join(" ");
    const buy = purchase(home, { code: "shop", day: "2026-10-03", cents: 1000 });
    const first = line("giro", "start", "2026-10-01", 100, "From own account", { chosen: OWN_TRANSFERS });
    const bank = [first, bill(home, "later", "2026-11-08", 45000)];
    if (reason === "excluded debit") {
      bank.push(line("giro", "move", "2026-11-05", -50000, text, { chosen: OWN_TRANSFERS,
        chosenBy: mix.pick(["manual", "single", "apart", "learned"]) }));
    } else {
      buy.push(paypalRow(home, { code: "back", day: "2026-10-21", cents: 1000, type: text }));
    }
    const result = look([paypalFile(buy), { bookings: bank }], { home, answer: "giro" });
    assert.equal(result.net, reason === "excluded debit" ? 46000 : 45000, text);
    assert.deepEqual(result.offer, {}, text);
  }
});
