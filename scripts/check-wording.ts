import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Check project prose and test titles. Bank headers, licence texts and payment data have their own vocabulary.
const files = execFileSync("git", ["ls-files", "-z", "src", "scripts", "eval"], { encoding: "utf8" }).split("\0");
const history = /\b(legacy|compatibility reader|historical|previously|formerly|gave before|already imported|real exports?|server|inbox|round[- ](\d+|one|two|three|four)|brief \d+)\b/i;
for (const file of files.filter((p) => /\.(ts|cjs|xml)$|\/README\.md$/.test(p))) {
  const lines = readFileSync(file, "utf8").split("\n");
  [file, ...lines].forEach((line, i) => {
    if (i && !file.endsWith(".md") && !/\/\/|^\s*(?:\*|\/\*|<!--|test\(|["`]Swift )/.test(line)) return;
    if (history.test(line) || /\bSwift\b/.test(line)) throw new Error(`${file}:${i} — describe the input and result`);
  });
}
