import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import names from "../../eval/sorting/person-names.json" with { type: "json" };
import * as germanLists from "../../scripts/shop-list.de.js";
import * as englishLists from "../../scripts/shop-list.en.js";
import { DEFAULT_CATEGORIES, sortPayments } from "./index.js";
import { byPriority } from "./sorting/shop-matcher.js";

function ordered(label: string, names: readonly string[]) {
  const lower = names.map((name) => name.toLowerCase());
  // Compare Unicode scalar values, including characters outside the BMP.
  const key = (s: string) => Array.from(s, (c) => c.codePointAt(0)!.toString(16).padStart(6, "0")).join("");
  for (let i = 1; i < names.length; i++) {
    assert.ok(key(lower[i - 1]) <= key(lower[i]), `${label}: ${names[i - 1]} precedes ${names[i]}`);
  }
}

test("shop names are alphabetical within each priority block", () => {
  for (const lists of [germanLists, englishLists]) {
    for (const [label, list] of Object.entries(lists)) {
      if (label === "RULES" || label === "MERCHANTS" || typeof list !== "object") continue;
      ordered(label, Array.isArray(list) ? list : Object.keys(list));
    }
    for (const [category, names, , ranks] of [...lists.RULES, ...lists.MERCHANTS]) {
      ordered(category, names);
      assert.deepEqual([...ranks].sort((a, b) => a - b), names.map((_, i) => i + 1));
    }
  }
});

// Check module-private arrays, sets and map keys without exposing them through the engine.
test("sorting vocabulary follows lowercase code point order", () => {
  for (const file of ["towns", "shop-identity", "shop-words", "local-places", "payment-purpose", "sort",
    "trade-republic", "../../../scripts/build-shop-list", "../../../eval/sorting/name-hints",
    "../../../eval/sorting/person-names", "../../../eval/sorting/mapping", "../../../eval/sorting/render"]) {
    const source = readFileSync(new URL(`./sorting/${file}.ts`, import.meta.url), "utf8");
    const visit = (node: ts.Node) => {
      if (ts.isArrayLiteralExpression(node) && node.elements.length && (ts.isVariableDeclaration(node.parent)
        || ts.isNewExpression(node.parent) || ts.isPropertyAccessExpression(node.parent))) {
        const keys = node.elements.map((item) => ts.isArrayLiteralExpression(item) ? item.elements[0] : item);
        if (keys.every(ts.isStringLiteral)) ordered(file, keys.map((k) => k.text));
      }
      if (ts.isNoSubstitutionTemplateLiteral(node) && ts.isPropertyAccessExpression(node.parent)
        && node.parent.name.text === "split") ordered(file, node.text.split(/\s+/));
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        const arg = name === "words" ? node.arguments[0] : name === "map" ? node.arguments[1] : undefined;
        if (arg && ts.isStringLiteral(arg)) ordered(file, arg.text.split(" "));
      }
      if (ts.isObjectLiteralExpression(node) && ts.isCallExpression(node.parent)
        && node.parent.expression.getText() === "slots") {
        ordered(file, node.properties.map((p) => p.name!.getText().replaceAll('"', "")));
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true), visit);
  }
});

test("tie priority and provider identity are independent of spelling order", () => {
  assert.deepEqual(byPriority(["shop", ["a", "b"], "both", [2, 1]]), ["b", "a"]);
  assert.deepEqual(sortPayments([{ counterparty: "Uber Eats Digital Order", amount: -12 }], {
    categories: DEFAULT_CATEGORIES, learned: { "uber eats": "groceries" },
  }), [{ categoryId: "groceries", source: "learned" }]);
});

test("evaluation names follow spelling order and each replacement has a unique slot", () => {
  for (const [label, pool] of Object.entries(names)) {
    if (typeof pool === "string") continue;
    if (Array.isArray(pool)) ordered(label, pool);
    else {
      ordered(label, Object.keys(pool));
      assert.deepEqual(Object.values(pool).sort((a, b) => a - b), Object.keys(pool).map((_, i) => i));
    }
  }
});
