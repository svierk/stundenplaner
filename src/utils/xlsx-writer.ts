import { strToU8, zipSync } from "fflate";

/**
 * Writes formatted Excel workbooks. Covers only what the timetable export needs: rich text,
 * fills, borders, merged cells and a print setup that fits each sheet on one landscape A4 page.
 */

export interface TextRun {
  text: string;
  bold?: boolean;
  /** Hex color without "#", e.g. "2563EB". */
  color?: string;
  /** Font size in points. */
  size?: number;
}

export interface CellStyle {
  fill?: string;
  border?: string;
  /** Leaves out the border on this side. */
  openSide?: "left" | "right";
  align?: "left" | "center" | "right";
  valign?: "top" | "center";
  wrap?: boolean;
  /** Reduces the font size if the text is wider than the cell. Has no effect with `wrap`. */
  shrink?: boolean;
  /** Font of number cells and default font of the cell. */
  font?: Omit<TextRun, "text">;
  percent?: boolean;
}

export interface Cell {
  /** 1-based position of the top left corner. */
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
  value?: string | number | TextRun[];
  style?: CellStyle;
}

export interface Sheet {
  name: string;
  /** Widths in characters, starting at the first column. */
  columnWidths: number[];
  /** Heights in points, starting at the first row. */
  rowHeights: number[];
  cells: Cell[];
}

const FONT_NAME = "Calibri";
const DEFAULT_SIZE = 11;
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

const escapeXml = (text: string) =>
  text
    // Control characters are not allowed in XML, Excel would report a damaged file
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function columnName(col: number): string {
  let name = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Excel allows at most 31 characters, forbids some of them and compares names without case. */
function uniqueSheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base =
      name
        .replace(/[[\]:*?/\\]/g, "-")
        .replace(/^'+|'+$/g, "")
        .trim() || "Tabelle";
    let candidate = base.slice(0, 31);
    for (let i = 2; used.has(candidate.toLowerCase()); i++) {
      const suffix = ` (${i})`;
      candidate = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

function fontXml(tag: "font" | "rPr", font: Omit<TextRun, "text">): string {
  const name = tag === "font" ? "name" : "rFont";
  return (
    `<${tag}>${font.bold ? "<b/>" : ""}<sz val="${font.size ?? DEFAULT_SIZE}"/>` +
    `<color rgb="FF${font.color ?? "000000"}"/><${name} val="${FONT_NAME}"/><family val="2"/></${tag}>`
  );
}

/** Adds an item unless the list already contains it and returns its index. */
function indexOf(list: string[], item: string): number {
  const index = list.indexOf(item);
  return index >= 0 ? index : list.push(item) - 1;
}

/** Collects the distinct styles of a workbook; cells refer to them by index. */
class StyleSheet {
  private fonts = [fontXml("font", {})];
  // The first two fills are reserved by Excel
  private fills = ["none", "gray125"].map((p) => `<fill><patternFill patternType="${p}"/></fill>`);
  private borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
  private formats = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];

  add(style: CellStyle): number {
    const font = indexOf(this.fonts, fontXml("font", style.font ?? {}));
    const fill = style.fill
      ? indexOf(
          this.fills,
          `<fill><patternFill patternType="solid"><fgColor rgb="FF${style.fill}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
      : 0;
    const side = (tag: string) =>
      tag === style.openSide
        ? `<${tag}/>`
        : `<${tag} style="thin"><color rgb="FF${style.border}"/></${tag}>`;
    const border = style.border
      ? indexOf(
          this.borders,
          `<border>${["left", "right", "top", "bottom"].map(side).join("")}<diagonal/></border>`,
        )
      : 0;
    const alignment =
      `<alignment horizontal="${style.align ?? "left"}" vertical="${style.valign ?? "center"}"` +
      `${style.wrap ? ' wrapText="1"' : ""}${style.shrink ? ' shrinkToFit="1"' : ""}/>`;
    return indexOf(
      this.formats,
      `<xf numFmtId="${style.percent ? 9 : 0}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" ` +
        `applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${alignment}</xf>`,
    );
  }

  toXml(): string {
    const list = (tag: string, items: string[]) =>
      `<${tag} count="${items.length}">${items.join("")}</${tag}>`;
    return (
      `${XML_HEADER}<styleSheet xmlns="${NS_MAIN}">` +
      list("fonts", this.fonts) +
      list("fills", this.fills) +
      list("borders", this.borders) +
      list("cellStyleXfs", ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>']) +
      list("cellXfs", this.formats) +
      list("cellStyles", ['<cellStyle name="Standard" xfId="0" builtinId="0"/>']) +
      "</styleSheet>"
    );
  }
}

function cellXml(
  ref: string,
  styleIndex: number,
  value: Cell["value"],
  sharedStrings: string[],
): string {
  if (typeof value === "number") return `<c r="${ref}" s="${styleIndex}"><v>${value}</v></c>`;
  if (value === undefined || value.length === 0) return `<c r="${ref}" s="${styleIndex}"/>`;
  const textXml = (text: string) => `<t xml:space="preserve">${escapeXml(text)}</t>`;
  const content =
    typeof value === "string"
      ? textXml(value)
      : value.map((run) => `<r>${fontXml("rPr", run)}${textXml(run.text)}</r>`).join("");
  return `<c r="${ref}" s="${styleIndex}" t="s"><v>${indexOf(sharedStrings, `<si>${content}</si>`)}</v></c>`;
}

function sheetXml(
  sheet: Sheet,
  styles: StyleSheet,
  sharedStrings: string[],
  isFirst: boolean,
): string {
  const rows = new Map<number, Map<number, string>>();
  const merges: string[] = [];
  for (const cell of sheet.cells) {
    const { row, col, rowSpan = 1, colSpan = 1 } = cell;
    const styleIndex = styles.add(cell.style ?? {});
    // Every cell of a merged range needs the style, otherwise its outer border is incomplete
    for (let r = row; r < row + rowSpan; r++) {
      if (!rows.has(r)) rows.set(r, new Map());
      for (let c = col; c < col + colSpan; c++) {
        const value = r === row && c === col ? cell.value : undefined;
        rows.get(r)!.set(c, cellXml(`${columnName(c)}${r}`, styleIndex, value, sharedStrings));
      }
    }
    if (rowSpan > 1 || colSpan > 1) {
      const end = `${columnName(col + colSpan - 1)}${row + rowSpan - 1}`;
      merges.push(`<mergeCell ref="${columnName(col)}${row}:${end}"/>`);
    }
  }

  const colsXml = sheet.columnWidths
    .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join("");
  const rowsXml = sheet.rowHeights
    .map((height, i) => {
      const cells = [...(rows.get(i + 1) ?? [])].sort(([a], [b]) => a - b).map(([, xml]) => xml);
      return `<row r="${i + 1}" ht="${height}" customHeight="1">${cells.join("")}</row>`;
    })
    .join("");

  // The order of these elements is fixed by the file format
  return (
    `${XML_HEADER}<worksheet xmlns="${NS_MAIN}">` +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView showGridLines="0"${isFirst ? ' tabSelected="1"' : ""} workbookViewId="0"/></sheetViews>` +
    `<cols>${colsXml}</cols><sheetData>${rowsXml}</sheetData>` +
    (merges.length > 0
      ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>`
      : "") +
    '<printOptions horizontalCentered="1"/>' +
    '<pageMargins left="0.4" right="0.4" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>' +
    '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="1"/>' +
    "</worksheet>"
  );
}

export function writeWorkbook(sheets: Sheet[]): Uint8Array {
  const styles = new StyleSheet();
  const sharedStrings: string[] = [];
  const names = uniqueSheetNames(sheets.map((s) => s.name));
  const relationship = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${NS_REL}/${type}" Target="${target}"/>`;
  const override = (path: string, type: string) =>
    `<Override PartName="${path}" ContentType="${CONTENT_TYPE}.${type}+xml"/>`;

  const files: Record<string, string> = {
    "[Content_Types].xml":
      `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      override("/xl/workbook.xml", "sheet.main") +
      override("/xl/styles.xml", "styles") +
      override("/xl/sharedStrings.xml", "sharedStrings") +
      sheets.map((_, i) => override(`/xl/worksheets/sheet${i + 1}.xml`, "worksheet")).join("") +
      "</Types>",
    "_rels/.rels":
      `${XML_HEADER}<Relationships xmlns="${NS_PACKAGE_REL}">` +
      `${relationship("rId1", "officeDocument", "xl/workbook.xml")}</Relationships>`,
    "xl/workbook.xml":
      `${XML_HEADER}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>` +
      names
        .map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("") +
      "</sheets></workbook>",
    "xl/_rels/workbook.xml.rels":
      `${XML_HEADER}<Relationships xmlns="${NS_PACKAGE_REL}">` +
      sheets
        .map((_, i) => relationship(`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`))
        .join("") +
      relationship(`rId${sheets.length + 1}`, "styles", "styles.xml") +
      relationship(`rId${sheets.length + 2}`, "sharedStrings", "sharedStrings.xml") +
      "</Relationships>",
  };
  sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheet, styles, sharedStrings, i === 0);
  });
  // Written last because the sheets register their styles and texts
  files["xl/styles.xml"] = styles.toXml();
  files["xl/sharedStrings.xml"] =
    `${XML_HEADER}<sst xmlns="${NS_MAIN}">${sharedStrings.join("")}</sst>`;

  return zipSync(
    Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])),
  );
}
