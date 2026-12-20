import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_CATEGORIES, CATEGORY_LOOK, DEFAULT_CATEGORIES, categoryLook, CUSTOM_CATEGORY_LOOK } from "./categories.js";

test("every default and built-in category has a look with a hex colour", () => {
  for (const category of [...DEFAULT_CATEGORIES, ...BUILT_IN_CATEGORIES]) {
    const look = CATEGORY_LOOK[category.id];
    assert.ok(look, `no look for ${category.id}`);
    assert.match(look.color, /^#[0-9A-F]{6}$/);
    assert.ok(look.icon.length > 0);
  }
  assert.equal(Object.keys(CATEGORY_LOOK).length, DEFAULT_CATEGORIES.length + BUILT_IN_CATEGORIES.length);
});

test("an unknown (custom) category gets the neutral look", () => {
  assert.deepEqual(categoryLook("custom:abc"), CUSTOM_CATEGORY_LOOK);
});

// Distance between two colours in Oklab, times 100 (sRGB hex in, Björn Ottosson's Oklab).
function oklabDistance(first: string, second: string): number {
  const lab = (hex: string): [number, number, number] => {
    const channel = (offset: number) => {
      const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const [r, g, b] = [channel(1), channel(3), channel(5)];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [a, b] = [lab(first), lab(second)];
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

test("every category has a colour of its own", () => {
  const colours = Object.values(CATEGORY_LOOK).map((look) => look.color);
  assert.equal(new Set(colours).size, colours.length);
});

test("the categories that most often fill a month's bar are far apart", () => {
  const often = ["rent", "groceries", "eating-out"];
  for (const [index, first] of often.entries()) {
    for (const second of often.slice(index + 1)) {
      const distance = oklabDistance(CATEGORY_LOOK[first].color, CATEGORY_LOOK[second].color);
      assert.ok(distance >= 15, `${first} and ${second} are ${distance.toFixed(1)} apart`);
    }
  }
  const usual = ["rent", "groceries", "eating-out", "savings-investing", "insurance", "shopping", "travel", "cash",
    "car-fuel", "clothes", "utilities", "internet-phone", "subscriptions", "health", "household", "going-out"];
  for (const [index, first] of usual.entries()) {
    for (const second of usual.slice(index + 1)) {
      const distance = oklabDistance(CATEGORY_LOOK[first].color, CATEGORY_LOOK[second].color);
      assert.ok(distance >= 8, `${first} and ${second} are ${distance.toFixed(1)} apart`);
    }
  }
});
