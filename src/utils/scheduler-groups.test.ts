import { describe, expect, it } from "vitest";
import { createClass, createSubject, createTeacher } from "@/test/school";
import type { GradeLevelConfig, SchoolClass, Subject, Teacher } from "@/types";
import { AssignmentList } from "./scheduler-assignments";
import { generateTimetable } from "./scheduler";
import { SchedulerState } from "./scheduler-state";

/** The same number of hours in the grades 1 and 2. */
const hours = (first: number, second = first) => ({
  grade_configs: ([1, 2] as const).map((grade_level) => ({
    grade_level,
    hours_per_week: grade_level === 1 ? first : second,
  })) as Subject["grade_configs"],
});
const grades: GradeLevelConfig[] = [
  { grade_level: 1, min_hours_per_day: 0, max_hours_per_day: 6 },
  { grade_level: 2, min_hours_per_day: 0, max_hours_per_day: 6 },
];
const classes = [1, 2, 3].map((id) => createClass(id));

// Both ways to create a plan have to keep the rules on their own
describe.each([
  { name: "random placement", attempts: 5, searchRuns: 0 },
  { name: "local search", attempts: 0, searchRuns: 1 },
])("groups and partner subjects by $name", ({ attempts, searchRuns }) => {
  const plan = (
    subjects: Subject[],
    teachers: Teacher[],
    options: { classes?: SchoolClass[]; grades?: GradeLevelConfig[] } = {},
  ) => {
    const { entries, warnings } = generateTimetable(
      teachers,
      options.classes ?? classes,
      subjects,
      options.grades ?? grades,
      attempts,
      searchRuns,
    );
    const timesOf = (classId: number, subjectId: number) =>
      entries
        .filter((e) => e.class_id === classId && e.subject_id === subjectId)
        .map((e) => `${e.day}-${e.slot}`)
        .sort((a, b) => a.localeCompare(b));
    return { entries, warnings, timesOf };
  };

  it("gives classes outside of the group their own lessons", () => {
    const subject = createSubject(1, { ...hours(2), coupled_class_ids: [1, 2] });
    const { warnings, timesOf } = plan([subject], [createTeacher(1, { hours_per_week: 4 })]);
    expect(warnings).toEqual([]);
    expect(timesOf(1, 1)).toHaveLength(2);
    expect(timesOf(2, 1)).toEqual(timesOf(1, 1));
    // The only teacher is never needed in two places
    expect(new Set([...timesOf(1, 1), ...timesOf(3, 1)]).size).toBe(4);
  });

  it("keeps the days and slots of both partner subjects", () => {
    const first = createSubject(1, { ...hours(1), parallel_partner_subject_ids: [2] });
    const second = createSubject(2, {
      ...hours(1),
      parallel_partner_subject_ids: [1],
      allowed_days: [3],
      allowed_slots: [2],
    });
    const { warnings, timesOf } = plan([first, second], [createTeacher(1), createTeacher(2)], {
      classes: [createClass(1, { allow_free_periods: true })],
    });
    expect(warnings).toEqual([]);
    expect([timesOf(1, 1), timesOf(1, 2)]).toEqual([["3-2"], ["3-2"]]);
  });

  it("does not exceed the length of the day in any class of the group", () => {
    const mixed = [createClass(1), createClass(2, { grade_level: 2 })];
    const shortDays: GradeLevelConfig[] = [
      grades[0],
      { grade_level: 2, min_hours_per_day: 0, max_hours_per_day: 1 },
    ];
    // Class 1 has room for six lessons a week, class 2 only for five
    const group = createSubject(1, { ...hours(6), coupled_class_ids: [1, 2] });
    const { entries, warnings } = plan([group], [createTeacher(1)], {
      classes: mixed,
      grades: shortDays,
    });
    const lessons = entries.filter((e) => e.class_id === 2);
    expect(lessons.length).toBeGreaterThan(0);
    expect(new Set(lessons.map((e) => e.day)).size).toBe(lessons.length);
    expect(lessons.every((e) => e.slot === 1)).toBe(true);
    expect(warnings.some((w) => w.includes("nicht einplanbar"))).toBe(true);
  });

  it("shares a slot only with partner subjects", () => {
    // Seven hours for the five slots of class 2: the group must not use a taken one
    const group = createSubject(1, { ...hours(3), coupled_class_ids: [1, 2] });
    const other = createSubject(2, { ...hours(4), excluded_class_ids: [1] });
    const { timesOf } = plan([group, other], [createTeacher(1), createTeacher(2)], {
      classes: classes.slice(0, 2),
      grades: [{ grade_level: 1, min_hours_per_day: 0, max_hours_per_day: 1 }],
    });
    const times = [...timesOf(2, 1), ...timesOf(2, 2)];
    expect(times.length).toBeGreaterThan(0);
    expect(new Set(times).size).toBe(times.length);
  });

  it("gives every class of the group its own number of hours", () => {
    const mixed = [createClass(1), createClass(2, { grade_level: 2 })];
    const subject = createSubject(1, { ...hours(1, 3), coupled_class_ids: [1, 2] });
    const { warnings, timesOf } = plan([subject], [createTeacher(1)], { classes: mixed });
    expect(warnings).toEqual([]);
    expect(timesOf(1, 1)).toHaveLength(1);
    expect(timesOf(2, 1)).toHaveLength(3);
    expect(timesOf(2, 1)).toEqual(expect.arrayContaining(timesOf(1, 1)));
  });

  it("reports missing hours of the second partner subject", () => {
    const first = createSubject(1, { ...hours(2), parallel_partner_subject_ids: [2] });
    const second = createSubject(2, { ...hours(3), parallel_partner_subject_ids: [1] });
    const teachers = [
      createTeacher(1, { forbidden_subject_ids: [2] }),
      createTeacher(2, { forbidden_subject_ids: [1], hours_per_week: 2 }),
    ];
    const { warnings, timesOf } = plan([first, second], teachers, { classes: [classes[0]] });
    expect(timesOf(1, 2)).toHaveLength(2);
    expect(warnings).toContain(
      'Klasse "Klasse 1", Fach "Fach 2": 1 Stunde(n) nicht einplanbar. Lehrkraft-Kapazität erschöpft (L2).',
    );
  });
});

describe("hours of a trainee in a coupled subject", () => {
  const getTrainingClasses = (independent_class_ids: number[]) => {
    const subject = createSubject(1, { ...hours(2), coupled_class_ids: [1, 2] });
    const trainee = createTeacher(1, {
      is_trainee: true,
      training_subjects: [
        {
          subject_id: 1,
          mentor_teacher_id: null,
          substitute_teacher_id: null,
          independent_hours: 4,
          observation_hours: 0,
          guided_hours: 0,
          independent_class_ids,
          observation_teacher_ids: [],
        },
      ],
    });
    const state = new SchedulerState([trainee], classes, [subject], grades);
    return new AssignmentList(state).items
      .filter((a) => a.fixedTeacherId === 1)
      .map((a) => a.cls.id)
      .sort((a, b) => a - b);
  };

  it("counts the group as one class and others on their own", () => {
    expect(getTrainingClasses([1, 2])).toEqual([1]);
    expect(getTrainingClasses([3])).toEqual([3]);
    expect(getTrainingClasses([2, 3])).toEqual([2, 3]);
  });
});
