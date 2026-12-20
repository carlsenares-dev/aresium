export type CategoryKind = "spend" | "income" | "transfer";
export type Category = { id: string; name: { en: string; de: string }; group: string; kind: CategoryKind };

// Stable ids are the storage format. Display names follow the app's language.
const groups: [string, CategoryKind, [string, string, string][]][] = [
  ["Everyday", "spend", [
    ["groceries", "Groceries", "Lebensmittel"], ["drugstore", "Drugstore", "Drogerie"],
    ["eating-out", "Eating out", "Essen gehen"], ["coffee-snacks", "Coffee & snacks", "Kaffee & Snacks"],
  ]],
  ["Home", "spend", [
    ["rent", "Rent", "Miete"], ["utilities", "Utilities", "Nebenkosten"],
    ["internet-phone", "Internet & phone", "Internet & Handy"], ["household", "Household", "Haushalt"], ["pets", "Pets", "Haustiere"],
  ]],
  ["Getting around", "spend", [
    ["bus-train", "Bus & train", "Bus & Bahn"], ["car-fuel", "Car & fuel", "Auto & Tanken"],
    ["taxi-sharing", "Taxi & sharing", "Taxi & Sharing"], ["travel", "Travel", "Reisen"],
  ]],
  ["Health & care", "spend", [
    ["health", "Health", "Gesundheit"], ["sports-fitness", "Sports & fitness", "Sport & Fitness"],
    ["personal-care", "Personal care", "Körperpflege"],
  ]],
  ["Free time", "spend", [
    ["going-out", "Going out", "Ausgehen"], ["entertainment", "Entertainment", "Unterhaltung"],
    ["hobbies", "Hobbies", "Hobbys"], ["subscriptions", "Subscriptions", "Abos"],
  ]],
  ["Shopping", "spend", [
    ["clothes", "Clothes", "Kleidung"], ["electronics", "Electronics", "Elektronik"],
    ["shopping", "Shopping", "Shopping"], ["gifts", "Gifts", "Geschenke"],
  ]],
  ["Study & work", "spend", [["education", "Education", "Bildung"], ["work", "Work", "Arbeit"]]],
  // "cash" holds the withdrawals: "Cash withdrawals" / "Abhebungen".
  ["Money", "spend", [
    ["insurance", "Insurance", "Versicherungen"], ["taxes", "Taxes", "Steuern"], ["fees", "Fees", "Gebühren"],
    ["memberships", "Memberships", "Mitgliedschaften"], ["donations", "Donations", "Spenden"], ["cash", "Cash withdrawals", "Abhebungen"],
    ["friends", "Friends", "Freunde"],
  ]],
  ["Money", "transfer", [["savings-investing", "Savings & investing", "Sparen & Anlegen"]]],
  ["Income", "income", [
    ["salary", "Salary & side jobs", "Gehalt & Nebenjob"], ["bafoeg-scholarships", "BAföG & scholarships", "BAföG & Stipendium"],
    ["parents-family", "Parents & family", "Eltern & Familie"], ["kindergeld", "Kindergeld", "Kindergeld"],
    ["selling-things", "Selling things", "Verkäufe"], ["interest-dividends", "Interest & dividends", "Zinsen & Dividenden"],
    ["other-income", "Other income", "Sonstige Einnahmen"],
  ]],
  ["Other", "spend", [["other", "Other", "Sonstiges"]]],
];
export const DEFAULT_CATEGORIES: readonly Category[] = groups.flatMap(([group, kind, entries]) =>
  entries.map(([id, en, de]) => ({ id, name: { en, de }, group, kind })));

// Not sorted is a pending spending entry until assigned; it is not a selectable default.
export const BUILT_IN_CATEGORIES: readonly Category[] = [
  { id: "own-transfers", name: { en: "Own transfers", de: "Eigene Umbuchungen" }, group: "Built in", kind: "transfer" },
  { id: "not-sorted", name: { en: "Not sorted", de: "Nicht sortiert" }, group: "Built in", kind: "spend" },
];

// Default category appearance uses Lucide icon names and colour values.
export type CategoryLook = { icon: string; color: string };
export const CATEGORY_LOOK: Readonly<Record<string, CategoryLook>> = {
  "groceries": { icon: "ShoppingCart", color: "#349D62" },
  "drugstore": { icon: "SprayCan", color: "#9CB485" },
  "eating-out": { icon: "Utensils", color: "#F1B77E" },
  "coffee-snacks": { icon: "Coffee", color: "#CAAD71" },
  "rent": { icon: "House", color: "#A9C4FC" },
  "utilities": { icon: "Zap", color: "#B0B246" },
  "internet-phone": { icon: "Smartphone", color: "#2196A7" },
  "household": { icon: "Sofa", color: "#9D96D0" },
  "pets": { icon: "PawPrint", color: "#D6749C" },
  "bus-train": { icon: "TrainFront", color: "#9372C8" },
  "car-fuel": { icon: "Fuel", color: "#CA723C" },
  "taxi-sharing": { icon: "CarTaxiFront", color: "#40C5D9" },
  "travel": { icon: "Plane", color: "#37AAE3" },
  "health": { icon: "Pill", color: "#D5848A" },
  "sports-fitness": { icon: "Dumbbell", color: "#E9ADE3" },
  "personal-care": { icon: "Scissors", color: "#D99256" },
  "going-out": { icon: "Beer", color: "#C19D74" },
  "entertainment": { icon: "Ticket", color: "#A87DC7" },
  "hobbies": { icon: "Palette", color: "#74B3A2" },
  "subscriptions": { icon: "Tv", color: "#D07EBE" },
  "clothes": { icon: "Shirt", color: "#EB9DBB" },
  "electronics": { icon: "Laptop", color: "#D67069" },
  "shopping": { icon: "ShoppingBag", color: "#A37693" },
  "gifts": { icon: "Gift", color: "#B88FE6" },
  "education": { icon: "GraduationCap", color: "#9D9E42" },
  "work": { icon: "Briefcase", color: "#A86AB6" },
  "insurance": { icon: "Shield", color: "#6880D4" },
  "taxes": { icon: "Receipt", color: "#9283DC" },
  "fees": { icon: "Landmark", color: "#BFABE6" },
  "memberships": { icon: "Handshake", color: "#C46183" },
  "donations": { icon: "HandHeart", color: "#5ACA94" },
  "cash": { icon: "Banknote", color: "#9BD69C" },
  "friends": { icon: "Users", color: "#4EBDF7" },
  "savings-investing": { icon: "TrendingUp", color: "#04C5B5" },
  "salary": { icon: "Wallet", color: "#4DA399" },
  "bafoeg-scholarships": { icon: "BookOpen", color: "#F0A8A7" },
  "parents-family": { icon: "HeartHandshake", color: "#69CEE6" },
  "kindergeld": { icon: "Baby", color: "#99A9D8" },
  "selling-things": { icon: "Package", color: "#C0727E" },
  "interest-dividends": { icon: "Percent", color: "#3B93D5" },
  "other-income": { icon: "Coins", color: "#94C5A4" },
  "other": { icon: "Ellipsis", color: "#9A9FA6" },
  "own-transfers": { icon: "Repeat", color: "#B8BEC7" },
  "not-sorted": { icon: "CircleHelp", color: "#767B80" },
};
/** A custom category's look until the person picks one: the tag icon and a neutral colour. */
export const CUSTOM_CATEGORY_LOOK: CategoryLook = { icon: "Tag", color: "#9A9FA6" };
export const categoryLook = (id: string): CategoryLook => CATEGORY_LOOK[id] ?? CUSTOM_CATEGORY_LOOK;
