import type {
  GradeLevel,
  GradeLevelConfig,
  SchoolClass,
  Subject,
  SubjectCategory,
  Teacher,
  Weekday,
} from "@/types";

/** Random numbers that are the same for every run with the same seed (Mulberry32). */
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const GRADES: GradeLevel[] = [1, 2, 3, 4];
const DAYS: Weekday[] = [1, 2, 3, 4, 5];

/**
 * Draws the parts of a school with all kinds of rules. There may be no complete plan.
 */
class ConfigurationGenerator {
  private readonly random: () => number;

  constructor(seed: number) {
    this.random = createRandom(seed);
  }

  private chance(probability: number): boolean {
    return this.random() < probability;
  }

  private between(min: number, max: number): number {
    return min + Math.floor(this.random() * (max - min + 1));
  }

  private pick<T>(items: T[], count: number): T[] {
    const left = [...items];
    const picked: T[] = [];
    while (picked.length < count && left.length > 0) {
      picked.push(...left.splice(this.between(0, left.length - 1), 1));
    }
    return picked;
  }

  private createClasses(): SchoolClass[] {
    return Array.from({ length: this.between(2, 5) }, (_, i) => ({
      id: i + 1,
      name: `Klasse ${i + 1}`,
      grade_level: GRADES[i % 4],
      allow_free_periods: this.chance(0.2),
      created_at: "",
    }));
  }

  private createGrades(): GradeLevelConfig[] {
    return GRADES.map((grade_level) => {
      const max_hours_per_day = this.between(4, 6);
      const min_hours_per_day = max_hours_per_day - this.between(0, 2);
      return { grade_level, min_hours_per_day, max_hours_per_day };
    });
  }

  private createSubject(id: number, classIds: number[]): Subject {
    const group = this.chance(0.15) ? this.pick(classIds, 2) : [];
    const others = classIds.filter((c) => !group.includes(c));
    const category = this.pick<SubjectCategory>(["main", "minor", "minor", "activity"], 1)[0];
    const hours = category === "main" ? [2, 6] : [1, 3];
    return {
      id,
      name: `Fach ${id}`,
      created_at: "",
      category,
      grade_configs: GRADES.filter(() => this.chance(0.9)).map((grade_level) => ({
        id: id * 10 + grade_level,
        subject_id: id,
        grade_level,
        hours_per_week: this.between(hours[0], hours[1]),
        prefer_double_periods: this.chance(0.2),
      })),
      allowed_days: this.chance(0.2) ? this.pick(DAYS, this.between(1, 4)) : [],
      allowed_slots: this.chance(0.2) ? this.pick([1, 2, 3, 4, 5], this.between(1, 3)) : [],
      no_double_periods: this.chance(0.2),
      no_double_staffing: this.chance(0.2),
      no_repeat_per_day: this.chance(0.2),
      must_be_boundary: this.chance(0.2),
      no_parallel_classes: this.chance(0.3),
      no_parallel_subject_ids: [],
      coupled_class_ids: group,
      parallel_partner_subject_ids: [],
      // Some groups are the only classes with the subject, others are not
      excluded_class_ids:
        group.length > 0 && this.chance(0.5) ? others : this.pick(others, this.between(0, 1)),
    };
  }

  /** Subjects that only take place at the same time or never do. */
  private connectSubjects(subjects: Subject[]) {
    const [first, second, third, fourth] = this.pick(subjects, 4);
    if (this.chance(0.6)) {
      first.parallel_partner_subject_ids = [second.id];
      second.parallel_partner_subject_ids = [first.id];
    }
    if (this.chance(0.5)) {
      third.no_parallel_classes = true;
      third.no_parallel_subject_ids = [fourth.id];
    }
  }

  private createTeacher(id: number, subjects: Subject[], classIds: number[]): Teacher {
    const free_days = this.chance(0.3) ? this.pick(DAYS, this.between(1, 3)) : [];
    const own = this.pick(subjects, this.between(2, 5));
    const others = subjects.filter((s) => !own.includes(s));
    return {
      id,
      first_name: "Kim",
      last_name: `Lehrkraft ${id}`,
      abbreviation: `L${id}`,
      hours_per_week: this.between(8, 28),
      is_class_teacher: false,
      has_free_day: free_days.length > 0,
      free_days,
      own_class_id: null,
      created_at: "",
      allowed_subjects: own.map((s) => ({
        subject_id: s.id,
        class_ids: this.chance(0.3) ? this.pick(classIds, 1) : [],
      })),
      forbidden_subject_ids: this.chance(0.5) ? this.pick(others, 3).map((s) => s.id) : [],
      additional_duty_name: null,
      additional_duty_hours: this.chance(0.1) ? 2 : 0,
      has_free_slots: this.chance(0.1),
      free_slots: [1],
      is_trainee: false,
      training_subjects: [],
    };
  }

  private createTrainee(teachers: Teacher[], subjects: Subject[], classIds: number[]): Teacher {
    const pickTeacher = (subject: Subject) =>
      this.pick(
        teachers.filter((t) => !t.forbidden_subject_ids.includes(subject.id)),
        1,
      )[0]?.id ?? null;
    return {
      ...this.createTeacher(teachers.length + 1, subjects, classIds),
      hours_per_week: 12,
      allowed_subjects: [],
      forbidden_subject_ids: [],
      is_trainee: true,
      training_subjects: this.pick(subjects, 2).map((s) => ({
        subject_id: s.id,
        mentor_teacher_id: pickTeacher(s),
        substitute_teacher_id: this.chance(0.5) ? pickTeacher(s) : null,
        independent_hours: this.between(1, 3),
        observation_hours: this.between(0, 2),
        guided_hours: this.between(0, 2),
        independent_class_ids: this.pick(classIds, this.between(1, 2)),
        observation_teacher_ids: this.chance(0.5)
          ? this.pick(
              teachers.map((t) => t.id),
              this.between(1, 2),
            )
          : [],
      })),
    };
  }

  create() {
    const classes = this.createClasses();
    const classIds = classes.map((c) => c.id);
    const subjects = Array.from({ length: this.between(5, 9) }, (_, i) =>
      this.createSubject(i + 1, classIds),
    );
    this.connectSubjects(subjects);
    const teachers = Array.from({ length: this.between(4, 10) }, (_, i) =>
      this.createTeacher(i + 1, subjects, classIds),
    );
    if (this.chance(0.4)) {
      teachers.push(this.createTrainee(teachers, subjects, classIds));
    }
    return { teachers, classes, subjects, gradeLevelConfigs: this.createGrades() };
  }
}

export const createConfiguration = (seed: number) => new ConfigurationGenerator(seed).create();
