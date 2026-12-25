import { describe, expect, it } from "vitest";
import { createClass, createSubject, createTeacher } from "@/test/school";
import type {
  GradeLevelConfig,
  SchedulerResult,
  SchoolClass,
  Subject,
  Teacher,
  TrainingSubjectConfig,
} from "@/types";
import { generateTimetable } from "./scheduler";
import { getDesiredLessons } from "./scheduler-rules";

// Wishes for a convenient plan. The configurations leave enough room to fulfil them every time.
const RUNS = 3;
const DAYS = [1, 2, 3, 4, 5] as const;
const getGrades = (min_hours_per_day: number): GradeLevelConfig[] => [
  { grade_level: 1, min_hours_per_day, max_hours_per_day: 6 },
];
const hours = (hours_per_week: number) => ({
  grade_configs: [{ grade_level: 1, hours_per_week }] as Subject["grade_configs"],
});
const teaches = (subject: Subject, hours_per_week: number, data: Partial<Teacher> = {}) => ({
  hours_per_week,
  allowed_subjects: [{ subject_id: subject.id, class_ids: [] }],
  ...data,
});
const plan = (teachers: Teacher[], classes: SchoolClass[], subjects: Subject[], minHours = 0) =>
  Array.from({ length: RUNS }, () =>
    generateTimetable(teachers, classes, subjects, getGrades(minHours), 0, 1),
  );

const training = (data: Partial<TrainingSubjectConfig>): TrainingSubjectConfig => ({
  subject_id: 1,
  mentor_teacher_id: 1,
  substitute_teacher_id: null,
  independent_hours: 1,
  observation_hours: 0,
  guided_hours: 0,
  independent_class_ids: [1],
  observation_teacher_ids: [],
  ...data,
});

describe("lessons of a subject on the same day", () => {
  it("follow each other even if two teachers share the subject", () => {
    const [german, maths] = [createSubject(1, hours(6)), createSubject(2, hours(9))];
    german.allowed_days = [1, 2, 3];
    const teachers = [
      createTeacher(1, teaches(german, 4)),
      createTeacher(2, teaches(maths, 9)),
      createTeacher(3, {
        hours_per_week: 3,
        is_trainee: true,
        training_subjects: [training({ independent_hours: 3 })],
      }),
    ];
    for (const { entries, warnings } of plan(teachers, [createClass(1)], [german, maths])) {
      expect(warnings).toEqual([]);
      const lessons = entries.filter((e) => e.subject_id === 1);
      expect(new Set(lessons.map((e) => e.teacher_id))).toEqual(new Set([1, 3]));
      for (const day of german.allowed_days) {
        const slots = lessons.filter((e) => e.day === day).map((e) => e.slot);
        expect(slots).toHaveLength(2);
        expect(Math.abs(slots[0] - slots[1])).toBe(1);
      }
    }
  });
});

describe("teachers with many lessons", () => {
  const countLessons = (entries: SchedulerResult["entries"], teacherId: number) =>
    DAYS.map(
      (day) =>
        entries.filter(
          (e) => e.day === day && [e.teacher_id, e.second_teacher_id].includes(teacherId),
        ).length,
    );
  const german = createSubject(1, hours(7));
  const others = [2, 3].map((id) => createSubject(id, hours(7)));
  const subjects = [german, ...others];
  const classes = [1, 2, 3].map((id) => createClass(id));
  // Enough teachers for everything else, one per class and subject
  const colleagues = others.flatMap((subject, i) =>
    classes.map((cls) =>
      createTeacher(10 * (i + 1) + cls.id, {
        hours_per_week: 7,
        allowed_subjects: [{ subject_id: subject.id, class_ids: [cls.id] }],
      }),
    ),
  );

  it("have at least four lessons every day", () => {
    const teachers = [createTeacher(1, teaches(german, 21)), ...colleagues];
    for (const { entries, warnings } of plan(teachers, classes, subjects, 4)) {
      expect(warnings).toEqual([]);
      expect(Math.min(...countLessons(entries, 1))).toBeGreaterThanOrEqual(4);
    }
  });

  it("reach them as second teachers as well", () => {
    // Only 7 of the 24 hours are own lessons
    const own = [1, 2, 3].map((id) =>
      createTeacher(id, {
        hours_per_week: id === 1 ? 24 : 7,
        allowed_subjects: [{ subject_id: 1, class_ids: [id] }],
      }),
    );
    for (const { entries, warnings } of plan([...own, ...colleagues], classes, subjects, 4)) {
      expect(warnings).toEqual([]);
      expect(entries.some((e) => e.second_teacher_id === 1)).toBe(true);
      expect(Math.min(...countLessons(entries, 1))).toBeGreaterThanOrEqual(4);
    }
  });

  it("have no minimum on days off, with blocked lessons or with fewer hours", () => {
    const teacher = createTeacher(1, {
      hours_per_week: 21,
      has_free_day: true,
      free_days: [5],
      has_free_slots: true,
      free_slots: [1, 2, 3],
    });
    expect(DAYS.map((day) => getDesiredLessons(teacher, day, 6))).toEqual([3, 3, 3, 3, 0]);
    expect(getDesiredLessons(createTeacher(2, { hours_per_week: 21 }), 1, 6)).toBe(4);
    expect(getDesiredLessons(createTeacher(3, { hours_per_week: 20 }), 1, 6)).toBe(0);
    const reduced = createTeacher(4, { hours_per_week: 24, additional_duty_hours: 4 });
    expect(getDesiredLessons(reduced, 1, 6)).toBe(0);
  });
});

describe("observation of a trainee", () => {
  const german = createSubject(1, hours(5));
  const classes = [1, 2, 3].map((id) => createClass(id));
  const teachers = [1, 2, 3].map((id) =>
    createTeacher(id, {
      hours_per_week: 5,
      allowed_subjects: [{ subject_id: 1, class_ids: [id] }],
    }),
  );
  const observe = (config: Partial<TrainingSubjectConfig>) =>
    plan(
      [
        ...teachers,
        createTeacher(4, {
          hours_per_week: 8,
          is_trainee: true,
          training_subjects: [training({ observation_hours: 3, ...config })],
        }),
      ],
      classes,
      [german],
    ).map(({ entries, warnings }) => ({
      warnings,
      hosts: entries.filter((e) => e.second_teacher_kind === "observation"),
    }));

  it("only takes place in lessons of the chosen teachers", () => {
    for (const { hosts, warnings } of observe({ observation_teacher_ids: [3] })) {
      expect(warnings).toEqual([]);
      expect(hosts.map((e) => e.teacher_id)).toEqual([3, 3, 3]);
    }
    for (const { hosts } of observe({ observation_teacher_ids: [2, 3] })) {
      expect(hosts).toHaveLength(3);
      expect(hosts.every((e) => e.teacher_id !== 1)).toBe(true);
    }
  });

  it("reports hours the chosen teachers have no lessons for", () => {
    const config = { observation_hours: 6, observation_teacher_ids: [3] };
    for (const { hosts, warnings } of observe(config)) {
      expect(hosts.every((e) => e.teacher_id === 3)).toBe(true);
      expect(warnings).toEqual([
        `LiV "L4", Fach "Fach 1": nur ${hosts.length} von 6 Hospitationsstunde(n) bei den gewählten Lehrkräften (L3) eingeplant.`,
      ]);
    }
  });
});
