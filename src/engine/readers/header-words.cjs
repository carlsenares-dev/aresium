// Column names for CSV detection and layout sharing.
// Vocabulary for recognising bank statement headers.

// Header words per role, compared as header keys (lower case, umlauts spelled out, no punctuation). The
// longest word that fits decides, so "Buchungstext" is the booking type, not a date ("buchung") or text ("text").
const WORDS = {
  date: ["buchungstag", "buchungsdatum", "buchung", "datum", "date", "bookingdate", "completeddate", "transactiondate",
    "umsatztag", "belegdatum", "booked", "tag"],
  valueDate: ["valuta", "valutadatum", "wertstellung", "wert", "valuedate"],
  amount: ["betrag", "umsatz", "amount", "summe", "value", "total", "betrageur", "amounteur"],
  debit: ["soll", "belastung", "debit", "ausgang", "ausgabe", "moneyout", "paidout", "withdrawal", "lastschrift"],
  credit: ["haben", "gutschrift", "credit", "eingang", "einnahme", "moneyin", "paidin", "deposit"],
  balance: ["saldo", "kontostand", "balance", "guthaben", "saldonachbuchung", "runningbalance"],
  counterparty: ["zahlungsbeteiligter", "namezahlungsbeteiligter", "beguenstigter", "zahlungspflichtiger", "empfaenger",
    "auftraggeber", "name", "payee", "payer", "partner", "partnername", "merchant", "counterparty", "haendler",
    "gegenpartei", "gegenseite", "beguenstigterzahlungspflichtiger", "auftraggeberempfaenger", "recipient", "sender"],
  text: ["verwendungszweck", "zweck", "purpose", "reference", "paymentreference", "referenz", "memo", "description",
    "beschreibung", "details", "buchungsdetails", "text", "notes", "notiz", "betreff", "vorgangverwendungszweck",
    "information", "buchungsinformation"],
  kind: ["buchungstext", "umsatzart", "vorgang", "type", "transactiontype", "art", "buchungsart", "umsatztyp", "typ"],
  iban: ["iban", "kontonummer", "accountnumber", "konto", "partneriban", "ibanzahlungsbeteiligter", "kontonummeriban"],
  accountIban: ["auftragskonto", "ibanauftragskonto", "eigeneiban", "ownaccount"],
  currency: ["waehrung", "currency", "ccy"],
  reference: ["transactionid", "transaktionsid", "transaktionscode", "referenznummer", "buchungsreferenz", "id"],
  status: ["status", "state", "zustand", "info"],
};

// Header names compared without case, umlauts, punctuation or spacing: "Betrag (€)" and "Betrag (EUR)" are both
// "betrageur", "Zahlungspflichtige*r" is "zahlungspflichtiger".
function headerKey(name) {
  return name.normalize("NFC").toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/€/g, "eur")
    .replace(/[^a-z0-9]/g, "");
}

// Sharing only: labels a bank's real header has over a column the person mapped, beyond the guesser's words. Kept out
// of WORDS on purpose: the guesser's scores (and so which column a file's amounts or dates come from) must not change
// for sharing's sake ("Brutto" next to "Netto" in a PayPal file with fees must not become the amount).
const SHARE_WORDS = {
  amount: ["brutto", "gross"],
};

// Sharing only: these complete date labels name the same column roles as their shorter forms.
const DATE_LABELS = new Map([
  ["starteddate", "date"],
  ["datumdesbeginns", "datum"],
  ["datumdesabschlusses", "datum"],
]);
const keyForRole = (key, role) => role === "date" ? DATE_LABELS.get(key) ?? key : key;

function wordScore(header, role) {
  const key = headerKey(header);
  let best = 0;
  for (const word of WORDS[role]) {
    // Short words must be the whole name ("id", "art", "tag", "soll", "typ"; "Soll (EUR)" too), longer ones may
    // be part of it.
    const fits = word.length <= 4 ? key === word || key === `${word}eur` : key.includes(word);
    if (fits && word.length > best) best = word.length;
  }
  return best;
}

// The amount words that can stand beside money out or money in in one label ("Debit Amount", "Umsatz Soll"). "Total" and
// "Summe" are left out: a column with one of them and "Soll" holds a sum, not a payment.
const PAIR_AMOUNTS = ["amount", "betrag", "umsatz"];
const PAIR_LABELS = new Map(["debit", "credit"].flatMap((side) => WORDS[side].flatMap((word) => [
  [word, { side, compound: false }],
  ...PAIR_AMOUNTS.flatMap((amount) => [word + amount, amount + word].map((label) => [label, { side, compound: true }])),
])));

// What a whole label says: money out or money in, on its own ("Soll") or with an amount word ("Soll Betrag"). Null for
// any other label, also one that names both or says more ("Debit/Credit", "Original Debit Amount").
function pairLabel(header) {
  return PAIR_LABELS.get(headerKey(header)) ?? null;
}

// The sides of money a label names anywhere in it, looser than pairLabel: "Soll/Haben", "Original Debit Amount".
function namedSides(header) {
  const words = header.split(/[^\p{L}\p{N}]+/u).map(pairLabel);
  return ["debit", "credit"].filter((side) => wordScore(header, side) > 0 || words.some((label) => label?.side === side));
}

// Whole labels of a column that is the payment's one amount.
const OWN_AMOUNTS = new Set([...WORDS.amount, "paymentamount", "transactionamount", "bookingamount", "buchungsbetrag",
  "umsatzbetrag", "zahlungsbetrag", "transaktionsbetrag"]);
const isOwnAmount = (header) => OWN_AMOUNTS.has(headerKey(header));

// Sharing requires the whole label to be recognisable. The guesser can rank partial matches for local imports,
// but arbitrary text containing a header word must not qualify as a header to send.
function hasHeaderWords(header, columns) {
  const matches = (index, roles, suffixes) => {
    if (!Number.isInteger(index) || index < 0 || index >= header.length) return false;
    const key = headerKey(header[index]);
    return roles.some((role) => {
      const label = keyForRole(key, role);
      const words = [...WORDS[role], ...(SHARE_WORDS[role] ?? [])];
      return words.some((word) => suffixes.some((suffix) => label === word + suffix));
    });
  };
  if (header.length === 0) return true;
  if (!matches(columns.date, ["date", "valueDate"], [""])) return false;
  const moneySuffixes = ["", "eur", "ineur"];
  if (columns.amount !== undefined) return matches(columns.amount, ["amount", "debit", "credit"], moneySuffixes);
  return columns.debit !== columns.credit
    && matches(columns.debit, ["debit", "amount"], moneySuffixes)
    && matches(columns.credit, ["credit", "amount"], moneySuffixes);
}

module.exports = { headerKey, wordScore, hasHeaderWords, pairLabel, namedSides, isOwnAmount };
