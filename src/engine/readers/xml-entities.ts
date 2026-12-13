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

const doctype = (): never => { throw new Error("This XML file has a DOCTYPE."); };

/** The decoder every XMLParser in the readers uses (`entityDecoder`). The parser calls `decode` for text and attribute
 * values, not for CDATA, and `addInputEntities` once for each DOCTYPE it reads, with or without declarations: that
 * call is where a bank file with a DOCTYPE is refused. */
export const xmlEntities: EntityDecoderOptions = {
  setExternalEntities() {},
  addInputEntities() { doctype(); },
  reset() {},
  decode: decodeXmlReferences,
  setXmlVersion() {},
};

/** Parses a bank file's XML, given as text. The parser would decode bytes by itself (as UTF-8, whatever the file's
 * encoding); the readers' own decoding in decode.ts is the only one. */
export function parseXml(parser: XMLParser, text: string): any {
  if (typeof text !== "string") throw new TypeError("XML is read from text, not bytes.");
  return parser.parse(text);
}
