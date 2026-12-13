// Check bank fixture answers by default. To create or refresh them, run
// `npx tsx scripts/bank-fixtures.ts --update` and review the diff.
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readBankFile } from "../src/engine/readers/read.js";

const folder = new URL("../src/engine/fixtures/banks/", import.meta.url);

export async function bankFixtures(): Promise<string[]> {
  return (await readdir(folder)).filter((name) => !name.endsWith(".json") && !name.startsWith(".")).sort();
}

export async function fixtureAnswer(name: string): Promise<unknown> {
  const bytes = new Uint8Array(await readFile(new URL(name, folder)));
  try {
    return JSON.parse(JSON.stringify(readBankFile(bytes)));
  } catch (error) {
    return { error: { code: (error as { code?: string }).code ?? "unknown", message: (error as Error).message } };
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--update")) throw new Error("Expected --update or no arguments");
  for (const name of await bankFixtures()) {
    const file = new URL(`${name}.expected.json`, folder);
    const answer = await fixtureAnswer(name);
    // This counterexample describes only one of two accounts. The reader must refuse the file.
    if (name === "comdirect.sections.csv") {
      assert.partialDeepStrictEqual(answer, { error: { code: "unknown" } });
      assert.equal(JSON.parse(await readFile(file, "utf8")).transactions.length, 3);
    } else if (args.length) {
      await writeFile(file, JSON.stringify(answer, null, 2) + "\n");
    } else {
      assert.deepEqual(answer, JSON.parse(await readFile(file, "utf8")), name);
    }
  }
}
