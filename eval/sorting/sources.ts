export type Tags = Record<string, string>;

// Only classification facts survive into the versioned set. Contact/address/operator/person tags never do.
export function cleanTags(tags: Tags): Tags {
  return Object.fromEntries(Object.entries(tags).filter(([key]) => ["shop", "amenity", "healthcare", "leisure", "tourism", "office", "cuisine", "sport"].includes(key)));
}
export { anonymisePersonNames as anonymise } from "./person-names.js";
