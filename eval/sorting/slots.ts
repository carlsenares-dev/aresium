/** Slot numbers fix the order for seeded choices and tie breaks independently of spelling. */
export function slots(entries: Record<string, number>): string[] {
  const values = Object.keys(entries).sort((a, b) => entries[a] - entries[b]);
  if (values.some((name, i) => entries[name] !== i)) throw new Error("Slots must be consecutive from zero");
  return values;
}
