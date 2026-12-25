import { beforeEach, describe, expect, it, vi } from "vitest";
import { subjectData, teacherData, trainingData } from "@/test/form-data";
import { clearDatabase } from "@/test/memory-database";
import type { TimetableEntry } from "@/types";
import * as db from "./database";

vi.mock("@tauri-apps/plugin-sql", () => import("@/test/memory-database"));

const classData = (name: string) => ({ name, grade_level: 1 as const, allow_free_periods: false });

const findSubject = async (id: number) => (await db.getSubjects()).find((s) => s.id === id);
const findTeacher = async (id: number) => (await db.getTeachers()).find((t) => t.id === id);

beforeEach(clearDatabase);

describe("connection", () => {
  // A fresh copy of the module that has not connected yet, as after the start of the app
  async function startApp() {
    vi.resetModules();
    const { default: plugin } = await import("@tauri-apps/plugin-sql");
    const load = vi.spyOn(plugin, "load");
    return { load, app: await import("./database") };
  }

  it("waits for the tables if several pages load data at the first start", async () => {
    const { load, app } = await startApp();
    const queries = [app.getSubjects(), app.getTeachers(), app.getClasses(), app.getTimetables()];
    await Promise.all(queries);
    expect(load).toHaveBeenCalledOnce();
  });

  it("connects again after a failed attempt", async () => {
    const { load, app } = await startApp();
    load.mockRejectedValueOnce("gesperrt");
    await expect(app.getClasses()).rejects.toBe("gesperrt");
    expect(await app.getClasses()).toEqual([]);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("classes", () => {
  it("creates, changes and deletes a class", async () => {
    const id = await db.createClass(classData("1a"));
    expect(await db.getClasses()).toMatchObject([{ id, ...classData("1a") }]);

    await db.updateClass(id, { name: "2a", grade_level: 2, allow_free_periods: true });
    expect(await db.getClasses()).toMatchObject([
      { id, name: "2a", grade_level: 2, allow_free_periods: true },
    ]);

    await db.deleteClass(id);
    expect(await db.getClasses()).toEqual([]);
  });

  it("rejects a second class of the same name", async () => {
    await db.createClass(classData("1a"));
    await expect(db.createClass(classData("1a"))).rejects.toThrow("UNIQUE");
  });
});

describe("grade levels", () => {
  it("replaces the hours of a grade level", async () => {
    expect(await db.getGradeLevelConfigs()).toHaveLength(4);
    const config = { grade_level: 2 as const, min_hours_per_day: 3, max_hours_per_day: 6 };
    await db.upsertGradeLevelConfig(config);
    const configs = await db.getGradeLevelConfigs();
    expect(configs).toHaveLength(4);
    expect(configs[1]).toEqual(config);
  });
});

describe("subjects", () => {
  it("returns nothing without subjects", async () => {
    expect(await db.getSubjects()).toEqual([]);
  });

  it("stores and replaces all settings", async () => {
    const classId = await db.createClass(classData("1a"));
    const data = subjectData({
      grade_configs: [
        {
          grade_level: 1,
          hours_per_week: 5,
          category_override: "minor",
          prefer_double_periods: true,
        },
      ],
      allowed_days: [1, 3],
      allowed_slots: [2, 4],
      no_double_periods: true,
      no_double_staffing: true,
      no_repeat_per_day: true,
      must_be_boundary: true,
      coupled_class_ids: [classId],
      excluded_class_ids: [classId],
    });
    const id = await db.createSubject(data);
    expect(await findSubject(id)).toMatchObject(data);

    const changed = subjectData({ name: "Mathematik", category: "minor", allowed_days: [5] });
    await db.updateSubject(id, changed);
    expect(await findSubject(id)).toMatchObject(changed);

    await db.deleteSubject(id);
    expect(await db.getSubjects()).toEqual([]);
  });

  it("returns days and lessons in order", async () => {
    const id = await db.createSubject(
      subjectData({ allowed_days: [4, 1, 3], allowed_slots: [6, 2] }),
    );
    expect(await findSubject(id)).toMatchObject({ allowed_days: [1, 3, 4], allowed_slots: [2, 6] });
  });

  it("links subjects in both directions", async () => {
    const first = await db.createSubject(subjectData({ name: "Religion" }));
    const second = await db.createSubject(
      subjectData({
        name: "Philosophie",
        no_parallel_classes: true,
        no_parallel_subject_ids: [first],
        parallel_partner_subject_ids: [first],
      }),
    );
    const links = (id: number) => ({
      no_parallel_subject_ids: [id],
      parallel_partner_subject_ids: [id],
    });
    expect(await findSubject(first)).toMatchObject(links(second));
    expect(await findSubject(second)).toMatchObject(links(first));

    await db.updateSubject(first, subjectData({ name: "Religion" }));
    expect(await findSubject(second)).toMatchObject({
      no_parallel_subject_ids: [],
      parallel_partner_subject_ids: [],
    });
  });
});

describe("teachers", () => {
  it("returns nothing without teachers", async () => {
    expect(await db.getTeachers()).toEqual([]);
  });

  it("stores and replaces all settings", async () => {
    const classId = await db.createClass(classData("1a"));
    const [german, maths] = [
      await db.createSubject(subjectData()),
      await db.createSubject(subjectData({ name: "Mathematik" })),
    ];
    const data = teacherData({
      is_class_teacher: true,
      own_class_id: classId,
      has_free_day: true,
      free_days: [2, 5],
      has_free_slots: true,
      free_slots: [1, 6],
      additional_duty_name: "Beratung",
      additional_duty_hours: 2,
      allowed_subjects: [{ subject_id: german, class_ids: [classId] }],
      forbidden_subject_ids: [maths],
    });
    const id = await db.createTeacher(data);
    expect(await findTeacher(id)).toMatchObject({ ...data, own_class_name: "1a" });

    const changed = teacherData({
      last_name: "Berg",
      allowed_subjects: [{ subject_id: maths, class_ids: [] }],
    });
    await db.updateTeacher(id, changed);
    expect(await findTeacher(id)).toMatchObject(changed);

    await db.deleteTeacher(id);
    expect(await db.getTeachers()).toEqual([]);
  });

  it("stores the training subjects of a trainee", async () => {
    const subjectId = await db.createSubject(subjectData());
    const mentorId = await db.createTeacher(teacherData());
    const training = trainingData({
      subject_id: subjectId,
      mentor_teacher_id: mentorId,
      substitute_teacher_id: mentorId,
      independent_hours: 5,
      observation_hours: 2,
      guided_hours: 3,
      independent_class_ids: [1, 2],
    });
    const trainee = teacherData({ abbreviation: "Be", is_trainee: true });
    const id = await db.createTeacher({ ...trainee, training_subjects: [training] });
    expect(await findTeacher(id)).toMatchObject({
      is_trainee: true,
      training_subjects: [training],
    });

    // A deleted teacher must not remain as the only one to observe
    const observedId = await db.createTeacher(teacherData({ abbreviation: "Cd" }));
    const observation_teacher_ids = [observedId, mentorId];
    await db.updateTeacher(id, {
      ...trainee,
      training_subjects: [{ ...training, observation_teacher_ids }],
    });
    expect(await findTeacher(id)).toMatchObject({
      training_subjects: [{ observation_teacher_ids }],
    });
    await db.deleteTeacher(observedId);
    expect(await findTeacher(id)).toMatchObject({
      training_subjects: [{ observation_teacher_ids: [mentorId] }],
    });

    await db.updateTeacher(id, { ...trainee, is_trainee: false, training_subjects: [training] });
    expect(await findTeacher(id)).toMatchObject({ is_trainee: false, training_subjects: [] });
  });
});

describe("timetables", () => {
  let entry: Omit<TimetableEntry, "id" | "timetable_id">;
  let secondTeacherId: number;

  beforeEach(async () => {
    entry = {
      class_id: await db.createClass(classData("1a")),
      class_name: "1a",
      subject_id: await db.createSubject(subjectData()),
      subject_name: "Deutsch",
      teacher_id: await db.createTeacher(teacherData()),
      teacher_abbreviation: "Ab",
      teacher_name: "Kim Abel",
      day: 1,
      slot: 1,
      is_double_staffed: false,
    };
    secondTeacherId = await db.createTeacher(
      teacherData({ first_name: "Toni", last_name: "Berg", abbreviation: "Be" }),
    );
  });

  const doubleStaffed = () => ({
    ...entry,
    is_double_staffed: true,
    second_teacher_id: secondTeacherId,
    second_teacher_abbreviation: "Be",
    second_teacher_name: "Toni Berg",
    second_teacher_kind: "observation" as const,
  });

  it("stores a timetable with its lessons and warnings", async () => {
    const entries = [doubleStaffed(), { ...entry, day: 2 as const }];
    const id = await db.saveTimetable("Plan", "2026/2027", entries, ["Hinweis"]);
    expect(await db.getTimetables()).toMatchObject([
      { id, name: "Plan", school_year: "2026/2027", warnings: ["Hinweis"], entries },
    ]);
  });

  it("renames and deletes timetables", async () => {
    const ids: number[] = [];
    for (const name of ["A", "B", "C"]) ids.push(await db.saveTimetable(name, "", [entry]));
    const names = async () => (await db.getTimetables()).map((t) => t.name).sort();

    await db.renameTimetable(ids[0], "Entwurf");
    expect(await names()).toEqual(["B", "C", "Entwurf"]);
    await db.deleteTimetables([]);
    await db.deleteTimetable(ids[0]);
    expect(await names()).toEqual(["B", "C"]);
    await db.deleteTimetables(ids);
    expect(await names()).toEqual([]);
    expect(await db.getTimetableEntries(ids[1])).toEqual([]);
  });

  it("swaps two lessons and leaves the second teacher at the same time", async () => {
    const id = await db.saveTimetable("Plan", "", [doubleStaffed(), { ...entry, day: 3, slot: 4 }]);
    const [first, second] = await db.getTimetableEntries(id);

    await db.swapTimetableEntries(first.id, second.id);
    const swapped = await db.getTimetableEntries(id);
    expect(swapped).toMatchObject([
      { ...doubleStaffed(), id: second.id },
      { id: first.id, day: 3, slot: 4, is_double_staffed: false },
    ]);
    expect(swapped[1].second_teacher_id).toBeUndefined();

    await db.swapTimetableEntries(first.id, second.id);
    expect(await db.getTimetableEntries(id)).toEqual([first, second]);
  });

  it("does not swap a lesson that no longer exists", async () => {
    const id = await db.saveTimetable("Plan", "", [entry]);
    const [first] = await db.getTimetableEntries(id);
    await expect(db.swapTimetableEntries(first.id, 99)).rejects.toThrow("nicht gefunden");
  });
});
