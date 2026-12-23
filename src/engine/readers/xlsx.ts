// OOXML tables only: no formulas are evaluated, external links followed or macros run.
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { decodeBankFile } from "./decode.js";
import { findProfile, profileLayout } from "./profiles.js";
import { BankFileError } from "./table.js";
import { xmlEntities } from "./xml-entities.js";

const fail = (): never => { throw new BankFileError("xlsx", "This Excel workbook could not be read. Export it as CSV or save a new .xlsx file."); };
// Bounds on what a sheet becomes, counted from its cells' places before the table is built: the cells of the table, empty
// padding included, and the characters of its text (quotes, separators and escaped quotes included). A shared string is stored
// once but written once per cell that uses it, and a cell in the last column costs the file a few bytes and the reader 16,384
// cells, so a small file can ask for a huge table. The text budget matches the app's 25 MB file limit, so a workbook can never
// become more than a CSV the app would take.
export const XLSX_MAX_CELLS = 1_000_000;
export const XLSX_MAX_TEXT = 25 * 1024 * 1024;
// The whole file: the cells it writes on all sheets, empty ones too, and the cells of the tables that are built from it. Those
// share the text budget of one sheet.
export const XLSX_MAX_FILE_CELLS = 3_000_000;
const textCost = (value: string) => value.length + 3 + (value.match(/"/g)?.length ?? 0);
const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false,
  trimValues: false, processEntities: true, entityDecoder: xmlEntities });
type Node = Record<string, any>;
const arr = <T>(x: T | T[] | undefined): T[] => x === undefined ? [] : Array.isArray(x) ? x : [x];
const text = (x: any): string => x == null ? "" : typeof x === "object" ? String(x["#text"] ?? "") : String(x);
const rich = (x: Node | undefined) => x ? text(x.t) + arr<Node>(x.r).map((r) => text(r.t)).join("") : "";
function xml(files: Map<string, Uint8Array>, path: string): Node {
  const bytes = files.get(path);
  if (!bytes) return fail();
  const source = decodeBankFile(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source) || XMLValidator.validate(source) !== true) return fail();
  try { return parser.parse(source); } catch { return fail(); }
}
export const isXlsx = (files: Map<string, Uint8Array>) => files.has("[Content_Types].xml") && files.has("xl/workbook.xml");
export const rowsText = (rows: string[][]) => rows.map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(";")).join("\n");

// Expand exponent notation as digits, never via floating point arithmetic. Extra precision is retained so
// that sub-cent values cannot silently round into a different payment.
export function excelDecimal(value: string, money = false): string {
  const m = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(value.trim());
  if (!m) return fail();
  const exponent = Number(m[4] ?? 0);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 1000) return fail();
  const digits = m[2] + (m[3] ?? ""), point = m[2].length + exponent;
  const whole = (point <= 0 ? "0" : digits.slice(0, point).padEnd(point, "0")).replace(/^0+(?=\d)/, "");
  let fraction = point < 0 ? "0".repeat(-point) + digits : digits.slice(point);
  fraction = fraction.replace(/0+$/, "");
  if (money) fraction = fraction.padEnd(2, "0");
  return (m[1] === "-" && /[1-9]/.test(whole + fraction) ? "-" : "") + whole + (fraction ? "." + fraction : "");
}
const builtinDates = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
function dateFormat(id: number, code: string): boolean {
  const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
  return builtinDates.has(id) || /y|d/i.test(bare);
}
function serialDate(value: string, mac: boolean): string {
  const n = Number(excelDecimal(value));
  if (!Number.isFinite(n) || n < 0 || n > 2958465 || (!mac && Math.floor(n) === 60)) return fail();
  const days = Math.floor(n);
  const ms = (mac ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31)) + (days - (!mac && days > 60 ? 1 : 0)) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The workbook's sheet with a payment table, as CSV text: the first one, or `withOptions` (reader options) the only one, in
 * which no numeric cell can be taken for another number.
 */
export function xlsxTableText(files: Map<string, Uint8Array>, hasTable: (text: string) => boolean, withOptions = false): string {
  const workbook = xml(files, "xl/workbook.xml").workbook;
  if (!workbook) return fail();
  const rels = new Map<string, Node>();
  for (const rel of arr<Node>(xml(files, "xl/_rels/workbook.xml.rels").Relationships?.Relationship)) {
    if (!rels.has(rel["@_Id"])) rels.set(rel["@_Id"], rel);
  }
  const strings = files.has("xl/sharedStrings.xml") ? arr<Node>(xml(files, "xl/sharedStrings.xml").sst?.si).map(rich) : [];
  const stringCosts = strings.map(textCost);
  const style = files.has("xl/styles.xml") ? xml(files, "xl/styles.xml").styleSheet : {};
  const formats = new Map(arr<Node>(style?.numFmts?.numFmt).map((f) => [Number(f["@_numFmtId"]), String(f["@_formatCode"])]));
  const styles = arr<Node>(style?.cellXfs?.xf).map((f) => ({ id: Number(f["@_numFmtId"] ?? 0), code: formats.get(Number(f["@_numFmtId"])) ?? "" }));
  const mac = ["1", "true"].includes(String(workbook.workbookPr?.["@_date1904"]));
  let written = 0, built = 0, builtText = 0; // over all sheets
  let tooLarge = false;
  const refuse = () => { tooLarge = true; return fail(); };
  const sheetPath = (sheet: Node): string => {
    const rel = rels.get(sheet["@_id"]);
    if (!rel || rel["@_TargetMode"] === "External" || !String(rel["@_Type"]).endsWith("/worksheet")) return fail();
    const target = String(rel["@_Target"]);
    if (target.includes("..") || target.includes("\\")) return fail();
    return target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  };
  // The sheet as CSV text, or nothing for one where no row has two filled cells: it can't hold a payment.
  const sheetText = (path: string): string | undefined => {
    const data = xml(files, path).worksheet?.sheetData;
    const sparse: { col: number; value: string }[][] = [];
    const numeric: { row: number; col: number; value: string; money: boolean }[] = [];
    let width = 0, chars = 0, holdsRows = false; // of this sheet
    for (const row of arr<Node>(data?.row)) {
      const cells: { col: number; value: string }[] = [];
      let end = 0, filled = 0;
      for (const cell of arr<Node>(row.c)) {
        if (++written > XLSX_MAX_FILE_CELLS) refuse();
        const ref = /^([A-Z]+)(\d+)$/.exec(String(cell["@_r"] ?? ""));
        if (cell["@_r"] !== undefined && !ref) return fail();
        let col = end;
        if (ref) { col = 0; for (const c of ref[1]) col = col * 26 + c.charCodeAt(0) - 64; col--; }
        if (col >= 16384 || col < end) return fail();
        end = col + 1;
        // Cached formulas and errors may be stale or hide a booking; refuse rather than trust them.
        if (cell.f !== undefined || cell["@_t"] === "e") return fail();
        const value = text(cell.v), kind = cell["@_t"];
        let shown = "", cost: number | undefined;
        if (kind !== undefined && !["s", "inlineStr", "b", "str", "d", "n"].includes(kind)) return fail();
        const styleIndex = Number(cell["@_s"] ?? 0);
        if (!Number.isInteger(styleIndex) || styleIndex < 0 || (styleIndex > 0 && !styles[styleIndex])) return fail();
        if (kind === "s") {
          if (!/^\d+$/.test(value) || strings[Number(value)] === undefined) return fail();
          shown = strings[Number(value)];
          cost = stringCosts[Number(value)];
        } else if (kind === "inlineStr") shown = rich(cell.is);
        else if (kind === "b") { if (value !== "0" && value !== "1") return fail(); shown = value === "1" ? "true" : "false"; }
        else if (kind === "str" || kind === "d") shown = value;
        else if (value !== "") {
          const s = styles[styleIndex] ?? { id: 0, code: "" };
          if (dateFormat(s.id, s.code)) shown = serialDate(value, mac);
          else {
            const money = [2, 4, 7, 8, 39, 40, 43, 44].includes(s.id) || /[0#][.,]00|[$€£]/.test(s.code);
            shown = excelDecimal(value, money);
            numeric.push({ row: sparse.length, col, value, money });
          }
        }
        if (shown === "") continue;
        cells.push({ col, value: shown });
        chars += (cost ?? textCost(shown)) - 3; // its quotes and separator are counted with the grid
        if (shown.trim() !== "") filled++;
      }
      width = Math.max(width, end);
      holdsRows ||= filled > 1;
      sparse.push(cells);
    }
    if (!holdsRows) return undefined;
    const grid = sparse.length * width;
    chars += 3 * grid;
    built += grid;
    builtText += chars;
    if (grid > XLSX_MAX_CELLS || built > XLSX_MAX_FILE_CELLS || builtText > XLSX_MAX_TEXT) refuse();
    // Excel omits empty cells. Keep all rows at the table width for the existing completeness check.
    const rows = sparse.map((cells) => {
      const values = Array<string>(width).fill("");
      for (const { col, value } of cells) values[col] = value;
      return values;
    });
    const known = findProfile(rows);
    const layout = known ? profileLayout(known.profile, rows, known.headerRow, ";") : undefined;
    const moneyColumns = layout ? new Set([layout.columns.amount, layout.columns.debit, layout.columns.credit, layout.columns.balance,
      ...(layout.columns.fees ?? []), ...(layout.columns.addAmounts ?? [])]) : new Set<number | undefined>();
    // General formatting hides trailing zeros. Use two decimals for numeric money cells because
    // some CSV layouts include the amount's precision in the id. Leave text cells as written.
    for (const c of numeric) if (c.money || moneyColumns.has(c.col)) rows[c.row][c.col] = excelDecimal(c.value, true);
    // The value 1.234 would read as 1234 where other cells are written as "12,50". A fourth decimal shows that its point is the
    // decimal one, and leaves the amount as it is. A known bank's texts keep the number as it was, for the payment ids.
    const { counterparty = [], text: texts = [], payer, payee, kind, iban, reference } = layout?.columns ?? {};
    const wordColumns = new Set([...counterparty, ...texts, payer, payee, kind, iban, reference]);
    if (withOptions) for (const { row, col } of numeric) {
      if (/\.\d{3}$/.test(rows[row][col]) && !wordColumns.has(col)) rows[row][col] += "0";
    }
    return rowsText(rows);
  };
  let found: string | undefined;
  const read = new Set<string>();
  for (const sheet of arr<Node>(workbook.sheets?.sheet)) {
    let table: string | undefined;
    try {
      const path = sheetPath(sheet);
      if (read.has(path)) continue; // a sheet listed twice
      read.add(path);
      table = sheetText(path);
      if (table === undefined || !hasTable(table)) continue;
    } catch (error) {
      // After the payments, a sheet that can't be read (a summary with formulas, a chart) is no second table. One that
      // is too large, or makes the workbook so, may hold payments and refuses the file.
      if (found === undefined || tooLarge || !(error instanceof BankFileError)) throw error;
      continue;
    }
    if (!withOptions) return table;
    if (found !== undefined) {
      throw new BankFileError("xlsx", "This Excel workbook has payment tables on several sheets. Save each sheet as its own file.", { reason: "severalSheets" });
    }
    found = table;
  }
  if (found !== undefined) return found;
  // A workbook without a payment table is an unsupported archive.
  throw new BankFileError("zip", "No bank payment table was found in this Excel workbook. Export a bank statement as CSV or .xlsx.");
}
