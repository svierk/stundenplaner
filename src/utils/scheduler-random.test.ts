import { afterEach, describe, expect, it, vi } from "vitest";
import { createConfiguration, createRandom } from "@/test/random-configuration";
import type { SchoolClass, Subject, Teacher } from "@/types";
import { generateTimetable } from "./scheduler";

/**
 * Plans for random schools with all kinds of rules. Many of them have no complete plan, so
 * the scheduler has to repair, move and drop lessons. The checks deliberately share no code
 * with the scheduler. All random numbers are seeded: a seed that fails always fails.
 */
const createSeeds = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

const createPlan = (seed: number, attempts: number, searchRuns: number) => {
  vi.spyOn(Math, "random").mockImplementation(createRandom(seed));
  const configuration = createConfiguration(seed);
  const { teachers, classes, subjects, gradeLevelConfigs } = configuration;
  const { entries, warnings } = generateTimetable(
    teachers,
    classes,
    subjects,
    gradeLevelConfigs,
    attempts,
    searchRuns,
  );
  return { ...configuration, entries, warnings };
};

type Plan = ReturnType<typeof createPlan>;
type Lesson = Plan["entries"][number];

const timeOf = (e: Lesson) => `${e.day}-${e.slot}`;

/** Rules for single lessons. */
const findMisplacedLessons = ({ entries, subjects, teachers }: Plan) =>
  entries.filter((e) => {
    const subject = subjects.find((s) => s.id === e.subject_id)!;
    const isAllowed = ({ allowed_days: days, allowed_slots: slots }: Subject) =>
      (days.length === 0 || days.includes(e.day)) && (slots.length === 0 || slots.includes(e.slot));
    const isPresent = (t: Teacher) =>
      !(t.has_free_day && t.free_days.includes(e.day)) &&
      !(t.has_free_slots && t.free_slots.includes(e.slot));
    const staff = teachers.filter((t) => t.id === e.teacher_id || t.id === e.second_teacher_id);
    return (
      !isAllowed(subject) ||
      subject.excluded_class_ids.includes(e.class_id) ||
      !staff.every((t) => isPresent(t) && !t.forbidden_subject_ids.includes(subject.id))
    );
  });

/** Teachers who are in two places at once or work too much. */
const findOverloadedTeachers = ({ entries, teachers, subjects }: Plan) =>
  teachers.filter((t) => {
    const own = entries.filter((e) => e.teacher_id === t.id || e.second_teacher_id === t.id);
    const isGroup = (e: Lesson) =>
      subjects.find((s) => s.id === e.subject_id)!.coupled_class_ids.includes(e.class_id);
    const lessons = new Set(
      own.map((e) => `${timeOf(e)} ${e.subject_id} ${isGroup(e) ? "group" : e.class_id}`),
    );
    const times = new Set(own.map(timeOf));
    return times.size < lessons.size || times.size > t.hours_per_week - t.additional_duty_hours;
  });

const findLongDays = ({ entries, classes, gradeLevelConfigs }: Plan) =>
  classes.filter((cls) => {
    const { max_hours_per_day } = gradeLevelConfigs.find((g) => g.grade_level === cls.grade_level)!;
    return [1, 2, 3, 4, 5].some((day) => {
      const own = entries.filter((e) => e.class_id === cls.id && e.day === day);
      return new Set(own.map((e) => e.slot)).size > max_hours_per_day;
    });
  });

/** Hours that are neither in the plan nor in the warnings, or too many. */
const findUnreportedHours = ({ entries, warnings, classes, subjects }: Plan) => {
  const isUnreported = (cls: SchoolClass, subject: Subject) => {
    const config = subject.grade_configs.find((g) => g.grade_level === cls.grade_level);
    const needed = subject.excluded_class_ids.includes(cls.id) ? 0 : (config?.hours_per_week ?? 0);
    const placed = entries.filter((e) => e.class_id === cls.id && e.subject_id === subject.id);
    const start = `Klasse "${cls.name}", Fach "${subject.name}": `;
    const reported = warnings
      .filter((w) => w.startsWith(start) && w.includes("nicht einplanbar"))
      .reduce((sum, w) => sum + Number.parseInt(w.slice(start.length)), 0);
    return placed.length + reported !== needed;
  };
  // Warnings about a group only name one of its classes, those about two partner subjects
  // only the first one
  const checked = subjects.filter(
    (s) =>
      s.coupled_class_ids.length === 0 && s.parallel_partner_subject_ids.every((id) => id > s.id),
  );
  return classes.flatMap((cls) =>
    checked.filter((s) => isUnreported(cls, s)).map((s) => `${cls.name}, ${s.name}`),
  );
};

const countDaysWithFreePeriods = ({ entries, classes }: Plan) => {
  const days = classes
    .filter((cls) => !cls.allow_free_periods)
    .flatMap((cls) =>
      [1, 2, 3, 4, 5].map((day) => entries.filter((e) => e.class_id === cls.id && e.day === day)),
    );
  return days.filter((lessons) => {
    const slots = new Set(lessons.map((e) => e.slot));
    return slots.size > 0 && Math.max(...slots) - Math.min(...slots) + 1 > slots.size;
  }).length;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  { name: "random placement", attempts: 3, searchRuns: 0, seeds: createSeeds(100) },
  { name: "local search", attempts: 0, searchRuns: 1, seeds: createSeeds(12) },
])("plans for random schools by $name", ({ attempts, searchRuns, seeds }) => {
  it.each(seeds)("keeps all rules or reports the problem (seed %i)", (seed) => {
    const plan = createPlan(seed, attempts, searchRuns);
    expect(findMisplacedLessons(plan)).toEqual([]);
    expect(findOverloadedTeachers(plan)).toEqual([]);
    expect(findLongDays(plan)).toEqual([]);
    expect(findUnreportedHours(plan)).toEqual([]);
    expect(plan.warnings.filter((w) => w.includes("Freistunde"))).toHaveLength(
      countDaysWithFreePeriods(plan),
    );
  });

  it("creates the same plan for the same random numbers", () => {
    const [first, second] = [1, 2].map(() => createPlan(7, attempts, searchRuns));
    expect(second.entries).toEqual(first.entries);
  });
});
