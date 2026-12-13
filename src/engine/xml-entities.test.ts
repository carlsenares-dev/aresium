import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { XMLParser } from "fast-xml-parser";
import { bundleEngine } from "../../scripts/build-engine.js";
import { bankCamt, bankZip } from "../../eval/files/make-containers.js";
import * as engine from "./index.js";
import { decodeXmlReferences, xmlEntities } from "./readers/xml-entities.js";

const context = createContext({});
runInContext(await bundleEngine(), context);
const engines = [engine, context.AresiumEngine as typeof engine];
const json = (v: unknown) => JSON.parse(JSON.stringify(v));

test("XML references: the five predefined entities and decimal or lowercase-x references to them, decoded in one pass", () => {
  assert.equal(decodeXmlReferences("&amp; &#38; &#x26; &lt; &#60; &#x3C; &gt; &#62; &#x3E; &quot; &#34; &#x22; &apos; &#39; &#x27;"),
    "& & & < < < > > > \" \" \" ' ' '");
  assert.equal(decodeXmlReferences("&amp;lt; &#38;#38; &amp;amp; &lt;amp;"), "&lt; &#38; &amp; <amp;");
  const asWritten = "&#228; &#xE4; &#X26; &#038; &#x3c; &nbsp; &euro; &unknown; &#0; & &;";
  assert.equal(decodeXmlReferences(asWritten), asWritten);
});

test("XML references are decoded in text and attributes, never inside CDATA", () => {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, entityDecoder: xmlEntities });
  assert.deepEqual(parser.parse('<a b="&#38;&#228;">&#60;<![CDATA[&#38;]]>&#x3E;</a>').a, { "@_b": "&&#228;", "#text": "<&#38;>" });
});

const ustrd = (xml: string, text: string) => xml.replace(/<Ustrd>[^<]*<\/Ustrd>/, `<Ustrd>${text}</Ustrd>`);

test("CAMT text written with numeric references to the five XML characters reads, and gets ids, as with named ones", () => {
  const named = ustrd(bankCamt([0]), "Öl &amp; Süßwaren &lt;receipt&gt; &quot;Fiktiv&quot;");
  const numeric = ustrd(bankCamt([0]), "Öl &#38; Süßwaren &#x3C;receipt&#62; &#34;Fiktiv&#x22;");
  for (const reader of engines) {
    const file = json(reader.readBankFile(new TextEncoder().encode(named)));
    assert.match(file.transactions[0].description, /Öl & Süßwaren <receipt> "Fiktiv"/);
    assert.deepEqual(json(reader.readBankFile(new TextEncoder().encode(numeric))), file);
    assert.deepEqual(json(reader.parseCamt(numeric)), json(reader.parseCamt(named)));
  }
});

test("CAMT: a DOCTYPE that declares entities is refused, alone or in a ZIP; one without declarations reads as without it", () => {
  const plain = bankCamt([0]);
  // The second declaration's value holds a reference, which the parser's DOCTYPE reader leaves out of what it reports.
  const declared = ['<!DOCTYPE Document [<!ENTITY shop "Fiktiv Markt">]>', '<!DOCTYPE Document [<!ENTITY shop "Fiktiv &amp; Markt">]>']
    .map((doctype) => doctype + ustrd(plain, "&shop;"));
  const bare = "<!DOCTYPE Document>" + plain;
  for (const reader of engines) {
    for (const xml of declared) {
      assert.throws(() => reader.readBankFile(new TextEncoder().encode(xml)), { code: "camt" });
      assert.throws(() => reader.parseCamt(xml), /declares its own entities/);
      assert.throws(() => reader.readBankFile(bankZip({ "bank.xml": xml })), { code: "camt" });
      assert.throws(() => reader.readBankFile(bankZip({ "day1.xml": xml, "day2.xml": bankCamt([1]) })), { code: "camt" });
    }
    assert.deepEqual(json(reader.readBankFile(new TextEncoder().encode(bare))), json(reader.readBankFile(new TextEncoder().encode(plain))));
  }
});
