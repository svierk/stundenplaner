import { beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/services/database";
import { importTimetable } from "@/services/timetable-import";
import type { SchoolClass, Subject, Teacher, Timetable } from "@/types";
import {
  createTimetableFile,
  describeImport,
  parseTimetableFile,
  type Configuration,
} from "./timetable-file";

vi.mock("@/services/database");

const makeSubject = (id: number, name: string, overrides: Partial<Subject> = {}) =>
  ({
    id,
    name,
    category: "main",
    grade_configs: [],
    allowed_days: [],
    allowed_slots: [],
    no_parallel_subject_ids: [],
    coupled_class_ids: [],
    parallel_partner_subject_ids: [],
    excluded_class_ids: [],
    ...overrides,
  }) as unknown as Subject;
const makeTeacher = (id: number, abbreviation: string, overrides: Partial<Teacher> = {}) =>
  ({
    id,
    abbreviation,
    first_name: "Kim",
    last_name: `Name${abbreviation}`,
    hours_per_week: 20,
    free_days: [],
    free_slots: [],
    own_class_id: null,
    allowed_subjects: [],
    forbidden_subject_ids: [],
    training_subjects: [],
    additional_duty_name: null,
    additional_duty_hours: 0,
    ...overrides,
  }) as unknown as Teacher;

const config: Configuration = {
  classes: [
    { id: 1, name: "1a", grade_level: 1 },
    { id: 2, name: "1b", grade_level: 1 },
  ] as SchoolClass[],
  subjects: [
    makeSubject(1, "Religion", { parallel_partner_subject_ids: [2], coupled_class_ids: [1, 2] }),
    makeSubject(2, "Philosophie", { parallel_partner_subject_ids: [1] }),
    makeSubject(3, "Sport"),
  ],
  teachers: [
    makeTeacher(1, "Ab", {
      is_trainee: true,
      training_subjects: [
        {
          subject_id: 1,
          mentor_teacher_id: 2,
          substitute_teacher_id: null,
          independent_hours: 1,
          observation_hours: 0,
          guided_hours: 0,
          independent_class_ids: [1],
          observation_teacher_ids: [2, 3],
        },
      ],
    }),
    makeTeacher(2, "Cd", {
      own_class_id: 1,
      additional_duty_name: "Vertraulich",
      additional_duty_hours: 2,
      // 3 is not part of the timetable, 1 is restricted to a class that is not part of it either
      allowed_subjects: [
        { subject_id: 3, class_ids: [] },
        { subject_id: 1, class_ids: [2] },
        { subject_id: 2, class_ids: [] },
      ],
    }),
    makeTeacher(3, "Ef"),
  ],
};
const timetable = {
  id: 5,
  name: "Plan",
  school_year: "2026/2027",
  generated_at: "",
  warnings: ["Hinweis"],
  entries: [
    {
      id: 1,
      timetable_id: 5,
      class_id: 1,
      subject_id: 1,
      teacher_id: 1,
      day: 1,
      slot: 2,
      is_double_staffed: true,
      second_teacher_id: 2,
      second_teacher_kind: "mentored",
    },
    {
      id: 2,
      timetable_id: 5,
      class_id: 1,
      subject_id: 2,
      teacher_id: 2,
      day: 2,
      slot: 1,
      is_double_staffed: false,
    },
  ],
} as Timetable;
const emptyDevice: Configuration = { classes: [], subjects: [], teachers: [] };
const readFile = () => parseTimetableFile(createTimetableFile(timetable, config));

describe("createTimetableFile", () => {
  it("contains only what belongs to the timetable", () => {
    const file = readFile();
    expect(file.classes.map((c) => c.name)).toEqual(["1a"]);
    expect(file.subjects.map((s) => s.name)).toEqual(["Religion", "Philosophie"]);
    expect(file.teachers.map((t) => t.abbreviation)).toEqual(["Ab", "Cd"]);
  });

  it("does not reveal why the hours of a teacher are reduced", () => {
    expect(createTimetableFile(timetable, config)).not.toContain("Vertraulich");
    expect(readFile().teachers[1]).toMatchObject({
      additional_duty_name: null,
      additional_duty_hours: 2,
    });
  });
});

describe("parseTimetableFile", () => {
  const change = (overrides: object) => JSON.stringify({ ...readFile(), ...overrides });

  it("rejects files of other kinds and newer versions", () => {
    expect(() => parseTimetableFile("no json")).toThrow("keinen Stundenplan");
    expect(() => parseTimetableFile("[]")).toThrow("keinen Stundenplan");
    expect(() => parseTimetableFile(change({ version: 2 }))).toThrow("neueren Version");
  });

  it("rejects damaged files before anything is saved", () => {
    const [entry] = readFile().entries;
    for (const overrides of [
      { entries: [{ ...entry, class_id: 99 }] },
      { entries: [{ ...entry, day: 6 }] },
      { entries: [{ ...entry, second_teacher_id: 99 }] },
      { teachers: undefined },
      { subjects: [{ id: 1, name: "Religion" }] },
      { name: "" },
    ]) {
      expect(() => parseTimetableFile(change(overrides))).toThrow("beschädigt");
    }
  });
});

describe("describeImport", () => {
  it("lists what is missing and stays silent if nothing is", () => {
    expect(describeImport(readFile(), emptyDevice)).toEqual([
      "Neue Klassen: 1a",
      "Neue Fächer: Religion, Philosophie",
      "Neue Lehrkräfte: Kim NameAb, Kim NameCd",
    ]);
    expect(describeImport(readFile(), config)).toEqual([]);
  });

  it("points out abbreviations that belong to someone else on this device", () => {
    const teachers = [makeTeacher(8, "Ab", { last_name: "Anders" }), config.teachers[1]];
    const [note] = describeImport(readFile(), { ...config, teachers });
    expect(note).toContain("Das Kürzel Ab gehört in der Datei zu Kim NameAb, hier zu Kim Anders.");
  });
});

describe("importTimetable", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    let nextId = 101;
    const create = async () => nextId++;
    vi.mocked(db.createClass).mockImplementation(create);
    vi.mocked(db.createSubject).mockImplementation(create);
    vi.mocked(db.createTeacher).mockImplementation(create);
    vi.mocked(db.saveTimetable).mockResolvedValue(9);
  });
  const savedEntries = () => vi.mocked(db.saveTimetable).mock.lastCall![2];

  it("creates everything on an empty device and translates all references", async () => {
    // The ids are 101 for the class, 102 and 103 for the subjects, 104 and 105 for the teachers
    expect(await importTimetable(readFile(), emptyDevice, "Plan")).toBe(9);
    expect(db.updateSubject).toHaveBeenCalledWith(
      102,
      expect.objectContaining({ parallel_partner_subject_ids: [103], coupled_class_ids: [101] }),
    );
    expect(vi.mocked(db.updateTeacher).mock.lastCall).toMatchObject([
      104,
      {
        training_subjects: [
          {
            subject_id: 102,
            mentor_teacher_id: 105,
            independent_class_ids: [101],
            observation_teacher_ids: [105],
          },
        ],
      },
    ]);
    expect(vi.mocked(db.createTeacher).mock.lastCall![0]).toMatchObject({
      own_class_id: 101,
      allowed_subjects: [{ subject_id: 103, class_ids: [] }],
    });
    expect(savedEntries()).toMatchObject([
      { class_id: 101, subject_id: 102, teacher_id: 104, second_teacher_id: 105, day: 1, slot: 2 },
      { class_id: 101, subject_id: 103, teacher_id: 105, second_teacher_id: undefined },
    ]);
  });

  it("reads files that do not contain the teachers to observe", async () => {
    const text = createTimetableFile(timetable, config);
    const file = parseTimetableFile(text.replace(/observation_teacher_ids/g, "unknown"));
    await importTimetable(file, emptyDevice, "Plan");
    expect(vi.mocked(db.updateTeacher).mock.lastCall![1]).toMatchObject({
      training_subjects: [{ observation_teacher_ids: [] }],
    });
  });

  it("uses existing data without changing it", async () => {
    const shift = <T extends { id: number }>(list: T[]) =>
      list.map((item) => ({ ...item, id: item.id + 50 }));
    const local = {
      classes: shift(config.classes),
      subjects: shift(config.subjects),
      teachers: shift(config.teachers),
    };
    await importTimetable(readFile(), local, "Plan");
    for (const write of [
      db.createClass,
      db.createSubject,
      db.createTeacher,
      db.updateSubject,
      db.updateTeacher,
    ]) {
      expect(write).not.toHaveBeenCalled();
    }
    expect(savedEntries()[0]).toMatchObject({ class_id: 51, subject_id: 51, teacher_id: 51 });
  });
});
