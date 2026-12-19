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

const enc = (text: string) => new TextEncoder().encode(text);
const noRef = (xml: string) => xml.replace(/<AcctSvcrRef>[^<]*<\/AcctSvcrRef>/g, "");

// Version 5's DOCTYPE reader follows the quotes in a DOCTYPE, version 4's did not, so the two end it at different places
// and read different statements from this file (A or B). Any DOCTYPE is refused, so neither is read.
function quotesPastTheDoctype(): string {
  const A = noRef(bankCamt([0])), B = noRef(bankCamt([1]));
  const inner = (x: string) => x.replace(/^<Document[^>]*>/, "").replace(/<\/Document>$/, "");
  const open = /^<Document[^>]*>/.exec(A)![0];
  return `<!DOCTYPE Document '><!-- '>${open}<BkToCstmrStmt>${inner(inner(A).replace(/^<BkToCstmrStmt>/, "")
    .replace(/<\/BkToCstmrStmt>$/, ""))}<X><!-- -->${B}<!-- '></X></BkToCstmrStmt></Document> -->`;
}

test("CAMT: any DOCTYPE is refused, alone or in a ZIP, with or without declarations", () => {
  const plain = bankCamt([0]);
  const refused = [
    "<!DOCTYPE Document>" + plain, // also pins that the parser hands every DOCTYPE to the decoder
    '<!DOCTYPE Document SYSTEM "camt.dtd">' + plain,
    "<!DOCTYPE Document []>" + plain,
    '<!DOCTYPE Document [<!ENTITY shop "Fiktiv Markt">]>' + ustrd(plain, "&shop;"),
    // A declaration whose value holds a reference, which the parser leaves out of what it hands the decoder.
    '<!DOCTYPE Document [<!ENTITY shop "Fiktiv &amp; Markt">]>' + ustrd(plain, "&shop;"),
    quotesPastTheDoctype(),
  ];
  for (const reader of engines) for (const xml of refused) {
    assert.throws(() => reader.readBankFile(enc(xml)), { code: "camt" });
    assert.throws(() => reader.readCamt(xml), { code: "camt" });
    assert.throws(() => reader.parseCamt(xml), { name: "BankFileError", code: "camt" });
    assert.throws(() => reader.readBankFile(bankZip({ "bank.xml": xml })), { code: "camt" });
    assert.throws(() => reader.readBankFile(bankZip({ "day1.xml": xml, "day2.xml": bankCamt([2]) })), { code: "camt" });
  }
});

test("CAMT: DOCTYPE and ENTITY text inside a comment or CDATA is read as text", () => {
  const plain = bankCamt([0]);
  const read = (reader: typeof engine, xml: string) => json(reader.readBankFile(enc(xml)));
  const declaration = '<!DOCTYPE d [<!ENTITY shop "x">]>';
  for (const reader of engines) {
    for (const note of ['<!ENTITY shop "x">', declaration]) {
      assert.deepEqual(read(reader, plain.replace("<Ntry>", `<!-- ${note} --><Ntry>`)), read(reader, plain));
      const cdata = read(reader, ustrd(plain, `<![CDATA[Ref ${note}]]>`));
      assert.ok(cdata.transactions[0].description.includes(`Ref ${note}`), cdata.transactions[0].description);
      const escaped = `Ref ${note}`.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      assert.deepEqual(cdata, read(reader, ustrd(plain, escaped)));
    }
  }
});

test("CAMT readers take text: bytes passed to them are refused", () => {
  const plain = bankCamt([0]);
  for (const reader of engines) for (const bytes of [enc(plain), Buffer.from(plain)]) {
    assert.throws(() => reader.readCamt(bytes as unknown as string), { code: "camt" });
    assert.throws(() => reader.parseCamt(bytes as unknown as string), { name: "BankFileError", code: "camt" });
  }
});
