// Payment ids that stay the same when the same file, or an overlapping period, is imported again.
//
// The bank reference or a hash of the booking fields identifies the payment. Callers store these ids.
// Each format fixes the fields and their precision so overlapping statements can be imported together.
//
// Two identical bookings on one day need distinct ids. The first takes the plain id. The second hashes the
// same fields with "|2", and so on. Occurrences agree when both files cover the complete booking day.
import { sha1 } from "./compat/sha1.js";

export const hashId = (fields: string) => sha1(fields).slice(0, 24);

export type IdCandidate = { id: string; fields: string };

// The final ids: an id seen before in this file becomes the hash of its fields plus its occurrence number.
export function withOccurrences(candidates: IdCandidate[]): string[] {
  const seen = new Map<string, number>();
  return candidates.map(({ id, fields }) => {
    const occurrence = (seen.get(id) ?? 0) + 1;
    seen.set(id, occurrence);
    return occurrence === 1 ? id : hashId(`${fields}|${occurrence}`);
  });
}

// Hash ids for bookings without a bank reference.
export const bookingIds = (fields: string[]) => withOccurrences(fields.map((f) => ({ id: hashId(f), fields: f })));
