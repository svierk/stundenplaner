import type { SchoolClass, Subject, Teacher, TimetableEntry, Weekday } from "@/types";

/** A subject without any restrictions, four hours a week in every grade. */
export const createSubject = (id: number, data: Partial<Subject> = {}): Subject => ({
  id,
  name: `Fach ${id}`,
  created_at: "",
  category: "minor",
  grade_configs: ([1, 2, 3, 4] as const).map((grade_level) => ({
    id: id * 10 + grade_level,
    subject_id: id,
    grade_level,
    hours_per_week: 4,
  })),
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
  ...data,
});

/** A teacher without any restrictions. */
export const createTeacher = (id: number, data: Partial<Teacher> = {}): Teacher => ({
  id,
  first_name: "Kim",
  last_name: `Lehrkraft ${id}`,
  abbreviation: `L${id}`,
  hours_per_week: 28,
  is_class_teacher: false,
  has_free_day: false,
  free_days: [],
  own_class_id: null,
  created_at: "",
  allowed_subjects: [],
  forbidden_subject_ids: [],
  additional_duty_name: null,
  additional_duty_hours: 0,
  has_free_slots: false,
  free_slots: [],
  is_trainee: false,
  training_subjects: [],
  ...data,
});

export const createClass = (id: number, data: Partial<SchoolClass> = {}): SchoolClass => ({
  id,
  name: `Klasse ${id}`,
  grade_level: 1,
  allow_free_periods: false,
  created_at: "",
  ...data,
});

export const createEntry = (
  id: number,
  classId: number,
  subjectId: number,
  day: Weekday,
  slot: number,
): TimetableEntry => ({
  id,
  timetable_id: 1,
  class_id: classId,
  subject_id: subjectId,
  teacher_id: 1,
  day,
  slot,
  is_double_staffed: false,
  class_name: "",
  subject_name: "",
  teacher_abbreviation: "",
  teacher_name: "",
});
