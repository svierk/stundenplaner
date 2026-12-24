import { describe, expect, it } from "vitest";
import { createClass, createSubject, createTeacher } from "@/test/school";
import { AssignmentList } from "./scheduler-assignments";
import { DayBalance } from "./scheduler-balance";
import { Report } from "./scheduler-report";
import { SchedulerState } from "./scheduler-state";

const grades = [{ grade_level: 1 as const, min_hours_per_day: 1, max_hours_per_day: 3 }];
const [cls, otherClass] = [createClass(1), createClass(2)];
const [teacher, otherTeacher] = [createTeacher(1), createTeacher(2)];
const regular = createSubject(1, { category: "main" });
const club = createSubject(2, { category: "activity" });

const createState = (subjects = [regular, club], teachers = [teacher, otherTeacher]) =>
  new SchedulerState(teachers, [cls, otherClass], subjects, grades);

describe("lessons without AGs", () => {
  const countRegular = (state: SchedulerState, day: 1 | 2) =>
    state.classStates.get(cls.id)!.nonAgSlotsPerDay.get(day) ?? 0;

  it("count a lesson that shares its slot with an AG", () => {
    const state = createState();
    state.record({ cls, subject: club, day: 1, slot: 1 }, teacher);
    expect(countRegular(state, 1)).toBe(0);
    expect(state.hasMinimumWithoutAgs(cls, 1)).toBe(false);
    state.record({ cls, subject: regular, day: 1, slot: 1 }, otherTeacher);
    expect(countRegular(state, 1)).toBe(1);
    expect(state.hasMinimumWithoutAgs(cls, 1)).toBe(true);
    expect(state.classStates.get(cls.id)!.slotsPerDay.get(1)).toBe(1);
  });

  it("follow a lesson that moves to another day", () => {
    const state = createState();
    state.record({ cls, subject: regular, day: 1, slot: 1 }, teacher);
    state.moveEntry(0, { day: 2, slot: 3 });
    const { nonAgSlots, slots } = state.classStates.get(cls.id)!;
    expect([...nonAgSlots]).toEqual(["2-3"]);
    expect([...slots]).toEqual(["2-3"]);
    expect([countRegular(state, 1), countRegular(state, 2)]).toEqual([0, 1]);
    // The place can be used again and counts again
    state.record({ cls, subject: regular, day: 1, slot: 1 }, otherTeacher);
    expect(countRegular(state, 1)).toBe(1);
  });
});

describe("handing a lesson over", () => {
  it("moves the hour, the time and the lock to the other teacher", () => {
    const state = createState();
    state.record({ cls, subject: regular, day: 1, slot: 1 }, teacher);
    state.locks.set("1-1", teacher.id);
    state.replaceTeacher(0, otherTeacher);
    const [before, after] = [1, 2].map((id) => state.teacherStates.get(id)!);
    expect(before).toMatchObject({ assignedHours: 0, mainHours: 0 });
    expect(after).toMatchObject({ assignedHours: 1, mainHours: 1 });
    expect([before.busySlots.size, after.busySlots.size]).toEqual([0, 1]);
    expect(state.entries[0]).toMatchObject({ teacher_id: 2, teacher_abbreviation: "L2" });
    expect(state.locks.get("1-1")).toBe(2);
  });
});

describe("rules for changes", () => {
  const lesson = (slot: number) => ({ cls, subject: regular, day: 1 as const, slot });

  it("forbid more lessons than the maximum per day", () => {
    const state = createState();
    for (const slot of [1, 2, 3]) {
      state.record({ ...lesson(slot), subject: slot === 2 ? club : regular }, teacher);
    }
    expect(state.changeKeepsRules([], [lesson(4)])).toBe(false);
    expect(state.changeKeepsRules([state.entries[2]], [lesson(3)])).toBe(true);
  });

  it("forbid new free periods, but tolerate those that exist", () => {
    const state = createState();
    state.record(lesson(1), teacher);
    expect(state.changeKeepsRules([], [{ ...lesson(3), subject: club }])).toBe(false);
    state.record({ ...lesson(3), subject: club }, teacher);
    expect(state.changeKeepsRules([], [{ ...lesson(1), day: 2 }])).toBe(true);
  });
});

describe("report", () => {
  it("names lessons at the same time that exclude each other", () => {
    const sport = createSubject(3, {
      name: "Sport",
      no_parallel_classes: true,
      no_parallel_subject_ids: [4],
    });
    const cycling = createSubject(4, { name: "Radfahren" });
    const state = createState([sport, cycling]);
    const position = { day: 1, slot: 1 } as const;
    state.record({ cls, subject: sport, ...position }, teacher);
    state.record({ cls: otherClass, subject: sport, ...position }, otherTeacher);
    state.record({ cls: otherClass, subject: cycling, ...position }, teacher);
    new Report(state, new AssignmentList(state), new DayBalance(state)).run();
    expect(state.warnings).toContain(
      'Fach "Sport", Montag, 1. Stunde: findet parallel in mehreren Klassen statt (Klasse 1, Klasse 2).',
    );
    expect(state.warnings).toContain(
      'Fächer "Sport" und "Radfahren", Montag, 1. Stunde: dürfen nicht parallel stattfinden.',
    );
  });
});
