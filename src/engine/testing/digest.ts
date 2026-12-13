import { createHash } from "node:crypto";

export function fixtureDigest(value: unknown): string {
  const json = JSON.stringify(value, (_key, item) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
    }
    return item;
  });
  return createHash("sha256").update(json).digest("hex");
}
