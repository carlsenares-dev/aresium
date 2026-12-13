import { slots } from "./slots.js";
import vocabulary from "./person-names.json" with { type: "json" };
import { hash } from "./model.js";

const key = (word: string) => word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/ß/g, "ss").replace(/ł/g, "l").replace(/đ/g, "d").replace(/ı/g, "i");
const keys = (words: string[]) => new Set(words.flatMap((word) => [key(word),
  key(word.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue"))]));
// The seed selects a slot in the filtered pool. Spelling order is independent of slot assignment.
const firstPool = slots(vocabulary.replacementFirstNames), surnamePool = slots(vocabulary.replacementSurnames);
const firstNames = keys(vocabulary.firstNames), surnames = keys(vocabulary.surnames);
const ambiguousFirst = keys(vocabulary.ambiguousFirstNames), ambiguousLast = keys(vocabulary.ambiguousSurnames);
const words = (value: string) => new Set(value.split(" ").map(key));
const titles = words("doktor dr frau fräulein herr madame mme monsieur mr mrs ms prof professor professorin");
const qualifications = words("c dent dipl h habil hc hum ing med nat phil rer sc");
const owners = words("eigentuemer eigentümer inh inhaber inhaberin owner");
const softOwners = words("bei chez da");
const firstOwners = words("zum zur");
const ownerPhrases = words("amici casa dort due famiglia gli hier ici il la le les lo mamma moi nang nous papa quattro toi tre tutti uno vous");
const businessWords = words("apotheke arzt arztpraxis atelier autohaus autoservice autowerkstatt backerei backhaus backstube baeckerei bar barber barbershop beauty bestattungen bistro blumen blumenhaus blumenladen buchhandlung buchhaus bäcker bäckerei bäckerei bücherhaus cafe cafeteria caffè café campus cuisine deli doener döner elektro fahrrad fahrradladen fahrschule fleischerei food friseur friseursalon frisör galeria galerie gasthaus gasthof gemeinschaftspraxis gemüse getränke grill haarmoden haarstudio hofladen hostel hotel hörakustik imbiss institut juwelier kantine kiosk konditorei kosmetik lebensmittel maler metzgerei mode modehaus möbel möbelhaus nagelstudio noodle noodles obst optik optiker osteria pension pho physiotherapie pizza pizzeria praxis praxisgemeinschaft privatpraxis pub ramen rechtsanwalt rechtsanwälte reformhaus reinigung reisebüro restaurant ristorante salon sanitätshaus schlosserei schneiderei schuhe schuhhaus schuhladen schuhmacherei schule steuerberater streetfood studio suiten suites supermarkt sushi tanzschule tapas taqueria taverna taverne trattoria uhrmacher universität weinhandlung werkstatt zahnarzt zahnarztpraxis ärztegemeinschaft");
const legal = words("ag and co e ek et ev gbr gmbh junior k kg nachfolger ohg partner partners se senior sohn söhne tochter töchter ug und");
const locationWords = words("am an auf beim dem den der des im in ueber unter vom von zu zum zur über");
const particles = words("al ben bin da de del della di el ibn van von");
const institutions = words("campus gymnasium hochschule institut kantine schule universität");
const personalServices = words("arzt arztpraxis barber beauty bäckerei friseur friseursalon frisör haarmoden haarstudio kosmetik metzgerei optik optiker physiotherapie praxis salon zahnarzt zahnarztpraxis ärzte");
const placeWords = words("athina berlin bremen firenze hamburg koeln köln leipzig milano naples napoleone napoli olympia paris roma rome sofia venedig venezia");
const imagery = words("alma alte alter asia bella china flora gold goldene goldener grosse grosser groß große großer gruene gruener grüne grüner himmel india indisch jade klein kleine kleiner lotus luna neue neuer rosa rose rote roter royal sakura schwarze schwarzer silber sonne stella stern sternchen thai vietnam vietnamese weisse weisser weiße weißer");

type NameKind = "first" | "surname";
type Token = { value: string; stem: string; key: string; suffix: string; start: number; end: number; kind?: NameKind; protected: boolean };
function tokensOf(name: string): Token[] {
  return [...name.matchAll(/[\p{L}\p{M}]+(?:['’ʼ][sS])?/gu)].map((match) => {
    const value = match[0];
    let stem = value, suffix = "";
    const possessive = value.match(/['’ʼ][sS]$/u);
    if (possessive) { suffix = possessive[0]; stem = value.slice(0, -suffix.length); }
    else if (/[sS]$/u.test(value) && (firstNames.has(key(value.slice(0, -1))) || surnames.has(key(value.slice(0, -1))))
      && !firstNames.has(key(value)) && !surnames.has(key(value))) { stem = value.slice(0, -1); suffix = value.slice(-1); }
    return { value, stem, key: key(stem), suffix, start: match.index!, end: match.index! + value.length, protected: false };
  });
}
function protectLocations(tokens: Token[], name: string) {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!/(?:strasse|straße|str|weg|platz|allee|gasse|ufer|ring|chaussee)$/u.test(token.key)) continue;
    // A compound street name is one word; a hyphenated/spaced street can contain personal-name words.
    token.protected = true;
    if (/^(?:strasse|straße|str|weg|platz|allee|gasse|ufer|ring|chaussee)$/u.test(token.key)
      || (i > 0 && /^[\s-]+$/u.test(name.slice(tokens[i - 1].end, token.start)) && name.slice(tokens[i - 1].end, token.start).includes("-"))) {
      for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
        if (businessWords.has(tokens[j].key) || locationWords.has(tokens[j].key)) break;
        if (!/^[\s.-]+$/u.test(name.slice(tokens[j].end, tokens[j + 1].start))) break;
        tokens[j].protected = true;
      }
    }
  }
  // A public institutional/place name is not its owner's identity.
  for (let i = 1; i < tokens.length; i++) {
    if (!institutions.has(tokens[i].key)) continue;
    if (i >= 2 && name.slice(tokens[i - 2].end, tokens[i - 1].start) === "-") {
      tokens[i - 2].protected = true;
      tokens[i - 1].protected = true;
    }
  }
  // Ordinary literary business imagery is not a private pair of owners.
  if (/^max\s+(?:und|&)\s+moritz$/iu.test(name.trim())) for (const token of tokens) token.protected = true;
}
const known = (token: Token) => firstNames.has(token.key) || surnames.has(token.key);
const boundary = (token: Token) => token.protected || businessWords.has(token.key) || legal.has(token.key) || locationWords.has(token.key);
function assign(tokens: Token[], index: number, kind: NameKind) {
  const token = tokens[index];
  if (token && !token.protected && !businessWords.has(token.key) && !legal.has(token.key)) token.kind = kind;
}
export function anonymisePersonNames(name: string, salt: string, brandNames: ReadonlySet<string>): { name: string; changed: boolean } {
  if (brandNames.has(name.normalize("NFC").toLowerCase().trim())) return { name, changed: false };
  const tokens = tokensOf(name);
  protectLocations(tokens, name);

  // Strong titles/owner markers also identify out-of-vocabulary names. Qualifications are not personal names.
  for (let i = 0; i < tokens.length; i++) {
    if (!titles.has(tokens[i].key) && !owners.has(tokens[i].key)) continue;
    let start = i + 1;
    while (start < tokens.length && (titles.has(tokens[start].key) || qualifications.has(tokens[start].key))) start++;
    if (start >= tokens.length || boundary(tokens[start])) continue;
    const next = tokens[start + 1];
    const pair = next && !boundary(next) && !titles.has(next.key) && !qualifications.has(next.key)
      && /^[\s.-]+$/u.test(name.slice(tokens[start].end, next.start));
    assign(tokens, start, firstNames.has(tokens[start].key) || pair ? "first" : "surname");
    if (pair) assign(tokens, start + 1, "surname");
  }

  // Conversational owner markers permit rare names too, while known place/restaurant phrases remain literal.
  for (let i = 0; i < tokens.length - 1; i++) {
    if (!softOwners.has(tokens[i].key)) continue;
    const candidate = tokens[i + 1];
    if (boundary(candidate) || placeWords.has(candidate.key) || imagery.has(candidate.key) || ownerPhrases.has(candidate.key)) continue;
    if (!known(candidate) && candidate.stem === candidate.stem.toLowerCase()) continue;
    assign(tokens, i + 1, surnames.has(candidate.key) && !firstNames.has(candidate.key) ? "surname" : "first");
    const last = tokens[i + 2];
    if (last && !boundary(last) && !placeWords.has(last.key) && !imagery.has(last.key) && !ownerPhrases.has(last.key)
      && /^[\s.-]+$/u.test(name.slice(candidate.end, last.start))) assign(tokens, i + 2, "surname");
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], previous = tokens[i - 1], next = tokens[i + 1];
    if (token.protected || token.kind || businessWords.has(token.key) || titles.has(token.key)
      || owners.has(token.key) || legal.has(token.key) || locationWords.has(token.key) && !(firstNames.has(token.key) && next && surnames.has(next.key))
      || qualifications.has(token.key) && previous && titles.has(previous.key)) continue;
    const personalMarker = previous && (softOwners.has(previous.key) || firstOwners.has(previous.key) && firstNames.has(token.key));
    const pairedFirst = previous?.kind === "first" || previous && firstNames.has(previous.key) && !previous.protected && !imagery.has(previous.key);
    const pairedSurname = next && surnames.has(next.key) && !next.protected && !imagery.has(token.key);
    const tradeOwner = previous && businessWords.has(previous.key);
    const standalone = tokens.length === 1;
    const ownerCompany = i === 0 && next && legal.has(next.key);
    const possessive = token.suffix !== "" && known(token);
    const context = personalMarker || pairedFirst || pairedSurname || tradeOwner || standalone || ownerCompany || possessive;

    if (placeWords.has(token.key) && !personalMarker && !pairedFirst && !possessive) continue;
    if (imagery.has(token.key) && !personalMarker && !pairedFirst && !possessive && !pairedSurname) continue;
    if (firstNames.has(token.key) && (!ambiguousFirst.has(token.key) || context)) {
      assign(tokens, i, pairedFirst && surnames.has(token.key) ? "surname" : "first");
    } else if (surnames.has(token.key) && (!ambiguousLast.has(token.key) || context)) assign(tokens, i, "surname");
  }

  // Personal-service/owner context can identify a rare surname after a first name. Unknown restaurant wording stays literal.
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind !== "first") continue;
    let next = i + 1;
    while (next < tokens.length && particles.has(tokens[next].key)) next++;
    const token = tokens[next];
    const personalContext = tokens.slice(0, i).some((previous) => personalServices.has(previous.key) || owners.has(previous.key) || softOwners.has(previous.key) || titles.has(previous.key));
    if (personalContext && token && !token.kind && !boundary(token) && !placeWords.has(token.key) && !imagery.has(token.key)
      && /^[\s.-]+$/u.test(name.slice(tokens[next - 1].end, token.start))) assign(tokens, next, "surname");
  }
  for (let i = 1; i < tokens.length; i++) {
    if (!tokens[i].kind && tokens[i - 1].kind === "surname" && name.slice(tokens[i - 1].end, tokens[i].start) === "-" && !boundary(tokens[i])) assign(tokens, i, "surname");
  }

  const originals = new Set(tokens.map((token) => token.key)), replacements = new Map<string, string>();
  const pick = (token: Token) => {
    const identity = token.kind + ":" + token.key;
    if (!replacements.has(identity)) {
      const initial = token.kind === "first" && [...token.stem].length === 1;
      const pool = (token.kind === "first" ? firstPool : surnamePool)
        .filter((value) => !originals.has(key(value)) && (!initial || !originals.has(key(value[0]))));
      if (!pool.length) throw new Error("Replacement pool exhausted");
      const offset = parseInt(hash(salt + ":" + identity).slice(0, 8), 16) % pool.length;
      replacements.set(identity, pool[offset]);
    }
    const picked = replacements.get(identity)!;
    const replacement = token.kind === "first" && [...token.stem].length === 1 ? picked[0] : picked;
    const formatted = token.stem === token.stem.toUpperCase() ? replacement.toUpperCase()
      : token.stem === token.stem.toLowerCase() ? replacement.toLowerCase() : replacement;
    return formatted + token.suffix;
  };
  let result = "", offset = 0;
  for (const token of tokens) {
    result += name.slice(offset, token.start) + (token.kind ? pick(token) : token.value);
    offset = token.end;
  }
  result += name.slice(offset);
  return { name: result, changed: result !== name };
}
