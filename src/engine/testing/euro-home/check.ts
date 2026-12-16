// Check both calls for the same JSON or error and return the result without a home currency. A caller can project
// the JSON for the balance series exception when a source without a phone ledger contains foreign bookings.
import assert from "node:assert/strict";

type Outcome<T> = { value: T } | { error: unknown };

function run<T>(call: () => T): Outcome<T> {
  try { return { value: call() }; } catch (error) { return { error }; }
}

const message = (error: unknown) => (error instanceof Error ? `${error.constructor.name}: ${error.message}` : String(error));

export let checkedCalls = 0;

export function sameWithEuroHome<T>(name: string, plain: () => T, euro: () => T,
  project: (value: T) => unknown = (value) => value): T {
  const without = run(plain);
  const withEuro = run(euro);
  checkedCalls++;
  if ("error" in without) {
    assert.ok("error" in withEuro, `${name}: only the call without a home currency throws (${message(without.error)})`);
    assert.equal(message(withEuro.error), message(without.error), name);
    throw without.error;
  }
  assert.ok(!("error" in withEuro), `${name}: only the call with homeCurrency "EUR" throws (${"error" in withEuro ? message(withEuro.error) : ""})`);
  assert.deepEqual(JSON.parse(JSON.stringify(project(withEuro.value)) ?? "null"), JSON.parse(JSON.stringify(project(without.value)) ?? "null"),
    `${name}: homeCurrency "EUR" differs from none`);
  return without.value;
}
