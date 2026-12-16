const amounts = (rows: readonly string[]) => ["Date,Description,Amount",
  ...rows.map((amount, i) => `2026-03-0${i + 2},Quarzmarkt ${i + 1},${amount}`)].join("\n");

export const readingCases = {
  inline: amounts(["12.50 NZD", "INR 100"]),
  sixthVote: amounts(["-10.00", "-20.00", "-30.00", "-40.00", "-50.00", "6.00 GBP"]),
  ingDates: [
    "Buchung;Valuta;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung",
    "02/03/2026;02/03/2026;Quarzmarkt;Lastschrift;Einkauf;900,00;EUR;-10,00;GBP",
    "03/04/2026;03/04/2026;Quarzmarkt;Lastschrift;Einkauf;100,00;GBP;-10,00;GBP",
  ].join("\n"),
  container: "Date,Description,Amount\n2026-03-03,Quarzmarkt,10.00 GBP\n2026-03-02,Tavrix Hofladen,20.00 NZD",
  containerLong: ["Date,Description,Amount", ...Array.from({ length: 7 }, (_, i) =>
    `2026-03-0${7 - i},Quarzmarkt ${7 - i},10.00 GBP`)].join("\n"),
  differentColumns: "Date,Description,X (GBP),Y (EUR)\n2026-03-02,Quarzmarkt,10.00,10.00\n2026-03-03,Quarzmarkt,20.00,20.00",
  sameFirstFive: ["Date,Description,Column X,Column Y",
    ...Array.from({ length: 5 }, (_, i) => `2026-03-0${i + 1},Quarzmarkt ${i + 1},10.00,10.00`),
    "2026-03-06,Quarzmarkt 6,10.00 GBP,10.00 USD",
    "2026-03-07,Quarzmarkt 7,10.00 USD,10.00 GBP",
  ].join("\n"),
};
