import type { SubjectFormData, TeacherFormData, TrainingSubjectConfig } from "@/types";

/** A subject without any restrictions. */
export const subjectData = (data: Partial<SubjectFormData> = {}): SubjectFormData => ({
  name: "Deutsch",
  category: "main",
  grade_configs: [{ grade_level: 1, hours_per_week: 2 }],
  allowed_days: [1, 2, 3, 4, 5],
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
export const teacherData = (data: Partial<TeacherFormData> = {}): TeacherFormData => ({
  first_name: "Kim",
  last_name: "Abel",
  abbreviation: "Ab",
  hours_per_week: 28,
  is_class_teacher: false,
  has_free_day: false,
  free_days: [],
  own_class_id: null,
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

export const trainingData = (data: Partial<TrainingSubjectConfig>): TrainingSubjectConfig => ({
  subject_id: 1,
  mentor_teacher_id: null,
  substitute_teacher_id: null,
  independent_hours: 1,
  observation_hours: 0,
  guided_hours: 0,
  independent_class_ids: [],
  observation_teacher_ids: [],
  ...data,
});
