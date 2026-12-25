import { hasSecondTeacher } from "@/components/timetable/lesson-parts";
import { WEEKDAYS } from "@/types";
import type { SchoolClass, Teacher, Timetable, TimetableEntry, Weekday } from "@/types";
import { getClassTeachers } from "./class-teachers";
import { getSubtitle, PLAN_COLOR as COLOR } from "./timetable-plan";
import { columnName, type Cell, type CellStyle, type Sheet } from "./xlsx-writer";

/**
 * The sheets of the overview that show the plan of a single teacher or class. The teacher or
 * class is chosen in the sheet. Formulas read the lessons from the main timetable, so the plans
 * follow every change there. They avoid functions that only recent versions of Excel know.
 */

/** Where the other sheets of the overview contain the data for the plans. */
export interface OverviewLayout {
  timetable: Timetable;
  classes: SchoolClass[];
  teachers: Teacher[];
  /** Main timetable: the row with the class names and the columns of the classes. */
  main: {
    sheet: string;
    headerRow: number;
    firstColumn: number;
    /** Subject, teacher and second teacher. */
    columnsPerClass: number;
    blocks: LessonBlock[];
  };
  distribution: {
    sheet: string;
    /** By class: its first row with the name, and the number of lines for the class teachers. */
    classRows: { row: number; lines: number }[];
    /** Absolute ranges with one row per teacher. */
    abbreviations: string;
    teacherNames: string;
  };
  /** Defined names of the lists to choose from. */
  lists: { teachers: string; classes: string };
}

/** The rows of the main timetable for one day and slot. */
export interface LessonBlock {
  day: Weekday;
  slot: number;
  row: number;
  lines: number;
  /** The lessons per class, one per line. */
  lessons: TimetableEntry[][];
}

const TEACHER_SHEET = "Lehrerplanung";
const CLASS_SHEET = "Klassenplanung";
const CALCULATION_SHEET = "Berechnung";

// Position of the chosen teacher or class in both plans
const CHOICE_ROW = 4;
const CHOICE = `$B$${CHOICE_ROW}`;
const HEADER_ROW = 6;
const LAST_DAY_COLUMN = 1 + WEEKDAYS.length;
const CHOICE_FILL = "FEF3C7";

/** A formula together with its current result. */
interface Calculated<T extends string | number> {
  formula: string;
  value: T;
}

const EMPTY: Calculated<string> = { formula: '""', value: "" };
const LINE_BREAK = "CHAR(10)";

// ─── Calculation ─────────────────────────────────────────────────────────────

// Columns with the results, the steps to get there follow behind them
const RESULT = { classText: 2, classFlag: 3, teacherText: 4, teacherFlag: 5 };
/** Columns of the rows with the class teachers. */
const CLASS_TEACHER = { className: 1, names: 2, isChosen: 3 };
const FIRST_STEP_COLUMN = 7;
const CALCULATION_HEADER_ROW = 2;
/** Added to the line of a lesson in which the teacher is the second one. */
const JOINED = 100;

/**
 * A hidden sheet with one row per day and slot. The text of a plan is put together step by step,
 * line by line for the class and class by class for the teacher.
 */
function getCalculationSheet(layout: OverviewLayout, teacher: string, className: string): Sheet {
  const { classes, main } = layout;
  const { blocks, columnsPerClass, firstColumn } = main;
  const mainRef = (ref: string) => `'${main.sheet}'!${ref}`;
  const lastColumn = columnName(firstColumn + classes.length * columnsPerClass - 1);
  const rowOf = (row: number) =>
    mainRef(`$${columnName(firstColumn)}$${row}:$${lastColumn}$${row}`);
  const cells: Cell[] = [];

  const classIndex = classes.findIndex((c) => c.name === className);
  const classColumn = "$B$1";
  cells.push(
    { row: 1, col: 1, value: "Spalte der Klasse" },
    {
      row: 1,
      col: 2,
      formula: `IFERROR(MATCH('${CLASS_SHEET}'!${CHOICE},${rowOf(main.headerRow)},0),0)`,
      value: classIndex < 0 ? 0 : classIndex * columnsPerClass + 1,
    },
    ...["Stunde", "Klasse", "Klasse: DPB", "Lehrkraft", "Lehrkraft: DPB"].map((value, i) => ({
      row: CALCULATION_HEADER_ROW,
      col: i + 1,
      value,
    })),
  );

  blocks.forEach((block, i) => {
    const row = CALCULATION_HEADER_ROW + 1 + i;
    let nextColumn = FIRST_STEP_COLUMN;
    const addStep = <T extends string | number>(step: Calculated<T>): Calculated<T> => {
      cells.push({ row, col: nextColumn, ...step });
      return { formula: `$${columnName(nextColumn++)}${row}`, value: step.value };
    };
    const lines = Array.from({ length: block.lines }, (_, line) => line);

    // The class: one step per line, i.e. per parallel subject
    let classText = EMPTY;
    for (const line of lines) {
      const field = (offset: string) => `INDEX(${rowOf(block.row + line)},${classColumn}${offset})`;
      const [subject, first, second] = [field(""), field("+1"), field("+2")];
      const e: TimetableEntry | undefined = block.lessons[classIndex]?.[line];
      const text = e ? describeClassLesson(e) : "";
      classText = addStep({
        formula:
          `IF(${classColumn}=0,"",IF(${subject}&${first}&${second}="",${classText.formula},` +
          `${classText.formula}&IF(${classText.formula}="","",${LINE_BREAK})&${subject}&` +
          `IF(${first}&${second}="",""," – "&${first}&IF(${second}="","","/"&${second}))))`,
        value: joinLines(classText.value, text),
      });
    }
    const secondTeachers = lines.map(
      (line) => `(INDEX(${rowOf(block.row + line)},${classColumn}+2)<>"")`,
    );
    const isDouble = (block.lessons[classIndex] ?? []).some(hasSecondTeacher);

    // The teacher: steps per class. The same subject in several classes is a single lesson
    const choice = `'${TEACHER_SHEET}'!${CHOICE}`;
    let text = EMPTY;
    let lastSubject = EMPTY;
    let colleague = EMPTY;
    const foundLines: Calculated<number>[] = [];
    classes.forEach((cls, c) => {
      const column = (offset: number) => {
        const name = columnName(firstColumn + c * columnsPerClass + offset);
        return mainRef(`$${name}$${block.row}:$${name}$${block.row + block.lines - 1}`);
      };
      const lessons = block.lessons[c];
      const own = lessons.findIndex((e) => e.teacher_abbreviation === teacher);
      const joined = lessons.findIndex(
        (e) => hasSecondTeacher(e) && e.second_teacher_abbreviation === teacher,
      );
      const e: TimetableEntry | undefined = lessons[own >= 0 ? own : joined];
      const isJoined = own < 0 && joined >= 0;
      const joinedLine = isJoined ? JOINED + joined + 1 : 0;
      const line = addStep({
        formula: `IFERROR(MATCH(${choice},${column(1)},0),IFERROR(${JOINED}+MATCH(${choice},${column(2)},0),0))`,
        value: own >= 0 ? own + 1 : joinedLine,
      });
      foundLines.push(line);

      const subject = addStep({
        formula: `IF(${line.formula}=0,${lastSubject.formula},INDEX(${column(0)},MOD(${line.formula},${JOINED}))&"")`,
        value: e ? (e.subject_name ?? "") : lastSubject.value,
      });
      const className = mainRef(
        `$${columnName(firstColumn + c * columnsPerClass)}$${main.headerRow}`,
      );
      const isSameSubject = text.value !== "" && subject.value === lastSubject.value;
      const lesson = subject.value ? `${subject.value} – ${cls.name}` : cls.name;
      const extendedText = isSameSubject
        ? `${text.value}, ${cls.name}`
        : joinLines(text.value, lesson);
      const nextText = addStep({
        formula:
          `IF(${line.formula}=0,${text.formula},IF(AND(${text.formula}<>"",${subject.formula}=${lastSubject.formula}),` +
          `${text.formula}&", "&${className},${text.formula}&IF(${text.formula}="","",${LINE_BREAK})&` +
          `IF(${subject.formula}="","",${subject.formula}&" – ")&${className}))`,
        value: e ? extendedText : text.value,
      });

      const mainTeacher = `INDEX(${column(1)},${line.formula}-${JOINED})`;
      const secondTeacher = `INDEX(${column(2)},${line.formula})`;
      const nextColleague = addStep({
        formula:
          `IF(OR(${line.formula}=0,${colleague.formula}<>""),${colleague.formula},` +
          `IF(${line.formula}>${JOINED},"(mit "&${mainTeacher}&" als Haupt.)",` +
          `IF(${secondTeacher}="","","(mit "&${secondTeacher}&" als DPB)")))`,
        value: !e || colleague.value ? colleague.value : describeColleague(e, isJoined),
      });
      text = nextText;
      lastSubject = subject;
      colleague = nextColleague;
    });

    const label = WEEKDAYS.find((day) => day.value === block.day)!.label;
    cells.push(
      { row, col: 1, value: `${label}, ${block.slot}. Stunde` },
      { row, col: RESULT.classText, ...classText },
      {
        row,
        col: RESULT.classFlag,
        formula: `IF(${classColumn}=0,0,IF(${secondTeachers.join("+")}>0,1,0))`,
        value: isDouble ? 1 : 0,
      },
      {
        row,
        col: RESULT.teacherText,
        formula: `${text.formula}&IF(${colleague.formula}="","",${LINE_BREAK}&${colleague.formula})`,
        value: joinLines(text.value, colleague.value),
      },
      {
        row,
        col: RESULT.teacherFlag,
        formula: `IF(MAX(0,${foundLines.map((line) => line.formula).join(",")})>${JOINED},1,0)`,
        value: foundLines.some((line) => line.value > JOINED) ? 1 : 0,
      },
    );
  });

  const classTeacherRow = getClassTeacherRow(layout);
  cells.push(...getClassTeacherCells(layout, teacher));
  return {
    name: CALCULATION_SHEET,
    isHidden: true,
    columnWidths: [24, 24, 12, 24, 14],
    rowHeights: new Array<number>(classTeacherRow + classes.length - 1).fill(15),
    cells,
  };
}

/** Below the lessons follows one row per class with its class teachers. */
const getClassTeacherRow = ({ main }: OverviewLayout) =>
  CALCULATION_HEADER_ROW + main.blocks.length + 1;

/** Name of the class, all its class teachers and whether the chosen teacher is one of them. */
function getClassTeacherCells(layout: OverviewLayout, chosen: string): Cell[] {
  const { classes, teachers, distribution } = layout;
  const ref = (range: string) => `'${distribution.sheet}'!${range}`;
  const choice = `'${TEACHER_SHEET}'!${CHOICE}`;
  return classes.flatMap((cls, i): Cell[] => {
    const row = getClassTeacherRow(layout) + i;
    const { row: firstRow, lines } = distribution.classRows[i];
    const own = getClassTeachers(teachers, cls);
    const steps: Cell[] = [];
    let text = EMPTY;
    for (let line = 0; line < lines; line++) {
      const cell = ref(`$B$${firstRow + line}`);
      const name = `INDEX(${ref(distribution.teacherNames)},MATCH(${cell},${ref(distribution.abbreviations)},0))`;
      const col = FIRST_STEP_COLUMN + line;
      const value = own
        .slice(0, line + 1)
        .map(describeTeacher)
        .join(", ");
      steps.push({
        row,
        col,
        formula:
          `IF(${cell}="",${text.formula},${text.formula}&IF(${text.formula}="","",", ")&` +
          `IFERROR(${name}&" ("&${cell}&")",${cell}))`,
        value,
      });
      text = { formula: `$${columnName(col)}${row}`, value };
    }
    const names = ref(`$B$${firstRow}:$B$${firstRow + lines - 1}`);
    return [
      { row, col: CLASS_TEACHER.className, formula: ref(`$A$${firstRow}`), value: cls.name },
      { row, col: CLASS_TEACHER.names, ...text },
      {
        row,
        col: CLASS_TEACHER.isChosen,
        formula: `IF(${choice}="",0,IF(COUNTIF(${names},${choice})>0,1,0))`,
        value: own.some((t) => t.abbreviation === chosen) ? 1 : 0,
      },
      ...steps,
    ];
  });
}

const joinLines = (...lines: string[]) => lines.filter((line) => line !== "").join("\n");

const describeClassLesson = (e: TimetableEntry) =>
  `${e.subject_name} – ${e.teacher_abbreviation}` +
  (hasSecondTeacher(e) ? `/${e.second_teacher_abbreviation}` : "");

function describeColleague(e: TimetableEntry, isJoined: boolean): string {
  if (isJoined) return `(mit ${e.teacher_abbreviation} als Haupt.)`;
  return hasSecondTeacher(e) ? `(mit ${e.second_teacher_abbreviation} als DPB)` : "";
}

// ─── Plans ───────────────────────────────────────────────────────────────────

interface PlanOptions {
  name: string;
  choiceLabel: string;
  choice: string;
  /** Defined name of the list to choose from. */
  list: string;
  /** Text about the chosen teacher or class. */
  description: Calculated<string>;
  textColumn: number;
  flagColumn: number;
}

function getPlanSheet(
  { timetable, main: { blocks } }: OverviewLayout,
  calculation: Sheet,
  options: PlanOptions,
): Sheet {
  const headerStyle: CellStyle = {
    fill: COLOR.header,
    border: COLOR.border,
    align: "center",
    font: { bold: true, color: COLOR.text },
  };
  const firstRow = HEADER_ROW + 1;
  const lastSlot = Math.max(...blocks.map((block) => block.slot));
  const lastRow = firstRow + lastSlot - 1;
  const area = `$B$${firstRow}:$${columnName(LAST_DAY_COLUMN)}$${lastRow}`;
  const lessons = blocks.map((block, i) => {
    const row = CALCULATION_HEADER_ROW + 1 + i;
    const result = (col: number) => ({
      formula: `'${CALCULATION_SHEET}'!$${columnName(col)}$${row}`,
      value: calculation.cells.find((c) => c.row === row && c.col === col)!.value,
    });
    return {
      row: firstRow + block.slot - 1,
      day: WEEKDAYS.findIndex((day) => day.value === block.day),
      text: result(options.textColumn),
      flag: result(options.flagColumn),
    };
  });

  const muted: CellStyle = { font: { size: 10, color: COLOR.muted } };
  const cells: Cell[] = [
    {
      row: 1,
      col: 1,
      colSpan: LAST_DAY_COLUMN,
      value: options.name,
      style: { font: { bold: true, size: 18, color: COLOR.text } },
    },
    {
      row: 2,
      col: 1,
      colSpan: LAST_DAY_COLUMN,
      value: getSubtitle({ schoolYear: timetable.school_year }),
      style: muted,
    },
    { row: CHOICE_ROW, col: 1, value: options.choiceLabel, style: { ...muted, align: "right" } },
    {
      row: CHOICE_ROW,
      col: 2,
      value: options.choice,
      style: {
        fill: CHOICE_FILL,
        border: COLOR.border,
        align: "center",
        font: { bold: true, color: COLOR.text },
        isUnlocked: true,
      },
    },
    {
      row: CHOICE_ROW,
      col: 3,
      formula: `"Wochenstunden: "&SUMPRODUCT((${area}<>"")*1)`,
      value: `Wochenstunden: ${lessons.filter((lesson) => lesson.text.value !== "").length}`,
      style: { ...muted, align: "center" },
    },
    {
      row: CHOICE_ROW,
      col: 4,
      colSpan: LAST_DAY_COLUMN - 3,
      ...options.description,
      style: { align: "right", font: { bold: true, color: COLOR.text } },
    },
    { row: HEADER_ROW, col: 1, value: "Std.", style: headerStyle },
    ...WEEKDAYS.map((day, i) => ({
      row: HEADER_ROW,
      col: 2 + i,
      value: day.label,
      style: headerStyle,
    })),
    ...Array.from({ length: lastSlot }, (_, i) => ({
      row: firstRow + i,
      col: 1,
      value: `${i + 1}.`,
      style: { ...headerStyle, font: { bold: true, color: COLOR.muted } },
    })),
    ...lessons.flatMap(({ row, day, text, flag }): Cell[] => [
      {
        row,
        col: 2 + day,
        ...text,
        style: {
          border: COLOR.border,
          align: "center",
          wrap: true,
          font: { color: COLOR.text },
        },
      },
      // Hidden, because the rules for the colors can only refer to cells of the same sheet
      { row, col: LAST_DAY_COLUMN + 1 + day, ...flag },
    ]),
  ];
  const range = area.replace(/\$/g, "");
  return {
    name: options.name,
    isProtected: true,
    columnWidths: [
      10,
      ...new Array<number>(WEEKDAYS.length).fill(25),
      ...new Array<number>(WEEKDAYS.length).fill(0),
    ],
    rowHeights: [26, 18, 8, 22, 8, 24, ...new Array<number>(lastSlot).fill(54)],
    cells,
    dropdowns: [{ ranges: [CHOICE.replace(/\$/g, "")], source: options.list }],
    // The first rule that applies wins
    highlights: [
      {
        range,
        formula: `${columnName(LAST_DAY_COLUMN + 1)}${firstRow}=1`,
        fill: COLOR.highlightedTile,
        color: COLOR.text,
      },
      { range, formula: `B${firstRow}<>""`, fill: COLOR.tile, color: COLOR.text },
    ],
  };
}

const getName = (teacher: Teacher) => `${teacher.first_name} ${teacher.last_name}`;
const describeTeacher = (teacher: Teacher) => `${getName(teacher)} (${teacher.abbreviation})`;

export function getOverviewPlans(layout: OverviewLayout): { plans: Sheet[]; calculation: Sheet } {
  const { timetable, classes, teachers, distribution } = layout;
  // The first ones with lessons, so that the plans are not empty at the beginning
  const cls =
    classes.find((c) => timetable.entries.some((e) => e.class_id === c.id)) ??
    (classes[0] as SchoolClass | undefined);
  const teacher =
    teachers.find((t) => timetable.entries.some((e) => e.teacher_id === t.id)) ??
    (teachers[0] as Teacher | undefined);
  const calculation = getCalculationSheet(layout, teacher?.abbreviation ?? "", cls?.name ?? "");

  const teacherName =
    `INDEX('${distribution.sheet}'!${distribution.teacherNames},` +
    `MATCH(${CHOICE},'${distribution.sheet}'!${distribution.abbreviations},0))`;
  const firstRow = getClassTeacherRow(layout);
  const column = (col: number) => {
    const name = columnName(col);
    return `'${CALCULATION_SHEET}'!$${name}$${firstRow}:$${name}$${firstRow + Math.max(1, classes.length) - 1}`;
  };
  const findClass = (result: number, key: string, keys: number) =>
    `INDEX(${column(result)},MATCH(${key},${column(keys)},0))`;
  const ownClassName = findClass(CLASS_TEACHER.className, "1", CLASS_TEACHER.isChosen);
  const classTeacherNames = findClass(CLASS_TEACHER.names, CHOICE, CLASS_TEACHER.className);
  const ownClass = teacher?.is_class_teacher
    ? classes.find((c) => c.id === teacher.own_class_id)
    : undefined;
  const classTeachers = cls ? getClassTeachers(teachers, cls).map(describeTeacher).join(", ") : "";

  return {
    calculation,
    plans: [
      getPlanSheet(layout, calculation, {
        name: TEACHER_SHEET,
        choiceLabel: "Kürzel:",
        choice: teacher?.abbreviation ?? "",
        list: layout.lists.teachers,
        description: {
          formula:
            `IFERROR(${teacherName},"")&` + `IFERROR(", Klassenleitung "&${ownClassName},"")`,
          value:
            (teacher ? getName(teacher) : "") +
            (ownClass ? `, Klassenleitung ${ownClass.name}` : ""),
        },
        textColumn: RESULT.teacherText,
        flagColumn: RESULT.teacherFlag,
      }),
      getPlanSheet(layout, calculation, {
        name: CLASS_SHEET,
        choiceLabel: "Klasse:",
        choice: cls?.name ?? "",
        list: layout.lists.classes,
        description: {
          formula: `IFERROR(IF(${classTeacherNames}="","","Klassenleitung: "&${classTeacherNames}),"")`,
          value: classTeachers && `Klassenleitung: ${classTeachers}`,
        },
        textColumn: RESULT.classText,
        flagColumn: RESULT.classFlag,
      }),
    ],
  };
}
