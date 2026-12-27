// Every hand-made decision behind the second built-in shop list (src/engine/sorting/shops.en.json): which
// name-suggestion-index (NSI) brands of the UK and the US are used, which are left out and why, and the English rules
// written by hand. scripts/build-shop-list.ts reads this file and writes the JSON; edit here, then run `npm run shops`.
// Only payments imported under a GBP or USD home see this list, after the German one
// (src/engine/sorting/starter-rules.ts); it never reaches shop identities, local places or receipts.
//
// The shop types and their categories and the family-name trades are the German list's (scripts/shop-list.de.ts); the
// rest is decided here.
import type { ShopReading } from "../src/engine/sorting/shop-matcher.js";
import { block, MARKETPLACES as GERMAN_MARKETPLACES, type Block } from "./shop-list.de.js";

export { OSM_CATEGORIES, SURNAME_TRADES } from "./shop-list.de.js";

/**
 * NSI location codes of the UK and the US: the two countries, Northern America ("021") and Northern Europe ("154").
 * A code that starts with one of the countries and a hyphen is a sub-area ("gb-sct", "us-ca.geojson") and counts too.
 */
export const AREAS: readonly string[] = ["021", "154", "gb", "us"];

/**
 * Whether the NSI brands ship in shops.en.json. The hand-written RULES and MERCHANTS below always do, and they alone
 * sort every chain the tests name (src/engine/uk-us-sorting.test.ts). Set this to false and run `npm run shops` to
 * write the list without the brands.
 */
export const SHIP_BRANDS = true;

/** One-word names from the family-name trades (SURNAME_TRADES) that are chains or made-up words, not surnames. */
export const KEEP_SINGLE: readonly string[] = [
  "arhaus", "beaverbrooks", "beltone", "cinnaholic", "cooplands", "drybar", "gorjana", "havertys", "hearusa", "instyle",
  "itsugar", "joyalukkas", "kaspas", "kilwins", "laseraway", "lenscrafters", "lovesac", "mastercuts", "myeyedr",
  "nitori", "pbteen", "poundbakery", "removery", "saloncentric", "smartstyle", "sofology", "sosweet", "supercuts",
  "tourneau", "visionworks", "zales",
];

/**
 * Every name of three letters or digits or fewer, each checked by hand: on a UK or US statement it is that company or
 * authority. They match only as their own word; NSI names this short that are not listed here are left out.
 */
export const SHORT_BRANDS: readonly string[] = ["at&t", "b&q", "bj's", "bt", "cvs", "ee", "h-e-b", "irs", "pg&e", "tfl"];

/** No English name here has an umlaut, so no plain-vowel spelling needs to be held back. */
export const PLAIN_VOWEL_WORDS: readonly string[] = [];

/** Marketplaces and payment services: the German list's, and the services people in the UK and the US pay each other with. */
export const MARKETPLACES: readonly string[] = [...GERMAN_MARKETPLACES, "afterpay", "cash app", "clearpay", "venmo", "zelle"]
  .sort();

/**
 * NSI paths whose items are facilities run or sponsored by someone else: charging points, bike and car sharing. Their
 * matchNames name that operator, sponsor or parent company ("first bus" for a charging network, a health insurer for a
 * bike share, an energy supplier for its chargers), so only the items' own names count.
 */
export const FACILITIES: readonly string[] = [
  "brands/amenity/bicycle_rental", "brands/amenity/car_sharing", "brands/amenity/charging_station",
  "operators/amenity/car_sharing",
];

/**
 * A city, county or council, one of its departments, or a tribal government, as NSI names the operator of a bus line
 * ("city of …", "… county", "… department of transportation", "confederated tribes of …"): such a body also collects
 * taxes, fees and fines, so its name proves no fare. Its transit service by name ("… county transit", "… department of
 * public transportation") stays.
 */
export const PUBLIC_BODY = new RegExp([
  String.raw`^(?:city|county|town|township|village|borough) of (?!.*\btransit\b)`, // "city of …", not "… transit system"
  String.raw`\btribes? of (?!.*\btransit\b)`, // "confederated tribes of …", not a tribe's "… transit"
  String.raw`^(?:\S+ )+(?:county|council)$`, // "… county", "… city council"
  String.raw`\bdepartment of (?!public transportation)`, // "… department of transportation", "… of public works"
  String.raw`\beconomic development\b`,
].join("|"), "u");

/**
 * What UK and US banks print before the merchant of a card purchase ("CHECKCARD 1105 PETCO 0123", "POS PURCHASE …",
 * "CARD PAYMENT TO TESCO STORES 3297"). The scoped reading (ShopReading) skips these, the numbers and dates among them,
 * and then one processor prefix, to find where the merchant starts. A fixed list of phrases, never single bank words,
 * so a card bill's words ("CREDIT CARD PAYMENT COSTCO") are no prefix. "check card" is CHECKCARD as some banks space it.
 */
export const PURCHASE_PREFIXES: readonly string[] = [
  "card payment to", "check card", "checkcard", "contactless", "debit card purchase", "pos", "purchase",
  "purchase authorized on", "visa purchase",
];

/** Card processors printed with "*" before the merchant, besides those every list knows ("SQ *", "PAYPAL *"): Toast. */
export const PROCESSORS: readonly string[] = ["tst"];

/**
 * A card bill's phrases: anywhere in the field of a shop's name, the bank's prefix included, they leave the payment
 * unsorted ("COSTCO VISA PAYMENT", "CREDIT CARD PAYMENT TESCO", "CITI AUTOPAY COSTCO").
 */
export const BILL_PHRASES: readonly string[] = [
  "autopay", "card srvc", "cc payment", "credit card payment", "credit card pmt", "epayment", "mastercard payment",
  "visa payment",
];

/**
 * A card or the bank behind it, beside a shop's name from the merchant on: the payment is a card bill or a loan, no
 * purchase there ("TESCO BANK", "KROGER REWARDS MASTERCARD PMT", "SYNCHRONY BANK SAMS CLUB", "CAPITAL ONE WALMART CARD
 * PMT"). A word of the shop's own name is none ("CARD FACTORY"), nor is a labelled card number ("ACCESSORIZE CD 1234").
 */
export const CARD_WORDS: readonly string[] = [
  "amex", "asda money", "bank", "barclaycard", "capital one", "card", "cc pmt", "citi", "citibank", "citicard", "citicards",
  "comenity", "creditcard", "mastercard", "mc payment", "mc pmt", "newday", "synchrony", "visa",
];

/**
 * A payment to a person or a transfer: beside a shop's name as CARD_WORDS, and in who was paid also against a shop the
 * memo names ("ZELLE TO SAM EXAMPLE" with the memo "gas station money"). A person names shops for other reasons.
 */
export const PERSON_WORDS: readonly string[] = ["cash app", "cashapp", "transfer", "venmo", "xfer", "zelle"];

/** A person can also mention a fare or a trip in the memo. */
const PERSON_CATEGORIES: readonly string[] = ["bus-train", "taxi-sharing", "travel"];

/** Shop categories that take both card and person-to-person qualifiers. */
export const SHOP_CATEGORIES: readonly string[] = [
  "car-fuel", "clothes", "coffee-snacks", "drugstore", "eating-out", "electronics", "entertainment", "gifts", "going-out",
  "groceries", "health", "hobbies", "household", "personal-care", "pets", "shopping", "sports-fitness",
];

/**
 * Words that make a grocery chain or a general shop (MOVES_FROM) more specific, beside its name from the merchant on:
 * its fuel station ("SAMS CLUB FUEL #8123", "TESCO PFS", "WALMART #0123 GASOLINE") and its pharmacy ("SAMS CLUB
 * PHARMACY").
 */
export const MOVES: Readonly<Record<string, readonly string[]>> = {
  "car-fuel": ["filling station", "fuel", "gas", "gasoline", "pay at pump", "petrol", "pfs"],
  "health": ["pharmacy", "rx"],
};
export const MOVES_FROM: readonly string[] = ["groceries", "shopping"];

/** The reading as shops.en.json carries it. */
export const READING: ShopReading = {
  billPhrases: BILL_PHRASES, cardWords: CARD_WORDS, moves: MOVES, movesFrom: MOVES_FROM,
  personCategories: PERSON_CATEGORIES, personWords: PERSON_WORDS, processors: PROCESSORS,
  purchasePrefixes: PURCHASE_PREFIXES, qualifierAliases: { "wm supercenter": "walmart" }, shopCategories: SHOP_CATEGORIES,
};

/**
 * NSI names left out. Found by checking every one-word name of the UK and US brands against an English word list with
 * first names and places (/usr/share/dict/words and propernames), against every word of the German test set and
 * fixtures, and against those lists with an "s" added (plurals, and possessives such as "Bob's", which banks print
 * without the apostrophe); then by reading the rest by hand: places, first names, surnames, words of other languages,
 * transit operators named by an acronym or a place, and multi-word names that are a person's name alone, a place or an
 * ordinary phrase ("one stop", "the range", "next home"). A chain needed anyway comes back in RULES with a second word
 * ("boots the chemists") or in MERCHANTS as the whole merchant name ("TARGET 00012345"); those names are not repeated
 * here, the build reports them as covered by a hand-written rule.
 */
export const DENY: readonly string[] = [
  "7fam", "85oc", "a plan", "aaata", "aarons", "abbys", "academy", "acct", "acme", "admiral", "aerie", "afters",
  "aggiespirit", "agnes b", "alice", "alon", "ambala", "amici", "amigo", "amigos", "ann taylor", "antic", "aotm",
  "aplus", "appalcart", "arche", "aroma", "astro", "at home", "attendant", "auto plus", "auto value", "avenue",
  "away", "b line", "baltimore", "baltimorelink", "bambu", "banter", "barneys", "barnsley", "barrio", "barrys",
  "barta", "bassetlaw", "baxter", "be at one", "beacon", "beefeater", "believ", "believe", "benefit",
  "benjamin moore", "bensons", "benton county", "berkshire", "beryl", "best one", "better", "big apple", "big boy",
  "big orange", "big red", "big y", "bills", "birds", "blacks", "blink", "bluestar", "bob evans", "bobs", "bonanza",
  "boojum", "boost", "booths", "boyes", "bravo", "breeze", "brewers", "brighthouse", "brighton", "brio", "browns",
  "brta", "buckle", "bucks", "bumpers", "buona", "burlington", "burton", "bwoc", "byron", "c town", "c tran", "cabi",
  "cabs", "cambus", "canopy", "car x", "caravan", "cardenas", "carroll", "carta", "carvel", "caseys", "casper",
  "cassanos", "castle", "cata", "catabus", "catherines", "cato", "cats", "cava", "central", "ceredigion", "certified",
  "chapters", "charles clinkard", "charleys", "cherriots", "chesters", "chevys", "chicos", "chiquito", "churchs",
  "city market", "city mill", "city of miami", "city of sandy", "city of santa monica", "city of waco", "citylink",
  "clarion", "clark", "clatsop county", "clean energy", "clintons", "coach", "coast to coast", "coastbus", "cobblinc",
  "cocos", "cogo", "colombus", "columbia county", "columbus", "community service", "conrad", "cook", "coop",
  "copelands", "cosi", "cosmo", "cost plus", "cota", "cotpa", "cotswold", "creams", "crosstown", "crown", "crunch",
  "cttransit", "culvers", "cumberland", "curzon", "cvtd", "cyride", "dalesbus", "damira", "dangelo", "daniels",
  "dart", "dash", "david lloyd", "david yurman", "day today", "ddot", "delta", "desa", "dicks", "dish", "divvy",
  "do it best", "dorothy perkins", "dreams", "duchess", "dynamite", "e tran", "earls", "eastbourne", "eddie bauer",
  "edition", "edwin", "eileen fisher", "electric highway", "element", "equinox", "erie", "ernest jones",
  "ethan allen", "evans", "everards", "evergreens", "everyman", "express", "extramile", "fabrique", "farmers",
  "fast fix", "fast stop", "fastbreak", "firestone", "first charge", "first stop", "five", "flannels", "flemings",
  "flyers", "food city", "food plus", "foodland", "foodtown", "frame", "franz", "fred loya", "fred meyer", "freddo",
  "freddys", "fresh market", "freshens", "friendlys", "frontrunner", "frys", "fuego", "fullers", "gabes", "gails",
  "game", "garage", "gate", "gatra", "gaucho", "gaylord", "george", "getgo", "giraffe", "global", "gmpte", "go local",
  "goals", "gocary", "godiva", "godurham", "goldilocks", "goldsmiths", "goline", "gomart", "good times", "goodyear",
  "goodys", "goraleigh", "gotriangle", "gptc", "graduate", "granado", "grange", "greaters", "green line", "grid",
  "grind", "grtc", "gtrans", "gusto", "guthries", "h samuel", "haggar", "haggen", "hallmark", "harolds", "harps",
  "harry corry", "hart", "hartransit", "harvester", "harveys", "headmasters", "hele", "hell", "hertfordshire", "hess",
  "highs", "hobbs", "holiday", "home outlet", "home2", "homeslice", "hotshots", "hotter", "howden", "howdens",
  "huddersfield", "hudson", "hurley", "hursts", "hwy55", "icing", "incharge", "indigo", "indygo", "ingles", "irving",
  "islands", "isle of wight", "j jill", "jack wills", "jacks", "jacksons", "jared", "jigsaw", "jockey", "joey",
  "johnstones", "josephine county", "joules", "journeys", "jtran", "justeat", "justice", "karen millen", "kauai",
  "kcata", "kelly moore", "kendra scott", "kent", "kernow", "keystore", "kims", "kings", "kipling", "klass", "koenig",
  "kokoro", "krist", "krystal", "kurt geiger", "lakeland", "lantana", "laura ashley", "lees", "leightons", "leon",
  "les schwab", "lextran", "liberty", "lids", "life time", "lime", "lincoln county", "line x", "link", "lirr", "live",
  "lloyds", "locke", "loft", "lounges", "loves", "lrta", "lucky", "luckys", "mace", "magnet", "main event",
  "majestic", "malcolm barnecutt", "malmaison", "manchester", "marathon", "marc", "marcos", "marcs", "margaritas",
  "marguerite", "market street", "mart", "marta", "marty", "mata", "matbus", "maurices", "max brenner", "maxol",
  "menkind", "merchants", "merle norman", "metra", "metro", "metrobus", "metroexpress", "metrolink", "metrorail",
  "metrorapid", "michael hill", "mikel", "mildreds", "millets", "mits", "modern market", "mogo", "momo", "monro",
  "monsoon", "mooch", "morebus", "morleys", "morton williams", "mortons", "moss", "motto", "mvrta", "mvta", "mwrta",
  "napa", "nathans", "nationwide", "naturalizer", "nctd", "neat", "newbury", "next home", "nibsbuses", "nicholsons",
  "nisa", "nisalocally", "norta", "northern", "northgate", "notes", "oakley", "oasis", "obriens", "office",
  "old chicago", "oliver bonas", "ometro", "omniride", "omnitrans", "on the run", "one stop", "one9", "oneills",
  "oneils", "optimum", "orbit", "oreilly", "origins", "osprey", "oxford", "oxfordshire", "pace", "pals", "patagonia",
  "paul", "pausa", "pavers", "pavilions", "peacocks", "pepperonis", "perkins", "perry ellis", "peter millar", "petro",
  "piccadilly", "pilot", "pitaya", "ponderosa", "potbelly", "practical", "premier", "pressed", "progressive",
  "proper job", "pueblo", "pumpkin", "pure", "pure electric", "purple", "quiz", "rabbittransit", "raceway", "raffles",
  "rainbow", "rallys", "rebel", "red bike", "red e", "refuel", "regis", "reiss", "renfrewshire", "revolution",
  "rhodes", "ridekc", "ring road", "ripta", "ritas", "river line", "rmtd", "robert dyas", "robert graham",
  "robinsons", "rocket", "roman", "room mate", "rosas", "roses", "ross", "rosslyn", "rouses", "rowlands",
  "roy rogers", "rrta", "ruffians", "rumble", "runnings", "rutters", "rvmmtd", "rvtd", "sacrt", "sam smith",
  "samuel smith", "samuel smiths", "sarta", "savers", "scat", "schmidt", "scmtd", "scribbler", "scrivens", "sctd",
  "seasalt", "select", "shakes", "shamrock", "sharis", "sharps", "shaws", "sherman county", "shetland", "shoe city",
  "shoppers", "showcase", "sierra", "simmons", "sinclair", "slaters", "smart charge", "smiths", "smtd", "snooze",
  "soeur", "sola", "soltrans", "soma", "sounder", "spangles", "specs", "speedway", "spencers", "sperry", "sprint",
  "srta", "st john", "stageline", "starmetro", "startran", "steve madden", "stewarts", "stinker", "streetcar",
  "stripes", "sundance", "superior", "surrey", "swig", "swinton", "table table", "takecare", "talbots", "tank",
  "tarc", "taro", "tarta", "tcat", "tempo", "tenpin", "terribles", "tesoro", "tfgm", "the alley", "the barbers",
  "the bean", "the counter", "the ivy", "the keg", "the link", "the loft", "the range", "the rapid", "the stand",
  "the standard", "the sting", "the works", "thebus", "third space", "thwaites", "thyme", "tiger", "tillamook county",
  "tillys", "timewise", "tinseltown", "tj hughes", "tommy bahama", "tops", "torrid", "tortilla", "tossed", "toytown",
  "trango", "transfort", "transit", "transpo", "travis perkins", "trawscymru", "trespass", "true value", "true zero",
  "truenorth", "tubbys", "twisters", "u save", "udon", "unilink", "unitrans", "unleashed", "up & running",
  "us market", "usave", "utrans", "vagabond", "vallarta", "vera bradley", "video only", "vince", "vitran", "votran",
  "vvta", "walkabout", "wallis", "wards", "warehouse", "warren james", "wasabi", "washman", "watchhouse", "waves",
  "wawa", "wego", "weis", "welcome", "well", "wenzels", "wessex", "west sussex", "westcat", "wheels", "whistles",
  "wildwood", "windsor", "wingate", "woodcraft", "work world", "wrta", "xelabus", "xpress", "yard sale", "yarts",
  "ycta", "yeti", "yolk", "yolobus", "youngs", "yours", "zest", "zippys", "zips", "zurich",
];

/**
 * NSI names found in two of our categories: the one most of their payments mean, or null to leave them out. Chains of
 * convenience stores with fuel pumps are mapped as both and are Car & fuel; supermarkets with a petrol station or a
 * pharmacy are Groceries; pharmacy chains are Drugstore, an independent pharmacy network Health; pub chains with rooms
 * are Going out.
 */
export const NSI_CONFLICTS: Readonly<Record<string, string | null>> = {
  "al prime energy": "car-fuel", "alltown": "car-fuel", "aloha petroleum": "car-fuel", "alprime": "car-fuel",
  "amoco": "car-fuel", "applegreen": "car-fuel", "buc ees": "car-fuel", "byrne dairy": "groceries",
  "byrne dairy & deli": "groceries", "caseys general store": "car-fuel", "cefco": "car-fuel", "cenex": "car-fuel",
  "conoco": "car-fuel", "cracker barrel": "eating-out", "cumberland farms": "car-fuel", "delta sonic": "car-fuel",
  "dollar general": "shopping", "duck thru": "car-fuel", "dunnes stores": "groceries", "enmarket": "car-fuel",
  "fastrac": "car-fuel", "flying j": "car-fuel", "food 4 less": "groceries", "foods co": "groceries",
  "gate petroleum": "car-fuel", "good neighbor pharmacy": "health", "greene king": "going-out",
  "haffners": "car-fuel", "hannaford": "groceries", "hucks food & fuel": "car-fuel", "irving oil": "car-fuel",
  "kangaroo express": "car-fuel", "king soopers": "groceries", "kum & go": "car-fuel", "kwik shop": "car-fuel",
  "kwik star": "car-fuel", "kwik trip": "car-fuel", "loaf n jug": "car-fuel", "longs drugs": "drugstore",
  "mapco": "car-fuel", "marks & spencer": "groceries", "maverik": "car-fuel", "mcmenamins": "going-out",
  "murphy express": "car-fuel", "murphy usa": "car-fuel", "nouria": "car-fuel", "phillips 66": "car-fuel",
  "pilot travel center": "car-fuel", "quickchek": "car-fuel", "quik stop": "car-fuel", "rhodes 101": "car-fuel",
  "road ranger": "car-fuel", "rotten robbie": "car-fuel", "royal farms": "car-fuel", "sheetz": "car-fuel",
  "spinx": "car-fuel", "stop & shop": "groceries", "sunoco": "car-fuel", "terribles herbst": "car-fuel",
  "tgjones": "hobbies", "thorntons": "car-fuel", "times supermarkets": "groceries", "tom thumb": "groceries",
  "turkey hill": "car-fuel", "united dairy farmers": "groceries", "weigels": "car-fuel", "wesco": "car-fuel",
  "xtramart": "car-fuel",
};

/**
 * Hand-written word rules, in priority order, tried after the German ones: for a payment imported under a GBP or USD
 * home the German rules come first, so a German name wins every tie. Directions as in the German list: income words
 * only money in, generic spending words only money out, named companies and authorities both ways, platforms that pay
 * people only money out. No bare "rent": it is part of names such as "SQ *OPEL RENT" (a car hire). Nothing here sorts
 * into Savings & investing or Own transfers: both leave the totals, and an English word is not proof enough for that
 * (the tests check every category). Each form a bank prints is tested in src/engine/uk-us-sorting.test.ts.
 */
export const RULES: readonly Block[] = [
  // Child Benefit, which HMRC pays, sorted where the German list sorts Kindergeld; ahead of HMRC's own name (Taxes).
  block("kindergeld", "in", { "child benefit": 1 }),
  // Pay from an employer, as UK and US banks print it, and payroll services by the names their payments carry. Not
  // "direct deposit" alone: Social Security, tax refunds and benefits arrive that way too.
  block("salary", "in", {
    "adp wage pay": 6, "gusto pay": 5, "net pay": 4, "paychex": 7, "payroll": 2, "salary": 1, "wages": 3,
  }),
  // HMRC and the IRS both ways: payments and refunds ("IRS TREAS 310 TAX REF"). Council tax is a household bill
  // (Utilities, below). Social Security has no rule: the German list leaves a pension (Rente) to the person too.
  block("taxes", "both", {
    "hm revenue & customs": 2, "hm revenue and customs": 3, "hmrc": 1, "internal revenue service": 5, "irs": 4,
    "usataxpymt": 6,
  }),
  block("taxes", "in", { "tax refund": 1 }),
  block("taxes", "out", { "income tax": 2, "property tax": 3, "self assessment": 1 }),
  // A car hire names "rent" too: the longer name covers the rent phrase inside it.
  block("travel", "out", { "car hire": 4, "car rental": 3, "rent a car": 1, "rent-a-car": 2 }),
  // Large landlords and student halls by name, both ways (a deposit comes back from them).
  block("rent", "both", {
    "avalonbay": 7, "clarion housing": 4, "equity residential": 8, "greystar": 6, "iq student accommodation": 2,
    "peabody trust": 5, "student roost": 3, "unite students": 1,
  }),
  block("rent", "out", {
    "halls of residence": 8, "housing association": 10, "letting agent": 6, "letting agents": 7, "lettings": 5,
    "monthly rent": 2, "rent payment": 1, "rent pmt": 4, "room rent": 3, "student accommodation": 9,
  }),
  // Water and energy companies, and the TV licence (sorted where the German Rundfunkbeitrag is).
  block("utilities", "both", {
    "affinity water": 10, "anglian water": 4, "british gas": 15, "comed": 34, "con ed": 27, "con edison": 26,
    "consolidated edison": 25, "consumers energy": 38, "dominion energy": 32, "dte energy": 37, "duke energy": 31,
    "dwr cymru": 12, "ecotricity": 23, "edf energy": 16, "eversource": 40, "georgia power": 35, "national grid": 33,
    "northumbrian water": 9, "ovo energy": 17, "pacific gas and electric": 30, "pepco des": 42,
    "pepco payment": 43, "pepco paymentus": 44, "pg&e": 28, "pgande": 29, "pseg": 36,
    "scottish power": 18, "scottish water": 14, "scottishpower": 19, "severn trent": 2, "shell energy": 20,
    "so energy": 21, "south east water": 11, "south west water": 7, "southern california edison": 39,
    "southern water": 6, "thames water": 1, "tv licensing": 24, "united utilities": 3, "utility warehouse": 22,
    "welsh water": 13, "wessex water": 8, "xcel energy": 41, "yorkshire water": 5,
  }),
  block("utilities", "out", {
    "council tax": 1, "ctax": 2, "tv licence": 3, "water bill": 4, "water department": 8, "water dept": 7,
    "water rates": 5, "water utility": 6,
  }),
  block("internet-phone", "both", {
    "at&t": 19, "at&t mobility": 32, "at&t wireless": 33, "att bill payment": 34, "att mobile": 35, "att mobility": 30,
    "att wireless": 31, "boost mobile": 27, "bt group": 1, "centurylink": 25, "charter communications": 22,
    "comcast": 17, "community fibre": 7, "cox communications": 23, "cricket wireless": 26, "ee limited": 14,
    "ee ltd": 15, "frontier communications": 24, "giffgaff": 10, "hutchison 3g": 16, "hyperoptic": 6, "metropcs": 29,
    "mint mobile": 28, "plusnet": 5, "sky broadband": 8, "sky mobile": 9, "smarty mobile": 12, "talktalk": 4,
    "tesco mobile": 11, "verizon": 20, "virgin media": 2, "virgin mobile": 3, "voxi": 13, "vzwrlss": 21, "xfinity": 18,
  }),
  // The DVLA collects vehicle tax (sorted where the German Kfz-Steuer is). Exxon sells fuel in the US; the German list
  // knows it only from its shops. Any "gas station" is fuel. A grocery chain's fuel station and pharmacy are read by the
  // words beside the chain's name (MOVES).
  block("car-fuel", "both", { "dvla": 1, "exxon": 2, "exxonmobil": 3 }),
  block("car-fuel", "out", { "gas station": 2, "vehicle tax": 1 }),
  // The forms banks print for the big grocery chains: "SAINSBURYS S/MKTS", "WM MORRISONS", "WHOLEFDS MKT",
  // "TRADER JOE S #130", "WAL-MART #1234", "WM SUPERCENTER #1234", "COSTCO WHSE #0123", "GIANT FOOD #0123"; the
  // warehouse clubs, whose names NSI also gives their fuel stations: "BJS WHOLESALE CLUB 0437", "BJS FUEL #0437",
  // "SAMS CLUB #8123".
  block("groceries", "both", {
    "albertsons": 18, "asda": 2, "bj's": 30, "bj's wholesale": 27, "co-op food": 6, "co-op group food": 5,
    "coop food": 7, "costco": 15, "giant eagle": 22, "giant food": 21, "h-e-b": 20, "iceland foods": 8, "kroger": 14,
    "m&s food": 10, "m&s simply food": 9, "meijer": 19, "morrisons": 4, "publix": 17, "safeway": 16, "sainsbury's": 1,
    "sam's club": 28, "samsclub": 29, "trader joe's": 11, "waitrose": 3, "wal-mart": 24, "walmart": 23,
    "wegmans": 26, "whole foods": 12, "wholefds": 13, "wm supercenter": 25,
  }),
  block("drugstore", "both", {
    "boots the chemist": 1, "boots the chemists": 2, "cvs pharmacy": 4, "duane reade": 8, "rite aid": 7,
    "superdrug": 3, "walgreen": 6, "walgreens": 5,
  }),
  // Online shops of the chains above: "TARGET.COM", "WALMART.COM".
  block("shopping", "both", {
    "argos": 1, "home bargains": 2, "john lewis & partners": 3, "johnlewis.com": 4, "macy's": 7, "target.com": 5,
    "walmart.com": 6,
  }),
  block("household", "both", { "b&q": 1, "home depot": 3, "screwfix": 2 }),
  block("electronics", "both", { "currys pc world": 1 }),
  block("clothes", "both", { "next directory": 2, "next retail": 1, "tj maxx": 3 }),
  block("coffee-snacks", "both", { "costa coffee": 1 }),
  // BJ's Restaurants is no BJ's Wholesale Club: the longer name covers "bj's" inside it.
  block("eating-out", "both", { "bj's brewhouse": 2, "bj's restaurant": 3, "bj's restaurants": 4, "greggs": 1 }),
  // Platforms that pay their riders and drivers: only money out.
  block("eating-out", "out", { "doordash": 2, "grubhub": 3, "just eat": 1 }),
  block("taxi-sharing", "out", { "lyft": 1 }),
  block("bus-train", "both", {
    "amtrak": 6, "avanti west coast": 5, "first bus": 11, "firstbus": 12, "lner": 4, "mbta": 8, "mta nyct": 13,
    "national rail": 3,
    "nj transit": 7, "septa": 9, "tfl": 1, "transport for london": 2, "wmata": 10,
  }),
  block("travel", "both", {
    "alaska airlines": 6, "american airlines": 1, "delta air lines": 2, "jet2": 8, "jet2holidays": 9, "jetblue": 5,
    "southwest airlines": 4, "united airlines": 3, "virgin atlantic": 7,
  }),
  block("insurance", "both", {
    "admiral insurance": 5, "allstate": 3, "aviva": 6, "blue cross blue shield": 11, "churchill insurance": 8,
    "direct line": 7, "geico": 1, "hastings direct": 9, "humana inc": 12, "humana insurance": 13,
    "liberty mutual": 10, "progressive insurance": 4,
    "state farm": 2,
  }),
  block("subscriptions", "both", { "hulu": 2, "sky digital": 1, "sling tv": 3 }),
  block("fees", "out", {
    "foreign transaction fee": 3, "monthly service fee": 1, "non-sterling transaction fee": 4, "overdraft fee": 2,
  }),
  block("donations", "both", { "american red cross": 3, "british red cross": 2, "cancer research uk": 1 }),
];

/**
 * Chains whose name is also a common word, a place or a person's name: they count only as the whole merchant name or
 * followed by a branch number ("TARGET 00012345", "BOOTS 1234", "ICELAND 0123"), never inside a longer text ("Target
 * erreicht", "boots for the trip"). For payments imported under a GBP or USD home a branch number may have up to
 * eight digits, as US card lines print store numbers that long.
 */
export const MERCHANTS: readonly Block[] = [
  block("groceries", "both", { "co-op": 3, "giant": 2, "iceland": 1, "ralphs": 4 }),
  block("drugstore", "both", { "boots": 1, "cvs": 2 }),
  block("shopping", "both", { "kohls": 2, "sears": 3, "target": 1 }),
  // A person can carry this name too: only money out.
  block("shopping", "out", { "john lewis": 1 }),
  block("household", "both", { "lowes": 1 }),
  block("hobbies", "both", { "michaels": 1 }),
  block("clothes", "both", { "marshalls": 1, "matalan": 2, "schuh": 3 }),
  block("electronics", "both", { "currys": 1 }),
  block("coffee-snacks", "both", { "costa": 1 }),
  block("car-fuel", "both", { "chevron": 1 }),
  block("internet-phone", "both", { "bt": 1, "ee": 2, "spectrum": 4, "three": 3 }),
  block("entertainment", "both", { "odeon": 1 }),
  block("bus-train", "both", { "greyhound": 1, "stagecoach": 2 }),
];

/** Every English merchant has numbered branches. */
export const NO_BRANCHES: readonly string[] = [];
