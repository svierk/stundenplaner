// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readWorkbook } from "@/test/read-workbook";
import type { SchoolClass, Subject, Teacher, Timetable, TimetableEntry } from "@/types";
import { exportOverview } from "./overview-export";

const classes = [
  { id: 1, name: "1a", grade_level: 1 },
  { id: 2, name: "1b", grade_level: 1 },
  { id: 3, name: "2a", grade_level: 2 },
] as SchoolClass[];
const makeSubject = (id: number, name: string, grades: number[], excluded: number[] = []) =>
  ({
    id,
    name,
    category: "main",
    excluded_class_ids: excluded,
    grade_configs: grades.map((grade_level) => ({ grade_level, hours_per_week: 1 })),
  }) as unknown as Subject;
const subjects = [
  makeSubject(1, "Deutsch", [1, 2]),
  makeSubject(2, "Religion", [1]),
  makeSubject(3, "Technik", [4]),
];
const makeTeacher = (id: number, abbreviation: string, overrides: Partial<Teacher> = {}) =>
  ({
    id,
    abbreviation,
    first_name: "Kim",
    last_name: abbreviation,
    hours_per_week: 3,
    additional_duty_hours: 0,
    free_days: [],
    ...overrides,
  }) as unknown as Teacher;
const teachers = [
  makeTeacher(1, "Ab", { is_class_teacher: true, own_class_id: 1, additional_duty_hours: 1 }),
  makeTeacher(2, "Cd", { has_free_day: true, free_days: [2] }),
];

let nextId = 1;
const makeEntry = (overrides: Partial<TimetableEntry> = {}): TimetableEntry => ({
  id: nextId++,
  timetable_id: 1,
  class_id: 1,
  subject_id: 1,
  subject_name: "Deutsch",
  teacher_id: 1,
  teacher_abbreviation: "Ab",
  day: 1,
  slot: 1,
  is_double_staffed: false,
  ...overrides,
});
const religion = {
  subject_id: 2,
  subject_name: "Religion",
  teacher_id: 2,
  teacher_abbreviation: "Cd",
};
const createOverview = (entries: TimetableEntry[], staff = teachers) => {
  const timetable = { id: 1, school_year: "2026/2027", entries } as Timetable;
  const [distribution, main, teacherPlan, classPlan, lists, calculation] = readWorkbook(
    exportOverview({ timetable, classes, subjects, teachers: staff }),
  );
  return { distribution, main, teacherPlan, classPlan, lists, calculation };
};
const entries = [
  makeEntry({
    is_double_staffed: true,
    second_teacher_id: 2,
    second_teacher_abbreviation: "Cd",
  }),
  makeEntry({ slot: 2 }),
  // Taught to both classes at once, in 1a in parallel to another subject
  makeEntry({ slot: 2, ...religion }),
  makeEntry({ slot: 2, class_id: 2, ...religion }),
];

describe("Fächerverteilung", () => {
  const { distribution } = createOverview(entries);
  const { cells, formulas } = distribution;

  it("lists teachers and hours per class and subject", () => {
    expect([cells.C3, cells.G3, cells.K3]).toEqual(["Deutsch", "Religion", undefined]);
    expect([cells.A5, cells.B5]).toEqual(["1a", "Ab"]);
    expect([cells.C5, cells.D5, cells.E5, cells.F5]).toEqual(["Ab", "2", "Cd", "1"]);
  });

  it("counts a lesson with several classes only once", () => {
    expect([cells.G5, cells.H5]).toEqual(["Cd", "1"]);
    expect([cells.G8, cells.H8]).toEqual(["Cd", "(1)"]);
  });

  it("calculates the hours of the teachers with formulas", () => {
    const row = Number(
      Object.keys(cells)
        .find((ref) => cells[ref] === "Kim Ab")!
        .slice(1),
    );
    const values = (r: number) => ["C", "D", "E", "F", "G"].map((col) => cells[`${col}${r}`]);
    expect(values(row)).toEqual(["3", "2", "0", "1", "0"]);
    expect(values(row + 1)).toEqual(["3", "1", "1", "0", "-1"]);
    expect(formulas[`D${row}`]).toBe(
      `IF($A${row}="","",SUMIF($C$5:$C$13,$A${row},$D$5:$D$13)+SUMIF($G$5:$G$13,$A${row},$H$5:$H$13))`,
    );
    expect(distribution.xml).toContain(`<autoFilter ref="A${row - 1}:G${row + 6}"/>`);
  });
});

describe("Hauptstundenplan", () => {
  const { main, lists } = createOverview(entries);
  const { cells, formulas } = main;

  it("shows all classes side by side with parallel subjects below each other", () => {
    expect([cells.C3, cells.E3, cells.F3, cells.I3]).toEqual(["1a", "Ab", "1b", "2a"]);
    expect([cells.B6, cells.C6, cells.D6, cells.E6]).toEqual(["1.", "Deutsch", "Ab", "Cd"]);
    expect([cells.C8, cells.C9, cells.F8]).toEqual(["Deutsch", "Religion", "Religion"]);
  });

  it("notes who has a day off", () => {
    expect(Object.values(cells).filter((text) => text.startsWith("Frei:"))).toEqual(["Frei: Cd"]);
  });

  it("counts parallel subjects as one hour", () => {
    const ref = Object.keys(formulas).find((key) => key.startsWith("C"))!;
    expect(cells[ref]).toBe("2");
    expect(formulas[ref]).toMatch(/^COUNTA\(C6,C8,C10,/);
  });

  it("offers teachers and subjects as lists", () => {
    expect(["A2", "A3", "A4", "A5", "A6"].map((ref) => lists.cells[ref])).toEqual([
      "Ab",
      "Cd",
      "Deutsch",
      "Religion",
      "Technik",
    ]);
    expect(main.xml).toContain("<formula1>FachListe</formula1>");
    expect(main.xml).toContain("<formula1>KuerzelListe</formula1>");
  });
});

describe("Lehrerplanung", () => {
  it("shows the lessons of the chosen teacher and who else is there", () => {
    const { cells } = createOverview(entries).teacherPlan;
    expect([cells.B4, cells.C4, cells.D4]).toEqual([
      "Ab",
      "Wochenstunden: 2",
      "Kim Ab, Klassenleitung 1a",
    ]);
    expect([cells.B7, cells.B8, cells.B9]).toEqual([
      "Deutsch – 1a\n(mit Cd als DPB)",
      "Deutsch – 1a",
      "",
    ]);
    expect([cells.G7, cells.G8]).toEqual(["0", "0"]);
  });

  it("lists the classes of a shared lesson and marks double staffing", () => {
    // Only Cd has lessons as the main teacher, so this teacher is chosen first
    const { cells } = createOverview([
      makeEntry({ slot: 2, ...religion }),
      makeEntry({ slot: 2, class_id: 2, ...religion }),
      makeEntry({
        teacher_id: 3,
        teacher_abbreviation: "Ef",
        is_double_staffed: true,
        second_teacher_id: 2,
        second_teacher_abbreviation: "Cd",
      }),
    ]).teacherPlan;
    expect([cells.B4, cells.D4]).toEqual(["Cd", "Kim Cd"]);
    expect([cells.B7, cells.B8]).toEqual([
      "Deutsch – 1a\n(mit Ef als Haupt.)",
      "Religion – 1a, 1b",
    ]);
    expect([cells.G7, cells.G8]).toEqual(["1", "0"]);
  });
});

describe("Klassenplanung", () => {
  const { classPlan, calculation, lists } = createOverview(entries);

  it("shows the lessons of the chosen class", () => {
    const { cells } = classPlan;
    expect([cells.B4, cells.C4, cells.D4]).toEqual([
      "1a",
      "Wochenstunden: 2",
      "Klassenleitung: Kim Ab (Ab)",
    ]);
    expect([cells.B7, cells.B8]).toEqual(["Deutsch – Ab/Cd", "Deutsch – Ab\nReligion – Cd"]);
    expect([cells.G7, cells.G8]).toEqual(["1", "0"]);
  });

  it("offers the classes as a list and protects everything but the choice", () => {
    expect(["B2", "B3", "B4"].map((ref) => lists.cells[ref])).toEqual(["1a", "1b", "2a"]);
    expect(classPlan.xml).toContain('sqref="B4"><formula1>KlassenListe</formula1>');
    expect(classPlan.xml).toContain("<sheetProtection ");
  });

  it("reads the lessons from the main timetable", () => {
    expect(classPlan.formulas.B7).toBe("'Berechnung'!$B$3");
    expect(calculation.formulas.B1).toBe(
      "IFERROR(MATCH('Klassenplanung'!$B$4,'Hauptstundenplan'!$C$3:$K$3,0),0)",
    );
    expect(calculation.formulas.G3).toContain("'Hauptstundenplan'!$C$6:$K$6");
  });
});

describe("a class with several class teachers", () => {
  const second = makeTeacher(2, "Cd", { is_class_teacher: true, own_class_id: 1 });
  const overview = createOverview([makeEntry({ ...religion })], [teachers[0], second]);

  it("lists them below each other in the distribution", () => {
    const { cells, merges } = overview.distribution;
    expect([cells.B5, cells.B6, cells.B7]).toEqual(["Ab", "Cd", undefined]);
    expect(merges.some((merge) => merge.includes("B5:"))).toBe(false);
  });

  it("shows them together in the main timetable and highlights each of them", () => {
    expect(overview.main.cells.E3).toBe("Ab, Cd");
    expect(overview.main.xml).toContain("SEARCH(");
  });

  it("names them in the plans of the class and the teachers", () => {
    expect(overview.classPlan.cells.D4).toBe("Klassenleitung: Kim Ab (Ab), Kim Cd (Cd)");
    expect([overview.teacherPlan.cells.B4, overview.teacherPlan.cells.D4]).toEqual([
      "Cd",
      "Kim Cd, Klassenleitung 1a",
    ]);
  });
});

describe("exportOverview", () => {
  it("keeps merged cells apart from each other", () => {
    const { distribution, main, teacherPlan, classPlan } = createOverview(entries);
    const columnIndex = (name: string) =>
      [...name].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0);
    for (const { merges } of [distribution, main, teacherPlan, classPlan]) {
      const covered = new Set<string>();
      for (const merge of merges) {
        const [, fromCol, fromRow, toCol, toRow] = merge.match(/([A-Z]+)(\d+):([A-Z]+)(\d+)/)!;
        for (let r = Number(fromRow); r <= Number(toRow); r++) {
          for (let c = columnIndex(fromCol); c <= columnIndex(toCol); c++) {
            // Excel reports a damaged file if merged ranges overlap
            expect(covered.has(`${r}-${c}`)).toBe(false);
            covered.add(`${r}-${c}`);
          }
        }
      }
    }
  });

  it("works without any lessons", () => {
    expect(createOverview([]).main.cells.C3).toBe("1a");
  });
});
