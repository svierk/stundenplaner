import type { Teacher, SchoolClass, Subject, Weekday, GradeLevel } from "@/types";

export function slotKey(day: Weekday, slot: number): string {
  return `${day}-${slot}`;
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The first rank that differs decides, lower ones come first. */
export function compareRanks(a: number[], b: number[]): number {
  const i = a.findIndex((rank, k) => rank !== b[k]);
  return i < 0 ? 0 : a[i] - b[i];
}

export function sortByRanks<T>(items: T[], getRanks: (item: T) => number[]): T[] {
  return items
    .map((item) => ({ item, ranks: getRanks(item) }))
    .sort((a, b) => compareRanks(a.ranks, b.ranks))
    .map(({ item }) => item);
}

export function effectiveHours(teacher: Teacher): number {
  return Math.max(0, teacher.hours_per_week - teacher.additional_duty_hours);
}

// Returns true if the teacher is not explicitly forbidden from teaching this subject.
// Includes fallback capability (priority 3).
export function canTeachSubject(teacher: Teacher, subjectId: number): boolean {
  return !teacher.forbidden_subject_ids.includes(subjectId);
}

// Lower number = higher priority.
// 1 = specifically designated (allowed + class restriction matches this class)
// 2 = generally allowed (no class restriction)
// 3 = fallback (not forbidden; includes allowed-for-other-class)
export function teacherSubjectPriority(
  teacher: Teacher,
  subjectId: number,
  classId: number,
): number {
  if (teacher.forbidden_subject_ids.includes(subjectId)) return 4;
  const entry = teacher.allowed_subjects.find((a) => a.subject_id === subjectId);
  if (!entry) return 3;
  if (entry.class_ids.length > 0 && entry.class_ids.includes(classId)) return 1;
  if (entry.class_ids.length === 0) return 2;
  // Allowed for other classes → fallback for this one (still eligible, just not preferred)
  return 3;
}

export function isTeacherAvailableOnDay(teacher: Teacher, day: Weekday): boolean {
  if (!teacher.has_free_day) return true;
  return !teacher.free_days.includes(day);
}

export function isTeacherAvailableAtSlot(teacher: Teacher, slot: number): boolean {
  if (!teacher.has_free_slots) return true;
  return !teacher.free_slots.includes(slot);
}

/** Whether the teacher works at that time at all, no matter if a lesson is already planned. */
export function isTeacherPresent(teacher: Teacher, day: Weekday, slot: number): boolean {
  return isTeacherAvailableOnDay(teacher, day) && isTeacherAvailableAtSlot(teacher, slot);
}

const FULL_WORKLOAD = 21; // lessons per week
const MIN_LESSONS_PER_DAY = 4;

/**
 * The number of lessons a teacher should have on a day at least. Only teachers with many lessons
 * per week have such a minimum, it spreads their lessons evenly over the days they work.
 */
export function getDesiredLessons(teacher: Teacher, day: Weekday, slotsPerDay: number): number {
  if (effectiveHours(teacher) < FULL_WORKLOAD) return 0;
  const slots = Array.from({ length: slotsPerDay }, (_, i) => i + 1);
  return Math.min(
    MIN_LESSONS_PER_DAY,
    slots.filter((slot) => isTeacherPresent(teacher, day, slot)).length,
  );
}

/**
 * One teacher teaches the subject to a group of classes at the same time. Other classes
 * that have the subject as well get their own lessons.
 */
export const hasGroup = (subject: Subject) => subject.coupled_class_ids.length > 0;

/** Whether the class belongs to the group of the subject. */
export const isCoupled = (subject: Subject, classId: number) =>
  subject.coupled_class_ids.includes(classId);

export function getSubjectAllowedDays(subject: Subject): Weekday[] {
  return subject.allowed_days.length > 0 ? subject.allowed_days : ([1, 2, 3, 4, 5] as Weekday[]);
}

export function getSubjectAllowedSlots(subject: Subject, maxSlot: number): number[] {
  const slots =
    subject.allowed_slots.length > 0
      ? subject.allowed_slots
      : Array.from({ length: maxSlot }, (_, i) => i + 1);
  return slots.filter((s) => s <= maxSlot);
}

/**
 * Returns the effective category for a subject at a given grade level,
 * respecting per-grade category_override if set.
 */
export function isAgAssignment(subject: Subject, gradeLevel: GradeLevel): boolean {
  const gc = subject.grade_configs.find((g) => g.grade_level === gradeLevel);
  return (gc?.category_override ?? subject.category) === "activity";
}

// Lessons that must sit at the start or end of the day. AGs with an exact day and
// slot are exempt: their position is given by the configuration.
export function needsBoundary(subject: Subject, gradeLevel: GradeLevel): boolean {
  return isAgAssignment(subject, gradeLevel)
    ? !(subject.allowed_days.length > 0 && subject.allowed_slots.length > 0)
    : subject.must_be_boundary;
}

export function arePartners(a: Subject, b: Subject): boolean {
  return (
    a.parallel_partner_subject_ids.includes(b.id) || b.parallel_partner_subject_ids.includes(a.id)
  );
}

export function prefersDoublePeriods(subject: Subject, gradeLevel: GradeLevel): boolean {
  if (subject.no_double_periods || subject.no_repeat_per_day) return false;
  return !!subject.grade_configs.find((g) => g.grade_level === gradeLevel)?.prefer_double_periods;
}

function weeklyHours(subject: Subject, cls: SchoolClass): number {
  if (subject.excluded_class_ids.includes(cls.id)) return 0;
  return subject.grade_configs.find((g) => g.grade_level === cls.grade_level)?.hours_per_week ?? 0;
}

/**
 * Subjects that split a class, e.g. Religion, Philosophie and Kath. Religion: every child
 * attends only one of them. Maps each such subject to the others of its group. A partner
 * with fewer hours does not split the lesson: Deutsch is for everyone, although some
 * children leave it for LMS. AGs are left out.
 */
export function getSplitGroups(cls: SchoolClass, subjects: Subject[]): Map<number, number[]> {
  const groups = new Map<number, number[]>();
  const regular = subjects.filter((s) => !isAgAssignment(s, cls.grade_level));
  for (const subject of regular) {
    const hours = weeklyHours(subject, cls);
    if (hours === 0) continue;
    const others = regular.filter(
      (s) => s !== subject && arePartners(s, subject) && weeklyHours(s, cls) >= hours,
    );
    if (others.length > 0)
      groups.set(
        subject.id,
        others.map((s) => s.id),
      );
  }
  return groups;
}

/**
 * Number of lessons every child of a class has on a day at least. `slots` lists the
 * subjects of each slot. Lessons of split subjects only count as far as each child has
 * one of them, no matter whether they take place at the same time.
 */
export function countLessonsPerChild(
  slots: number[][],
  splitGroups: Map<number, number[]>,
): number {
  let lessons = 0;
  const attended = new Map<number, number>();
  for (const slot of slots) {
    if (slot.some((id) => !splitGroups.has(id))) lessons++;
    else for (const id of new Set(slot)) attended.set(id, (attended.get(id) ?? 0) + 1);
  }
  const done = new Set<number>();
  for (const id of attended.keys()) {
    if (done.has(id)) continue;
    const group = [id, ...splitGroups.get(id)!];
    for (const member of group) done.add(member);
    lessons += Math.min(...group.map((member) => attended.get(member) ?? 0));
  }
  return lessons;
}
