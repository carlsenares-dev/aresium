import { build, type Metafile } from "esbuild";
import { builtinModules } from "node:module";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSampleSource } from "../src/engine/testing/sample-source.js";
import { buildDashboard, type DashboardSource, type Month, type SourceTxn } from "../src/engine/counting.js";

const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);

export async function bundleEngine(sourceOverrides: ReadonlyMap<string, string> = new Map()): Promise<string> {
  return (await buildBundle(sourceOverrides)).text;
}

/** The bundle with esbuild's record of which files went into it (for `enginePackages`). */
export async function bundleEngineWithMetafile(): Promise<{ text: string; metafile: Metafile }> {
  const { text, metafile } = await buildBundle(new Map(), true);
  return { text, metafile: metafile! };
}

async function buildBundle(sourceOverrides: ReadonlyMap<string, string>, metafile = false) {
  const builtins = new Set(builtinModules.map((name) => name.replace(/^node:/, "")));
  const result = await build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: ["src/engine/index.ts"],
    bundle: true,
    write: false,
    metafile,
    format: "iife",
    globalName: "__AresiumEngine",
    footer: { js: "globalThis.AresiumEngine = __AresiumEngine;" },
    platform: "browser",
    target: "es2020",
    // Same CSV parser, using its self-contained browser distribution (no Node Buffer).
    alias: { "csv-parse/sync": "csv-parse/browser/esm/sync" },
    plugins: [{
      name: "measurement-source-overrides",
      setup(build) {
        if (sourceOverrides.size) build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
          const contents = sourceOverrides.get(path);
          return contents === undefined ? undefined : { contents, loader: "ts" };
        });
      },
    }, {
      name: "reject-node-builtins",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path }) => {
          if (path.startsWith("node:") || builtins.has(path)) {
            return { errors: [{ text: `Node built-in is forbidden in the engine: ${path}` }] };
          }
          return undefined;
        });
      },
    }],
  });
  return { text: result.outputFiles[0].text, metafile: result.metafile };
}

/** A package whose code is in the engine bundle, with the licence text it ships. */
export type EnginePackage = { name: string; version: string; licence: string; homepage: string; text: string };

/** The outside packages that put code into the bundle, by esbuild's own record of it, so a new dependency shows up
 * without anyone remembering to list it. Each bundled file belongs to the nearest folder above it whose package.json
 * has a name: a package in node_modules or one linked from elsewhere (esbuild records a link's real path), and
 * aresium's own code is the repo's. Copies of one package (nested versions) are one entry when their licences are the
 * same, with all their versions. Fails when a file belongs to no package, a package ships no licence file or no plain
 * licence name, or two copies of one package have different licences: the app must show every notice it includes. */
export async function enginePackages(metafile: Metafile): Promise<EnginePackage[]> {
  const own = resolve(fileURLToPath(root));
  const folders = new Set<string>();
  for (const output of Object.values(metafile.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (bytesInOutput === 0) continue;
      const folder = await packageFolder(input, own);
      if (folder !== own) folders.add(folder);
    }
  }
  const found = await Promise.all([...folders].map(readPackage));
  const byName = new Map<string, EnginePackage>();
  for (const p of found.sort((a, b) => a.version.localeCompare(b.version, "en", { numeric: true }))) {
    const seen = byName.get(p.name);
    if (!seen) {
      byName.set(p.name, p);
    } else if (seen.text !== p.text || seen.licence !== p.licence) {
      throw new Error(`Engine package ${p.name} is bundled twice with different licences (${seen.version}, ${p.version})`);
    } else if (!seen.version.split(", ").includes(p.version)) {
      seen.version += `, ${p.version}`;
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function packageFolder(input: string, own: string): Promise<string> {
  // A file in one of esbuild's own namespaces ("(disabled):fs", "dataurl:…") has no folder to read a licence from.
  if (input.startsWith("(") || /^[a-z][\w-]*:/i.test(input)) throw new Error(`Bundled code from outside a file: ${input}`);
  for (let dir = dirname(resolve(own, input)); ; dir = dirname(dir)) {
    const manifest = await readFile(join(dir, "package.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (manifest !== undefined && typeof JSON.parse(manifest).name === "string") return dir;
    if (dirname(dir) === dir) throw new Error(`Bundled file belongs to no package: ${input}`);
  }
}

/** Licence files for bundled packages whose npm release ships none, each copied from the package's own repository.
 * Found by name and exact version, so a new release of such a package stops the build until its licence is looked at
 * again. */
const keptLicences: Record<string, string> = {
  // Publishes only src/ and README.md. Its repository's LICENSE (MIT): github.com/nodable/val-parsers at b89ecb0.
  "@nodable/entities@3.1.0": "scripts/package-licences/nodable-entities-3.1.0.txt",
};

async function readPackage(dir: string): Promise<EnginePackage> {
  const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  const file = (await readdir(dir)).find((name) => /^licen[cs]e(\.(md|txt))?$/i.test(name));
  const kept = keptLicences[`${manifest.name}@${manifest.version}`];
  if (!file && !kept) throw new Error(`Engine package ${manifest.name} ships no licence file`);
  if (typeof manifest.license !== "string" || !manifest.license) {
    throw new Error(`Engine package ${manifest.name} names no licence in its package.json`);
  }
  const repository = typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
  const homepage = String(manifest.homepage ?? repository ?? "").replace(/^git\+/, "").replace(/\.git$/, "");
  const path = file ? join(dir, file) : fileURLToPath(new URL(kept, root));
  const text = (await readFile(path, "utf8")).replace(/\r\n/g, "\n").trim();
  if (!text) throw new Error(`Engine package ${manifest.name} has an empty licence file`);
  return { name: String(manifest.name), version: String(manifest.version), licence: manifest.license, homepage, text };
}

// Entirely fictional, stable input: 5,000 transactions spanning Jan 2024–Dec 2025.
export function buildTimingSource(): DashboardSource {
  const { categories, databaseCategoryNames } = buildSampleSource();
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  const months: Month[] = Array.from({ length: 24 }, (_, i) => {
    const year = 2024 + Math.floor(i / 12), month = i % 12;
    return { key: `${year}-${pad(month + 1)}`, label: `${names[month]} ${year}`, short: names[month],
      year, month, days: new Date(Date.UTC(year, month + 1, 0)).getUTCDate(), partial: false };
  });
  const transactions: SourceTxn[] = Array.from({ length: 5000 }, (_, i) => {
    const month = months[Math.floor(i * 24 / 5000)];
    const category = categories[i % categories.length];
    const cents = 100 + (i * 7919) % 200000;
    const amount = (category.kind === "income" || i % 29 === 0 ? cents : -cents) / 100;
    return { id: `timing-${i + 1}`, date: `${month.key}-${pad(1 + i % month.days)}`, amount,
      categoryName: category.name, tags: i % 17 === 0 ? ["Travel"] : [],
      place: `Fictional Händler ${i + 1}`, city: "Sample City" };
  }).sort((a, b) => a.date.localeCompare(b.date));
  const dayNet = new Map<string, number>();
  for (const txn of transactions) dayNet.set(txn.date, (dayNet.get(txn.date) ?? 0) + Math.round(txn.amount * 100));
  let cents = 100000;
  const balanceByDay: Record<string, number> = {};
  for (const month of months) for (let day = 1; day <= month.days; day++) {
    const date = `${month.key}-${pad(day)}`;
    cents += dayNet.get(date) ?? 0;
    balanceByDay[date] = cents / 100;
  }
  return { categories, databaseCategoryNames, months, transactions, openingBalance: 1000, balanceByDay };
}

export async function buildEngine(): Promise<void> {
  await mkdir(dist, { recursive: true });
  const { text: bundle, metafile } = await bundleEngineWithMetafile();
  await writeFile(new URL("aresium-engine.js", dist), bundle);
  const packages = await enginePackages(metafile);
  await writeFile(new URL("engine-licences.json", dist), JSON.stringify(packages, null, 2) + "\n");
  const sample = buildSampleSource();
  const timing = buildTimingSource();
  for (const [name, source] of [["dashboard.sample-source.json", sample], ["timing-source-5000.json", timing]] as const) {
    await writeFile(new URL(name, dist), JSON.stringify(source) + "\n");
  }
  await writeFile(new URL("dashboard.sample-expected.json", dist), JSON.stringify(buildDashboard(sample)) + "\n");
  const csv = ["Buchungstag;Valutadatum;Name Zahlungsbeteiligter;Verwendungszweck;Betrag;Währung",
    ...timing.transactions.map((txn) => `${txn.date};${txn.date};${txn.place};Fictional Zahlung ${txn.id};${txn.amount.toFixed(2).replace(".", ",")};EUR`),
  ].join("\n") + "\n";
  await writeFile(new URL("timing-vr-5000.csv", dist), csv);
  console.log(`Wrote dist/aresium-engine.js (${Buffer.byteLength(bundle)} bytes), the licences of `
    + `${packages.map((p) => p.name).join(", ")}, sample dashboard and timing inputs`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildEngine();
