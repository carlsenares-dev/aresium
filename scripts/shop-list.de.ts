// Every hand-made decision behind Aresium's built-in shop list (src/engine/sorting/shops.de.json):
// which OpenStreetMap shop types count as which category, which brand names are left out, and the German
// rules written by hand. scripts/build-shop-list.ts reads this file and writes the JSON; edit here, then run
// `npm run shops`.
import type { Direction } from "../src/engine/sorting/shop-matcher.js";

/**
 * Name-suggestion-index (NSI) brand types → Aresium default category ids, one OSM tag per line.
 * Types not listed are left out: banks and ATMs (any payment), car makes and dealers (reviewed whole-merchant makes
 * are listed below; never free-text employer/ordinary-word matches), cash & carry, kiosks and newsagents,
 * ticket shops, associations and charities
 * (mostly services), tutoring schools (as often an employer as a shop), vending machines, parcel lockers, post
 * offices, estate agents.
 */
export const OSM_CATEGORIES: Readonly<Record<string, string>> = {
  "brands/amenity/bar": "going-out",
  "brands/amenity/bicycle_rental": "taxi-sharing",
  "brands/amenity/biergarten": "going-out",
  "brands/amenity/cafe": "coffee-snacks",
  "brands/amenity/car_rental": "travel",
  "brands/amenity/car_sharing": "taxi-sharing",
  "brands/amenity/car_wash": "car-fuel",
  "brands/amenity/charging_station": "car-fuel",
  "brands/amenity/cinema": "entertainment",
  "brands/amenity/clinic": "health",
  "brands/amenity/college": "education",
  "brands/amenity/dentist": "health",
  "brands/amenity/doctors": "health",
  "brands/amenity/driving_school": "education",
  "brands/amenity/fast_food": "eating-out",
  "brands/amenity/food_court": "eating-out",
  "brands/amenity/fuel": "car-fuel",
  "brands/amenity/ice_cream": "coffee-snacks",
  "brands/amenity/language_school": "education",
  "brands/amenity/music_school": "education",
  "brands/amenity/nightclub": "going-out",
  "brands/amenity/pharmacy": "health",
  "brands/amenity/pub": "going-out",
  "brands/amenity/restaurant": "eating-out",
  "brands/amenity/theatre": "entertainment",
  "brands/amenity/veterinary": "pets",
  "brands/healthcare/laboratory": "health",
  "brands/healthcare/physiotherapist": "health",
  "brands/leisure/bowling_alley": "entertainment",
  "brands/leisure/escape_game": "entertainment",
  "brands/leisure/fitness_centre": "sports-fitness",
  "brands/leisure/sports_centre": "sports-fitness",
  "brands/leisure/water_park": "entertainment",
  "brands/office/insurance": "insurance",
  "brands/office/tax_advisor": "taxes",
  "brands/office/union": "memberships",
  "brands/shop/alcohol": "groceries",
  "brands/shop/appliance": "electronics",
  "brands/shop/art": "hobbies",
  "brands/shop/bag": "clothes",
  "brands/shop/bakery": "coffee-snacks",
  "brands/shop/bathroom_furnishing": "household",
  "brands/shop/beauty": "personal-care",
  "brands/shop/bed": "household",
  "brands/shop/beverages": "groceries",
  "brands/shop/bicycle": "hobbies",
  "brands/shop/books": "hobbies",
  "brands/shop/boutique": "clothes",
  "brands/shop/butcher": "groceries",
  "brands/shop/camera": "electronics",
  "brands/shop/car_parts": "car-fuel",
  "brands/shop/car_repair": "car-fuel",
  "brands/shop/carpet": "household",
  "brands/shop/chemist": "drugstore",
  "brands/shop/chocolate": "coffee-snacks",
  "brands/shop/clothes": "clothes",
  "brands/shop/computer": "electronics",
  "brands/shop/confectionery": "coffee-snacks",
  "brands/shop/convenience": "groceries",
  "brands/shop/cosmetics": "personal-care",
  "brands/shop/craft": "hobbies",
  "brands/shop/curtain": "household",
  "brands/shop/deli": "groceries",
  "brands/shop/department_store": "shopping",
  "brands/shop/doityourself": "household",
  "brands/shop/electronics": "electronics",
  "brands/shop/fabric": "hobbies",
  "brands/shop/fashion_accessories": "clothes",
  "brands/shop/flooring": "household",
  "brands/shop/frozen_food": "groceries",
  "brands/shop/furniture": "household",
  "brands/shop/games": "hobbies",
  "brands/shop/garden_centre": "household",
  "brands/shop/general": "shopping",
  "brands/shop/gift": "gifts",
  "brands/shop/greengrocer": "groceries",
  "brands/shop/hairdresser": "personal-care",
  "brands/shop/hardware": "household",
  "brands/shop/health_food": "groceries",
  "brands/shop/hearing_aids": "health",
  "brands/shop/hifi": "electronics",
  "brands/shop/household_linen": "household",
  "brands/shop/houseware": "household",
  "brands/shop/ice_cream": "coffee-snacks",
  "brands/shop/interior_decoration": "household",
  "brands/shop/jewelry": "clothes",
  "brands/shop/kitchen": "household",
  "brands/shop/leather": "clothes",
  "brands/shop/lighting": "household",
  "brands/shop/mall": "shopping",
  "brands/shop/massage": "personal-care",
  "brands/shop/medical_supply": "health",
  "brands/shop/mobile_phone": "electronics",
  "brands/shop/model": "hobbies",
  "brands/shop/music": "hobbies",
  "brands/shop/musical_instrument": "hobbies",
  "brands/shop/optician": "health",
  "brands/shop/outdoor": "clothes",
  "brands/shop/paint": "household",
  "brands/shop/pastry": "coffee-snacks",
  "brands/shop/perfumery": "personal-care",
  "brands/shop/pet": "pets",
  "brands/shop/seafood": "groceries",
  "brands/shop/shoes": "clothes",
  "brands/shop/sports": "sports-fitness",
  "brands/shop/supermarket": "groceries",
  "brands/shop/tea": "groceries",
  "brands/shop/telecommunication": "internet-phone",
  "brands/shop/toys": "gifts",
  "brands/shop/travel_agency": "travel",
  "brands/shop/tyres": "car-fuel",
  "brands/shop/variety_store": "shopping",
  "brands/shop/video_games": "electronics",
  "brands/shop/watches": "clothes",
  "brands/shop/wine": "groceries",
  "brands/tourism/camp_site": "travel",
  "brands/tourism/caravan_site": "travel",
  "brands/tourism/guest_house": "travel",
  "brands/tourism/hostel": "travel",
  "brands/tourism/hotel": "travel",
  "brands/tourism/motel": "travel",
  "brands/tourism/theme_park": "entertainment",
  "brands/tourism/zoo": "entertainment",
  "operators/amenity/car_sharing": "taxi-sharing",
  "transit/route/bus": "bus-train",
  "transit/route/light_rail": "bus-train",
  "transit/route/subway": "bus-train",
  "transit/route/train": "bus-train",
  "transit/route/tram": "bus-train",
  "transit/route/trolleybus": "bus-train",
};

/**
 * Family trades whose one-word brand names are mostly surnames (Bäckerei Junge, Optik Matt, Hörgeräte Seifert):
 * from these, one-word names are used only when kept below; longer names ("Bäckerei Ihle") are used as usual.
 */
export const SURNAME_TRADES: readonly string[] = [
  "brands/shop/bakery", "brands/shop/beauty", "brands/shop/beverages", "brands/shop/butcher",
  "brands/shop/chocolate", "brands/shop/confectionery", "brands/shop/furniture", "brands/shop/hairdresser",
  "brands/shop/hearing_aids", "brands/shop/jewelry", "brands/shop/optician", "brands/shop/watches",
];
/** One-word names from those trades that are chains or made-up names, not common surnames. */
export const KEEP_SINGLE: readonly string[] = [
  "aktivoptik", "alldrink", "allwörden", "amplifon", "aristocrazy", "arko", "audika", "bilgro", "boconcept",
  "bolia", "breitling", "brothaus", "bären-treff", "bärenland", "cadera", "chaumet", "debeukelaer", "dursty",
  "délifrance", "döbbe", "esanelle", "essanelle", "fielmann", "fristo", "geers", "getränkeland",
  "getränkewelt", "gilgen's", "grimminger", "guinot", "göing", "hairkiller", "hardeck", "heberer",
  "hinnerbäcker", "hofpfisterei", "hol'ab", "home24", "hosselmann", "hussel", "höffner", "ihle", "kamps",
  "klier", "kolls", "leifert", "lieblingsbäcker", "lohner's", "malzers", "milkau", "multipolster",
  "musswessels", "musterring", "mömax", "nahrstedt", "natuzzi", "neuroth", "oebel", "oldboy", "opticalia",
  "orovivo", "pappert", "papperts", "pekara", "poco", "rischart", "rischarts backhaus", "rolex", "sagasser",
  "segmüller", "sipl", "sobi", "specsavers", "steinecke", "steiskal", "sternenbäck", "stinges", "stylebox",
  "styleboxx", "sunpoint", "swarovski", "swatch", "tissot", "trinkgut", "viba", "vinzenzmurr", "vitakustik",
  "wempe", "xxxlutz", "zurbrüggen",
];
/**
 * Every name of three letters or digits or fewer, each checked by hand: it must be the brand on bank statements, not
 * an abbreviation with other meanings. They match only as their own word ("dm", never "Admiral"); NSI names this
 * short that are not listed here are left out. A test keeps the whole list (RULES, MERCHANTS, NSI) to this.
 */
export const SHORT_BRANDS: readonly string[] = [
  "1&1", "a&o", "a.t.u", "afd", "aok", "atm", "atu", "avu", "axa", "bft", "bkk", "bmw", "bp", "bvg", "byd",
  "c&a", "cdu", "csu", "dak", "db", "dgb", "djh", "dm", "dvb", "e.on", "eam", "eni", "eon", "etf", "evg",
  "evo", "ewr", "ewv", "fdp", "gdp", "gew", "gvh", "gym", "h&m", "hdi", "hit", "hkk", "huk", "hvv", "ikk",
  "jbl", "jet", "k+k", "kfc", "kia", "kkh", "klm", "kvb", "kvv", "lvb", "lvm", "mcm", "mdv", "mvg", "mvv",
  "mvz", "ngg", "nkd", "nvv", "o2", "obi", "oil!", "ovs", "oyo", "pho", "pub", "q1", "r+v", "riu", "rmv",
  "rnv", "rtl+", "ruv", "rvv", "rwe", "sbb", "sbk", "sky", "spd", "swb", "swm", "tui", "ugg", "vbb", "vbn",
  "vgf", "vgh", "vgn", "vhs", "vhv", "vmt", "vrn", "vrr", "vrs", "vvo", "vvs", "wgv", "wmf", "wwf",
];
/**
 * Plain-vowel spellings that are other words, so they are never generated: Küchen → "kuchen" (cake), Fähre →
 * "fahre" (I drive), Göing → "going". Found by checking every name's plain-vowel spelling against German and English
 * word-frequency lists; most others are the same word without umlauts ("universitat") and stay.
 */
export const PLAIN_VOWEL_WORDS: readonly string[] = ["fahre", "going", "kuchen"];
/** Marketplaces and payment services: their payments can be anything, so no NSI name containing them is used. */
export const MARKETPLACES: readonly string[] = [
  "adyen", "aliexpress", "amazon", "amzn", "check24", "concardis", "ebay", "etsy", "galaxus", "giropay",
  "idealo", "izettle", "klarna", "kleinanzeigen", "mollie", "nexi", "otto", "paydirekt", "payone", "paypal",
  "sofort", "stripe", "sumup", "temu", "unzer", "verivox", "wirecard", "wish", "zettle",
];
/**
 * NSI names left out: common German or English words, first names, surnames, places, employers, and names that
 * mean something else on a German bank statement. Compiled by checking every NSI name against German and
 * English word-frequency lists (OpenSubtitles 2018, top 50,000), the 120 most common German surnames and the list of
 * German towns, then reading the rest by hand. Brands needed anyway come back in RULES or MERCHANTS with a second
 * word or as the whole merchant name ("penny markt", "PENNY 1234").
 */
export const DENY: readonly string[] = [
  "% arabica", "@home", "action", "adagio", "adina", "adler", "agnès b.", "aiden", "aigner", "air liquide",
  "alamo", "aldo", "alex", "alliance", "allianz versicherung", "aloft", "amazon fresh", "america today",
  "american vintage", "anika schuh", "api/ip", "arabica", "armbruster", "as 24",
  "autohaus schmid waldkirch gmbh", "avec", "avis", "aw lab", "ayk", "bachmeier", "barbarossa", "barbour",
  "barry's", "bauhaus", "baywa", "bee", "behrens-meyer", "bench", "bench.", "bene", "best", "best hotels",
  "bike gallery", "black red white", "bonita", "bonjour", "bosch", "bosch ebike systems", "bosch service",
  "bosco", "buchbinder", "buchhandlung könig", "budget", "bulgari", "burgermeister", "bvlgari", "büsch",
  "call it spring", "calliope", "campanile", "camper", "cap", "capi", "cappuccino", "carter's", "casino",
  "catalonia", "cecil", "celine", "champion", "chanel", "change", "chateau d'ax", "checkers", "chevron",
  "chili's", "chloé", "claire's", "clarks", "classic", "closed", "coach", "coco", "coffee time", "coles",
  "colin's", "colloseum", "columbia", "combi", "comma", "concordia", "conrad", "converse", "costa",
  "cotton on", "courtyard", "curves", "d and g", "das macht sinn", "delta", "denny's", "depot", "der beck",
  "die techniker", "diesel", "dinh van", "dinh van paris", "dior", "dlan", "dolcezza", "dollar", "dott",
  "douglas", "dreißig", "driver center", "drogeriemarkt müller", "ds automobiles", "dunlop", "e.leclerc",
  "eat happy", "ecco", "edwin", "einstein cafe", "einstein kaffee", "elan", "electra", "elli", "emil reimann",
  "emma", "emme", "enchilada", "endlich ohne", "enterprise", "ep:", "ergo", "esb", "evg", "ew bus", "expert",
  "extrawurst", "falke", "fashion market", "finkbeiner", "first stop", "flotte", "food basics", "fritz berger",
  "gabor", "gaggenau", "gant", "gap body", "gautier", "gdp", "gew", "giant", "gina laura", "giordano",
  "globetrotter", "globus", "grand line", "granit", "green motion", "greet", "guess", "gulf", "habitat",
  "hackett", "hammer", "hampton", "happ", "hay", "heinemann", "heinrich von allwörden", "helbing", "hellweg",
  "herman miller", "hermès", "hertz", "high5", "hit", "home & cook", "hoyer", "hörl", "ids ta", "immergrün",
  "immergün", "indian accessories brand", "indian watch co", "indian watch company", "j.m. weston", "jacks",
  "jawoll", "jet", "johnny rocket", "jokers", "junge", "junge bäckerei", "junge die bäckerei",
  "just over the top", "kaisers", "kartell", "keim", "keim gmbh", "kieser", "kiko", "kind", "kohler", "konrad",
  "konsum", "kult", "kärcher", "könig", "la place", "la vie en rose", "lap", "lap coffee", "lawson", "leclerc",
  "leiser", "leos", "levi's", "levis", "lg", "liberty woman", "liebeskind", "life among people", "limburg",
  "lime", "linienbündel 1", "linienbündel 9", "lloyd", "locke", "logis", "logo", "loop", "lotteria", "lpg",
  "lush", "m&s outlet", "mac oil", "mac's", "macs", "madame coco", "mago", "mango", "marathon", "marathon gas",
  "marc jacobs", "markant", "market basket", "marks & spencer outlet", "martens", "max fashion", "max mara",
  "max rischart", "max&co.", "mayoral", "mecklenburgische", "media@home", "meininger", "meinrad", "mephisto",
  "mer", "mercedes", "mercedes-benz", "merzenich", "metro", "midas", "mikel", "millennium", "mobil", "mobile",
  "mobility center gmbh", "montblanc", "motivi", "mr. wash", "ms mode", "mustang", "m·a·c", "mövenpick",
  "müller", "name it", "national", "new look", "new style", "next", "ngg", "nobis", "norma", "nuance",
  "nur hier", "nyx", "nürnberger", "o'neill", "off-white", "office", "oliver peoples", "olymp", "only",
  "orchestra", "ostermann", "ostwind", "outfit", "p&k", "palmers", "paprika", "parfois", "park plaza",
  "patagonia", "patek philippe", "paul smith", "payless", "pendleton", "penny", "persona", "peter hahn",
  "picard", "pink", "poco", "point s", "porsche", "porta", "premio", "puma", "pustet", "qb", "quickly",
  "r.m.williams", "raiffeisen", "rainbow", "rapha", "ray-ban", "real", "red wing", "regatta", "renaissance",
  "reno", "replay", "reserved", "ritz", "robert bosch gmbh", "rock up", "roger dubuis", "rolf benz", "roller",
  "romantik", "roots", "rosa", "rosewood", "rupprecht", "ruprecht", "safeway", "salamander", "salomon",
  "salsa", "schaffrath", "schaper", "schwerdtner", "sehne", "selected", "sfera", "sidestep", "sky", "smiley's",
  "smileys", "sonder", "sonic", "sonic drive in", "sony", "sony center", "sony centre", "spar", "spar ni",
  "specialized", "spectrum mobil gmbh", "sports authority", "springfield", "sprint", "stadium", "stadler",
  "stadtwerke augsburg holding gmbh", "star", "starbucks canada", "starbucks uk", "station service e.leclerc",
  "station total", "station-service", "stella", "stolz", "stop cafe", "stradivarius", "street shoes",
  "subdued", "sunglass hut", "super 8", "super c", "swiss sense", "t4", "t4 tea for u", "teo", "tesla",
  "tesla germany gmbh", "tesla inc", "tesla motors", "tesla motors inc", "teufel", "tgr", "tgv", "thalia",
  "the barn", "the gap", "the luxury collection", "the sting", "thomas cook", "thomas philipps", "thomas sabo",
  "thrifty", "tiger", "tink", "tod's", "tom ford", "total", "total access", "total wash", "trademark", "treck",
  "trek", "tribe", "triumph", "u-store", "unbound", "valentino", "vanessa bruno", "vans", "vianova eg", "vila",
  "viu", "vivo", "vlh", "volta", "walmart", "walther könig", "wash", "washtec", "washtech", "we fashion",
  "weekday", "weltbild", "wendy's", "westfalen", "white stuff", "wimpy", "wünsche", "würth",
  "württembergische", "würzburger versorgungs- und verkehrs-gmbh", "wüstenrot", "yi fang", "ymca", "yours",
  "zero", "zurich", "zwilling", "ökostadt tübingen e.v.", "övb",
];
/** NSI names found in two of our categories: the one most of their payments mean, or null to leave them out. */
export const NSI_CONFLICTS: Readonly<Record<string, string | null>> = {
  "7 eleven": "groceries",
  "adidas": "clothes",
  "carrefour": "groceries",
  "carrefour market": "groceries",
  // Bakery menu at https://www.cinnabon.com/
  "cinnabon": "coffee-snacks",
  "circle k": "car-fuel",
  "goertz": "clothes",
  "intermarche": "groceries",
  "lukoil": "car-fuel",
  "marks & spencer": null,
  "nobu": "eating-out",
  "quiktrip": "car-fuel",
  "romantik hotels & restaurants": "travel",
  "seven eleven": "groceries",
  "texaco": "car-fuel",
  "v markt": "groceries",
  "valero": "car-fuel",
  "watsons": "drugstore",
  "zg raiffeisen": "household",
};

/**
 * Which way the money moves for a name to count (Direction in src/engine/sorting/shop-matcher.ts), decided per block:
 * - income categories (salary, BAföG, Kindergeld, selling things, interest): only money in; money out with "Gehalt" or
 *   "Honorar" is paying someone, not a salary;
 * - transfer categories (own transfers, savings & investing): both ways;
 * - spending categories: generic words ("miete", "nebenkosten", "pizza", "taxi", "apotheke") only money out, since money
 *   in with them is mostly a friend, flatmate or parent paying their share, or wages from such a place; names of
 *   shops, brands, services and authorities both ways (money back from Zalando is a clothes refund), except platforms
 *   that pay people (riders, drivers, hosts, sellers): only money out, since their money in is a payout.
 */
export type Block = [string, string[], Direction, number[], "provider"?];

// Several names can occur in one payment. Lower numbers win ties within the block and determine
// STARTER_RULES order. A directional provider also identifies the shop for stored corrections.
export function block(category: string, direction: Direction, priorities: Record<string, number>, provider?: "provider"): Block {
  const result: Block = [category, Object.keys(priorities), direction, Object.values(priorities)];
  if (provider) result.push(provider);
  return result;
}

/**
 * Hand-written word rules, in priority order. They win over NSI brands. Among them, a match that covers a shorter
 * one wins ("uber eats" over "uber", "lidl connect" over "lidl", "aldi talk" over "aldi"); otherwise the earlier
 * block wins. Each name matches as whole words in any spelling (Müller, MUELLER, Muller). No people,
 * marketplaces or payment services; nothing that is mostly an employer.
 */
export const RULES: readonly Block[] = [
  block("kindergeld", "in", { "familienkasse": 1, "kindergeld": 2 }),
  block("taxes", "both", { "finanzamt": 1, "steuerverwaltung": 2 }),
  block("taxes", "in", { "steuererstattung": 1 }),
  block("taxes", "out", {
    "einkommensteuer": 1, "gewerbesteuer": 5, "grundsteuer": 3, "hundesteuer": 4, "kirchensteuer": 2,
    "lohnsteuerhilfe": 12, "lohnsteuerhilfeverein": 13, "steuerberater": 10, "steuerberatung": 11,
    "steuernachzahlung": 8, "steuervorauszahlung": 9, "zweitwohnungssteuer": 7, "zweitwohnungsteuer": 6,
  }),
  block("bafoeg-scholarships", "in", {
    "ausbildungsförderung": 5, "bafoeg": 2, "bafög": 1, "begabtenförderung": 8, "daad": 9,
    "deutschlandstipendium": 6, "erasmus förderung": 13, "erasmus plus": 11, "erasmus zuschuss": 12,
    "erasmus+": 10, "stipendien": 4, "stipendium": 3, "studienstiftung": 7,
  }),
  block("salary", "in", {
    "arbeitsentgelt": 17, "ausbildungsvergütung": 14, "aushilfslohn": 12, "besoldung": 16, "bezüge": 6,
    "bezügestelle": 20, "entgeltabrechnung": 11, "gehalt": 1, "gehaltsabrechnung": 10, "gehaltszahlung": 2,
    "honorar": 5, "landesamt für besoldung": 19, "landesamt für finanzen": 18, "lohn": 3, "lohnabrechnung": 9,
    "lohnzahlung": 4, "nettogehalt": 8, "nettolohn": 7, "verdienstabrechnung": 15, "vergütung": 13,
  }),
  block("own-transfers", "both", {
    "bank deposit to pp account": 5, "bankgutschrift auf paypal": 4, "eigenuebertrag": 2, "eigenübertrag": 1,
    "kontoübertrag": 7, "umbuchung": 3, "von nutzer eingeleitete abbuchung": 6,
  }),
  block("savings-investing", "both", {
    "bausparen": 24, "bausparkasse": 22, "bausparvertrag": 23, "binance": 16, "bitpanda": 14, "coinbase": 15,
    "deka investment": 20, "etf": 19, "festgeld": 4, "finanzen.net zero": 12, "flatex": 13, "justtrade": 11,
    "scalable capital": 9, "smartbroker": 10, "sparbuch": 6, "sparkonto": 5, "sparplan": 1, "tagesgeld": 2,
    "trade republic": 7, "traderepublic": 8, "union investment": 3, 
    "vermögenswirksame leistungen": 21, "wertpapierabrechnung": 18, "wertpapierkauf": 17,
  }),
  block("interest-dividends", "in", {
    "ausschüttung": 7, "dividende": 1, "dividenden": 2, "ertragsausschüttung": 6, "habenzinsen": 4,
    "zinsertrag": 5, "zinsgutschrift": 3,
  }),
  // Buy-back services: money out to them is a purchase in their shop (momox sells books too).
  block("selling-things", "in", { "momox": 1, "wirkaufens": 2, "zoxs": 3 }, "provider"),
  // Explicit purchases take precedence over generic shop types in a business's trading name.
  block("personal-care", "out", { "haarschnitt": 1 }),
  block("household", "out", { "möbelkauf": 1 }),
  block("going-out", "out", { "cocktails": 1 }),
  block("parents-family", "in", {
    "taschengeld von eltern": 3, "unterhalt von eltern": 2, "unterstützung von eltern": 1,
    "unterstützung von familie": 4,
  }),
  block("gifts", "both", {
    "geburtstagsgeschenk": 2, "geschenk": 1, "hochzeitsgeschenk": 4, "weihnachtsgeschenk": 3,
  }),
  block("other-income", "in", { "mieteinnahme": 1, "mieteinnahmen": 2 }),
  block("hobbies", "in", { "erstattung buchkauf": 2, "rückzahlung buchkauf": 1 }),
  block("work", "out", {
    "arbeitsmittel": 3, "bürobedarf": 2, "büromaterial": 1, "hosting beruflich": 4,
  }),
  block("subscriptions", "both", { "film abo": 1, "mail abo": 2, "streaming abo": 3 }),
  block("other", "out", {
    "beerdigungskosten": 4, "bestattung": 1, "bestattungshaus": 2, "bestattungskosten": 3,
  }),
  block("friends", "both", { "anteil abendessen zurück": 2, "anteil gemeinsames abendessen": 1 }),
  block("subscriptions", "both", {
    "1password": 46, "adobe": 44, "amazon prime": 6, "apple music": 17, "apple tv": 18, "apple.com/bill": 16,
    "audible": 8, "babbel": 41, "bild+": 68, "bildplus": 69, "blinkist": 39, "bookbeat": 36, "bumble": 51,
    "crunchyroll": 34, "dazn": 7, "deezer": 20, "disney plus": 4, "disney+": 3, "dropbox": 45, "duolingo": 40,
    "ea play": 60, "elitepartner": 53, "expressvpn": 48, "faz.net": 66, "game pass": 58, "google one": 10,
    "google storage": 15, "handelsblatt": 67, "icloud": 9, "itunes": 19, "joyn": 27, "kindle unlimited": 37,
    "linkedin premium": 54, "magentatv": 30, "microsoft 365": 42, "netflix": 1, "nintendo switch online": 59,
    "nordvpn": 47, "office 365": 43, "paramount plus": 29, "paramount+": 28, "parship": 52,
    "playstation plus": 56, "prime video": 11, "primevideo": 12, "readly": 38, "rtl plus": 26, "rtl+": 25,
    "sky deutschland": 22, "sky ticket": 23, "spiegel plus": 64, "spiegel+": 63, "spotify": 2, "storytel": 35,
    "surfshark": 49, "süddeutsche zeitung": 65, "the economist": 70, "tidal music": 21, "tinder": 50,
    "waipu": 31, "waipu.tv": 32, "wow tv": 24, "xbox game pass": 57, "xing premium": 55, "youtube": 13,
    "youtube music": 14, "youtube premium": 5, "zattoo": 33, "zeit abo": 62, "zeit online": 61,
  }),
  block("eating-out", "both", {
    "block house": 20, "burger king": 6, "burgerista": 19, "cafe & bar celona": 23, "cafe del sol": 21,
    "celona": 24, "dean & david": 17, "five guys": 18, "hans im glück": 16, "hard rock cafe": 22, "kfc": 7,
    "l osteria": 13, "l'osteria": 11, "losteria": 12, "mc donald's": 4, "mc donalds": 5, "mcdonald": 1,
    "mcdonald's": 3, "mcdonalds": 2, "nordsee filiale": 10, "subway": 8, "too good to go": 14,
    "toogoodtogo": 15, "vapiano": 9,
  }),
  // Delivery platforms pay their riders.
  block("eating-out", "out", {
    "deliveroo": 7, "foodora": 4, "lieferando": 2, "lieferheld": 5, "pizza.de": 6, "uber eats": 1, "wolt": 3,
  }, "provider"),
  block("eating-out", "out", {
    "banh mi": 52, "bistro": 8, "bowl": 33, "bowls": 34, "brasserie": 44, "burger": 45, "burrito": 26,
    "burritos": 27, "cafeteria": 21, "chicken": 38, "doener": 5, "döner": 4, "falafel": 37, "gasthaus": 15,
    "gasthof": 16, "grill": 22, "grillhaus": 23, "grillrestaurant": 24, "hot dog": 49, "imbiss": 7,
    "kantine": 20, "kebab": 6, "kebap": 10, "kimchi": 40, "kitchen & wine": 53, "kitchen and wine": 54,
    "mensa": 9, "mezedes": 39, "noodle": 35, "noodles": 36, "ocakbasi": 51, "ocakbaşı": 50, "onigiri": 46,
    "osteria": 13, "pho": 31, "pizza": 2, "pizzeria": 3, "plat du jour": 57, "poke": 32, "ramen": 30,
    "ratskeller": 43, "restaurant": 1, "ristorante": 11, "schnellrestaurant": 25, "simit": 41,
    "spanferkel": 42, "steakhouse": 18, "street food": 47, "sushi": 19, "taverna": 14, "thai food": 48,
    "trattoria": 12, "vegan": 29, "veggie": 28, "wine & dine": 55, "wine and dine": 56, "wirtshaus": 17,
  }),
  block("taxi-sharing", "both", {
    "bird rides": 27, "blacklane": 8, "book-n-drive": 16, "call a bike": 7, "cambio carsharing": 4,
    "cambio mobilitätsservice": 5, "clevershuttle": 10, "db connect": 30, "deezer nextbike": 35,
    "deutsche bahn connect": 31, "emmy sharing": 28, "emmy-sharing": 29, "flinkster": 14, "greenwheels": 18,
    "lime bike": 20, "lime scooter": 22, "limebike": 21, "miles mobility": 3, "moia": 9, "mvg rad": 33,
    "nextbike": 6, "ridedott": 36, "share now": 1, "sharenow": 2, "sixt share": 11, "stadtmobil": 15,
    "stadtrad": 32, "swapfiets": 34, "teilauto": 17, "tier mobility": 23, "tier operations": 24,
    "voi scooters": 26, "voi technology": 25, "we share": 12, "weshare": 13, "zipcar": 19,
  }),
  // Ride platforms pay their drivers; Getaround pays car owners.
  block("taxi-sharing", "out", {
    "blablacar": 9, "bolt": 7, "free now": 5, "freenow": 6, "getaround": 10, "mytaxi": 8, "uber bv": 2,
    "uber technologies": 3, "uber trip": 1, "uber.com": 4,
  }, "provider"),
  block("taxi-sharing", "out", {
    "car-sharing": 6, "carsharing": 5, "funktaxi": 4, "taxi": 1, "taxi.eu": 2, "taxizentrale": 3,
  }),
  block("coffee-snacks", "both", {
    "back factory": 6, "backwerk": 1, "coffee fellows": 4, "ditsch": 2, "gloria jean's": 8, "kamps": 7,
    "le crobag": 5, "starbucks": 3,
  }),
  block("coffee-snacks", "out", {
    "backhaus": 20, "backstube": 6, "baeckerei": 2, "bakery": 13, "boulangerie": 14, "brotmanufaktur": 19,
    "bäcker": 5, "bäckerei": 1, "cafe": 4, "caffè": 22, "café": 3, "coffee": 8, "confiserie": 27,
    "croissant": 16, "croissanterie": 18, "croissants": 17, "eiscafé": 10, "eisdiele": 11, "espresso": 9,
    "fladenbrot": 29, "gelateria": 12, "gelato": 23, "kaffeerösterei": 21, "konditorei": 7, "milchbar": 28,
    "pasticceria": 24, "patisserie": 15, "waffeln": 26, "waffle": 25,
  }),
  block("groceries", "both", {
    "aldi": 3, "alnatura": 48, "basic bio": 47, "bio company": 49, "bringmeister": 53, "dennree": 21,
    "denns": 20, "e center": 25, "e-center": 24, "edeka": 2, "eurospar": 17, "famila": 22,
    "globus handelshof": 44, "globus markthalle": 43, "globus sb": 26, "hellofresh": 51, "hit fil": 15,
    "hit handelsgruppe": 40, "hit markt": 38, "hit sb warenhaus": 39, "interspar": 16, "kaufland": 13,
    "knuspr": 50, "konsum dresden": 54, "konsum leipzig": 55, "lidl": 4, "marktkauf": 45, "marley spoon": 52,
    "nahkauf": 23, "nespresso": 56, "netto city": 10, "netto fil": 8, "netto filiale": 7,
    "netto marken-discount": 5, "netto markendiscount": 6, "netto sagt danke": 9, "netto stiftung": 11,
    "netto supermarkt": 12, "norma fil": 33, "norma filiale": 32, "norma lebensmittelfilialbetrieb": 35,
    "norma sagt danke": 34, "penny fil": 30, "penny filiale": 31, "penny market": 28, "penny markt": 27,
    "penny sagt danke": 29, "real markt": 37, "real sb warenhaus": 36, "rewe": 1, "spar dankt": 18,
    "spar express": 41, "spar markt": 19, "spar supermarkt": 42, "tegut": 14, "vollcorner": 46,
  }),
  // Quick-delivery apps pay their riders.
  block("groceries", "out", { "getir": 3, "goflink": 1, "gorillas technologies": 2 }, "provider"),
  block("groceries", "out", {
    "asia markt": 11, "asiamarkt": 10, "bauernhof": 12, "bioladen": 7, "biomarkt": 6, "feinkost": 13,
    "fleischerei": 3, "getränkemarkt": 1, "helal markt": 14, "hofladen": 9, "lebensmittel": 5, "metzgerei": 2,
    "supermarkt": 4, "tee contor": 15, "wochenmarkt": 8,
  }),
  block("drugstore", "both", {
    "budni": 3, "budnikowsky": 8, "dm": 1, "drogerie müller": 6, "müller drogerie": 4,
    "müller drogeriemarkt": 7, "müller handels": 5, "rossmann": 2,
  }),
  block("drugstore", "out", { "drogerie": 2, "drogeriemarkt": 1, "naturdrogerie": 3 }),
  block("bus-train", "both", {
    "abellio": 60, "agilis": 57, "arverio": 70, "bahn.de": 9, "bayerische oberlandbahn": 66,
    "bayerische regiobahn": 65, "blablacar bus": 73, "bogestra": 39, "bsag": 42, "bvg": 3, "db": 5,
    "db fernverkehr": 8, "db navigator": 47, "db regio": 48, "db vertrieb": 7, "deutsche bahn": 6, "dsw21": 40,
    "dvb": 19, "erixx": 61, "fairtiq": 50, "flixbus": 10, "flixmobility": 72, "flixtrain": 11,
    "go-ahead verkehrsgesellschaft": 58, "gvh": 27, "havag": 43, "hessische landesbahn": 69, "hochbahn": 37,
    "hvv": 4, "kvb": 14, "kvv": 21, "kölner verkehrs-betriebe": 46, "lvb": 20, "länderbahn": 67, "mdv": 30,
    "metronom eisenbahn": 56, "mvg": 1, "mvgo": 49, "mvv": 2, "nah.sh": 34, "naldo": 33,
    "national express rail": 59, "nordwestbahn": 63, "nvv": 28, "odeg": 68, "oebb": 13, "rheinbahn": 36,
    "rmv": 16, "rnv": 23, "ruhrbahn": 38, "rvv": 32, "sbb": 52, "sncf": 53, "ssb ag": 44,
    "stuttgarter straßenbahnen": 45, "sweg": 71, "trainline": 51, "transdev": 64, "trenitalia": 54, "vbb": 18,
    "vbn": 26, "vgf": 41, "vgn": 22, "vlexx": 62, "vmt": 31, "vrn": 24, "vrr": 17, "vrs": 25, "vvo": 29,
    "vvs": 15, "westbahn": 55, "öbb": 12, "üstra": 35,
  }),
  block("bus-train", "out", {
    "bahncard": 23, "d-ticket": 21, "deutschland-ticket": 20, "deutschlandticket": 1, "dticket": 22,
    "fahrausweis": 17, "fahrkarte": 14, "fahrkarten": 15, "fahrschein": 16, "fernbus": 13, "monatskarte": 18,
    "nahverkehr": 7, "regionalbus": 12, "s-bahn": 10, "semesterticket": 19, "stadtbus": 8, "straßenbahn": 9,
    "u-bahn": 11, "verkehrsbetrieb": 3, "verkehrsbetriebe": 2, "verkehrsgemeinschaft": 6,
    "verkehrsgesellschaft": 5, "verkehrsverbund": 4,
  }),
  // ASFINAG official imprint: https://bmp.asfinag.at/impressum/.
  block("car-fuel", "both", {
    "autobahnen und schnellstraßen finanzierungs ag": 2,
    "autobahnen und schnellstraßen finanzierungs aktiengesellschaft": 1,
  }),
  // Distinctive charging-only operators from the pinned NSI operators/amenity/charging_station list.
  // Never import that entire path as fuel: it also names supermarkets, employers and municipal utilities.
  block("car-fuel", "both", {
    "allego": 2, "autostrom plus": 11, "citywatt": 5, "comfortcharge": 6, "e-flux": 9, "evbox": 3,
    "ladeverbund+": 10, "leap24": 4, "qwello": 7, "reev": 8, "wirelane": 1,
  }),
  block("car-fuel", "out", { "audi zentrum": 4, "automobile": 2, "autozentrum": 3, "motors": 1 }),
  block("car-fuel", "both", {
    "a.t.u": 8, "agip": 26, "apcoa": 27, "aral": 1, "asfinag": 35, "atu": 7, "avia": 6,
    "bosch car service": 39, "carglass": 38, "contipark": 28, "e.on drive": 37, "easypark": 9,
    "edeka tankstelle": 21, "enbw mobility": 36, "esso": 3, "evopark": 33, "famila tankstelle": 23,
    "globus tankstelle": 20, "hem tankstelle": 17, "hit tankstelle": 25, "jet station": 14,
    "jet tankstelle": 5, "kaufland tankstelle": 19, "marktkauf tankstelle": 22, "park now": 31, "parknow": 32,
    "parkster": 34, "paybyphone": 30, "q-park": 29, "q1 tankstelle": 18, "raiffeisen tankstelle": 16,
    "real tankstelle": 24, "shell": 2, "star tankstelle": 10, "tesla supercharger": 40,
    "total service station": 13, "total station": 12, "total tankstelle": 11, "totalenergies": 4,
    "westfalen tankstelle": 15,
  }),
  block("car-fuel", "out", {
    "autohaus": 15, "autowaesche": 5, "autowaschanlage": 22, "autowerkstatt": 16, "autowäsche": 4,
    "car wash": 25, "carwash": 26, "gastankstelle": 30, "handyparken": 14, "kfz meisterbetrieb": 32,
    "kfz steuer": 3, "kfz-steuer": 2, "kfz-werkstatt": 17, "ladestation": 29, "maut": 27, "parken": 7,
    "parkgebühr": 8, "parkgebühren": 9, "parkhaus": 6, "parkplatz": 12, "parkschein": 11, "parkticket": 10,
    "reifen": 18, "reifenservice": 19, "reifenwechsel": 20, "tanke": 31, "tankstelle": 1, "tiefgarage": 13,
    "vignette": 28, "waschanlage": 21, "waschpark": 24, "waschstraße": 23,
  }),
  block("travel", "both", {
    "aegean airlines": 28, "aer lingus": 36, "air europa": 35, "air france": 15, "aldi reisen": 61,
    "austrian airlines": 18, "avis autovermietung": 55, "avis budget": 56, "british airways": 16,
    "condor flug": 7, "condor flugdienst": 6, "condor.com": 8, "corendon": 34, "discover airlines": 25,
    "djh": 57, "easyjet": 4, "ebookers": 41, "emirates": 23, "enterprise rent-a-car": 53, "europcar": 52,
    "eurowings": 2, "expedia": 39, "finnair": 37, "flypgs": 22, "getyourguide": 48, "hertz autovermietung": 54,
    "holidaycheck": 45, "hostelworld": 44, "hotels.com": 43, "iberia": 30, "ita airways": 29,
    "kaufland reisen": 63, "klm": 14, "klook": 50, "lastminute.com": 42, "leonardo boutique": 64,
    "lidl reisen": 60, "lot polish airlines": 32, "lufthansa": 3, "musement": 49, "netto reisen": 62,
    "norwegian air": 19, "omio": 47, "opodo": 40, "pegasus airlines": 21, "penny reisen": 59,
    "qatar airways": 24, "rewe reisen": 58, "ryanair": 1, "scandinavian airlines": 38, "sixt": 5,
    "sunexpress": 33, "swiss international air lines": 17, "tap air portugal": 31, "transavia": 26,
    "trivago": 46, "tui fly": 10, "tuifly": 9, "turkish airlines": 20, "viator": 51, "volotea": 27,
    "vueling": 13, "wizz air": 11, "wizzair": 12,
  }),
  // Holiday-rental platforms pay their hosts.
  block("travel", "out", { "airbnb": 2, "booking.com": 1, "fewo-direkt": 3, "vrbo": 4 }, "provider"),
  block("travel", "out", {
    "airlines": 14, "airport": 13, "apartmenthotel": 24, "bergbahn": 1, "bergbahnen": 20, "camping": 9,
    "campingplatz": 8, "familienferienstätte": 25, "ferienhaus": 7, "ferienwohnung": 6, "ferries": 17,
    "ferry": 16, "flug umbuchung": 23, "flughafen": 12, "fähre": 15, "hostel": 4, "hotel": 3,
    "jugendherberge": 5, "kurtaxe": 21, "reisebüro": 10, "reisen": 11, "seilbahn": 2, "skilift": 19,
    "skipass": 18, "umbuchung flug": 22,
  }),
  block("rent", "both", {
    "abg frankfurt holding": 15, "adler group": 12, "akelius": 14, "degewo": 5, "deutsche wohnen": 2,
    "gesobau": 8, "gewobag": 6, "gewofag": 10, "grand city property": 11, "heimstaden": 13, "howoge": 7,
    "leg wohnen": 3, "nassauische heimstätte": 16, "saga unternehmensgruppe": 9, "vivawest": 4, "vonovia": 1,
  }),
  block("rent", "out", {
    "baugenossenschaft": 17, "hausverwaltung": 3, "immobilienverwaltung": 18, "kaltmiete": 1, "miete": 4,
    "mietkaution": 10, "mietzahlung": 5, "mietzins": 7, "studentenwohnheim": 13, "untermiete": 8,
    "warmmiete": 2, "wohnheim": 11, "wohnheimmiete": 12, "wohnungsbaugenossenschaft": 15,
    "wohnungsbaugesellschaft": 16, "wohnungsgenossenschaft": 14, "wohnungsmiete": 6, "wohnungsverwaltung": 19,
    "zimmermiete": 9,
  }),
  block("utilities", "both", {
    "ard zdf": 8, "badenova": 22, "beitragsservice": 9, "brunata": 42, "dew21": 18, "drewag": 19,
    "e wie einfach": 25, "e.on": 1, "enbw": 3, "enercity": 13, "energie südbayern": 37, "enso energie": 24,
    "entega": 21, "eon": 10, "eon energie": 2, "eprimo": 6, "extraenergie": 33, "gasag": 23, "grünwelt": 32,
    "innogy": 36, "ista deutschland": 40, "lichtblick": 26, "mainova": 14, "maxenergy": 35, "minol": 41,
    "mvv energie": 38, "n-ergie": 16, "naturstrom": 27, "octopus energy": 31, "ostrom": 30,
    "polarstern energie": 28, "rheinenergie": 15, "rwe": 5, "sachsenenergie": 20, "stromio": 34,
    "swb vertrieb": 17, "swm": 12, "techem": 39, "tibber": 29, "vattenfall": 4, "yello": 11, "yello strom": 7,
  }),
  // Regional suppliers reviewed from the pinned NSI operators/amenity/charging_station names and aliases.
  // These names identify the utility; charging-only operators are kept in car-fuel above.
  // Source: https://github.com/osmlab/name-suggestion-index/blob/main/data/operators/amenity/charging_station.json
  block("utilities", "both", {
    "123energie": 1, "allgäuer überlandwerk": 2, "avacon": 3, "bayernwerk": 4, "bigge energie": 5,
    "bs energy": 6, "e-regio": 7, "e-werk mittelbaden": 8, "eberwerk": 9, "eins energie in sachsen": 10,
    "emscher lippe energie": 11, "energie calw": 12, "energie saarlorlux": 13,
    "energie und wasser potsdam": 14, "energiedienst": 15, "energis": 16, "envia mitteldeutsche energie": 18,
    "enviam": 17, "fairenergie": 19, "herzo werke": 20, "inselwerke": 21, "kreiswerke main-kinzig": 22,
    "lechwerke": 23, "lokalwerke": 24, "lsw energie": 25, "maingau": 26, "mark-e": 27, "naturenergie": 28,
    "pfalzwerke": 29, "regionalwerk bodensee": 30, "rewag": 31, "rhönenergie fulda": 32,
    "stadtwerk am see": 33, "stawag": 34, "süwag": 35, "teag thüringer energie": 36, "thüringer energie": 37,
    "wemag": 38, "westenergie": 39, "zeag energie": 40,
  }),
  block("utilities", "out", {
    "abfallgebühr": 15, "abfallgebühren": 16, "abwasser": 13, "betriebskosten": 19, "energieversorgung": 7,
    "fernwärme": 11, "gemeindewerke": 2, "heizkosten": 20, "kreiswerke": 4, "müllabfuhr": 14, "müllgebühr": 17,
    "müllgebühren": 18, "nebenkosten": 6, "nebenkostenabrechnung": 21, "nebenkostennachzahlung": 22,
    "regionalwerk": 3, "rundfunkbeitrag": 5, "stadtwerke": 1, "strom": 9, "stromabschlag": 10,
    "stromversorgung": 8, "wasserversorgung": 12,
  }),
  block("internet-phone", "both", {
    "1&1": 5, "1und1": 6, "aldi talk": 28, "ay yildiz": 22, "ayyildiz": 23, "blau mobilfunk": 11,
    "blau.de": 52, "congstar": 7, "debitel": 20, "deutsche glasfaser": 44, "drillisch": 13, "easybell": 48,
    "edeka smart": 31, "ewe tel": 45, "fraenk": 34, "freenet": 8, "ja! mobil": 35, "kabel deutschland": 43,
    "kaufland mobil": 32, "klarmobil": 18, "lebara": 25, "lidl connect": 29, "lyca mobile": 27,
    "lycamobile": 26, "m-net": 39, "mobilcom-debitel": 19, "netcologne": 38, "netzclub": 33,
    "norma connect": 36, "o2": 3, "ortel mobile": 24, "otelo": 21, "penny mobil": 30, "premiumsim": 15,
    "pyur": 40, "sim.de": 9, "simplytel": 10, "simyo": 51, "sipgate": 49, "smartmobil": 16, "starlink": 50,
    "t-mobile": 53, "tchibo mobil": 37, "tele columbus": 41, "tele2": 54, "telefonica": 4, "telefónica": 12,
    "telekom": 1, "telenor": 55, "unitymedia": 42, "versatel": 47, "vodafone": 2, "wilhelm.tel": 46,
    "winsim": 14, "yourfone": 17, "yourphone": 56,
  }),
  block("internet-phone", "out", {
    "festnetzanschluss": 5, "glasfaser": 3, "handyvertrag": 2, "internet festnetz": 4, "mobilfunk": 1,
  }),
  block("insurance", "both", {
    "adac versicherung": 51, "allianz": 1, "alte leipziger": 35, "aok": 11, "arag": 27, "axa": 4,
    "baloise": 50, "barmenia": 40, "barmer": 9, "big direkt gesund": 55, "continentale": 21,
    "cosmosdirekt": 39, "dak": 13, "dak-gesundheit": 14, "debeka": 6, "devk": 22,
    "die bayerische versicherung": 32, "ergo direkt": 52, "ergo group": 53, "ergo versicherung": 5,
    "generali": 38, "getsafe": 45, "gothaer allgemeine": 33, "hansemerkur": 20, "hdi": 26, "helvetia": 49,
    "hiscox": 48, "hkk": 16, "huk": 12, "huk-coburg": 2, "huk24": 3, "kkh": 15, "knappschaft": 18, "lvm": 23,
    "mecklenburgische versicherung": 42, "nürnberger versicherung": 34, "ottonova": 47, "provinzial": 29,
    "r+v": 8, "roland rechtsschutz": 28, "sbk": 17, "shell bkk": 54, "signal iduna": 7,
    "sparkassenversicherung": 30, "swiss life": 44, "techniker krankenkasse": 10, "universa": 41,
    "versicherungskammer": 31, "vhv": 24, "viactiv": 19, "wefox": 46, "wgv": 25,
    "württembergische versicherung": 43, "zurich insurance": 37, "zurich versicherung": 36,
  }),
  block("insurance", "out", {
    "auslandskrankenversicherung": 16, "autoversicherung": 14, "berufsunfähigkeitsversicherung": 12, "bkk": 20,
    "haftpflicht": 6, "haftpflichtversicherung": 7, "handyversicherung": 18, "hausratversicherung": 8,
    "ikk": 19, "kfz-versicherung": 13, "krankenkasse": 4, "krankenversicherung": 5, "lebensversicherung": 10,
    "rechtsschutzversicherung": 9, "reiseversicherung": 15, "unfallversicherung": 11, "versicherung": 1,
    "versicherungen": 2, "versicherungs": 3, "zahnzusatzversicherung": 17,
  }),
  block("fees", "out", {
    "abschlussentgelt": 7, "auslandseinsatzentgelt": 15, "bankgebühren": 8, "dispozinsen": 10,
    "fremdwährungsentgelt": 16, "jahresentgelt": 19, "jahresgebühr": 18, "kartenentgelt": 5,
    "kartengebühr": 17, "kontoentgelt": 6, "kontofuehrung": 2, "kontofuehrungsgebuehr": 4, "kontoführung": 1,
    "kontoführungsentgelt": 9, "kontoführungsgebühr": 3, "mahngebühr": 13, "mahngebühren": 14,
    "rücklastschriftgebühr": 20, "sollzinsen": 11, "verwahrentgelt": 21, "überziehungszinsen": 12,
  }),
  block("cash", "out", {
    "abhebung": 8, "atm": 7, "atm withdrawal": 4, "bargeldabhebung": 2, "bargeldauszahlung": 1,
    "cash withdrawal": 5, "geldautomat": 3, "geldautomaten": 6,
  }),
  block("pets", "both", {
    "bitiba": 8, "das futterhaus": 3, "fressnapf": 1, "futterhaus": 4, "kölle zoo": 7, "petsdeli": 10,
    "zoo & co": 5, "zoo zajac": 6, "zooplus": 2, "zooroyal": 9,
  }),
  block("pets", "out", {
    "hundefriseur": 10, "hundeschule": 9, "kleintierpraxis": 4, "tierarzt": 1, "tierarztpraxis": 3,
    "tierbedarf": 7, "tierklinik": 2, "tiernahrung": 8, "tierärztin": 5, "zoohandlung": 6,
  }),
  block("household", "both", {
    "bauhaus e-business gesellschaft": 12, "bauhaus fachcentrum": 11, "bauhaus fil": 14, "bauhaus filiale": 15,
    "bauhaus gesellschaft": 13, "depot gries deco": 18, "dänisches bettenlager": 24, "gries deco": 19,
    "h&m home": 23, "hellweg baumarkt": 16, "hellweg die profi-baumärkte": 17, "hoeffner": 6, "hornbach": 3,
    "höffner": 5, "ikea": 1, "jysk": 10, "moemax": 9, "mömax": 8, "obi": 2, "poco domäne": 29,
    "poco einrichtungsmarkt": 28, "poco einrichtungsmärkte": 27, "porta möbel": 25, "roller möbel": 26,
    "toom": 4, "wayfair": 21, "westwing": 20, "xxxlutz": 7, "zara home": 22,
  }),
  block("household", "out", {
    "baumarkt": 1, "bettenhaus": 8, "einrichtungshaus": 4, "gartencenter": 9, "küchen": 6, "küchenstudio": 5,
    "matratzen": 7, "möbel": 3, "möbelhaus": 2,
  }),
  block("entertainment", "both", {
    "adticket": 11, "allianz arena": 32, "astor film lounge": 8, "blizzard entertainment": 29, "cinemaxx": 1,
    "cinestar": 2, "dice.fm": 13, "epic games": 27, "europa-park": 17, "eventbrite": 9, "eventim": 5,
    "gamestop": 31, "gog.com": 30, "heide park": 19, "kinopolis": 4, 
    "movie park": 20, "myticket": 14, "nintendo": 24, "o2 arena": 39, "o2 world": 38, "oeticket": 15,
    "phantasialand": 18, "playstation": 21, "playstation network": 22, "reservix": 10, "riot games": 28,
    "see tickets": 16, "signal iduna park": 33, "sony interactive": 23, "steampowered": 26, "telekom dome": 37,
    "ticketmaster": 6, "tixforgigs": 12, "uber arena": 34, "uber eats music hall": 35, "uci kino": 3,
    "vonovia ruhrstadion": 36, "xbox": 25, "yorck kino": 7,
  }),
  // Ticket resale platforms pay the people who sell their tickets.
  block("entertainment", "out", { "fansale": 1, "stubhub": 3, "viagogo": 2 }, "provider"),
  block("entertainment", "out", {
    "bowling": 19, "escape room": 20, "filmpalast": 5, "filmtheater": 4, "freizeitpark": 18, "kino": 1,
    "kinos": 2, "konzert": 12, "konzerthaus": 11, "laser tag": 22, "lasertag": 21, "lichtspiele": 3,
    "minigolf": 23, "museen": 14, "museum": 13, "oper": 9, "philharmonie": 10, "staatsoper": 8, "theater": 6,
    "theatre": 7, "therme": 25, "tierpark": 15, "trampolinpark": 24, "wildpark": 17, "zoologischer garten": 16,
  }),
  block("hobbies", "both", {
    "buecher.de": 8, "gerstaecker": 6, "idee creativmarkt": 4, "just music": 3, "medimops": 7, "modulor": 5,
    "thalia buchhandlung": 2, "thalia bücher": 1,
  }),
  block("hobbies", "out", {
    "books": 5, "bookshop": 6, "buchhandlung": 2, "buchhaus": 3, "bücherladen": 7, "modellbau": 4,
    "musikhaus": 1,
  }),
  block("health", "both", {
    "aponeo": 6, "apotal": 8, "docmorris": 1, "eurapon": 7, "lensbest": 10, "medpex": 3, "misterspex": 9,
    "mycare": 5, "sanicare": 4, "shop apotheke": 2,
  }),
  // Reviewed German hospital operators from the pinned NSI (BSD-3-Clause):
  // https://github.com/osmlab/name-suggestion-index/blob/main/data/operators/amenity/hospital.json
  // Keep clinical names; omit universities, charities, personal names and bare Helios/Median/ATOS.
  // Spending only: an operator may also be the person's employer.
  block("health", "out", {
    "agaplesion": 1, "ameos": 2, "asklepios kliniken": 3, "atos kliniken": 4, "bg kliniken": 5,
    "celenus kliniken": 6, "gesundheitszentren rhein-neckar": 7, "helios kliniken": 8, "kmg kliniken": 9,
    "median kliniken": 10, "medical park": 11, "mediclin": 12, "paracelsus-kliniken": 13, "rhön-klinikum": 14,
    "sana kliniken": 15, "schön klinik": 16, "vivantes": 17,
  }),
  block("health", "out", {
    "apotheke": 1, "arzt": 12, "arztpraxis": 2, "augenarzt": 20, "augenoptik": 50, "brillen": 11, "dr med": 30,
    "ergotherapie": 39, "facharzt": 17, "frauenarzt": 18, "gemeinschaftspraxis": 3, "hausarzt": 15,
    "hausarztpraxis": 16, "hautarzt": 19, "hebamme": 47, "heilpraktiker": 43, "hörakustik": 52,
    "hörgeräte": 51, "kieferorthopäde": 27, "kieferorthopädie": 26, "kinderarzt": 21, "klinik": 8,
    "klinikum": 33, "kontaktlinsen": 9, "krankenhaus": 34, "logopädie": 40,
    "medizinisches versorgungszentrum": 32, "mvz": 31, "optik": 48, "optiker": 49, "orthopäde": 22,
    "orthopädie": 23, "osteopath": 42, "osteopathie": 41, "physio": 38, "physiotherapeut": 37,
    "physiotherapie": 7, "podolog": 6, "praxis dr": 29, "psychotherapeut": 45, "psychotherapeutin": 46,
    "psychotherapie": 44, "rezeptgebühr": 53, "salzgrotte": 4, "sanitätshaus": 10, "uniklinik": 35,
    "universitätsklinikum": 36, "zahnarzt": 5, "zahnarztpraxis": 25, "zahnklinik": 28, "zahnärzte": 55,
    "zahnärztin": 24, "ärzte": 14, "ärztehaus": 54, "ärztin": 13,
  }),
  block("sports-fitness", "both", {
    "body & soul": 6, "boulderwelt": 13, "clever fit": 1, "cleverfit": 2, "egym": 9, "eversports": 12,
    "fitx": 4, "freeletics": 14, "gymondo": 15, "hansefit": 11, "john reed": 7,
    "kieser training": 8, "mcfit": 3, "peloton": 16, "urban sports": 5, "wellpass": 10, "zwift": 17,
  }),
  block("sports-fitness", "out", {
    "boulder": 3, "boulderhalle": 8, "bäderbetriebe": 14, "eishalle": 16, "eisstadion": 17, "fitness": 4,
    "fitnessstudio": 1, "freibad": 13, "gym": 5, "hallenbad": 12, "kletterhalle": 2, "kletterwald": 10,
    "kletterzentrum": 9, "pilates": 7, "schulsportplatz": 22, "schwimmbad": 11, "skihalle": 18,
    "sporthalle": 20, "sportplatz": 21, "stadtbad": 15, "tennis": 19, "tennisclub": 23, "yoga": 6,
  }),
  block("personal-care", "both", { "douglas parfümerie": 2, "parfümerie douglas": 1 }),
  block("personal-care", "out", {
    "barber": 3, "barbershop": 10, "barbier": 11, "beauty": 17, "beautysalon": 16, "friseur": 1,
    "friseure": 27, "friseurinnen": 28, "friseursalon": 7, "frisör": 6, "frisörsalon": 8, "fußpflege": 24,
    "haarstudio": 9, "hair design": 29, "hairstyle": 30, "hairstyling": 2, "kosmetik": 4,
    "kosmetikinstitut": 15, "kosmetikstudio": 14, "massage": 19, "massagen": 20, "nagelstudio": 5,
    "naildesign": 13, "nails": 12, "piercing": 26, "solarium": 22, "sonnenstudio": 21, "tattoo": 25,
    "waxing": 18, "wimpern": 23,
  }),
  block("going-out", "both", { "berghain": 1 }),
  block("going-out", "out", {
    "biergarten": 3, "bierhalle": 14, "bierkeller": 15, "brauhaus": 2, "cocktail": 1,
    "cocktailbar": 8, "disco": 12, "diskothek": 11, "irish pub": 5, "kneipe": 4, "nachtclub": 10, "pub": 9,
    "shisha": 13, "sports bar": 7, "weinbar": 6, "weinstube": 16,
  }),
  block("clothes", "both", {
    "about you": 12, "aboutyou": 13, "adler mode": 23, "adler modemärkte": 24, "asos": 18, "bonprix": 16,
    "c&a": 7, "café coton": 25, "engelhorn": 20, "globetrotter ausrüstung": 30, "h & m": 3, "h&m": 2,
    "hennes & mauritz": 26, "humana": 15, "jack wolfskin": 14, "levi strauss": 31, "levi's store": 32,
    "m&s outlet": 33, "mango store": 28, "marks & spencer outlet": 34, "mytheresa": 19, "nkd": 22,
    "only store": 29, "primark": 8, "puma store": 27, "shein": 17, "snipes": 11, "takko": 21, "tk maxx": 9,
    "tkmaxx": 10, "zalando": 1, "zara deutschland": 4, "zara store": 6, "zara.com": 5,
  }),
  // momox fashion buys clothes from people.
  block("clothes", "out", { "momox fashion": 1 }, "provider"),
  // Vinted and Kleiderkreisel mainly handle clothing; money in is a sale, not a clothes refund.
  block("clothes", "out", { "kleiderkreisel": 2, "vinted": 1 }, "provider"),
  block("clothes", "out", {
    "boutique": 5, "dessous": 8, "fashion": 6, "jeans": 7, "lingerie": 9, "modehaus": 4, "schmuck": 12,
    "schuhcenter": 3, "schuhe": 1, "schuhhaus": 2, "strumpfmoden": 11, "trachten": 10, "uhren": 13,
  }),
  block("shopping", "both", {
    "action deutschland": 11, "euroshop": 7, "flying tiger": 4, "kaufland e-commerce": 9, "kaufland.de": 10,
    "kik fil": 3, "nanu nana": 6, "nanu-nana": 5, "pepco": 12, "tedi": 1, "tiger store": 8, "woolworth": 2,
  }),
  block("shopping", "out", { "duty free": 3, "kaufhaus": 1, "sonderposten": 2 }),
  block("gifts", "both", {
    "fleurop": 1, "jochen schweizer": 3, "mydays": 4, "smartbox": 5, "wunschgutschein": 2,
  }),
  block("gifts", "out", {
    "blumen": 4, "blumenhaus": 5, "blumenladen": 3, "florist": 2, "floristik": 1, "geschenke": 6,
    "geschenkeladen": 7, "geschenkshop": 8,
  }),
  block("electronics", "both", {
    "alternate": 10, "anker innovations": 24, "apple store": 1, "back market": 19, "backmarket": 18,
    "berrybase": 17, "caseking": 12, "computeruniverse": 13, "conrad electronic": 8, "cyberport": 6,
    "dell": 21, "expert technomarkt": 28, "gravis": 9, "lautsprecher teufel": 26, "lenovo": 22, "logitech": 23,
    "media markt": 3, "mediamarkt": 2, "mediamarktsaturn": 4, "mindfactory": 11, "notebooksbilliger": 7,
    "nubert": 27, "pollin electronic": 16, "proshop": 14, "refurbed": 20, "reichelt elektronik": 15,
    "saturn": 5, "sonos": 25,
  }),
  block("electronics", "out", { "computer": 2, "elektromarkt": 1 }),
  block("education", "both", {
    "coursera": 3, "goethe-institut": 1, "ielts": 7, "inlingua": 2, "linkedin learning": 5, "toefl": 6,
    "udemy": 4,
  }),
  block("education", "out", {
    "bibliothek": 28, "bücherei": 30, "fahrschule": 1, "fahrstunde": 25, "fahrstunden": 26, "fernstudium": 20,
    "fernuni": 19, "fernuniversität": 18, "führerschein": 24, "hochschule": 4, "immatrikulation": 15,
    "kursgebühr": 27, "prüfungsgebühr": 22, "prüfungsgebühren": 23, "rückmeldegebühr": 12, "schulgeld": 21,
    "semesterbeitrag": 2, "semesterbeiträge": 9, "semestergebühr": 8, "sprachschule": 5, "stadtbibliothek": 29,
    "studienbeitrag": 13, "studiengebühr": 10, "studiengebühren": 11, "technische universität": 3,
    "university": 7, "universität": 6, "verwaltungskostenbeitrag": 14, "vhs": 17, "volkshochschule": 16,
  }),
  block("memberships", "both", {
    "adac": 1, "adfc": 2, "alpenverein": 3, "dav sektion": 4, "dgb": 7, "dlrg": 5, "haus & grund": 8,
    "ver.di": 6,
  }),
  block("memberships", "out", {
    "clubbeitrag": 18, "clubbeiträge": 19, "förderverein": 9, "gewerkschaft": 2, "gewerkschaftsbeitrag": 16,
    "gewerkschaftsbeiträge": 17, "klubbeitrag": 20, "klubbeiträge": 21, "mieterverein": 6,
    "mitgliedsbeitrag": 1, "mitgliedsbeiträge": 3, "mitgliedschaft": 4, "mitgliedsgebühr": 12,
    "mitgliedsgebühren": 13, "parteibeitrag": 14, "parteibeiträge": 15, "sportverein": 7, "turnverein": 8,
    "vereinsbeitrag": 5, "vereinsbeiträge": 10, "vereinsmitgliedschaft": 11,
  }),
  block("donations", "both", {
    "aktion deutschland hilft": 21, "amnesty": 2, "betterplace": 17, "brot für die welt": 7,
    "bund naturschutz": 14, "campact": 16, "care deutschland": 24, "deutsche krebshilfe": 22, "foodwatch": 15,
    "greenpeace": 1, "kindernothilfe": 23, "misereor": 8, "mission lifeline": 20,
    "médecins sans frontières": 6, "nabu": 13, "oxfam": 25, "plan international": 12, "save the children": 11,
    "sea-watch": 19, "sos-kinderdorf": 9, "terre des hommes": 26, "unicef": 3, "welthungerhilfe": 10,
    "wikimedia": 18, "wwf": 4, "ärzte ohne grenzen": 5,
  }),
  // GoFundMe pays the people who collect.
  block("donations", "out", { "gofundme": 1 }, "provider"),
  block("donations", "out", { "kollekte": 3, "spende": 1, "spenden": 2 }),
  // Student services: mostly the canteen. Rent at a student residence names "Miete" or "Wohnheim" and wins above.
  // Their money in is BAföG, a deposit or wages, never food.
  block("eating-out", "out", { "studentenwerk": 2, "studierendenwerk": 1 }),
];

/**
 * Brands whose name is also a common word or name: they count only when they are the whole merchant name, after
 * branch numbers, legal forms, "sagt danke" and big-city names are removed ("PENNY 1234 Berlin", "Bauhaus GmbH"),
 * or when they start who was paid and a branch number follows ("PENNY 8888 BEISPIELSTADT", any town), never inside a
 * longer text ("Penny Lane 3", "Total 23,50").
 */
export const MERCHANTS: readonly Block[] = [
  block("groceries", "both", {
    "globus": 7, "hit": 6, "konsum": 8, "netto": 3, "norma": 2, "penny": 1, "picnic": 9, "real": 5, "spar": 4,
  }),
  block("groceries", "out", { "flink": 1 }),
  block("eating-out", "both", { "nordsee": 1 }),
  block("household", "both", {
    "bauhaus": 1, "depot": 5, "hellweg": 2, "poco": 6, "porta": 4, "roller": 3,
  }),
  block("car-fuel", "both", { "jet": 1, "star": 3, "tesla": 5, "total": 2, "westfalen": 4 }),
  // Car makes from pinned NSI brands/shop/car. Whole payees only, spending only: no employer income,
  // no brands mentioned in a friend's text, no generic Mini/Smart/Seat or personal-name Mercedes.
  block("car-fuel", "out", {
    "abarth": 1, "acura": 2, "aixam": 3, "alfa romeo": 4, "aston martin": 5, "audi": 6, "bentley": 7, "bmw": 8,
    "bp": 53, "byd": 9, "cadillac": 10, "chevrolet": 11, "chrysler": 12, "citroën": 13, "cupra": 14,
    "dacia": 15, "daihatsu": 16, "dodge": 17, "ferrari": 18, "fiat": 19, "ford": 20, "honda": 21,
    "hyundai": 22, "infiniti": 23, "isuzu": 24, "jeep": 25, "kia": 26, "koenigsegg": 27, "lamborghini": 28,
    "lancia": 29, "land rover": 30, "maserati": 31, "mazda": 32, "mclaren": 33, "mercedes-benz": 34,
    "mitsubishi": 35, "nissan": 36, "oil!": 55, "opel": 37, "peugeot": 38, "polestar": 39, "porsche": 40,
    "q1": 54, "range rover": 41, "renault": 42, "rolls-royce": 43, "skoda": 44, "ssangyong": 45, "subaru": 46,
    "suzuki": 47, "toyota": 48, "vauxhall": 49, "volkswagen": 50, "volvo": 51, "xpeng": 52,
  }),
  block("taxi-sharing", "out", { "uber": 1 }),
  block("taxi-sharing", "both", { "cambio": 1 }),
  block("travel", "both", {
    "adina": 6, "alamo": 4, "aloft": 7, "avis": 9, "budget": 2, "campanile": 8, "enterprise": 3, "hertz": 1,
    "thrifty": 5,
  }),
  block("personal-care", "both", { "douglas": 3, "kiko": 2, "lush": 1 }),
  block("hobbies", "both", { "thalia": 1, "thomann": 2 }),
  // Pinned NSI confectionery/chocolate chains with surname-like names: whole merchants only.
  block("coffee-snacks", "both", {
    "bahlsen": 1, "eilles": 2, "lindt": 3, "läderach": 4, "neuhaus": 5, "storck": 6,
  }),
  block("clothes", "both", {
    "barbour": 21, "bonita": 14, "bulgari": 33, "bvlgari": 32, "cecil": 15, "champion": 11, "closed": 18,
    "columbia": 10, "converse": 9, "ecco": 20, "gabor": 12, "globetrotter": 2, "guess": 6, "hermès": 31,
    "mango": 3, "mephisto": 23, "next": 5, "o'neill": 22, "only": 4, "outfit": 26, "palmers": 13,
    "parfois": 24, "r.m.williams": 28, "red wing": 29, "reno": 25, "reserved": 8, "salamander": 16,
    "stradivarius": 19, "street shoes": 27, "vans": 7, "we fashion": 30, "zara": 1, "zero": 17,
  }),
  block("shopping", "both", { "action": 1 }),
  block("electronics", "both", { "expert": 1, "teufel": 2 }),
  block("insurance", "both", {
    "die bayerische": 5, "ergo": 1, "gothaer": 6, "hallesche": 7, "mecklenburgische": 4, "nürnberger": 2,
    "württembergische": 3,
  }),
  // Short regional supplier names from the same pinned NSI operator list: whole merchants only.
  block("utilities", "both", {
    "avu": 5, "eam": 2, "eswe": 6, "evo": 4, "ewr": 3, "ewv": 1, "ggew": 7, "ovag": 8, "swb": 10, "teag": 9,
  }),
  // German party names/abbreviations: Bundeswahlleiterin,
  // https://www.bundeswahlleiterin.de/parteien/unterlagensammlung/downloads.html.
  // Union abbreviations from pinned NSI brands/office/union; ordinary-word abbreviations are whole payees only.
  block("memberships", "out", {
    "afd": 5, "alternative für deutschland": 14, "bündnis 90 die grünen": 6, "cdu": 2,
    "christlich demokratische union": 9, "christlich demokratische union deutschlands": 10,
    "christlich soziale union": 11, "christlich soziale union in bayern": 12, "csu": 3, "die linke": 7,
    "evg": 18, "fdp": 4, "freie demokratische partei": 13, "gdp": 17, "gew": 15, "ngg": 16,
    "sozialdemokratische partei deutschlands": 8, "spd": 1,
  }),
  block("memberships", "both", { "verdi": 1 }),
  block("subscriptions", "both", { "sky": 1 }),
];
/**
 * Merchants that are services without numbered branches: a number after their name is not a branch. "CAMBIO 123
 * MADRID" is a currency exchange, not the car sharing.
 */
export const NO_BRANCHES: readonly string[] = ["cambio", "flink", "picnic", "uber"];
