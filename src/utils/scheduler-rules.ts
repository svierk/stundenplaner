import type { Teacher, Subject, Weekday, GradeLevel } from "@/types";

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
export function teacherSubjectPriority(teacher: Teacher, subjectId: number, classId: number): number {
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

export function getSubjectAllowedDays(subject: Subject): Weekday[] {
  return subject.allowed_days.length > 0
    ? subject.allowed_days
    : ([1, 2, 3, 4, 5] as Weekday[]);
}

export function getSubjectAllowedSlots(subject: Subject, maxSlot: number): number[] {
  const slots = subject.allowed_slots.length > 0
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
