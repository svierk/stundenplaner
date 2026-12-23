import {
  getClassParts,
  getTeacherParts,
  hasSecondTeacher,
  KIND_LABEL,
  KIND_SUFFIX,
  type LessonPart,
} from "@/components/timetable/lesson-parts";
import { formatDate } from "@/lib/utils";
import { MAX_SLOTS_PER_DAY, WEEKDAYS } from "@/types";
import type { DoubleStaffKind, SchoolClass, Teacher, Timetable, TimetableEntry } from "@/types";
import { writeWorkbook, type Cell, type CellStyle, type Sheet, type TextRun } from "./xlsx-writer";

// The colors of the app (index.css and lesson-tile.tsx) on a white background
const COLOR = {
  text: "0F172A",
  muted: "5C6F8A",
  primary: "2563EB",
  emerald: "047857",
  tile: "E9EFFD",
  highlightedTile: "ECFDF5",
  header: "EAF0F6",
  border: "C5D0DE",
};

// Every day has two columns, so that two parallel subjects stand side by side as in the app
const COLUMNS_PER_DAY = 2;
const LAST_COLUMN = 1 + WEEKDAYS.length * COLUMNS_PER_DAY;
// Together these sizes fill a landscape A4 page
const COLUMN_WIDTHS = [6, ...Array<number>(LAST_COLUMN - 1).fill(12.7)];
const SLOT_HEIGHT = 60;
const LEGEND_CHARS_PER_LINE = 150;
const LEGEND_LINE_HEIGHT = 13;

/** One timetable, independent of the file format. */
interface Plan {
  sheetName: string;
  title: string;
  schoolYear: string;
  entries: TimetableEntry[];
  getParts: (lessons: TimetableEntry[]) => LessonPart[];
  legend: string[];
}

export const getClassEntries = (timetable: Timetable, cls: SchoolClass) =>
  timetable.entries.filter((e) => e.class_id === cls.id);

/** Includes the lessons in which the teacher is the second one. */
export const getTeacherEntries = (timetable: Timetable, teacher: Teacher) =>
  timetable.entries.filter(
    (e) =>
      e.teacher_id === teacher.id || (e.is_double_staffed && e.second_teacher_id === teacher.id),
  );

/** Legend entries break only between each other, not within a name. */
const joinLegend = (items: string[]) =>
  items.map((item) => item.replace(/ /g, "\u00a0")).join("   ");

/** Explains the markers behind the second teacher, but only those that occur in the plan. */
function describeMarkers(entries: TimetableEntry[]): string[] {
  const kinds = new Set(entries.filter(hasSecondTeacher).map((e) => e.second_teacher_kind));
  const marked: DoubleStaffKind[] = ["mentored", "observation", "guided"];
  const markers = marked
    .filter((kind) => kinds.has(kind))
    .map((kind) => `${KIND_SUFFIX[kind].trim()} ${KIND_LABEL[kind]}`);
  return markers.length > 0 ? [joinLegend(markers)] : [];
}

function describeTeachers(entries: TimetableEntry[]): string {
  const names = new Map<string, string>();
  for (const e of entries) {
    names.set(e.teacher_abbreviation ?? "", e.teacher_name ?? "");
    if (hasSecondTeacher(e)) names.set(e.second_teacher_abbreviation!, e.second_teacher_name ?? "");
  }
  return joinLegend(
    [...names]
      .filter(([abbreviation, name]) => abbreviation && name)
      .sort(([a], [b]) => a.localeCompare(b, "de"))
      .map(([abbreviation, name]) => `${abbreviation} = ${name}`),
  );
}

function getClassPlan(timetable: Timetable, cls: SchoolClass): Plan {
  const entries = getClassEntries(timetable, cls);
  return {
    sheetName: `Klasse ${cls.name}`,
    title: `Stundenplan Klasse ${cls.name}`,
    schoolYear: timetable.school_year,
    entries,
    getParts: getClassParts,
    legend: [
      describeTeachers(entries),
      ...(entries.some(hasSecondTeacher) ? ["Grün: zwei Lehrkräfte"] : []),
      ...describeMarkers(entries),
    ].filter(Boolean),
  };
}

function getTeacherPlan(timetable: Timetable, teacher: Teacher): Plan {
  const entries = getTeacherEntries(timetable, teacher);
  return {
    sheetName: teacher.abbreviation,
    title: `Stundenplan ${teacher.first_name} ${teacher.last_name} (${teacher.abbreviation})`,
    schoolYear: timetable.school_year,
    entries,
    getParts: (lessons) => getTeacherParts(lessons, teacher.id),
    legend: [
      ...(entries.some((e) => e.teacher_id !== teacher.id)
        ? ["Grün: im Unterricht einer anderen Lehrkraft"]
        : []),
      ...describeMarkers(entries),
    ],
  };
}

const subjectRun = (part: LessonPart, size: number): TextRun => ({
  text: part.subject,
  bold: true,
  color: COLOR.text,
  size,
});

const detailRuns = (part: LessonPart, size: number): TextRun[] => [
  { text: part.detail, color: COLOR.muted, size },
  ...(part.colleague
    ? [
        {
          text: ` ${part.colleague}`,
          color: part.isHighlighted ? COLOR.emerald : COLOR.primary,
          size,
        },
      ]
    : []),
];

/**
 * The cells of one day and slot, arranged like LessonTile: up to two subjects side by side,
 * more of them below each other with the teachers on the right.
 */
function getTileCells(parts: LessonPart[], row: number, rowSpan: number, col: number): Cell[] {
  const tileStyle = (part: LessonPart): CellStyle => ({
    fill: part.isHighlighted ? COLOR.highlightedTile : COLOR.tile,
    border: COLOR.border,
  });
  if (parts.length === 0) {
    return [{ row, col, rowSpan, colSpan: COLUMNS_PER_DAY, style: { border: COLOR.border } }];
  }
  if (parts.length <= COLUMNS_PER_DAY) {
    return parts.map((part, i) => ({
      row,
      col: col + i,
      rowSpan,
      colSpan: COLUMNS_PER_DAY / parts.length,
      value: [subjectRun(part, 11), { text: "\n" }, ...detailRuns(part, 10)],
      style: { ...tileStyle(part), align: "center", wrap: true },
    }));
  }
  return parts.flatMap((part, i): Cell[] => {
    const start = Math.floor((i * rowSpan) / parts.length);
    const end = Math.floor(((i + 1) * rowSpan) / parts.length);
    const position = { row: row + start, rowSpan: end - start };
    const style: CellStyle = { ...tileStyle(part), shrink: true };
    return [
      { ...position, col, value: [subjectRun(part, 10)], style: { ...style, openSide: "right" } },
      {
        ...position,
        col: col + 1,
        value: detailRuns(part, 10),
        style: { ...style, openSide: "left", align: "right" },
      },
    ];
  });
}

function getPlanSheet(plan: Plan): Sheet {
  const headerStyle: CellStyle = {
    fill: COLOR.header,
    border: COLOR.border,
    align: "center",
    font: { bold: true, color: COLOR.text },
  };
  const rowHeights = [26, 18, 22];
  const cells: Cell[] = [
    {
      row: 1,
      col: 1,
      colSpan: LAST_COLUMN,
      value: plan.title,
      style: { font: { bold: true, size: 18, color: COLOR.text } },
    },
    {
      row: 2,
      col: 1,
      colSpan: LAST_COLUMN,
      value: `Schuljahr ${plan.schoolYear}, Stand ${formatDate(new Date().toISOString())}`,
      style: { valign: "top", font: { size: 10, color: COLOR.muted } },
    },
    { row: 3, col: 1, value: "Std.", style: headerStyle },
    ...WEEKDAYS.map((day, i) => ({
      row: 3,
      col: 2 + i * COLUMNS_PER_DAY,
      colSpan: COLUMNS_PER_DAY,
      value: day.label,
      style: headerStyle,
    })),
  ];

  const lastSlot = plan.entries.reduce((max, e) => Math.max(max, e.slot), MAX_SLOTS_PER_DAY);
  for (let slot = 1; slot <= lastSlot; slot++) {
    const days = WEEKDAYS.map((day) =>
      plan.getParts(plan.entries.filter((e) => e.day === day.value && e.slot === slot)),
    );
    // Subjects below each other need a row each, the height of the slot stays the same
    const mostParts = Math.max(...days.map((parts) => parts.length));
    const rowSpan = mostParts > COLUMNS_PER_DAY ? mostParts : 1;
    const row = rowHeights.length + 1;
    rowHeights.push(...Array<number>(rowSpan).fill(SLOT_HEIGHT / rowSpan));
    cells.push({
      row,
      col: 1,
      rowSpan,
      value: `${slot}.`,
      style: { ...headerStyle, font: { bold: true, color: COLOR.muted } },
    });
    days.forEach((parts, i) => {
      cells.push(...getTileCells(parts, row, rowSpan, 2 + i * COLUMNS_PER_DAY));
    });
  }

  rowHeights.push(8);
  for (const line of plan.legend) {
    rowHeights.push(Math.ceil(line.length / LEGEND_CHARS_PER_LINE) * LEGEND_LINE_HEIGHT);
    cells.push({
      row: rowHeights.length,
      col: 1,
      colSpan: LAST_COLUMN,
      value: line,
      style: { wrap: true, valign: "top", font: { size: 9, color: COLOR.muted } },
    });
  }
  return { name: plan.sheetName, columnWidths: COLUMN_WIDTHS, rowHeights, cells };
}

function getWorkloadSheet(timetable: Timetable, teachers: Teacher[]): Sheet {
  const header = ["Lehrkraft", "Kürzel", "Std./Wo. geplant", "Std./Wo. verfügbar", "Auslastung"];
  const rows = teachers.map((teacher) => {
    // A lesson taught to several classes at once has one entry per class but counts once
    const planned = new Set(getTeacherEntries(timetable, teacher).map((e) => `${e.day}-${e.slot}`))
      .size;
    const available = Math.max(0, teacher.hours_per_week - teacher.additional_duty_hours);
    return [
      `${teacher.last_name}, ${teacher.first_name}`,
      teacher.abbreviation,
      planned,
      available,
      available > 0 ? planned / available : 0,
    ];
  });
  return {
    name: "Lehrkräfte-Übersicht",
    columnWidths: [30, 10, 18, 18, 14],
    rowHeights: [22, ...rows.map(() => 18)],
    cells: [header, ...rows].flatMap((values, r) =>
      values.map((value, c) => ({
        row: r + 1,
        col: c + 1,
        value,
        style: {
          border: COLOR.border,
          fill: r === 0 ? COLOR.header : undefined,
          align: c === 0 ? ("left" as const) : ("center" as const),
          font: { bold: r === 0, color: COLOR.text },
          percent: r > 0 && c === 4,
        },
      })),
    ),
  };
}

/** One sheet per class. Classes without lessons are left out. */
export function exportClassPlans(timetable: Timetable, classes: SchoolClass[]): Uint8Array {
  const plans = classes.map((cls) => getClassPlan(timetable, cls));
  return writeWorkbook(plans.filter((p) => p.entries.length > 0).map(getPlanSheet));
}

/** One sheet per teacher. Teachers without lessons are left out. */
export function exportTeacherPlans(
  timetable: Timetable,
  teachers: Teacher[],
  { withWorkload = false } = {},
): Uint8Array {
  const plans = teachers.map((teacher) => getTeacherPlan(timetable, teacher));
  const sheets = plans.filter((p) => p.entries.length > 0).map(getPlanSheet);
  if (withWorkload) sheets.push(getWorkloadSheet(timetable, teachers));
  return writeWorkbook(sheets);
}

/** File name without characters that Windows or macOS forbid, e.g. the slash of the school year. */
export function getExportFileName(timetable: Timetable, subject: string): string {
  const name = `Stundenplan ${timetable.school_year} ${subject}`;
  return `${name.replace(/[/\\:*?"<>|]/g, "-").replace(/\s+/g, "_")}.xlsx`;
}
