import { jsPDF } from "jspdf";
import robotoRegular from "@/assets/fonts/Roboto-Regular.ttf?inline";
import robotoBold from "@/assets/fonts/Roboto-Bold.ttf?inline";
import type { LessonPart } from "@/components/timetable/lesson-parts";
import { WEEKDAYS } from "@/types";
import { getLastSlot, getSubtitle, PLAN_COLOR as COLOR, type Plan } from "./timetable-plan";

// All sizes in points. The page is a landscape A4 page.
const MARGIN = 32;
const HEADER_HEIGHT = 50;
const DAY_ROW_HEIGHT = 24;
const SLOT_COLUMN_WIDTH = 34;
const MAX_SLOT_HEIGHT = 72;
const TILE_GAP = 3;
const TILE_PADDING = 5;
const TILE_RADIUS = 4;
const LEGEND_SIZE = 8;
const LEGEND_LINE_HEIGHT = 12;
const LEGEND_GAP = 14;
const MIN_FONT_SIZE = 5;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TextStyle {
  size: number;
  color: string;
  bold?: boolean;
}

interface Run extends TextStyle {
  text: string;
}

function setTextStyle(doc: jsPDF, { size, color, bold }: TextStyle) {
  doc.setFont("Roboto", bold ? "bold" : "normal");
  doc.setFontSize(size);
  doc.setTextColor(`#${color}`);
}

function getWidth(doc: jsPDF, runs: Run[]): number {
  return runs.reduce((sum, run) => {
    setTextStyle(doc, run);
    return sum + doc.getTextWidth(run.text);
  }, 0);
}

/**
 * Draws a line of text around the vertical center `y`. Text that is wider than `maxWidth` gets
 * a smaller font instead of being cut off. Returns the width of the line.
 */
function drawLine(
  doc: jsPDF,
  runs: Run[],
  x: number,
  y: number,
  maxWidth: number,
  align: "left" | "center" | "right" = "left",
): number {
  const fullWidth = getWidth(doc, runs);
  const scale = Math.min(1, maxWidth / fullWidth);
  const fitted = runs.map((run) => ({ ...run, size: Math.max(MIN_FONT_SIZE, run.size * scale) }));
  const width = getWidth(doc, fitted);
  let left = x;
  if (align === "center") left += (maxWidth - width) / 2;
  if (align === "right") left += maxWidth - width;
  for (const run of fitted) {
    setTextStyle(doc, run);
    // The baseline lies about a third of the font size below the center
    doc.text(run.text, left, y + run.size * 0.36);
    left += doc.getTextWidth(run.text);
  }
  return width;
}

const subjectRun = (part: LessonPart, size: number): Run => ({
  text: part.subject,
  size,
  color: COLOR.text,
  bold: true,
});

const detailRun = (part: LessonPart, size: number): Run => ({
  text: part.detail,
  size,
  color: COLOR.muted,
});

const colleagueRuns = (part: LessonPart, size: number): Run[] =>
  part.colleague
    ? [
        {
          text: part.colleague,
          size,
          color: part.isHighlighted ? COLOR.emerald : COLOR.primary,
        },
      ]
    : [];

const space = (size: number): Run => ({ text: " ", size, color: COLOR.muted });

/** One subject with the teacher or the classes below it. */
function drawPart(doc: jsPDF, part: LessonPart, box: Box) {
  const x = box.x + TILE_PADDING;
  const maxWidth = box.width - 2 * TILE_PADDING;
  const colleague = colleagueRuns(part, 9.5);
  const details = [detailRun(part, 9.5)];
  const oneLine = colleague.length > 0 ? [...details, space(9.5), ...colleague] : details;
  // The other teacher moves to a third line if there is not enough space
  const detailLines =
    colleague.length > 0 && getWidth(doc, oneLine) > maxWidth ? [details, colleague] : [oneLine];
  const lines = [[subjectRun(part, 11)], ...detailLines];
  const lineHeight = 14;
  const firstLine = box.y + box.height / 2 - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((runs, i) =>
    drawLine(doc, runs, x, firstLine + i * lineHeight, maxWidth, "center"),
  );
}

/** One subject with the teacher or the classes to the right of it. */
function drawStackedPart(doc: jsPDF, part: LessonPart, box: Box) {
  const x = box.x + TILE_PADDING;
  const y = box.y + box.height / 2;
  const maxWidth = box.width - 2 * TILE_PADDING;
  const colleague = colleagueRuns(part, 8.5);
  const details = [
    detailRun(part, 8.5),
    ...(colleague.length > 0 ? [space(8.5)] : []),
    ...colleague,
  ];
  // At most 60 % of the width, the rest belongs to the subject
  const detailSpace = maxWidth * 0.6;
  const detailWidth = drawLine(doc, details, x + maxWidth - detailSpace, y, detailSpace, "right");
  drawLine(doc, [subjectRun(part, 9)], x, y, maxWidth - detailWidth - TILE_PADDING);
}

/**
 * The lessons of one day and slot, arranged like LessonTile: up to two subjects side by side,
 * more of them below each other.
 */
function drawTile(doc: jsPDF, parts: LessonPart[], tile: Box) {
  const isStacked = parts.length > 2;
  const boxes = parts.map((_, i): Box => {
    const width = isStacked ? tile.width : tile.width / parts.length;
    const height = isStacked ? tile.height / parts.length : tile.height;
    return {
      x: isStacked ? tile.x : tile.x + i * width,
      y: isStacked ? tile.y + i * height : tile.y,
      width,
      height,
    };
  });

  // The fills are clipped to the rounded outline of the tile
  doc.saveGraphicsState();
  doc.roundedRect(tile.x, tile.y, tile.width, tile.height, TILE_RADIUS, TILE_RADIUS, null);
  doc.clip();
  doc.discardPath();
  parts.forEach((part, i) => {
    const { x, y, width, height } = boxes[i];
    doc.setFillColor(`#${part.isHighlighted ? COLOR.highlightedTile : COLOR.tile}`);
    doc.rect(x, y, width, height, "F");
  });
  doc.restoreGraphicsState();

  doc.setDrawColor(
    `#${parts.every((p) => p.isHighlighted) ? COLOR.highlightedTileBorder : COLOR.tileBorder}`,
  );
  doc.setLineWidth(0.75);
  for (const { x, y } of boxes.slice(1)) {
    if (isStacked) doc.line(tile.x, y, tile.x + tile.width, y);
    else doc.line(x, tile.y, x, tile.y + tile.height);
  }
  doc.roundedRect(tile.x, tile.y, tile.width, tile.height, TILE_RADIUS, TILE_RADIUS, "S");

  parts.forEach((part, i) => (isStacked ? drawStackedPart : drawPart)(doc, part, boxes[i]));
}

/** Breaks the legend between its entries. */
function wrapLegend(doc: jsPDF, legend: string[][], maxWidth: number): string[] {
  setTextStyle(doc, { size: LEGEND_SIZE, color: COLOR.muted });
  return legend.flatMap((items) => {
    const lines: string[] = [];
    for (const item of items) {
      const extended = lines.length > 0 ? `${lines[lines.length - 1]}    ${item}` : item;
      if (lines.length > 0 && doc.getTextWidth(extended) <= maxWidth) {
        lines[lines.length - 1] = extended;
      } else {
        lines.push(item);
      }
    }
    return lines;
  });
}

/** Draws a plan on the current page. */
export function drawPlan(doc: jsPDF, plan: Plan) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const width = pageWidth - 2 * MARGIN;

  const title: Run = { text: plan.title, size: 20, color: COLOR.text, bold: true };
  drawLine(doc, [title], MARGIN, MARGIN + 10, width);
  const subtitle: Run = { text: getSubtitle(plan), size: 10, color: COLOR.muted };
  drawLine(doc, [subtitle], MARGIN, MARGIN + 31, width);

  const legend = wrapLegend(doc, plan.legend, width);
  const legendHeight =
    legend.length > 0 ? LEGEND_GAP + (legend.length - 1) * LEGEND_LINE_HEIGHT + LEGEND_SIZE : 0;
  const lastSlot = getLastSlot(plan);
  const top = MARGIN + HEADER_HEIGHT;
  const slotHeight = Math.min(
    MAX_SLOT_HEIGHT,
    (pageHeight - MARGIN - legendHeight - top - DAY_ROW_HEIGHT) / lastSlot,
  );
  const dayWidth = (width - SLOT_COLUMN_WIDTH) / WEEKDAYS.length;
  const dayX = (i: number) => MARGIN + SLOT_COLUMN_WIDTH + i * dayWidth;
  const slotY = (slot: number) => top + DAY_ROW_HEIGHT + (slot - 1) * slotHeight;
  const bottom = slotY(lastSlot + 1);

  // Header row, slot column and grid
  doc.setFillColor(`#${COLOR.header}`);
  doc.rect(MARGIN, top, width, DAY_ROW_HEIGHT, "F");
  doc.rect(MARGIN, top, SLOT_COLUMN_WIDTH, bottom - top, "F");
  doc.setDrawColor(`#${COLOR.border}`);
  doc.setLineWidth(0.5);
  for (let slot = 1; slot <= lastSlot; slot++) {
    doc.line(MARGIN, slotY(slot), MARGIN + width, slotY(slot));
  }
  WEEKDAYS.forEach((_, i) => doc.line(dayX(i), top, dayX(i), bottom));
  doc.rect(MARGIN, top, width, bottom - top, "S");

  const headerStyle = { size: 10, bold: true };
  const headerY = top + DAY_ROW_HEIGHT / 2;
  const slotLabel = (text: string, y: number, color: string) =>
    drawLine(doc, [{ ...headerStyle, text, color }], MARGIN, y, SLOT_COLUMN_WIDTH, "center");
  slotLabel("Std.", headerY, COLOR.text);
  WEEKDAYS.forEach((day, i) =>
    drawLine(
      doc,
      [{ ...headerStyle, text: day.label, color: COLOR.text }],
      dayX(i),
      headerY,
      dayWidth,
      "center",
    ),
  );

  for (let slot = 1; slot <= lastSlot; slot++) {
    slotLabel(`${slot}.`, slotY(slot) + slotHeight / 2, COLOR.muted);
    WEEKDAYS.forEach((day, i) => {
      const lessons = plan.entries.filter((e) => e.day === day.value && e.slot === slot);
      if (lessons.length === 0) return;
      drawTile(doc, plan.getParts(lessons), {
        x: dayX(i) + TILE_GAP,
        y: slotY(slot) + TILE_GAP,
        width: dayWidth - 2 * TILE_GAP,
        height: slotHeight - 2 * TILE_GAP,
      });
    });
  }

  legend.forEach((text, i) =>
    drawLine(
      doc,
      [{ text, size: LEGEND_SIZE, color: COLOR.muted }],
      MARGIN,
      bottom + LEGEND_GAP + i * LEGEND_LINE_HEIGHT,
      width,
    ),
  );
}

/**
 * Roboto is also the font of the OGS-Planer, which is used at the same school. The fonts are
 * embedded because the built-in PDF fonts contain only Western European
 * characters, so names such as "Yıldız" or "Kováč" would be unreadable.
 */
export function createDocument(): jsPDF {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4", compress: true });
  const fonts = [
    ["Roboto-Regular.ttf", robotoRegular, "normal"],
    ["Roboto-Bold.ttf", robotoBold, "bold"],
  ];
  for (const [file, dataUrl, style] of fonts) {
    doc.addFileToVFS(file, dataUrl.slice(dataUrl.indexOf(",") + 1));
    doc.addFont(file, "Roboto", style);
  }
  doc.setLanguage("de");
  return doc;
}

/** One page per plan, with bookmarks if there are several. */
export function exportPlansToPdf(plans: Plan[]): Uint8Array {
  const doc = createDocument();
  doc.setProperties({
    title: plans.length === 1 ? plans[0].title : `Stundenpläne ${plans[0]?.schoolYear ?? ""}`,
    creator: "Stundenplaner",
  });
  plans.forEach((plan, i) => {
    if (i > 0) doc.addPage();
    drawPlan(doc, plan);
    if (plans.length > 1) doc.outline.add(null, plan.name, { pageNumber: i + 1 });
  });
  return new Uint8Array(doc.output("arraybuffer"));
}
