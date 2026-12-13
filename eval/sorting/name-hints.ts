// A lexical readability measure, independent of the engine, categories, OSM tags and NSI brand membership.
// Match complete business/cuisine words and conventional trade compounds. Brand recognition is not counted.
export const HINT_ROOTS = [
  "aerzte", "apotheke", "arzt", "arzte", "arztpraxis", "autoreparatur", "autoservice", "autowerkstatt",
  "backerei", "backhaus", "backshop", "backstube", "baeckerei", "bakery", "barber", "beauty", "biergarten",
  "bierhaus", "bikeshop", "biomarkt", "bistro", "blumen", "books", "bookshop", "boulangerie", "boutique",
  "brasserie", "bratwurst", "brauhaus", "brot", "bucher", "buchhandlung", "buchladen", "buecher", "burger",
  "cafe", "caffe", "caffee", "cinema", "cocktailbar", "coffee", "computer", "dental", "doener", "doner",
  "eiscafe", "eiscaffe", "eiscreme", "eisdiele", "elektro", "fahrrad", "falafel", "feinkost", "filmtheater",
  "fitness", "fleischerei", "florist", "floristik", "friseur", "frisoer", "frisur", "gaertnerei",
  "gartencenter", "gartnerei", "gasthaus", "gasthof", "gasthof", "gastronomie", "gemuese", "gemuse",
  "getraenke", "getranke", "haaratelier", "haarmoden", "haarsalon", "haarstudio", "haarwerk", "hallenbad",
  "handyladen", "hoerakustik", "horakustik", "hostel", "hotel", "imbiss", "kaffee", "kebab", "kebap", "kino",
  "kiosk", "kneipe", "konditorei", "kosmetik", "lebensmittel", "massagestudio", "metzgerei", "mobel",
  "modehaus", "moebel", "motel", "museum", "nagelstudio", "nails", "nailstudio", "naturkost", "noodle",
  "obstladen", "optik", "optiker", "osteria", "pension", "pharmacy", "physio", "pizza", "pizzahaus",
  "pizzeria", "radladen", "ramen", "reifen", "restaurant", "ristorante", "schuhgeschaft", "schuhhaus",
  "schuhladen", "schwimmbad", "shishabar", "spaeti", "spati", "sportcenter", "sportsbar", "sportstudio",
  "sportzentrum", "steakhouse", "supermarket", "supermarkt", "sushi", "tankstelle", "tapas", "taqueria",
  "taverna", "taverne", "teestube", "tennis", "theater", "therapiepraxis", "tierbedarf", "trattoria",
  "weinbar", "wellness", "winebar", "wohnstudio", "yoga", "zahnaerzte", "zahnarzt", "zahnarzte", "zahnmedizin",
  "zoohandlung",
];
const exactHints = new Set([
  "arzt", "bar", "club", "deli", "eis", "food", "grill", "gym", "hair", "pho", "pub", "salon", "souk",
]);
export function hasHintWord(name: string): boolean {
  const tokens = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ß/g, "ss").match(/[\p{L}]+/gu) ?? [];
  return tokens.some((token) => exactHints.has(token) || HINT_ROOTS.some((root) => token.startsWith(root)));
}
export function hintWordShare(names: string[]) {
  const withHint = names.filter(hasHintWord).length;
  return { total: names.length, withHint, share: names.length ? withHint / names.length : 0 };
}
