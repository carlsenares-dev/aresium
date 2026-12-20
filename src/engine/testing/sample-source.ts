import type { Category, DashboardSource, Month, SourceTxn } from "../counting.js";

const categories: Category[] = [
  { name: "Groceries", icon: "ShoppingCart", color: "#349D62", kind: "spend" },
  { name: "Rent", icon: "House", color: "#A9C4FC", kind: "spend" },
  { name: "Insurance", icon: "Shield", color: "#FFC02E", kind: "spend" },
  { name: "Clothes", icon: "Shirt", color: "#FF5CC8", kind: "spend" },
  { name: "Travel", icon: "TrainFront", color: "#13C8E8", kind: "spend" },
  { name: "Subscriptions", icon: "Tv", color: "#A36BFF", kind: "spend" },
  { name: "Salary & side jobs", icon: "Wallet", color: "#25E07A", kind: "income" },
];

// Constructed household with two jobs, a shared flat, daily shopping and a holiday.
export function buildSampleSource(): DashboardSource {
  const year = 2025;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"];
  const pad = (n: number) => String(n).padStart(2, "0");
  const months: Month[] = monthNames.map((short, month) => {
    const partial = month === monthNames.length - 1;
    return { key: `${year}-${pad(month + 1)}`, label: `${short} ${year}`, short, year, month,
      days: partial ? 20 : new Date(Date.UTC(year, month + 1, 0)).getUTCDate(), partial };
  });
  const shops = ["Quarzmarkt", "Zelvorn Lebensmittel", "Tavrix Hofladen"];
  let seed = 41;
  const transactions: SourceTxn[] = [];
  for (const month of months) {
    const add = (day: number, amount: number, categoryName: string, place: string, city = "Quarzstadt") => {
      transactions.push({ id: `sample-${transactions.length + 1}`, date: `${month.key}-${pad(day)}`, amount, categoryName, tags: [], place, city });
    };
    add(1, -1400, "Rent", "Kieselbogen Wohnbau");
    add(4, 2400, "Salary & side jobs", "Zelvorn Hafenwerke");
    add(7, 2100, "Salary & side jobs", "Lumen Druckhaus");
    add(8, -80, "Insurance", "Quarzschirm Versicherung");
    if (month.month < 3) add(10, -20, "Subscriptions", "Funkental Hörbuch");
    for (const day of [3, 10, 17, 24].filter((day) => day <= month.days)) {
      seed = (seed * 73 + 19) % 4096;
      add(day, -(40 + 5 * (seed % 7)), "Groceries", shops[seed % shops.length]);
    }
    if (month.month === 2) {
      add(14, -100, "Clothes", "Kivdorn Textil");
      add(19, 40, "Clothes", "Kivdorn Textil");
    }
    if (month.month === 4) {
      add(10, -120, "Travel", "Tavrix Bahn", "Lichtquell");
      add(11, -400, "Travel", "Hotel Kieselsteg", "Lichtquell");
    }
  }
  transactions.sort((a, b) => a.date.localeCompare(b.date));
  const openingBalance = 2500;
  let balance = openingBalance;
  const dayNet = new Map<string, number>();
  for (const txn of transactions) dayNet.set(txn.date, (dayNet.get(txn.date) ?? 0) + txn.amount);
  const balanceByDay: DashboardSource["balanceByDay"] = {};
  for (const month of months) for (let day = 1; day <= month.days; day++) {
    const date = `${month.key}-${pad(day)}`;
    balance += dayNet.get(date) ?? 0;
    balanceByDay[date] = balance;
  }
  return { categories: categories.map((category) => ({ ...category })), months, transactions, balanceByDay, openingBalance,
    databaseCategoryNames: categories.map((category) => category.name) };
}
