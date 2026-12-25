import { describe, it, expect } from "vitest";
import * as scheduler from "./scheduler";
import { countLessonsPerChild, getSplitGroups } from "./scheduler-rules";
import type {
  Weekday,
  Teacher,
  SchoolClass,
  Subject,
  GradeLevelConfig,
  AllowedSubjectEntry,
  TrainingSubjectConfig,
} from "@/types";

const defaultGradeLevelConfigs: GradeLevelConfig[] = [
  { grade_level: 1, min_hours_per_day: 4, max_hours_per_day: 6 },
  { grade_level: 2, min_hours_per_day: 4, max_hours_per_day: 6 },
  { grade_level: 3, min_hours_per_day: 5, max_hours_per_day: 6 },
  { grade_level: 4, min_hours_per_day: 5, max_hours_per_day: 6 },
];

const makeSubject = (id: number, name: string, gradeLevel: 1 | 2 | 3 | 4 = 1): Subject => ({
  id,
  name,
  created_at: "",
  category: "minor",
  grade_configs: [{ id, subject_id: id, grade_level: gradeLevel, hours_per_week: 4 }],
  allowed_days: [],
  allowed_slots: [],
  no_double_periods: false,
  no_double_staffing: false,
  no_repeat_per_day: false,
  must_be_boundary: false,
  no_parallel_classes: false,
  no_parallel_subject_ids: [],
  coupled_class_ids: [],
  parallel_partner_subject_ids: [],
  excluded_class_ids: [],
});

const makeTeacher = (id: number, allowedSubjectIds: number[]): Teacher => ({
  id,
  first_name: `Teacher${id}`,
  last_name: `Last${id}`,
  abbreviation: `T${id}`,
  hours_per_week: 28,
  is_class_teacher: false,
  has_free_day: false,
  free_days: [],
  own_class_id: null,
  created_at: "",
  allowed_subjects: allowedSubjectIds.map((sid): AllowedSubjectEntry => ({
    subject_id: sid,
    class_ids: [],
  })),
  forbidden_subject_ids: [],
  additional_duty_name: null,
  additional_duty_hours: 0,
  has_free_slots: false,
  free_slots: [],
  is_trainee: false,
  training_subjects: [],
});

const makeTrainee = (
  id: number,
  trainingSubjects: TrainingSubjectConfig[],
  hoursPerWeek = 12,
): Teacher => ({
  ...makeTeacher(id, []),
  hours_per_week: hoursPerWeek,
  is_trainee: true,
  training_subjects: trainingSubjects,
});

const makeClass = (id: number, gradeLevel: 1 | 2 | 3 | 4 = 1): SchoolClass => ({
  id,
  name: `${gradeLevel}a`,
  grade_level: gradeLevel,
  allow_free_periods: false,
  created_at: "",
});

// Many configurations here have no plan without warnings, so the scheduler would use all of
// its 1000 attempts. A few of them are enough for the tests and keep their duration short.
const generateTimetable = (
  teachers: Teacher[],
  classes: SchoolClass[],
  subjects: Subject[],
  gradeLevelConfigs: GradeLevelConfig[],
  maxAttempts = 20,
  searchRuns = 2,
) =>
  scheduler.generateTimetable(
    teachers,
    classes,
    subjects,
    gradeLevelConfigs,
    maxAttempts,
    searchRuns,
  );

describe("generateTimetable", () => {
  it("returns entries for each class-subject combination", () => {
    const subjects = [makeSubject(1, "Deutsch"), makeSubject(2, "Mathe")];
    const teachers = [makeTeacher(1, [1, 2])];
    const classes = [makeClass(1)];

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);
    expect(result.entries.length).toBeGreaterThan(0);
    expect(result.entries.every((e) => e.class_id === 1)).toBe(true);
  });

  it("respects teacher capacity", () => {
    const subjects = [makeSubject(1, "Deutsch")];
    subjects[0].grade_configs[0].hours_per_week = 10;
    const teachers = [makeTeacher(1, [1])];
    teachers[0].hours_per_week = 5;
    const classes = [makeClass(1)];

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);
    const assignedToTeacher = result.entries.filter((e) => e.teacher_id === 1).length;
    expect(assignedToTeacher).toBeLessThanOrEqual(5);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("does not assign a teacher on their free day", () => {
    const subjects = [makeSubject(1, "Deutsch")];
    const teachers = [makeTeacher(1, [1])];
    teachers[0].has_free_day = true;
    teachers[0].free_days = [1]; // Monday free

    const classes = [makeClass(1)];

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);
    const mondayEntries = result.entries.filter((e) => e.day === 1 && e.teacher_id === 1);
    expect(mondayEntries).toHaveLength(0);
  });

  it("does not assign a forbidden subject", () => {
    const subjects = [makeSubject(1, "Deutsch"), makeSubject(2, "Sport")];
    const teachers = [makeTeacher(1, [1])];
    teachers[0].forbidden_subject_ids = [2];

    const classes = [makeClass(1)];

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);
    const sportAssignedToT1 = result.entries.filter(
      (e) => e.teacher_id === 1 && e.subject_id === 2,
    );
    expect(sportAssignedToT1).toHaveLength(0);
  });

  it("respects max hours per day constraint", () => {
    const subjects = [makeSubject(1, "Deutsch")];
    subjects[0].grade_configs[0].hours_per_week = 8;
    const teachers = [makeTeacher(1, [1])];
    const classes = [makeClass(1)];
    const configs: GradeLevelConfig[] = [
      { grade_level: 1, min_hours_per_day: 1, max_hours_per_day: 2 },
    ];

    const result = generateTimetable(teachers, classes, subjects, configs);
    const byDay = new Map<number, number>();
    for (const e of result.entries.filter((e) => e.class_id === 1)) {
      byDay.set(e.day, (byDay.get(e.day) ?? 0) + 1);
    }
    for (const [, count] of byDay) {
      expect(count).toBeLessThanOrEqual(2);
    }
  });

  it("does not produce gaps when allow_free_periods is false", () => {
    const subjects = [makeSubject(1, "Deutsch"), makeSubject(2, "Mathe"), makeSubject(3, "Sport")];
    subjects[0].grade_configs[0].hours_per_week = 2;
    subjects[1].grade_configs[0].hours_per_week = 2;
    subjects[2].grade_configs[0].hours_per_week = 2;
    const teachers = [makeTeacher(1, [1, 2, 3])];
    const classes = [makeClass(1)];
    classes[0].allow_free_periods = false;

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);

    // Slots on each day must form a contiguous range starting from 1 (no gaps)
    const byDay = new Map<number, number[]>();
    for (const e of result.entries.filter((e) => e.class_id === 1)) {
      if (!byDay.has(e.day)) byDay.set(e.day, []);
      byDay.get(e.day)!.push(e.slot);
    }
    for (const [, slots] of byDay) {
      const sorted = slots.sort((a, b) => a - b);
      // First slot is 1 or 2 (stagger offset), sequence must be contiguous with no gaps
      expect(sorted[0]).toBeGreaterThanOrEqual(1);
      expect(sorted[0]).toBeLessThanOrEqual(2);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i]).toBe(sorted[i - 1] + 1);
      }
    }
  });

  it("does not assign a second teacher to a class+subject that already has one", () => {
    const subjects = [makeSubject(1, "Deutsch")];
    subjects[0].grade_configs[0].hours_per_week = 4;
    const teachers = [makeTeacher(1, [1]), makeTeacher(2, [1])];
    const classes = [makeClass(1)];

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);
    const teacherIds = new Set(result.entries.map((e) => e.teacher_id));
    expect(teacherIds.size).toBe(1);
  });

  it("returns empty entries for no input", () => {
    const result = generateTimetable([], [], [], []);
    expect(result.entries).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  it("returns warnings when no teacher is available for a subject", () => {
    const subjects = [makeSubject(1, "Musik")];
    const teachers = [makeTeacher(1, [99])];
    teachers[0].forbidden_subject_ids = [1]; // explicitly cannot teach Musik
    const classes = [makeClass(1)];

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("prefers explicitly allowed teacher over fallback", () => {
    const subjects = [makeSubject(1, "Deutsch")];
    subjects[0].grade_configs[0].hours_per_week = 2;
    // Teacher 1: fallback only (not in allowed, not forbidden)
    const t1 = makeTeacher(1, []);
    // Teacher 2: explicitly allowed for subject 1
    const t2 = makeTeacher(2, [1]);
    const classes = [makeClass(1)];

    const result = generateTimetable([t1, t2], classes, subjects, defaultGradeLevelConfigs);
    const usedTeacherIds = new Set(result.entries.map((e) => e.teacher_id));
    // Allowed teacher (2) should be the one locked in
    expect(usedTeacherIds.has(2)).toBe(true);
    expect(usedTeacherIds.size).toBe(1);
  });

  it("falls back to non-forbidden teacher when no explicit match is available", () => {
    const subjects = [makeSubject(1, "Kunst")];
    subjects[0].grade_configs[0].hours_per_week = 2;
    // Teacher with no explicit subject config, but not forbidden either
    const t1 = makeTeacher(1, []);
    const classes = [makeClass(1)];

    const result = generateTimetable([t1], classes, subjects, defaultGradeLevelConfigs);
    // Should still schedule lessons using the fallback teacher
    expect(result.entries.length).toBeGreaterThan(0);
    expect(result.entries.every((e) => e.teacher_id === 1)).toBe(true);
  });

  it("distributes lessons across all weekdays with no empty days when total hours allow it", () => {
    // 5 subjects × 4h/week = 20h total = 5 days × min(4)/day for grade 1
    // allow_free_periods = true so subjects can use non-consecutive slots and avoid double-period cascades
    const subjects = [
      makeSubject(1, "Deutsch"),
      makeSubject(2, "Mathe"),
      makeSubject(3, "Sport"),
      makeSubject(4, "Sachkunde"),
      makeSubject(5, "Musik"),
    ];
    const teachers = [makeTeacher(1, [1, 2, 3, 4, 5])];
    teachers[0].hours_per_week = 40;
    const classes = [makeClass(1)];
    classes[0].allow_free_periods = true;

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);

    const daysWithLessons = new Set(
      result.entries.filter((e) => e.class_id === 1).map((e) => e.day),
    );
    expect(daysWithLessons.size).toBe(5);
    expect(result.warnings.some((w) => w.includes("1a") && w.includes("Minimum"))).toBe(false);
  });

  it("allows at most two consecutive hours of the same subject per class per day", () => {
    const subjects = [makeSubject(1, "Deutsch")];
    subjects[0].grade_configs[0].hours_per_week = 5; // forces spread across days
    const teachers = [makeTeacher(1, [1])];
    const classes = [makeClass(1)];
    classes[0].allow_free_periods = true;

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);

    // For each day, the subject must not appear 3+ times in a row
    const byDay = new Map<number, number[]>();
    for (const e of result.entries) {
      if (!byDay.has(e.day)) byDay.set(e.day, []);
      byDay.get(e.day)!.push(e.slot);
    }
    for (const [, slots] of byDay) {
      const sorted = slots.sort((a, b) => a - b);
      let consecutive = 1;
      for (let i = 1; i < sorted.length; i++) {
        consecutive = sorted[i] === sorted[i - 1] + 1 ? consecutive + 1 : 1;
        expect(consecutive).toBeLessThanOrEqual(2);
      }
    }
  });

  it("does not schedule the same subject in two classes at the same day+slot when no_parallel_classes is true", () => {
    const subject = makeSubject(1, "Musik");
    subject.grade_configs = [
      { id: 1, subject_id: 1, grade_level: 1, hours_per_week: 3 },
      { id: 2, subject_id: 1, grade_level: 2, hours_per_week: 3 },
    ];
    subject.no_parallel_classes = true;
    const teachers = [makeTeacher(1, [1])];
    teachers[0].hours_per_week = 40;
    const classes = [makeClass(1, 1), makeClass(2, 2)];
    classes[0].allow_free_periods = true;
    classes[1].allow_free_periods = true;

    const result = generateTimetable(teachers, classes, [subject], defaultGradeLevelConfigs);

    // No two entries for subject 1 may share the same day+slot
    const usedSlots = new Set<string>();
    for (const e of result.entries.filter((e) => e.subject_id === 1)) {
      const key = `${e.day}-${e.slot}`;
      expect(usedSlots.has(key)).toBe(false);
      usedSlots.add(key);
    }
  });

  it("places a coupled group with restricted day+slot even when other subjects are processed first", () => {
    // Regression: a coupled subject restricted to Thursday+slot1 must appear in ALL classes'
    // timetables even when other less-constrained subjects have fewer eligible teachers.
    const religion = makeSubject(1, "Religion");
    religion.grade_configs = [
      { id: 1, subject_id: 1, grade_level: 1, hours_per_week: 1 },
      { id: 2, subject_id: 1, grade_level: 2, hours_per_week: 1 },
    ];
    religion.allowed_days = [4]; // Thursday only
    religion.allowed_slots = [1]; // slot 1 only
    religion.coupled_class_ids = [1, 2, 3]; // all three classes coupled

    const deutsch = makeSubject(2, "Deutsch");
    deutsch.grade_configs = [
      { id: 3, subject_id: 2, grade_level: 1, hours_per_week: 4 },
      { id: 4, subject_id: 2, grade_level: 2, hours_per_week: 4 },
    ];

    // Teacher 1 can only teach Deutsch (fewer eligible → sorted earlier in old logic)
    const t1 = makeTeacher(1, [2]);
    t1.hours_per_week = 40;
    // Teacher 2 can teach both
    const t2 = makeTeacher(2, [1, 2]);
    t2.hours_per_week = 40;

    const classes = [makeClass(1, 1), makeClass(2, 1), makeClass(3, 2)];

    const result = generateTimetable(
      [t1, t2],
      classes,
      [religion, deutsch],
      defaultGradeLevelConfigs,
    );

    // All three classes must have Religion scheduled
    for (const cls of classes) {
      const religionEntries = result.entries.filter(
        (e) => e.class_id === cls.id && e.subject_id === 1,
      );
      expect(religionEntries).toHaveLength(1);
      expect(religionEntries[0].day).toBe(4);
      expect(religionEntries[0].slot).toBe(1);
    }
    // All three must share the same teacher (coupled group)
    const teacherIds = new Set(
      result.entries.filter((e) => e.subject_id === 1).map((e) => e.teacher_id),
    );
    expect(teacherIds.size).toBe(1);
  });

  it("places slot-restricted subject at slot 1 even when designated subjects already occupy higher slots on that day", () => {
    // Regression: real-world case where Kath. Religion (slot 1, Thursday only, all classes coupled)
    // fails because class-teacher designations fill Thursday slots 2..N first. The prepend fix
    // must allow Religion to slip into slot 1 (adjacent → still contiguous, no gap).
    const religion = makeSubject(1, "Religion");
    religion.grade_configs = [{ id: 1, subject_id: 1, grade_level: 1, hours_per_week: 1 }];
    religion.allowed_days = [4]; // Thursday only
    religion.allowed_slots = [1]; // slot 1 only
    religion.coupled_class_ids = [1, 2]; // both classes coupled

    const deutsch = makeSubject(2, "Deutsch");
    deutsch.grade_configs = [{ id: 2, subject_id: 2, grade_level: 1, hours_per_week: 4 }];

    // Teacher 1: designated for Deutsch in class 1 → sorts before Religion due to designation
    const t1 = makeTeacher(1, []);
    t1.allowed_subjects = [{ subject_id: 2, class_ids: [1] }]; // designated = class-specific
    t1.hours_per_week = 40;
    // Teacher 2: teaches Religion (and can also teach Deutsch as fallback for class 2)
    const t2 = makeTeacher(2, [1]);
    t2.hours_per_week = 40;

    const classes = [makeClass(1, 1), makeClass(2, 1)];

    const result = generateTimetable(
      [t1, t2],
      classes,
      [religion, deutsch],
      defaultGradeLevelConfigs,
    );

    // Both classes must have Religion at Thursday slot 1 despite Deutsch filling slots 2+
    for (const cls of classes) {
      const rel = result.entries.filter((e) => e.class_id === cls.id && e.subject_id === 1);
      expect(rel).toHaveLength(1);
      expect(rel[0].day).toBe(4); // Thursday
      expect(rel[0].slot).toBe(1); // slot 1
    }
    // All Religion entries share the same teacher (coupled group)
    const relTeachers = new Set(
      result.entries.filter((e) => e.subject_id === 1).map((e) => e.teacher_id),
    );
    expect(relTeachers.size).toBe(1);
  });

  it("places coupled group with partner subject: each class gets own partner teacher at same slot", () => {
    // Scenario: LMS (id=2) coupled for classes 1a+1b+1c, must be parallel to Deutsch (id=1).
    // DB loads parallel_partner_subject_ids bidirectionally, so BOTH subjects reference each other.
    // LMS.id > Deutsch.id → old skip-logic dropped LMS (Deutsch drove, per-class, different teachers).
    // Fix: coupled subject always drives; its partner is allowed to process freely afterward.
    const deutsch = makeSubject(1, "Deutsch");
    deutsch.grade_configs = [{ id: 1, subject_id: 1, grade_level: 1, hours_per_week: 2 }];
    deutsch.parallel_partner_subject_ids = [2]; // bidirectional (as DB loads it)

    const lms = makeSubject(2, "LMS");
    lms.grade_configs = [{ id: 2, subject_id: 2, grade_level: 1, hours_per_week: 1 }];
    lms.coupled_class_ids = [1, 2, 3];
    lms.parallel_partner_subject_ids = [1]; // Deutsch (id=1 < id=2)

    // One LMS teacher
    const tLms = makeTeacher(10, [2]);
    tLms.hours_per_week = 28;

    // Three dedicated Deutsch teachers, one per class
    const tD1 = makeTeacher(11, []);
    tD1.allowed_subjects = [{ subject_id: 1, class_ids: [1] }];
    tD1.hours_per_week = 28;
    const tD2 = makeTeacher(12, []);
    tD2.allowed_subjects = [{ subject_id: 1, class_ids: [2] }];
    tD2.hours_per_week = 28;
    const tD3 = makeTeacher(13, []);
    tD3.allowed_subjects = [{ subject_id: 1, class_ids: [3] }];
    tD3.hours_per_week = 28;

    const cls1 = makeClass(1, 1);
    const cls2 = { ...makeClass(2, 1), name: "1b" };
    const cls3 = { ...makeClass(3, 1), name: "1c" };

    const result = generateTimetable(
      [tLms, tD1, tD2, tD3],
      [cls1, cls2, cls3],
      [deutsch, lms],
      defaultGradeLevelConfigs,
    );

    // LMS must appear for all three classes at the same (day, slot)
    const lmsEntries = result.entries.filter((e) => e.subject_id === 2);
    expect(lmsEntries).toHaveLength(3);
    const lmsSlots = new Set(lmsEntries.map((e) => `${e.day}-${e.slot}`));
    expect(lmsSlots.size).toBe(1); // all at the same slot
    const lmsTeachers = new Set(lmsEntries.map((e) => e.teacher_id));
    expect(lmsTeachers.size).toBe(1); // same teacher for all

    // At that same slot, each class must have Deutsch with their own teacher
    const [[lmsDay, lmsSlot]] = [...lmsSlots].map((s) => s.split("-").map(Number));
    for (const cls of [cls1, cls2, cls3]) {
      const dEntry = result.entries.find(
        (e) =>
          e.class_id === cls.id && e.subject_id === 1 && e.day === lmsDay && e.slot === lmsSlot,
      );
      expect(dEntry).toBeDefined();
      expect(dEntry!.teacher_id).not.toBe(tLms.id); // different from LMS teacher
    }
    // Each class must have a different Deutsch teacher at that slot
    const deutschTeachersAtSlot = result.entries
      .filter((e) => e.subject_id === 1 && e.day === lmsDay && e.slot === lmsSlot)
      .map((e) => e.teacher_id);
    expect(new Set(deutschTeachersAtSlot).size).toBe(3);
  });

  it("prevents any back-to-back hours when no_double_periods is true", () => {
    const subjects = [makeSubject(1, "Sport")];
    subjects[0].grade_configs[0].hours_per_week = 4;
    subjects[0].no_double_periods = true;
    const teachers = [makeTeacher(1, [1])];
    const classes = [makeClass(1)];
    classes[0].allow_free_periods = true;

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);

    const byDay = new Map<number, number[]>();
    for (const e of result.entries) {
      if (!byDay.has(e.day)) byDay.set(e.day, []);
      byDay.get(e.day)!.push(e.slot);
    }
    for (const [, slots] of byDay) {
      const sorted = slots.sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i]).not.toBe(sorted[i - 1] + 1);
      }
    }
  });
});

describe("trainee teachers (LiV, Lehrkraft im Vorbereitungsdienst)", () => {
  // Common setup: Deutsch (subject 1) and Mathe (subject 2), two regular teachers,
  // one trainee with both subjects; mentor T1 for Deutsch, mentor T2 for Mathe.
  const traineeSetup = (overrides?: Partial<TrainingSubjectConfig>[]) => {
    const subjects = [makeSubject(1, "Deutsch"), makeSubject(2, "Mathe"), makeSubject(3, "Sport")];
    const teachers = [makeTeacher(1, [1, 3]), makeTeacher(2, [2, 3]), makeTeacher(3, [1, 2, 3])];
    const classes = [makeClass(1)];
    const trainee = makeTrainee(10, [
      {
        subject_id: 1,
        mentor_teacher_id: 1,
        substitute_teacher_id: null,
        independent_hours: 2,
        observation_hours: 0,
        guided_hours: 0,
        independent_class_ids: [1],
        observation_teacher_ids: [],
        ...(overrides?.[0] ?? {}),
      },
      {
        subject_id: 2,
        mentor_teacher_id: 2,
        substitute_teacher_id: null,
        independent_hours: 2,
        observation_hours: 0,
        guided_hours: 0,
        independent_class_ids: [1],
        observation_teacher_ids: [],
        ...(overrides?.[1] ?? {}),
      },
    ]);
    return { subjects, teachers, classes, trainee };
  };

  it("caps independent trainee hours at the budget and gives leftover hours to the substitute", () => {
    const { subjects, teachers, classes, trainee } = traineeSetup([
      { independent_hours: 3, substitute_teacher_id: 3 },
    ]);
    subjects[0].grade_configs[0].hours_per_week = 5; // Deutsch needs 5h, trainee covers 3

    const result = generateTimetable(
      [...teachers, trainee],
      classes,
      subjects,
      defaultGradeLevelConfigs,
    );

    const traineeDeutsch = result.entries.filter(
      (e) => e.teacher_id === trainee.id && e.subject_id === 1,
    );
    const substituteDeutsch = result.entries.filter(
      (e) => e.teacher_id === 3 && e.subject_id === 1,
    );
    expect(traineeDeutsch).toHaveLength(3);
    expect(substituteDeutsch).toHaveLength(2);
  });

  it("never uses a trainee as a regular teacher outside their training subjects", () => {
    const { subjects, teachers, classes, trainee } = traineeSetup();

    const result = generateTimetable(
      [...teachers, trainee],
      classes,
      subjects,
      defaultGradeLevelConfigs,
    );

    // Sport (subject 3) is not a training subject → trainee must never teach it
    const traineeSport = result.entries.filter(
      (e) => e.teacher_id === trainee.id && e.subject_id === 3,
    );
    expect(traineeSport).toHaveLength(0);
    // Trainees must never appear as generic double-staffing filler
    const traineeAsNormalSecond = result.entries.filter(
      (e) => e.second_teacher_id === trainee.id && e.second_teacher_kind === "normal",
    );
    expect(traineeAsNormalSecond).toHaveLength(0);
  });

  it("assigns one mentor-accompanied independent hour per training subject", () => {
    const { subjects, teachers, classes, trainee } = traineeSetup();

    const result = generateTimetable(
      [...teachers, trainee],
      classes,
      subjects,
      defaultGradeLevelConfigs,
    );

    const mentorDeutsch = result.entries.filter(
      (e) =>
        e.teacher_id === trainee.id && e.subject_id === 1 && e.second_teacher_kind === "mentored",
    );
    const mentorMathe = result.entries.filter(
      (e) =>
        e.teacher_id === trainee.id && e.subject_id === 2 && e.second_teacher_kind === "mentored",
    );
    expect(mentorDeutsch).toHaveLength(1);
    expect(mentorDeutsch[0].second_teacher_id).toBe(1);
    expect(mentorMathe).toHaveLength(1);
    expect(mentorMathe[0].second_teacher_id).toBe(2);
  });

  it("places guided hours on the mentor's lessons and observation hours on any teacher's lessons", () => {
    const { subjects, teachers, classes, trainee } = traineeSetup([
      { guided_hours: 1, observation_hours: 1 },
    ]);
    // Deutsch is taught 4h in class 1 by mentor T1 (trainee takes 2h leaves 2h for T1... ensure
    // enough mentor lessons exist by lowering independent trainee hours)
    trainee.training_subjects[0].independent_hours = 1;

    const result = generateTimetable(
      [...teachers, trainee],
      classes,
      subjects,
      defaultGradeLevelConfigs,
    );

    const guided = result.entries.filter(
      (e) => e.second_teacher_id === trainee.id && e.second_teacher_kind === "guided",
    );
    expect(guided).toHaveLength(1);
    expect(guided[0].teacher_id).toBe(1); // mentor's lesson
    expect(guided[0].subject_id).toBe(1); // training subject

    const observation = result.entries.filter(
      (e) => e.second_teacher_id === trainee.id && e.second_teacher_kind === "observation",
    );
    expect(observation).toHaveLength(1);
    expect(observation[0].subject_id).toBe(1);
    expect(observation[0].teacher_id).not.toBe(trainee.id);
  });

  it("keeps the trainee's total hours (primary + attachments) within hours_per_week", () => {
    const { subjects, teachers, classes, trainee } = traineeSetup([
      { guided_hours: 2, observation_hours: 2 },
      { guided_hours: 1, observation_hours: 1 },
    ]);

    const result = generateTimetable(
      [...teachers, trainee],
      classes,
      subjects,
      defaultGradeLevelConfigs,
    );

    const primary = result.entries.filter((e) => e.teacher_id === trainee.id).length;
    const secondary = result.entries.filter((e) => e.second_teacher_id === trainee.id).length;
    expect(primary + secondary).toBeLessThanOrEqual(trainee.hours_per_week);
  });

  it("produces identical scheduling behavior when no trainee exists (regression)", () => {
    const subjects = [makeSubject(1, "Deutsch"), makeSubject(2, "Mathe")];
    const teachers = [makeTeacher(1, [1, 2])];
    const classes = [makeClass(1)];

    const result = generateTimetable(teachers, classes, subjects, defaultGradeLevelConfigs);
    expect(result.entries).toHaveLength(8); // 2 subjects × 4h
    expect(result.entries.every((e) => e.teacher_id === 1)).toBe(true);
    expect(
      result.entries.every(
        (e) => e.second_teacher_kind === undefined || e.second_teacher_kind === "normal",
      ),
    ).toBe(true);
  });

  it("supports a coupled subject as training subject (trainee teaches the whole group)", () => {
    // LMS taught simultaneously to classes 1 and 2 by one teacher, 4h/week each.
    const subjects = [makeSubject(1, "Deutsch"), makeSubject(2, "LMS")];
    subjects[1].coupled_class_ids = [1, 2];
    subjects[1].grade_configs = [
      { id: 21, subject_id: 2, grade_level: 1, hours_per_week: 4 },
      { id: 22, subject_id: 2, grade_level: 2, hours_per_week: 4 },
    ];
    subjects[0].grade_configs.push({ id: 12, subject_id: 1, grade_level: 2, hours_per_week: 4 });
    const teachers = [makeTeacher(1, [1, 2]), makeTeacher(2, [1, 2])];
    const classes = [makeClass(1, 1), makeClass(2, 2)];
    const trainee = makeTrainee(10, [
      {
        subject_id: 2,
        mentor_teacher_id: 1,
        substitute_teacher_id: 2,
        independent_hours: 2,
        observation_hours: 0,
        guided_hours: 0,
        independent_class_ids: [1, 2],
        observation_teacher_ids: [],
      },
      {
        subject_id: 1,
        mentor_teacher_id: 2,
        substitute_teacher_id: null,
        independent_hours: 1,
        observation_hours: 0,
        guided_hours: 0,
        independent_class_ids: [1],
        observation_teacher_ids: [],
      },
    ]);

    const result = generateTimetable(
      [...teachers, trainee],
      classes,
      subjects,
      defaultGradeLevelConfigs,
    );

    // The trainee teaches exactly 2 group hours of LMS → 2 entries per class (4 total)
    const traineeLms = result.entries.filter(
      (e) => e.teacher_id === trainee.id && e.subject_id === 2,
    );
    expect(traineeLms).toHaveLength(4);
    expect(traineeLms.filter((e) => e.class_id === 1)).toHaveLength(2);
    expect(traineeLms.filter((e) => e.class_id === 2)).toHaveLength(2);
    // Group unity: for each trainee LMS slot, both classes have the trainee simultaneously
    for (const e of traineeLms) {
      const sameSlot = traineeLms.filter((x) => x.day === e.day && x.slot === e.slot);
      expect(sameSlot).toHaveLength(2);
    }
    // Remaining 2 group hours are taught by another (non-trainee) teacher
    const otherLms = result.entries.filter(
      (e) => e.teacher_id !== trainee.id && e.subject_id === 2,
    );
    expect(otherLms.filter((e) => e.class_id === 1)).toHaveLength(2);
    expect(otherLms.filter((e) => e.class_id === 2)).toHaveLength(2);
    expect(otherLms.every((e) => e.teacher_id === otherLms[0].teacher_id)).toBe(true);
  });

  it("supports a partner-driven subject as training subject (trainee hours stay with the trainee)", () => {
    // Deutsch (id 1) and LMS (id 2) are parallel partners; the trainee trains LMS.
    // Deutsch (lower id) drives co-placement — trainee LMS hours must still be trainee-taught.
    const subjects = [makeSubject(1, "Deutsch"), makeSubject(2, "LMS")];
    subjects[0].parallel_partner_subject_ids = [2];
    subjects[1].parallel_partner_subject_ids = [1];
    const teachers = [makeTeacher(1, [1]), makeTeacher(2, [2]), makeTeacher(3, [1, 2])];
    const classes = [makeClass(1)];
    const trainee = makeTrainee(10, [
      {
        subject_id: 2,
        mentor_teacher_id: 2,
        substitute_teacher_id: 2,
        independent_hours: 2,
        observation_hours: 0,
        guided_hours: 0,
        independent_class_ids: [1],
        observation_teacher_ids: [],
      },
      {
        subject_id: 1,
        mentor_teacher_id: 1,
        substitute_teacher_id: null,
        independent_hours: 1,
        observation_hours: 0,
        guided_hours: 0,
        independent_class_ids: [1],
        observation_teacher_ids: [],
      },
    ]);
    // Give the trainee's Deutsch hour to class 1 too: Deutsch 4h = 1h trainee + 3h regular

    const result = generateTimetable(
      [...teachers, trainee],
      classes,
      subjects,
      defaultGradeLevelConfigs,
    );

    // LMS: exactly 2 hours taught by the trainee, 2 by regular teachers
    const traineeLms = result.entries.filter(
      (e) => e.teacher_id === trainee.id && e.subject_id === 2,
    );
    const otherLms = result.entries.filter(
      (e) => e.teacher_id !== trainee.id && e.subject_id === 2,
    );
    expect(traineeLms).toHaveLength(2);
    expect(otherLms).toHaveLength(2);
    // Deutsch: exactly 1 hour taught by the trainee
    const traineeDeutsch = result.entries.filter(
      (e) => e.teacher_id === trainee.id && e.subject_id === 1,
    );
    expect(traineeDeutsch).toHaveLength(1);
    // Parallel constraint: every LMS hour has Deutsch at the same day+slot with a different teacher
    const deutschEntries = result.entries.filter((e) => e.subject_id === 1);
    for (const lms of [...traineeLms, ...otherLms]) {
      const partner = deutschEntries.find((d) => d.day === lms.day && d.slot === lms.slot);
      expect(partner).toBeDefined();
      expect(partner!.teacher_id).not.toBe(lms.teacher_id);
    }
  });
});

describe("rule compliance after repair and backtracking", () => {
  // Three classes share one Sport teacher and a nearly full week, so the repair and
  // backtracking phases have to move lessons around. The local search is switched off.
  const tightSetup = () => {
    const subjects = [
      makeSubject(1, "Deutsch"),
      makeSubject(2, "Mathe"),
      makeSubject(3, "Sport"),
      makeSubject(4, "Medien"),
      makeSubject(5, "Frührad"),
      makeSubject(6, "Religion"),
    ];
    const hours = [7, 7, 3, 1, 1, 2];
    subjects.forEach((s, i) => s.grade_configs.forEach((g) => (g.hours_per_week = hours[i])));
    subjects[2].no_parallel_classes = true;
    subjects[2].no_repeat_per_day = true;
    subjects[2].no_parallel_subject_ids = [5];
    subjects[3].parallel_partner_subject_ids = [5];
    subjects[4].parallel_partner_subject_ids = [4];
    subjects[5].must_be_boundary = true;
    const classes = [1, 2, 3].map((id) => ({ ...makeClass(id), name: `1${"abc"[id - 1]}` }));
    const teachers = [
      makeTeacher(1, [1, 6]),
      makeTeacher(2, [2, 3]),
      makeTeacher(3, [1, 2, 4]),
      makeTeacher(4, [2, 5, 6]),
      makeTeacher(5, [3, 1]),
    ];
    teachers[1].has_free_day = true;
    teachers[1].free_days = [3];
    teachers[4].has_free_day = true;
    teachers[4].free_days = [1, 5];
    return { subjects, classes, teachers };
  };

  // Independent check of the finished plan, deliberately not sharing scheduler code.
  const findViolations = (entries: ReturnType<typeof generateTimetable>["entries"]) => {
    const found = { parallel: 0, triple: 0, repeat: 0, gap: 0, boundary: 0 };
    const sport = entries.filter((e) => e.subject_id === 3);
    for (const a of sport) {
      found.parallel += entries.filter(
        (b) => a !== b && a.day === b.day && a.slot === b.slot && [3, 5].includes(b.subject_id),
      ).length;
    }
    const days = [1, 2, 3].flatMap((classId) =>
      [1, 2, 3, 4, 5].map((day) => entries.filter((e) => e.class_id === classId && e.day === day)),
    );
    for (const lessons of days.filter((d) => d.length > 0)) {
      const slotsOf = (ids: number[]) =>
        new Set(lessons.filter((e) => ids.includes(e.subject_id)).map((e) => e.slot));
      const all = slotsOf([1, 2, 3, 4, 5, 6]);
      const [first, last] = [Math.min(...all), Math.max(...all)];
      if (last - first + 1 !== all.size) found.gap++;
      if (slotsOf([3]).size > 1) found.repeat++;
      if ([...slotsOf([6])].some((s) => s !== first && s !== last)) found.boundary++;
      found.triple += [1, 2, 3, 4, 5, 6]
        .map((id) => slotsOf([id]))
        .filter((own) => [...own].some((s) => own.has(s + 1) && own.has(s + 2))).length;
    }
    return found;
  };

  it("never breaks parallel, repetition or double-period rules", () => {
    const { subjects, classes, teachers } = tightSetup();
    for (let run = 0; run < 100; run++) {
      const { entries } = generateTimetable(
        teachers,
        classes,
        subjects,
        defaultGradeLevelConfigs,
        1,
        0,
      );
      const found = findViolations(entries);
      expect(found.parallel).toBe(0);
      expect(found.triple).toBe(0);
      expect(found.repeat).toBe(0);
    }
  });

  it("reports free periods and misplaced boundary lessons it could not avoid", () => {
    const { subjects, classes, teachers } = tightSetup();
    for (let run = 0; run < 100; run++) {
      const { entries, warnings } = generateTimetable(
        teachers,
        classes,
        subjects,
        defaultGradeLevelConfigs,
        1,
        0,
      );
      const found = findViolations(entries);
      expect(warnings.filter((w) => w.includes("Freistunde"))).toHaveLength(found.gap);
      expect(warnings.filter((w) => w.includes("Randstunde"))).toHaveLength(found.boundary);
    }
  });

  it("keeps every school day at or above the minimum length", () => {
    const { subjects, classes, teachers } = tightSetup();
    subjects[1].grade_configs[0].hours_per_week = 9;
    for (let run = 0; run < 20; run++) {
      const { entries, warnings } = generateTimetable(
        teachers,
        classes,
        subjects,
        defaultGradeLevelConfigs,
        40,
        0,
      );
      for (const { id } of classes) {
        for (const day of [1, 2, 3, 4, 5]) {
          const slots = new Set(
            entries.filter((e) => e.class_id === id && e.day === day).map((e) => e.slot),
          );
          expect(slots.size).toBeGreaterThanOrEqual(4);
        }
      }
      expect(warnings.filter((w) => w.includes("Minimum für Klassenstufe"))).toEqual([]);
    }
  });
});

describe("double staffing", () => {
  // Deutsch (4h, class 1 only) and LMS (2h, both classes at once) each have a teacher
  // with exactly the hours needed. All spare hours belong to teacher 3.
  const setup = (spareHours: number) => {
    const deutsch = makeSubject(1, "Deutsch");
    deutsch.excluded_class_ids = [2];
    deutsch.allowed_days = [1, 2, 3, 4];
    const lms = makeSubject(2, "LMS");
    lms.grade_configs[0].hours_per_week = 2;
    lms.coupled_class_ids = [1, 2];
    lms.allowed_days = [5]; // never at the same time as Deutsch
    lms.no_double_staffing = true;
    const teachers = [makeTeacher(1, [1]), makeTeacher(2, [2]), makeTeacher(3, [])];
    teachers[0].hours_per_week = 4;
    teachers[1].hours_per_week = 2;
    teachers[2].hours_per_week = spareHours;
    const classes = [makeClass(1), { ...makeClass(2), name: "1b" }];
    return generateTimetable(teachers, classes, [deutsch, lms], defaultGradeLevelConfigs, 50)
      .entries;
  };
  const staffedSlots = (entries: ReturnType<typeof setup>, subjectId: number) =>
    new Set(
      entries
        .filter((e) => e.subject_id === subjectId && e.is_double_staffed)
        .map((e) => `${e.day}-${e.slot}`),
    );

  it("prefers regular subjects over last-resort subjects", () => {
    const entries = setup(3);
    expect(staffedSlots(entries, 1).size).toBe(3);
    expect(staffedSlots(entries, 2).size).toBe(0);
  });

  it("uses last-resort subjects once no other lesson can take the capacity", () => {
    const entries = setup(20);
    expect(staffedSlots(entries, 1).size).toBe(4);
    expect(staffedSlots(entries, 2).size).toBe(2);
    // One second teacher for the whole group, not one per class
    const lms = entries.filter((e) => e.subject_id === 2);
    expect(lms).toHaveLength(4);
    expect(lms.every((e) => e.second_teacher_id === lms[0].second_teacher_id)).toBe(true);
  });

  it("fills a free period of the teacher first", () => {
    // Teacher 1 has Sport in the first and third slot on Monday and one hour left
    const [deutsch, sport] = [makeSubject(1, "Deutsch"), makeSubject(2, "Sport")];
    deutsch.grade_configs[0].hours_per_week = 9;
    sport.grade_configs[0].hours_per_week = 2;
    sport.allowed_days = [1];
    sport.allowed_slots = [1, 3];
    const teachers = [makeTeacher(1, [2]), makeTeacher(2, [1])];
    teachers[0].hours_per_week = 3;
    teachers[1].hours_per_week = 9;
    for (let run = 0; run < 5; run++) {
      const { entries, warnings } = generateTimetable(
        teachers,
        [makeClass(1)],
        [deutsch, sport],
        [{ grade_level: 1, min_hours_per_day: 2, max_hours_per_day: 6 }],
        0,
      );
      expect(warnings).toEqual([]);
      const second = entries
        .filter((e) => e.second_teacher_id === 1)
        .map((e) => `${e.day}-${e.slot}`);
      expect(second).toEqual(["1-2"]);
    }
  });
});

describe("lessons per child", () => {
  // Every child has one of Religion (1), Philosophie (2) and Kath. Religion (3)
  const religions = () => {
    const subjects = ["Religion", "Philosophie", "Kath. Religion", "Mathe"].map((name, i) =>
      makeSubject(i + 1, name),
    );
    subjects.slice(0, 3).forEach((s) => {
      s.grade_configs[0].hours_per_week = 1;
      s.parallel_partner_subject_ids = [1, 2, 3].filter((id) => id !== s.id);
    });
    return subjects;
  };

  it("counts split subjects only as far as every child attends one of them", () => {
    const groups = getSplitGroups(makeClass(1), religions());
    expect([...groups.keys()]).toEqual([1, 2, 3]);
    expect(countLessonsPerChild([[4], [4], [4]], groups)).toBe(3);
    expect(countLessonsPerChild([[3], [4], [4], [4]], groups)).toBe(3);
    expect(countLessonsPerChild([[4], [4], [4], [1, 2]], groups)).toBe(3);
    expect(countLessonsPerChild([[1, 2, 3], [4], [4], [4]], groups)).toBe(4);
    expect(countLessonsPerChild([[3], [4], [4], [4], [1, 2]], groups)).toBe(4);
  });

  it("ignores subjects a class does not have, subjects with more hours and AGs", () => {
    const subjects = religions();
    subjects[2].excluded_class_ids = [1];
    expect(countLessonsPerChild([[1, 2], [4]], getSplitGroups(makeClass(1), subjects))).toBe(2);

    const [lms, deutsch] = [makeSubject(5, "LMS"), makeSubject(6, "Deutsch")];
    lms.grade_configs[0].hours_per_week = 2;
    lms.parallel_partner_subject_ids = [6];
    expect([...getSplitGroups(makeClass(1), [lms, deutsch]).keys()]).toEqual([5]);

    const clubs = [makeSubject(7, "Chor"), makeSubject(8, "Schach")];
    clubs[0].parallel_partner_subject_ids = [8];
    clubs.forEach((s) => (s.category = "activity"));
    expect(getSplitGroups(makeClass(1), clubs).size).toBe(0);
  });

  it("keeps the day minimum for all children if Kath. Religion takes place separately", () => {
    const subjects = religions();
    const [religion, philosophie, catholic, mathe] = subjects;
    for (const s of [religion, philosophie]) s.must_be_boundary = true;
    catholic.allowed_days = [4];
    catholic.allowed_slots = [1];
    catholic.coupled_class_ids = [1];
    mathe.grade_configs[0].hours_per_week = 10;
    const deutsch = makeSubject(5, "Deutsch");
    deutsch.grade_configs[0].hours_per_week = 10;
    // Religion is not possible while Kath. Religion takes place
    religion.allowed_slots = [2, 3, 4, 5];
    const teachers = [
      makeTeacher(1, [1]),
      makeTeacher(2, [2]),
      makeTeacher(3, [3]),
      makeTeacher(4, [4]),
      makeTeacher(5, [5]),
    ];
    for (let run = 0; run < 3; run++) {
      const { entries, warnings } = generateTimetable(
        teachers,
        [makeClass(1)],
        [...subjects, deutsch],
        defaultGradeLevelConfigs,
        0,
        2,
      );
      expect(warnings).toEqual([]);
      for (const day of [1, 2, 3, 4, 5]) {
        const count = (ids: number[]) =>
          entries.filter((e) => e.day === day && ids.includes(e.subject_id)).length;
        expect(count([4, 5]) + Math.min(count([1]), count([2]), count([3]))).toBeGreaterThanOrEqual(
          4,
        );
      }
    }
  });

  it("reports days that are too short for some of the children", () => {
    const subjects = religions();
    subjects[2].allowed_days = [4];
    subjects[2].allowed_slots = [1];
    subjects[0].allowed_days = subjects[1].allowed_days = [5];
    subjects[3].grade_configs[0].hours_per_week = 8;
    subjects[3].allowed_days = [1, 2, 3, 4];
    const deutsch = makeSubject(5, "Deutsch");
    deutsch.grade_configs[0].hours_per_week = 11;
    const teachers = [
      makeTeacher(1, [1]),
      makeTeacher(2, [2]),
      makeTeacher(3, [3]),
      makeTeacher(4, [4]),
      makeTeacher(5, [5]),
    ];
    const { warnings } = generateTimetable(
      teachers,
      [makeClass(1)],
      [...subjects, deutsch],
      defaultGradeLevelConfigs,
      0,
      2,
    );
    expect(warnings.some((w) => w.includes("Minimum für Klassenstufe"))).toBe(true);
  });
});

describe("local search", () => {
  // Four classes with a full week. Religion and Philosophie need two teachers at the edge of
  // the same day, LMS runs in two classes at once together with their Deutsch lessons, and
  // the mentor of the trainee has exactly the hours needed.
  const setup = () => {
    const names = ["Deutsch", "Mathe", "Sport", "Religion", "Philosophie", "LMS", "Kunst"];
    const hours = [6, 6, 3, 2, 2, 2, 5];
    const subjects = names.map((name, i) => makeSubject(i + 1, name));
    subjects.forEach((s, i) => (s.grade_configs[0].hours_per_week = hours[i]));
    const [deutsch, , sport, religion, philosophie, lms] = subjects;
    sport.no_parallel_classes = true;
    sport.no_repeat_per_day = true;
    religion.must_be_boundary = true;
    religion.parallel_partner_subject_ids = [5];
    philosophie.must_be_boundary = true;
    philosophie.parallel_partner_subject_ids = [4];
    lms.coupled_class_ids = [1, 2];
    lms.excluded_class_ids = [3, 4];
    lms.no_repeat_per_day = true;
    lms.parallel_partner_subject_ids = [1];
    deutsch.parallel_partner_subject_ids = [6];
    const classes = [1, 2, 3, 4].map((id) => ({ ...makeClass(id), name: `1${"abcd"[id - 1]}` }));

    const teacher = (
      id: number,
      allowed: number[],
      hoursPerWeek: number,
      freeDays: Weekday[] = [],
    ): Teacher => ({
      ...makeTeacher(id, allowed),
      forbidden_subject_ids: subjects.map((s) => s.id).filter((s) => !allowed.includes(s)),
      hours_per_week: hoursPerWeek,
      has_free_day: freeDays.length > 0,
      free_days: freeDays,
    });
    const teachers = [
      teacher(1, [1], 15), // mentor: 2 classes Deutsch, the rest of 1c and one accompanied hour
      teacher(2, [1, 7], 16, [5]),
      teacher(3, [2], 24),
      teacher(4, [3, 7], 22),
      teacher(5, [4], 8, [1]),
      teacher(6, [5, 6], 10, [3]),
      teacher(7, [7], 10),
    ];
    const trainee = makeTrainee(
      10,
      [
        {
          subject_id: 1,
          mentor_teacher_id: 1,
          substitute_teacher_id: 1,
          independent_hours: 4,
          observation_hours: 1,
          guided_hours: 1,
          independent_class_ids: [3],
          observation_teacher_ids: [],
        },
      ],
      6,
    );
    return { teachers: [...teachers, trainee], classes, subjects };
  };

  it("fulfils a tight configuration without warnings", () => {
    const { teachers, classes, subjects } = setup();
    const { entries, warnings } = generateTimetable(
      teachers,
      classes,
      subjects,
      defaultGradeLevelConfigs,
      0,
      2,
    );
    expect(warnings).toEqual([]);

    const at = (e: { day: number; slot: number }) => `${e.day}-${e.slot}`;
    const slotsOf = (classId: number, subjectId: number) =>
      entries
        .filter((e) => e.class_id === classId && e.subject_id === subjectId)
        .map(at)
        .sort();
    for (const cls of classes) {
      expect(slotsOf(cls.id, 4)).toEqual(slotsOf(cls.id, 5));
      for (const subject of subjects) {
        const expected = subject.excluded_class_ids.includes(cls.id)
          ? 0
          : subject.grade_configs[0].hours_per_week;
        expect(slotsOf(cls.id, subject.id)).toHaveLength(expected);
      }
    }
    expect(slotsOf(1, 6)).toEqual(slotsOf(2, 6));
    for (const classId of [1, 2])
      expect(slotsOf(classId, 1)).toEqual(expect.arrayContaining(slotsOf(classId, 6)));

    // Nobody is in two places at once, works on a free day or exceeds their hours
    for (const teacher of teachers) {
      const own = entries.filter(
        (e) => e.teacher_id === teacher.id || e.second_teacher_id === teacher.id,
      );
      const lessons = new Set(
        own.map((e) => `${at(e)}-${e.subject_id === 6 ? "group" : e.class_id}`),
      );
      expect(new Set(own.map(at)).size).toBe(lessons.size);
      expect(lessons.size).toBeLessThanOrEqual(teacher.hours_per_week);
      expect(own.some((e) => teacher.free_days.includes(e.day))).toBe(false);
    }
    const kinds = entries.map((e) => e.second_teacher_kind).filter((k) => k && k !== "normal");
    expect(kinds.sort()).toEqual(["guided", "mentored", "observation"]);
  });

  it("reports hours that nobody can teach and still places the rest", () => {
    const { teachers, classes, subjects } = setup();
    teachers[4].hours_per_week = 7; // one hour of Religion too few
    const { entries, warnings } = generateTimetable(
      teachers,
      classes,
      subjects,
      defaultGradeLevelConfigs,
      0,
      1,
    );
    expect(entries.filter((e) => e.subject_id === 4).length).toBeLessThan(8);
    expect(warnings.some((w) => w.includes('"Religion"'))).toBe(true);
    expect(entries.filter((e) => e.subject_id === 2)).toHaveLength(24);
  });

  // Two classes with enough room for the strong preferences
  const relaxedSetup = () => {
    const subjects = ["Deutsch", "Mathe", "Sport", "Kunst"].map((name, i) =>
      makeSubject(i + 1, name),
    );
    [7, 7, 5, 2].forEach((hours, i) => (subjects[i].grade_configs[0].hours_per_week = hours));
    subjects[2].no_repeat_per_day = true;
    const classes = [1, 2].map((id) => ({ ...makeClass(id), name: `1${"ab"[id - 1]}` }));
    const teachers = [
      makeTeacher(1, [1]),
      makeTeacher(2, [2]),
      makeTeacher(3, [3, 4]),
      makeTeacher(4, [1, 2]),
    ];
    [14, 14, 14, 6].forEach((hours, i) => (teachers[i].hours_per_week = hours));
    return { subjects, classes, teachers };
  };

  it("places two lessons of a subject on one day in a row", () => {
    const { teachers, classes, subjects } = relaxedSetup();
    const { entries, warnings } = generateTimetable(
      teachers,
      classes,
      subjects,
      defaultGradeLevelConfigs,
      0,
      1,
    );
    expect(warnings).toEqual([]);
    for (const cls of classes) {
      for (const subject of subjects) {
        for (const day of [1, 2, 3, 4, 5]) {
          const slots = entries
            .filter((e) => e.class_id === cls.id && e.subject_id === subject.id && e.day === day)
            .map((e) => e.slot)
            .sort();
          for (let i = 1; i < slots.length; i++) expect(slots[i]).toBe(slots[i - 1] + 1);
        }
      }
    }
  });

  it("lets a class start late on two days at most", () => {
    const { teachers, classes, subjects } = relaxedSetup();
    // Sport on every day must not start before the second slot
    subjects[2].allowed_slots = [2, 3];
    const { entries } = generateTimetable(
      teachers,
      classes,
      subjects,
      defaultGradeLevelConfigs,
      0,
      1,
    );
    for (const cls of classes) {
      const early = new Set(
        entries.filter((e) => e.class_id === cls.id && e.slot === 1).map((e) => e.day),
      );
      expect(early.size).toBeGreaterThanOrEqual(3);
    }
  });

  it("places a subject as a double period if that is preferred", () => {
    // One class and one teacher per subject: no other preference stands in the way
    const subjects = ["Deutsch", "Mathe", "Kunst"].map((name, i) => makeSubject(i + 1, name));
    [9, 9, 2].forEach((hours, i) => (subjects[i].grade_configs[0].hours_per_week = hours));
    subjects[2].grade_configs[0].prefer_double_periods = true;
    const teachers = [1, 2, 3].map((id) => ({
      ...makeTeacher(id, [id]),
      hours_per_week: [9, 9, 2][id - 1],
    }));
    const { entries } = generateTimetable(
      teachers,
      [makeClass(1)],
      subjects,
      defaultGradeLevelConfigs,
      0,
      1,
    );
    const [first, second] = entries.filter((e) => e.subject_id === 3);
    expect(second.day).toBe(first.day);
    expect(Math.abs(second.slot - first.slot)).toBe(1);
  });
});
