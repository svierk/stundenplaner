import { strToU8, zipSync } from "fflate";

/**
 * Writes formatted Excel workbooks. Covers only what the timetable export needs: formatted cells
 * and formulas, filters, dropdown lists, conditional highlights and a print setup that fits each
 * sheet on one landscape page.
 */

type Side = "left" | "right" | "top" | "bottom";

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
  /** Borders that differ from `border`; `null` leaves out the border on that side. */
  sides?: Partial<Record<Side, { line: "thin" | "hair"; color: string } | null>>;
  align?: "left" | "center" | "right";
  valign?: "top" | "center";
  wrap?: boolean;
  /** Reduces the font size if the text is wider than the cell. Has no effect with `wrap`. */
  shrink?: boolean;
  /** Font of number cells and default font of the cell. */
  font?: Omit<TextRun, "text">;
  percent?: boolean;
  /** Writes the text from bottom to top. */
  isVertical?: boolean;
  /** Can be edited although the sheet is protected. */
  isUnlocked?: boolean;
}

export interface Cell {
  /** 1-based position of the top left corner. */
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
  value?: string | number | TextRun[];
  /** Without the leading "=". `value` is then the result that is shown until Excel recalculates. */
  formula?: string;
  style?: CellStyle;
}

/** Highlights the cells of a range for which the formula of its top left cell is true. */
export interface Highlight {
  range: string;
  formula: string;
  fill: string;
  color: string;
  bold?: boolean;
}

export interface Sheet {
  name: string;
  /** Widths in characters, starting at the first column. 0 hides the column. */
  columnWidths: number[];
  /** Heights in points, starting at the first row. */
  rowHeights: number[];
  cells: Cell[];
  /** Number of rows and columns that stay visible when scrolling. */
  frozen?: { rows: number; columns: number };
  /** Range including the header row, e.g. "A1:C10". */
  autoFilter?: string;
  /** Dropdown lists. Other input stays possible. `source` is a range or a defined name. */
  dropdowns?: { ranges: string[]; source: string }[];
  highlights?: Highlight[];
  paper?: "a4" | "a3";
  /** Protects the cells against accidental changes. There is no password. */
  isProtected?: boolean;
  isHidden?: boolean;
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

export function columnName(col: number): string {
  let name = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCodePoint(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function trimApostrophes(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === "'") start++;
  while (end > start && text[end - 1] === "'") end--;
  return text.slice(start, end);
}

/** Excel allows at most 31 characters, forbids some of them and compares names without case. */
function uniqueSheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = trimApostrophes(name.replace(/[[\]:*?/\\]/g, "-")).trim() || "Tabelle";
    let candidate = base.slice(0, 31);
    let number = 1;
    while (used.has(candidate.toLowerCase())) {
      number++;
      const suffix = ` (${number})`;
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
  private readonly fonts = [fontXml("font", {})];
  // The first two fills are reserved by Excel
  private readonly fills = ["none", "gray125"].map(
    (p) => `<fill><patternFill patternType="${p}"/></fill>`,
  );
  private readonly borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
  private readonly highlights: string[] = [];
  private readonly formats = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];

  add(style: CellStyle): number {
    const font = indexOf(this.fonts, fontXml("font", style.font ?? {}));
    const fill = style.fill
      ? indexOf(
          this.fills,
          `<fill><patternFill patternType="solid"><fgColor rgb="FF${style.fill}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
      : 0;
    const side = (tag: Side) => {
      const fallback = style.border ? { line: "thin", color: style.border } : null;
      const edge = style.sides?.[tag] === undefined ? fallback : style.sides[tag];
      return edge
        ? `<${tag} style="${edge.line}"><color rgb="FF${edge.color}"/></${tag}>`
        : `<${tag}/>`;
    };
    const sides: Side[] = ["left", "right", "top", "bottom"];
    const border = indexOf(this.borders, `<border>${sides.map(side).join("")}<diagonal/></border>`);
    const alignment =
      `<alignment horizontal="${style.align ?? "left"}" vertical="${style.valign ?? "center"}"` +
      `${style.wrap ? ' wrapText="1"' : ""}${style.shrink ? ' shrinkToFit="1"' : ""}` +
      `${style.isVertical ? ' textRotation="90"' : ""}/>` +
      (style.isUnlocked ? '<protection locked="0"/>' : "");
    return indexOf(
      this.formats,
      `<xf numFmtId="${style.percent ? 9 : 0}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" ` +
        `applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyProtection="1">${alignment}</xf>`,
    );
  }

  addHighlight({ fill, color, bold }: Highlight): number {
    return indexOf(
      this.highlights,
      `<dxf><font>${bold ? "<b/>" : ""}<color rgb="FF${color}"/></font>` +
        `<fill><patternFill patternType="solid"><bgColor rgb="FF${fill}"/></patternFill></fill></dxf>`,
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
      list("dxfs", this.highlights) +
      "</styleSheet>"
    );
  }
}

function cellXml(
  ref: string,
  styleIndex: number,
  { value, formula }: Pick<Cell, "value" | "formula">,
  sharedStrings: string[],
): string {
  if (formula !== undefined) {
    const type = typeof value === "number" ? "" : ' t="str"';
    const result = typeof value === "number" || typeof value === "string" ? String(value) : "";
    return `<c r="${ref}" s="${styleIndex}"${type}><f>${escapeXml(formula)}</f><v>${escapeXml(result)}</v></c>`;
  }
  if (typeof value === "number") return `<c r="${ref}" s="${styleIndex}"><v>${value}</v></c>`;
  if (value === undefined || value.length === 0) return `<c r="${ref}" s="${styleIndex}"/>`;
  const textXml = (text: string) => `<t xml:space="preserve">${escapeXml(text)}</t>`;
  const content =
    typeof value === "string"
      ? textXml(value)
      : value.map((run) => `<r>${fontXml("rPr", run)}${textXml(run.text)}</r>`).join("");
  const stringIndex = indexOf(sharedStrings, `<si>${content}</si>`);
  return `<c r="${ref}" s="${styleIndex}" t="s"><v>${stringIndex}</v></c>`;
}

function mergeXml({ row, col, rowSpan = 1, colSpan = 1 }: Cell): string[] {
  if (rowSpan === 1 && colSpan === 1) return [];
  const end = `${columnName(col + colSpan - 1)}${row + rowSpan - 1}`;
  return [`<mergeCell ref="${columnName(col)}${row}:${end}"/>`];
}

/** The cells by row and column and the merged ranges. */
function collectCells(cells: Cell[], styles: StyleSheet, sharedStrings: string[]) {
  const rows = new Map<number, Map<number, string>>();
  for (const cell of cells) {
    const { row, col, rowSpan = 1, colSpan = 1 } = cell;
    const styleIndex = styles.add(cell.style ?? {});
    // Every cell of a merged range needs the style, otherwise its outer border is incomplete
    for (let r = row; r < row + rowSpan; r++) {
      if (!rows.has(r)) rows.set(r, new Map());
      for (let c = col; c < col + colSpan; c++) {
        const content = r === row && c === col ? cell : {};
        rows.get(r)!.set(c, cellXml(`${columnName(c)}${r}`, styleIndex, content, sharedStrings));
      }
    }
  }
  return { rows, merges: cells.flatMap(mergeXml) };
}

const columnXml = (width: number, i: number) =>
  `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"` +
  `${width === 0 ? ' hidden="1"' : ""}/>`;

function paneXml({ rows, columns }: { rows: number; columns: number }): string {
  const split = columns > 0 ? ` xSplit="${columns}"` : "";
  return (
    `<pane${split} ySplit="${rows}" topLeftCell="${columnName(columns + 1)}${rows + 1}" ` +
    `activePane="${columns > 0 ? "bottomRight" : "bottomLeft"}" state="frozen"/>`
  );
}

/** An element with its number of entries. Excel does not accept empty ones. */
const listXml = (tag: string, items: string[]) =>
  items.length > 0 ? `<${tag} count="${items.length}">${items.join("")}</${tag}>` : "";

function rowsXml(rowHeights: number[], rows: Map<number, Map<number, string>>): string {
  return rowHeights
    .map((height, i) => {
      const cells = [...(rows.get(i + 1) ?? [])].sort(([a], [b]) => a - b).map(([, xml]) => xml);
      return `<row r="${i + 1}" ht="${height}" customHeight="1">${cells.join("")}</row>`;
    })
    .join("");
}

const highlightXml = (highlight: Highlight, styleIndex: number, i: number) =>
  `<conditionalFormatting sqref="${highlight.range}"><cfRule type="expression" ` +
  `dxfId="${styleIndex}" priority="${i + 1}">` +
  `<formula>${escapeXml(highlight.formula)}</formula></cfRule></conditionalFormatting>`;

function sheetXml(
  sheet: Sheet,
  styles: StyleSheet,
  sharedStrings: string[],
  isFirst: boolean,
): string {
  const { rows, merges } = collectCells(sheet.cells, styles, sharedStrings);
  const { frozen, dropdowns = [], highlights = [] } = sheet;
  const highlightsXml = highlights
    .map((highlight, i) => highlightXml(highlight, styles.addHighlight(highlight), i))
    .join("");
  const validations = dropdowns.map(
    ({ ranges, source }) =>
      `<dataValidation type="list" allowBlank="1" sqref="${ranges.join(" ")}">` +
      `<formula1>${escapeXml(source)}</formula1></dataValidation>`,
  );

  // The order of these elements is fixed by the file format
  return (
    `${XML_HEADER}<worksheet xmlns="${NS_MAIN}">` +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView showGridLines="0"${isFirst ? ' tabSelected="1"' : ""} workbookViewId="0">${frozen ? paneXml(frozen) : ""}</sheetView></sheetViews>` +
    `<cols>${sheet.columnWidths.map((width, i) => columnXml(width, i)).join("")}</cols><sheetData>${rowsXml(sheet.rowHeights, rows)}</sheetData>` +
    (sheet.isProtected ? '<sheetProtection sheet="1" objects="1" scenarios="1"/>' : "") +
    (sheet.autoFilter ? `<autoFilter ref="${sheet.autoFilter}"/>` : "") +
    listXml("mergeCells", merges) +
    highlightsXml +
    listXml("dataValidations", validations) +
    '<printOptions horizontalCentered="1"/>' +
    '<pageMargins left="0.4" right="0.4" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>' +
    `<pageSetup paperSize="${sheet.paper === "a3" ? 8 : 9}" orientation="landscape" fitToWidth="1" fitToHeight="1"/>` +
    "</worksheet>"
  );
}

/** `definedNames` are names for ranges, e.g. `{ Subjects: "Lists!$A$2:$A$9" }`. */
export function writeWorkbook(
  sheets: Sheet[],
  definedNames: Record<string, string> = {},
): Uint8Array {
  const styles = new StyleSheet();
  const sharedStrings: string[] = [];
  const names = uniqueSheetNames(sheets.map((s) => s.name));
  const definedNamesXml = [
    // Excel expects this hidden name for every filter
    ...sheets.flatMap(({ autoFilter }, i) => {
      if (!autoFilter) return [];
      const sheetName = escapeXml(names[i].replace(/'/g, "''"));
      const absolute = autoFilter.replace(/[A-Z]+|\d+/g, "$$$&");
      return [
        `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">` +
          `'${sheetName}'!${absolute}</definedName>`,
      ];
    }),
    ...Object.entries(definedNames).map(
      ([name, range]) => `<definedName name="${name}">${escapeXml(range)}</definedName>`,
    ),
  ].join("");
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
        .map(
          (n, i) =>
            `<sheet name="${escapeXml(n)}" sheetId="${i + 1}"${sheets[i].isHidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`,
        )
        .join("") +
      "</sheets>" +
      (definedNamesXml && `<definedNames>${definedNamesXml}</definedNames>`) +
      // The results in the file are only for viewers that cannot calculate
      '<calcPr fullCalcOnLoad="1"/></workbook>',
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
