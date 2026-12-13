import type { EntityDecoderOptions } from "fast-xml-parser";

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

/** The decoder every XMLParser in the readers uses (`entityDecoder`). The parser calls it for text and attribute
 * values, not for CDATA. A DOCTYPE that declares entities stops the parse, which the readers report as a file they
 * cannot read: the readers never expand declared entities. */
export const xmlEntities: EntityDecoderOptions = {
  setExternalEntities() {},
  addInputEntities(entities) {
    if (Object.keys(entities ?? {}).length) throw new Error("This XML file declares its own entities.");
  },
  reset() {},
  decode: decodeXmlReferences,
  setXmlVersion() {},
};
