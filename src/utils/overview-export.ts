import { hasSecondTeacher } from "@/components/timetable/lesson-parts";
import { MAX_SLOTS_PER_DAY, WEEKDAYS } from "@/types";
import type { SchoolClass, Subject, Teacher, Timetable, TimetableEntry } from "@/types";
import { getClassTeachers } from "./class-teachers";
import { getOverviewPlans, type LessonBlock, type OverviewLayout } from "./overview-plans";
import { getSubtitle, PLAN_COLOR as COLOR } from "./timetable-plan";
import {
  columnName,
  writeWorkbook,
  type Cell,
  type CellStyle,
  type Highlight,
  type Sheet,
} from "./xlsx-writer";

/**
 * The overall view of a timetable as a workbook to continue working with. Its structure follows
 * the workbook the school has used for planning: the distribution of subjects with the hours of
 * the teachers, the main timetable with all classes side by side, and the plan of a teacher or
 * class to choose. Hours are calculated by formulas, subjects and teachers can be chosen from
 * lists and highlighted by color.
 */

export interface OverviewData {
  timetable: Timetable;
  classes: SchoolClass[];
  subjects: Subject[];
  teachers: Teacher[];
}

const DISTRIBUTION_SHEET = "Fächerverteilung";
const TIMETABLE_SHEET = "Hauptstundenplan";
const LISTS_SHEET = "Listen";
// Defined names, see `getListsSheet`
const TEACHER_LIST = "KuerzelListe";
const SUBJECT_LIST = "FachListe";
const HIGHLIGHT_LIST = "HervorhebenListe";
const CLASS_LIST = "KlassenListe";

const NOT_TAUGHT = "E2E5EA";
const SEPARATOR = "94A3B8";
const HIGHLIGHTS = [
  { fill: "2563EB", color: "FFFFFF" },
  { fill: "DC2626", color: "FFFFFF" },
  { fill: "D946EF", color: "FFFFFF" },
  { fill: "F59E0B", color: "0F172A" },
  { fill: "0F766E", color: "FFFFFF" },
  { fill: "475569", color: "FFFFFF" },
];
const FONT_SIZE = 9;
const LINE_HEIGHT = 13;

const hair = { line: "hair" as const, color: SEPARATOR };
const headerStyle: CellStyle = {
  fill: COLOR.header,
  border: SEPARATOR,
  align: "center",
  font: { bold: true, size: FONT_SIZE, color: COLOR.text },
};
const bodyStyle: CellStyle = {
  border: SEPARATOR,
  align: "center",
  shrink: true,
  font: { size: FONT_SIZE, color: COLOR.text },
};
const doubleStaffingStyle: CellStyle = {
  ...bodyStyle,
  fill: COLOR.highlightedTile,
  font: { size: FONT_SIZE, color: COLOR.emerald },
};

/** Fine lines between the lines of a lesson or class. */
const getInnerSides = (line: number, lines: number): CellStyle["sides"] => ({
  ...(line > 0 ? { top: hair } : {}),
  ...(line < lines - 1 ? { bottom: hair } : {}),
});

const range = (fromCol: number, fromRow: number, toCol: number, toRow: number) =>
  `${columnName(fromCol)}${fromRow}:${columnName(toCol)}${toRow}`;
const absoluteRange = (col: number, fromRow: number, toRow: number) =>
  `$${columnName(col)}$${fromRow}:$${columnName(col)}$${toRow}`;

const getClassTeacherNames = (teachers: Teacher[], cls: SchoolClass) =>
  getClassTeachers(teachers, cls).map((t) => t.abbreviation);

/**
 * Title, subtitle and the fields for highlighting in the first two rows. `fields` contains the
 * first column and the width of each field, `labelColumn` the column of the label before them.
 */
function getHead(
  title: string,
  timetable: Timetable,
  labelColumn: number,
  fields: { col: number; colSpan: number }[],
): Cell[] {
  const labelSpan = fields[0].col - labelColumn;
  return [
    {
      row: 1,
      col: 1,
      colSpan: labelColumn - 1,
      value: title,
      style: { font: { bold: true, size: 18, color: COLOR.text } },
    },
    {
      row: 2,
      col: 1,
      colSpan: labelColumn - 1,
      value: getSubtitle({ schoolYear: timetable.school_year }),
      style: { font: { size: 10, color: COLOR.muted } },
    },
    {
      row: 2,
      col: labelColumn,
      colSpan: labelSpan,
      value: "Hervorheben:",
      style: { align: "right", font: { size: 10, color: COLOR.muted } },
    },
    ...fields.map(({ col, colSpan }, i) => ({
      row: 2,
      col,
      colSpan,
      style: {
        align: "center" as const,
        font: { bold: true, size: 10, color: COLOR.text },
        sides: Object.fromEntries(
          ["left", "right", "top", "bottom"].map((side) => [
            side,
            { line: "thin", color: HIGHLIGHTS[i].fill },
          ]),
        ),
      },
    })),
  ];
}

/** Colors all cells of the ranges that contain the text of one of the fields. */
const getHighlights = (fields: { col: number }[], ranges: string[]): Highlight[] =>
  fields.flatMap(({ col }, i) => {
    const field = `$${columnName(col)}$2`;
    return [`${columnName(col)}2`, ...ranges].map((area) => {
      const first = area.split(":")[0];
      return {
        ...HIGHLIGHTS[i],
        bold: true,
        range: area,
        formula: `AND(${first}<>"",${first}=${field})`,
      };
    });
  });

/** The same for cells that can contain several names, separated by commas. */
const getListHighlights = (fields: { col: number }[], area: string): Highlight[] =>
  fields.map(({ col }, i) => {
    const [first] = area.split(":");
    const field = `$${columnName(col)}$2`;
    return {
      ...HIGHLIGHTS[i],
      bold: true,
      range: area,
      formula: `AND(${field}<>"",ISNUMBER(SEARCH(", "&${field}&",",", "&${first}&",")))`,
    };
  });

// ─── Distribution of subjects ────────────────────────────────────────────────

interface Assignment {
  teacher: string;
  /** Lessons that count for the hours of the teacher. */
  hours: number;
  /** Lessons taught together with another class, for which the hours already count. */
  sharedHours: number;
}

/** The lessons of every teacher per class and subject. A lesson with several classes counts once. */
function getAssignments(entries: TimetableEntry[]) {
  const counted = new Set<string>();
  const main = new Map<string, Assignment[]>();
  const double = new Map<string, Assignment[]>();
  const add = (map: Map<string, Assignment[]>, e: TimetableEntry, id: number, teacher: string) => {
    const key = `${e.class_id}-${e.subject_id}`;
    const list = map.get(key) ?? [];
    map.set(key, list);
    let assignment = list.find((a) => a.teacher === teacher);
    if (!assignment) {
      assignment = { teacher, hours: 0, sharedHours: 0 };
      list.push(assignment);
    }
    const lesson = `${id}-${e.day}-${e.slot}`;
    if (counted.has(lesson)) assignment.sharedHours++;
    else assignment.hours++;
    counted.add(lesson);
  };
  for (const e of entries) {
    add(main, e, e.teacher_id, e.teacher_abbreviation ?? "");
    if (hasSecondTeacher(e)) add(double, e, e.second_teacher_id!, e.second_teacher_abbreviation!);
  }
  const get = (map: Map<string, Assignment[]>) => (cls: SchoolClass, subject: Subject) =>
    map.get(`${cls.id}-${subject.id}`) ?? [];
  return { getMain: get(main), getDouble: get(double) };
}

/** The class teachers of one class. A single one is centered over all lines, several are listed. */
function getClassTeacherCells(names: string[], row: number, lines: number): Cell[] {
  if (names.length <= 1)
    return [{ row, col: 2, rowSpan: lines, value: names[0] ?? "", style: bodyStyle }];
  return Array.from({ length: lines }, (_, line) => ({
    row: row + line,
    col: 2,
    value: names[line],
    style: { ...bodyStyle, sides: getInnerSides(line, lines) },
  }));
}

type StaffLine = [teacher: string, hours: number | string];

/** Teacher and hours per line. Hours in brackets are text, so the formulas ignore them. */
const getLines = (assignments: Assignment[]): StaffLine[] =>
  assignments.flatMap(({ teacher, hours, sharedHours }) => [
    ...(hours > 0 ? [[teacher, hours] as [string, number]] : []),
    ...(sharedHours > 0 ? [[teacher, `(${sharedHours})`] as [string, string]] : []),
  ]);

const COLUMNS_PER_SUBJECT = 4;
const FIRST_SUBJECT_COLUMN = 3;
const SPARE_TEACHER_ROWS = 5;

/** The teachers of one subject in one class. */
interface StaffField {
  row: number;
  col: number;
  lines: number;
  isTaught: boolean;
  main: StaffLine[];
  double: StaffLine[];
}

const getStaffCells = (field: StaffField): Cell[] =>
  Array.from({ length: field.lines }, (_, line) => [
    ...getMainTeacherCells(field, line),
    ...getSecondTeacherCells(field, line),
  ]).flat();

/** A single teacher is centered over all lines, several ones are listed. */
function getMainTeacherCells(field: StaffField, line: number): Cell[] {
  const { row, col, lines, isTaught, main } = field;
  const isList = main.length > 1;
  if (!isList && line > 0) return [];
  const taughtFill = main.length > 0 ? COLOR.tile : undefined;
  const base: CellStyle = { ...bodyStyle, fill: isTaught ? taughtFill : NOT_TAUGHT };
  const sides = isList ? getInnerSides(line, lines) : {};
  const position = { row: row + line, rowSpan: isList ? 1 : lines };
  const [teacher, hours] = main[line] ?? [];
  return [
    {
      ...position,
      col,
      value: teacher,
      style: { ...base, sides: { ...sides, right: hair } },
    },
    {
      ...position,
      col: col + 1,
      value: hours,
      style: { ...base, sides: { ...sides, left: hair, right: hair } },
    },
  ];
}

function getSecondTeacherCells(field: StaffField, line: number): Cell[] {
  const { row, col, lines, isTaught, double } = field;
  const base: CellStyle = double[line]
    ? doubleStaffingStyle
    : { ...bodyStyle, fill: isTaught ? undefined : NOT_TAUGHT };
  const sides = getInnerSides(line, lines);
  const [teacher, hours] = double[line] ?? [];
  return [
    {
      row: row + line,
      col: col + 2,
      value: teacher,
      style: { ...base, sides: { ...sides, left: hair, right: hair } },
    },
    {
      row: row + line,
      col: col + 3,
      value: hours,
      style: { ...base, sides: { ...sides, left: hair } },
    },
  ];
}

/** Hours in the distribution by teacher. */
type StaffTotals = Map<string, { main: number; double: number }>;

function addToTotals(totals: StaffTotals, kind: "main" | "double", lines: StaffLine[]) {
  for (const [teacher, hours] of lines) {
    const total = totals.get(teacher) ?? { main: 0, double: 0 };
    if (typeof hours === "number") total[kind] += hours;
    totals.set(teacher, total);
  }
}

/**
 * Row of a teacher in the table below the distribution, `null` for a spare row. `sumHours`
 * creates the formula for the hours as main or as second teacher.
 */
function getHoursRow(
  row: number,
  teacher: Teacher | null,
  totals: StaffTotals,
  sumHours: (row: number, offset: number) => string,
): Cell[] {
  const calculated = (col: number, formula: string, value: number): Cell => ({
    row,
    col,
    formula: `IF($A${row}="","",${formula})`,
    value: teacher ? value : "",
    style: { ...bodyStyle, fill: COLOR.header },
  });
  const { main, double } = totals.get(teacher?.abbreviation ?? "") ?? { main: 0, double: 0 };
  const difference =
    main + double + (teacher?.additional_duty_hours ?? 0) - (teacher?.hours_per_week ?? 0);
  return [
    { row, col: 1, value: teacher?.abbreviation, style: bodyStyle },
    {
      row,
      col: 2,
      value: teacher ? `${teacher.first_name} ${teacher.last_name}` : undefined,
      style: { ...bodyStyle, align: "left" },
    },
    { row, col: 3, value: teacher?.hours_per_week, style: bodyStyle },
    calculated(4, sumHours(row, 0), main),
    calculated(5, sumHours(row, 2), double),
    { row, col: 6, value: teacher ? teacher.additional_duty_hours : undefined, style: bodyStyle },
    calculated(7, `D${row}+E${row}+F${row}-C${row}`, difference),
  ];
}

function getDistributionSheet({ timetable, classes, subjects, teachers }: OverviewData) {
  const { getMain, getDouble } = getAssignments(timetable.entries);
  const isTaught = (cls: SchoolClass, subject: Subject) =>
    getMain(cls, subject).length > 0 ||
    (!subject.excluded_class_ids.includes(cls.id) &&
      subject.grade_configs.some((g) => g.grade_level === cls.grade_level && g.hours_per_week > 0));
  const columns = subjects
    .filter((subject) => classes.some((cls) => isTaught(cls, subject)))
    .map((subject, i) => ({ subject, col: FIRST_SUBJECT_COLUMN + i * COLUMNS_PER_SUBJECT }));
  const lastColumn = FIRST_SUBJECT_COLUMN + columns.length * COLUMNS_PER_SUBJECT - 1;

  const fields = HIGHLIGHTS.map((_, i) => ({ col: 14 + 2 * i, colSpan: 2 }));
  const cells = getHead("Fächerverteilung", timetable, 10, fields);
  const rowHeights = [26, 18, 20, 16];
  cells.push(
    { row: 3, col: 1, rowSpan: 2, value: "Klasse", style: headerStyle },
    { row: 3, col: 2, rowSpan: 2, value: "Klassenleitung", style: headerStyle },
  );
  for (const { subject, col } of columns) {
    const small: CellStyle = { ...headerStyle, font: { size: 8, color: COLOR.muted } };
    cells.push(
      { row: 3, col, colSpan: COLUMNS_PER_SUBJECT, value: subject.name, style: headerStyle },
      { row: 4, col, colSpan: 2, value: "Haupt.", style: { ...small, sides: { right: hair } } },
      {
        row: 4,
        col: col + 2,
        colSpan: 2,
        value: "DPB",
        style: { ...small, sides: { left: hair } },
      },
    );
  }

  const firstClassRow = rowHeights.length + 1;
  const totals: StaffTotals = new Map();
  const classRows: OverviewLayout["distribution"]["classRows"] = [];
  for (const cls of classes) {
    const row = rowHeights.length + 1;
    const content = columns.map(({ subject, col }) => ({
      col,
      isTaught: isTaught(cls, subject),
      main: getLines(getMain(cls, subject)),
      double: getLines(getDouble(cls, subject)),
    }));
    const classTeachers = getClassTeacherNames(teachers, cls);
    const lines = Math.max(
      3,
      classTeachers.length,
      ...content.flatMap((c) => [c.main.length, c.double.length]),
    );
    classRows.push({ row, lines });
    rowHeights.push(...new Array<number>(lines).fill(LINE_HEIGHT));
    cells.push(
      { row, col: 1, rowSpan: lines, value: cls.name, style: headerStyle },
      ...getClassTeacherCells(classTeachers, row, lines),
    );
    for (const field of content) {
      addToTotals(totals, "main", field.main);
      addToTotals(totals, "double", field.double);
      cells.push(...getStaffCells({ ...field, row, lines }));
    }
  }
  const lastClassRow = rowHeights.length;

  const note = (value: string) => {
    rowHeights.push(LINE_HEIGHT);
    cells.push({
      row: rowHeights.length,
      col: 1,
      colSpan: 24,
      value,
      style: { font: { size: 8, color: COLOR.muted } },
    });
  };
  note("DPB: Doppelbesetzung. Grau: Fach wird in der Klasse nicht unterrichtet.");
  note("In Klammern: gemeinsamer Unterricht mit einer anderen Klasse, dort bereits gezählt.");
  rowHeights.push(LINE_HEIGHT);

  // Hours of the teachers. The table has no merged cells, otherwise Excel could not sort it.
  const tableRow = rowHeights.length + 1;
  rowHeights.push(92);
  ["Kürzel", "Name"].forEach((value, i) =>
    cells.push({ row: tableRow, col: i + 1, value, style: headerStyle }),
  );
  ["Stunden/Woche", "Unterricht", "Doppelbesetzung", "Ermäßigungsstunden", "Differenz"].forEach(
    (value, i) =>
      cells.push({
        row: tableRow,
        col: i + 3,
        value,
        style: { ...headerStyle, isVertical: true },
      }),
  );
  const sumHours = (row: number, offset: number) =>
    columns
      .map(({ col }) => {
        const names = absoluteRange(col + offset, firstClassRow, lastClassRow);
        const hours = absoluteRange(col + offset + 1, firstClassRow, lastClassRow);
        return `SUMIF(${names},$A${row},${hours})`;
      })
      .join("+") || "0";
  const rows: (Teacher | null)[] = [...teachers, ...new Array<null>(SPARE_TEACHER_ROWS).fill(null)];
  for (const teacher of rows) {
    const row = rowHeights.length + 1;
    rowHeights.push(LINE_HEIGHT);
    cells.push(...getHoursRow(row, teacher, totals, sumHours));
  }
  const lastRow = rowHeights.length;
  const difference = `G${tableRow + 1}`;

  const sheet: Sheet = {
    name: DISTRIBUTION_SHEET,
    columnWidths: [
      8,
      22,
      ...new Array<number>(Math.max(lastColumn, fields[fields.length - 1].col + 1) - 2)
        .fill(0)
        .map((_, i) => (i % 2 === 0 ? 6 : 4.5)),
    ],
    rowHeights,
    cells,
    paper: "a3",
    frozen: { rows: 4, columns: 2 },
    autoFilter: range(1, tableRow, 7, lastRow),
    dropdowns: [
      { ranges: fields.map(({ col }) => `${columnName(col)}2`), source: HIGHLIGHT_LIST },
      {
        ranges: [
          range(2, firstClassRow, 2, lastClassRow),
          ...columns.flatMap(({ col }) => [
            range(col, firstClassRow, col, lastClassRow),
            range(col + 2, firstClassRow, col + 2, lastClassRow),
          ]),
        ],
        source: TEACHER_LIST,
      },
    ],
    highlights: [
      ...getHighlights(fields, [
        range(2, firstClassRow, lastColumn, lastClassRow),
        range(1, tableRow + 1, 1, lastRow),
      ]),
      {
        range: `${difference}:G${lastRow}`,
        formula: `${difference}=0`,
        fill: "D1FAE5",
        color: COLOR.emerald,
        bold: true,
      },
      {
        range: `${difference}:G${lastRow}`,
        formula: `AND(ISNUMBER(${difference}),${difference}<>0)`,
        fill: "FEE2E2",
        color: "B91C1C",
        bold: true,
      },
    ],
  };
  const ranges = {
    classRows,
    abbreviations: absoluteRange(1, tableRow + 1, lastRow),
    teacherNames: absoluteRange(2, tableRow + 1, lastRow),
  };
  return { sheet, ranges };
}

// ─── Main timetable ──────────────────────────────────────────────────────────

const COLUMNS_PER_CLASS = 3;
const FIRST_CLASS_COLUMN = 3;
const CLASS_NAME_ROW = 3;

/** One line of a lesson in the main timetable: subject, teacher and second teacher. */
function getLessonCells(
  lesson: TimetableEntry | undefined,
  position: { row: number; col: number },
  isUsed: boolean,
  inner: CellStyle["sides"],
): Cell[] {
  const { row, col } = position;
  const base: CellStyle = { ...bodyStyle, fill: isUsed ? COLOR.tile : undefined };
  const isDouble = !!lesson && hasSecondTeacher(lesson);
  return [
    {
      row,
      col,
      value: lesson?.subject_name,
      style: { ...base, sides: { ...inner, right: hair } },
    },
    {
      row,
      col: col + 1,
      value: lesson?.teacher_abbreviation,
      style: { ...base, sides: { ...inner, left: hair, right: hair } },
    },
    {
      row,
      col: col + 2,
      value: isDouble ? lesson.second_teacher_abbreviation : undefined,
      style: { ...(isDouble ? doubleStaffingStyle : base), sides: { ...inner, left: hair } },
    },
  ];
}

function getTimetableSheet({ timetable, classes, teachers }: OverviewData) {
  const columns = classes.map((cls, i) => ({
    cls,
    col: FIRST_CLASS_COLUMN + i * COLUMNS_PER_CLASS,
  }));
  const lastColumn = FIRST_CLASS_COLUMN + classes.length * COLUMNS_PER_CLASS - 1;
  const fields = HIGHLIGHTS.map((_, i) => ({
    col: 9 + Math.floor(i / 2) * COLUMNS_PER_CLASS + (i % 2),
    colSpan: 1 + (i % 2),
  }));
  const cells = getHead("Hauptstundenplan", timetable, 6, fields);
  const rowHeights = [26, 18, 18, 16];
  cells.push(
    { row: 3, col: 1, rowSpan: 2, value: "Bemerkungen", style: headerStyle },
    { row: 3, col: 2, rowSpan: 2, value: "Std.", style: headerStyle },
  );
  for (const { cls, col } of columns) {
    const small: CellStyle = { ...headerStyle, font: { size: 8, color: COLOR.muted } };
    cells.push(
      { row: CLASS_NAME_ROW, col, colSpan: 2, value: cls.name, style: headerStyle },
      {
        row: CLASS_NAME_ROW,
        col: col + 2,
        value: getClassTeacherNames(teachers, cls).join(", "),
        style: bodyStyle,
      },
      { row: 4, col, value: "Fach", style: { ...small, sides: { right: hair } } },
      {
        row: 4,
        col: col + 1,
        value: "Haupt.",
        style: { ...small, sides: { left: hair, right: hair } },
      },
      { row: 4, col: col + 2, value: "DPB", style: { ...small, sides: { left: hair } } },
    );
  }

  const firstRow = rowHeights.length + 1;
  const blocks: LessonBlock[] = [];
  const lastSlot = timetable.entries.reduce((max, e) => Math.max(max, e.slot), MAX_SLOTS_PER_DAY);
  for (const day of WEEKDAYS) {
    rowHeights.push(16);
    cells.push({
      row: rowHeights.length,
      col: 1,
      colSpan: lastColumn,
      value: day.label,
      style: { ...headerStyle, align: "left", font: { bold: true, size: 10, color: COLOR.text } },
    });
    const absent = teachers
      .filter((t) => t.has_free_day && t.free_days.includes(day.value))
      .map((t) => t.abbreviation);
    for (let slot = 1; slot <= lastSlot; slot++) {
      const row = rowHeights.length + 1;
      const lessons = columns.map(({ cls }) =>
        timetable.entries.filter(
          (e) => e.class_id === cls.id && e.day === day.value && e.slot === slot,
        ),
      );
      const lines = Math.max(2, ...lessons.map((l) => l.length));
      blocks.push({ day: day.value, slot, row, lines, lessons });
      rowHeights.push(...new Array<number>(lines).fill(LINE_HEIGHT));
      cells.push({ row, col: 2, rowSpan: lines, value: `${slot}.`, style: headerStyle });
      for (let line = 0; line < lines; line++) {
        const inner = getInnerSides(line, lines);
        const note = slot === 1 && line === 0 && absent.length > 0;
        cells.push({
          row: row + line,
          col: 1,
          value: note ? `Frei: ${absent.join(", ")}` : undefined,
          style: { ...bodyStyle, align: "left", sides: inner },
        });
        columns.forEach(({ col }, i) => {
          const position = { row: row + line, col };
          cells.push(...getLessonCells(lessons[i][line], position, lessons[i].length > 0, inner));
        });
      }
    }
  }
  const lastRow = rowHeights.length;

  rowHeights.push(18);
  cells.push({
    row: rowHeights.length,
    col: 1,
    colSpan: 2,
    value: "Stunden pro Klasse",
    style: headerStyle,
  });
  for (const { cls, col } of columns) {
    // Parallel subjects are on further lines, so counting the first ones counts the hours
    const hours = new Set(
      timetable.entries.filter((e) => e.class_id === cls.id).map((e) => `${e.day}-${e.slot}`),
    ).size;
    const lessonCells = blocks.map(({ row }) => `${columnName(col)}${row}`);
    cells.push({
      row: rowHeights.length,
      col,
      colSpan: COLUMNS_PER_CLASS,
      formula: `COUNTA(${lessonCells.join(",")})`,
      value: hours,
      style: headerStyle,
    });
  }

  const columnCount = Math.max(lastColumn, fields[fields.length - 1].col + 1);
  const sheet: Sheet = {
    name: TIMETABLE_SHEET,
    columnWidths: [
      24,
      5,
      ...new Array<number>(columnCount - 2)
        .fill(0)
        .map((_, i) => (i % COLUMNS_PER_CLASS === 0 ? 12 : 6.5)),
    ],
    rowHeights,
    cells,
    paper: "a3",
    frozen: { rows: 4, columns: 2 },
    dropdowns: [
      { ranges: fields.map(({ col }) => `${columnName(col)}2`), source: HIGHLIGHT_LIST },
      {
        ranges: columns.map(({ col }) => range(col, firstRow, col, lastRow)),
        source: SUBJECT_LIST,
      },
      {
        ranges: columns.map(({ col }) => range(col + 1, firstRow, col + 2, lastRow)),
        source: TEACHER_LIST,
      },
    ],
    highlights: [
      ...getHighlights(fields, [range(FIRST_CLASS_COLUMN, 3, lastColumn, lastRow)]),
      ...getListHighlights(fields, range(FIRST_CLASS_COLUMN, 3, lastColumn, 3)),
    ],
  };
  return { sheet, blocks };
}

// ─── Lists ───────────────────────────────────────────────────────────────────

/** Teachers and subjects share a column, because a dropdown can only show a single one. */
function getListsSheet({ classes, subjects, teachers }: OverviewData) {
  const values = [...teachers.map((t) => t.abbreviation), ...subjects.map((s) => s.name)];
  const sheet: Sheet = {
    name: LISTS_SHEET,
    columnWidths: [30, 18],
    rowHeights: [20, ...new Array<number>(Math.max(values.length, classes.length)).fill(15)],
    cells: [
      { header: "Auswahl: Kürzel und Fächer", items: values },
      { header: "Auswahl: Klassen", items: classes.map((c) => c.name) },
    ].flatMap(({ header, items }, i): Cell[] => [
      { row: 1, col: i + 1, value: header, style: headerStyle },
      ...items.map((value, k) => ({
        row: k + 2,
        col: i + 1,
        value,
        style: { ...bodyStyle, align: "left" as const },
      })),
    ]),
  };
  const list = (from: number, count: number, col = 1) =>
    `${LISTS_SHEET}!` + absoluteRange(col, from, from + Math.max(1, count) - 1);
  const names = {
    [TEACHER_LIST]: list(2, teachers.length),
    [SUBJECT_LIST]: list(2 + teachers.length, subjects.length),
    [HIGHLIGHT_LIST]: list(2, values.length),
    [CLASS_LIST]: list(2, classes.length, 2),
  };
  return { sheet, names };
}

const CATEGORY_ORDER = { main: 0, minor: 1, activity: 2 };

export function exportOverview(data: OverviewData): Uint8Array {
  const subjects = [...data.subjects].sort(
    (a, b) =>
      CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] || a.name.localeCompare(b.name, "de"),
  );
  const sorted = { ...data, subjects };
  const lists = getListsSheet(sorted);
  const distribution = getDistributionSheet(sorted);
  const main = getTimetableSheet(sorted);
  const { plans, calculation } = getOverviewPlans({
    timetable: data.timetable,
    classes: data.classes,
    teachers: data.teachers,
    main: {
      sheet: TIMETABLE_SHEET,
      headerRow: CLASS_NAME_ROW,
      firstColumn: FIRST_CLASS_COLUMN,
      columnsPerClass: COLUMNS_PER_CLASS,
      blocks: main.blocks,
    },
    distribution: { sheet: DISTRIBUTION_SHEET, ...distribution.ranges },
    lists: { teachers: TEACHER_LIST, classes: CLASS_LIST },
  });
  return writeWorkbook(
    [distribution.sheet, main.sheet, ...plans, lists.sheet, calculation],
    lists.names,
  );
}
