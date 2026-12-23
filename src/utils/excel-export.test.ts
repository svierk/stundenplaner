// @vitest-environment node
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { SchoolClass, Teacher, Timetable, TimetableEntry } from "@/types";
import { exportClassPlans, exportTeacherPlans } from "./excel-export";
import { getExportFileName } from "./timetable-plan";
import { writeWorkbook } from "./xlsx-writer";

const makeClass = (id: number, name: string) => ({ id, name }) as SchoolClass;
const makeTeacher = (id: number, abbreviation: string, last_name: string) =>
  ({
    id,
    abbreviation,
    first_name: "Kim",
    last_name,
    hours_per_week: 10,
    additional_duty_hours: 0,
  }) as Teacher;

const classes = [makeClass(1, "1a"), makeClass(2, "1b"), makeClass(3, "1c")];
const teachers = [makeTeacher(1, "Ab", "Abel"), makeTeacher(2, "Cd", "Cordes")];

let nextId = 1;
const makeEntry = (overrides: Partial<TimetableEntry> = {}): TimetableEntry => ({
  id: nextId++,
  timetable_id: 1,
  class_id: 1,
  class_name: "1a",
  subject_id: 1,
  subject_name: "Deutsch",
  teacher_id: 1,
  teacher_abbreviation: "Ab",
  teacher_name: "Kim Abel",
  day: 1,
  slot: 1,
  is_double_staffed: false,
  ...overrides,
});
const makeTimetable = (entries: TimetableEntry[]) =>
  ({ id: 1, name: "Plan", school_year: "2026/2027", entries }) as Timetable;

/** Reads a workbook back: the text of every cell and the merged ranges, per sheet name. */
function readWorkbook(data: Uint8Array) {
  const files = unzipSync(data);
  const read = (path: string) => strFromU8(files[path]);
  const unescape = (text: string) =>
    text
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
  const textOf = (xml: string) =>
    [...xml.matchAll(/<t [^>]*>([^<]*)<\/t>/g)].map((m) => unescape(m[1])).join("");
  const strings = [...read("xl/sharedStrings.xml").matchAll(/<si>(.*?)<\/si>/gs)].map((m) =>
    textOf(m[1]),
  );
  const names = [...read("xl/workbook.xml").matchAll(/<sheet name="([^"]*)"/g)].map((m) =>
    unescape(m[1]),
  );
  return names.map((name, i) => {
    const xml = read(`xl/worksheets/sheet${i + 1}.xml`);
    const cells: Record<string, string> = {};
    for (const [, ref, type, value] of xml.matchAll(
      /<c r="(\w+)" s="\d+"( t="s")?><v>([^<]*)<\/v>/g,
    )) {
      cells[ref] = type ? strings[Number(value)] : value;
    }
    return { name, cells, merges: [...xml.matchAll(/<mergeCell ref="([^"]*)"/g)].map((m) => m[1]) };
  });
}

describe("exportClassPlans", () => {
  it("writes one sheet per class and leaves out classes without lessons", () => {
    const timetable = makeTimetable([makeEntry(), makeEntry({ class_id: 3, class_name: "1c" })]);
    const names = (list: SchoolClass[]) =>
      readWorkbook(exportClassPlans(timetable, list)).map((s) => s.name);
    expect(names(classes)).toEqual(["Klasse 1a", "Klasse 1c"]);
    expect(names([classes[2]])).toEqual(["Klasse 1c"]);
  });

  it("shows two parallel subjects side by side", () => {
    const [{ cells }] = readWorkbook(
      exportClassPlans(
        makeTimetable([
          makeEntry({ day: 2 }),
          makeEntry({ day: 2, subject_id: 2, subject_name: "LMS", teacher_abbreviation: "Cd" }),
        ]),
        [classes[0]],
      ),
    );
    expect(cells.D4).toBe("Deutsch\nAb");
    expect(cells.E4).toBe("LMS\nCd");
  });

  it("shows three parallel subjects below each other without shifting the next lesson", () => {
    const lessons = ["Kath. Religion", "Philosophie", "Religion"].map((subject_name, i) =>
      makeEntry({ subject_id: i, subject_name, teacher_abbreviation: `T${i}` }),
    );
    const [{ cells, merges }] = readWorkbook(
      exportClassPlans(makeTimetable([...lessons, makeEntry({ slot: 2 })]), [classes[0]]),
    );
    expect([cells.B4, cells.B5, cells.B6]).toEqual(["Kath. Religion", "Philosophie", "Religion"]);
    expect([cells.C4, cells.C5, cells.C6]).toEqual(["T0", "T1", "T2"]);
    expect(merges).toContain("A4:A6");
    expect(cells.A7).toBe("2.");
    expect(cells.B7).toBe("Deutsch\nAb");
  });

  it("names the second teacher and explains the marker", () => {
    const lesson = makeEntry({
      is_double_staffed: true,
      second_teacher_id: 2,
      second_teacher_abbreviation: "Cd",
      second_teacher_name: "Kim Cordes",
      second_teacher_kind: "observation",
    });
    const [{ cells }] = readWorkbook(exportClassPlans(makeTimetable([lesson]), [classes[0]]));
    expect(cells.B4).toBe("Deutsch\nAb + Cd (H)");
    const legend = Object.values(cells).map((text) => text.replace(/\u00a0/g, " "));
    expect(legend).toContain("Ab = Kim Abel   Cd = Kim Cordes");
    expect(legend).toContain("Grün: Doppelbesetzung");
    expect(legend).toContain("(H) Hospitation");
  });
});

describe("exportTeacherPlans", () => {
  const shared = classes.map((c) => makeEntry({ class_id: c.id, class_name: c.name }));
  const joined = makeEntry({
    slot: 2,
    is_double_staffed: true,
    second_teacher_id: 2,
    second_teacher_abbreviation: "Cd",
    second_teacher_kind: "normal",
  });
  const timetable = makeTimetable([...shared, joined]);

  it("lists all classes of a shared lesson and the other teacher", () => {
    const [first, second] = readWorkbook(exportTeacherPlans(timetable, teachers));
    expect(first.cells.B4).toBe("Deutsch\n1a, 1b, 1c");
    expect(first.cells.B5).toBe("Deutsch\n1a + Cd");
    expect(second.cells.B5).toBe("Deutsch\n1a bei Ab");
  });

  it("adds the workload only on request and counts a shared lesson once", () => {
    expect(readWorkbook(exportTeacherPlans(timetable, [teachers[0]]))).toHaveLength(1);
    const sheets = readWorkbook(exportTeacherPlans(timetable, teachers, { withWorkload: true }));
    expect(sheets).toHaveLength(3);
    expect(sheets[2].cells).toMatchObject({ A2: "Abel, Kim", C2: "2", D2: "10", E2: "0.2" });
  });
});

describe("writeWorkbook", () => {
  it("makes sheet names valid and unique", () => {
    const names = ["a/b", "A-B", "", "x".repeat(40), "x".repeat(40)];
    const sheets = names.map((name) => ({ name, columnWidths: [10], rowHeights: [10], cells: [] }));
    expect(readWorkbook(writeWorkbook(sheets)).map((s) => s.name)).toEqual([
      "a-b",
      "A-B (2)",
      "Tabelle",
      "x".repeat(31),
      `${"x".repeat(27)} (2)`,
    ]);
  });

  it("escapes special characters", () => {
    const cells = [{ row: 1, col: 1, value: 'Kunst & <Werken> "AG"\u0001' }];
    const [sheet] = readWorkbook(
      writeWorkbook([{ name: "A & B", columnWidths: [10], rowHeights: [10], cells }]),
    );
    expect(sheet.name).toBe("A & B");
    expect(sheet.cells.A1).toBe('Kunst & <Werken> "AG"');
  });
});

describe("getExportFileName", () => {
  it("contains no characters that are forbidden in file names", () => {
    expect(getExportFileName(makeTimetable([]), "Klasse 1a", "xlsx")).toBe(
      "Stundenplan_2026-2027_Klasse_1a.xlsx",
    );
  });
});
