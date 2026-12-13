import type { EntityDecoderOptions, XMLParser } from "fast-xml-parser";

// Which references the XML readers decode. Payment ids are made from the decoded text, so this rule decides the ids a
// file gets. It is fast-xml-parser 4's rule, kept with version 5: the five predefined entities and the decimal and
// lowercase-x hexadecimal references to the same five characters, decoded in one pass, so `&amp;lt;` reads as `&lt;`.
// Every other reference stays as written: `&#228;`, `&#X26;`, `&#038;`, `&#x3c;`, `&nbsp;`. Version 5's own decoder
// takes only the five names, which would change the text, and the ids, of a file written with `&#38;`.
const characters: Readonly<Record<string, string>> = {
  amp: "&", "#38": "&", "#x26": "&",
  lt: "<", "#60": "<", "#x3C": "<",
  gt: ">", "#62": ">", "#x3E": ">",
  quot: "\"", "#34": "\"", "#x22": "\"",
  apos: "'", "#39": "'", "#x27": "'",
};
const reference = /&(amp|#38|#x26|lt|#60|#x3C|gt|#62|#x3E|quot|#34|#x22|apos|#39|#x27);/g;

export const decodeXmlReferences = (text: string): string =>
  text.includes("&") ? text.replace(reference, (_, name: string) => characters[name]) : text;

const declares = (): never => { throw new Error("This XML file declares its own entities."); };

/** The decoder every XMLParser in the readers uses (`entityDecoder`). The parser calls it for text and attribute
 * values, not for CDATA. The readers never expand entities a file declares: `parseXml` refuses such a file before
 * parsing, and the decoder refuses any declaration the parser hands it as well. */
export const xmlEntities: EntityDecoderOptions = {
  setExternalEntities() {},
  addInputEntities(entities) { if (Object.keys(entities ?? {}).length) declares(); },
  reset() {},
  decode: decodeXmlReferences,
  setXmlVersion() {},
};

/** Parses a bank file's XML. A file that declares its own entities is refused by its text: the parser's DOCTYPE
 * reader leaves some declarations out (one whose value holds `&`), so what it reports is not enough to go by. */
export function parseXml(parser: XMLParser, text: string): any {
  if (/<!ENTITY/i.test(text)) declares();
  return parser.parse(text);
}
