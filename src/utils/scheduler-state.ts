import type {
  GradeLevel,
  GradeLevelConfig,
  SchoolClass,
  Subject,
  SubjectCategory,
  Teacher,
  TimetableEntry,
  Weekday,
} from "@/types";
import {
  effectiveHours,
  getSubjectAllowedDays,
  getSubjectAllowedSlots,
  isAgAssignment,
  isCoupled,
  isTeacherPresent,
  needsBoundary,
  slotKey,
} from "./scheduler-rules";

export const ALL_DAYS: Weekday[] = [1, 2, 3, 4, 5];

const DEFAULT_MIN_HOURS = 4;
const DEFAULT_MAX_HOURS = 6;

export type DraftEntry = Omit<TimetableEntry, "id" | "timetable_id">;

/** Hours of one subject that one class still needs. */
export interface Assignment {
  cls: SchoolClass;
  subject: Subject;
  remaining: number;
  gradeLevel: GradeLevel;
  /** Set for independent hours of a trainee: only this teacher may be placed. */
  fixedTeacherId?: number;
  /** Rounds this assignment waited because its designated teacher was busy. */
  deferrals?: number;
}

export interface Position {
  day: Weekday;
  slot: number;
}

export interface PlannedLesson extends Position {
  cls: SchoolClass;
  subject: Subject;
}

export interface TeacherState {
  teacher: Teacher;
  assignedHours: number;
  mainHours: number; // primary Hauptfach teaching hours
  minorHours: number; // primary Nebenfach teaching hours
  agHours: number; // primary AG teaching hours
  doubleHours: number; // hours as second teacher (count toward capacity, but need no extra prep)
  busySlots: Set<string>;
}

export interface ClassState {
  cls: SchoolClass;
  slotsPerDay: Map<Weekday, number>; // all lessons, used for the maximum per day
  nonAgSlotsPerDay: Map<Weekday, number>; // lessons without AGs, used for the minimum per day
  slots: Set<string>;
  nonAgSlots: Set<string>;
  subjectDaySlots: Map<string, Set<number>>;
}

export const lessonKey = (classId: number, subjectId: number) => `${classId}-${subjectId}`;

export function slotsOfDay(keys: Iterable<string>, day: Weekday): number[] {
  // Called very often: comparing the start of the key is much faster than splitting it
  const prefix = `${day}-`;
  const slots: number[] = [];
  for (const key of keys) {
    if (key.startsWith(prefix)) slots.push(Number(key.slice(prefix.length)));
  }
  return slots;
}

export function wouldViolateDoublePeriodRule(
  existingSlots: Set<number>,
  slot: number,
  noDoublePeriods: boolean,
): boolean {
  const has = (offset: number) => existingSlots.has(slot + offset);
  if (noDoublePeriods && (has(-1) || has(1))) return true;
  // Max 2 consecutive: adding this slot must not create a run of 3
  return (has(-1) && has(-2)) || (has(1) && has(2)) || (has(-1) && has(1));
}

/** Counts free periods and boundary lessons that ended up inside the day. */
function countDayDefects(cls: SchoolClass, lessons: { subject: Subject; slot: number }[]): number {
  if (lessons.length === 0) return 0;
  const slots = new Set(lessons.map((l) => l.slot));
  const first = Math.min(...slots);
  const last = Math.max(...slots);
  const gaps = cls.allow_free_periods ? 0 : last - first + 1 - slots.size;
  const interior = lessons.filter(
    (l) => l.slot !== first && l.slot !== last && needsBoundary(l.subject, cls.grade_level),
  ).length;
  return gaps + interior;
}

const increase = <K>(map: Map<K, number>, key: K, by: 1 | -1) =>
  map.set(key, Math.max(0, (map.get(key) ?? 0) + by));

function addTo<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key)!.add(value);
}

const HOURS_FIELD = { main: "mainHours", minor: "minorHours", activity: "agHours" } as const;

/** The plan of one attempt together with everything the steps of the scheduler look up. */
export class SchedulerState {
  readonly entries: DraftEntry[] = [];
  readonly warnings: string[] = [];
  penalty = 0;

  readonly allTeachers: Teacher[];
  /**
   * Teachers for regular lessons. Trainees (LiV, Lehrkräfte im Vorbereitungsdienst) only get
   * what their own configuration asks for.
   */
  readonly teachers: Teacher[];
  readonly trainees: Teacher[];
  readonly classes: SchoolClass[];
  readonly subjects: Subject[];
  readonly teacherStates: Map<number, TeacherState>;
  readonly classStates: Map<number, ClassState>;

  /** Teacher who takes all hours of a subject in a class, by `lessonKey`. */
  readonly locks = new Map<string, number>();

  private readonly subjectById: Map<number, Subject>;
  private readonly gradeConfigs: Map<GradeLevel, GradeLevelConfig>;
  /** Slots in which a subject takes place in any class. */
  private readonly subjectSlots = new Map<number, Set<string>>();
  /** Subjects that must not take place at the same time, in both directions. */
  private readonly exclusions = new Map<number, Set<number>>();

  constructor(
    allTeachers: Teacher[],
    classes: SchoolClass[],
    subjects: Subject[],
    gradeLevelConfigs: GradeLevelConfig[],
  ) {
    this.allTeachers = allTeachers;
    this.teachers = allTeachers.filter((t) => !t.is_trainee);
    this.trainees = allTeachers.filter((t) => t.is_trainee);
    this.classes = classes;
    this.subjects = subjects;
    this.subjectById = new Map(subjects.map((s) => [s.id, s]));
    this.gradeConfigs = new Map(gradeLevelConfigs.map((c) => [c.grade_level, c]));
    for (const subject of subjects) {
      if (!subject.no_parallel_classes) continue;
      for (const otherId of subject.no_parallel_subject_ids) {
        addTo(this.exclusions, subject.id, otherId);
        addTo(this.exclusions, otherId, subject.id);
      }
    }
    this.teacherStates = new Map(
      allTeachers.map((teacher) => [
        teacher.id,
        {
          teacher,
          assignedHours: 0,
          mainHours: 0,
          minorHours: 0,
          agHours: 0,
          doubleHours: 0,
          busySlots: new Set(),
        },
      ]),
    );
    this.classStates = new Map(
      classes.map((cls) => [
        cls.id,
        {
          cls,
          slotsPerDay: new Map(),
          nonAgSlotsPerDay: new Map(),
          slots: new Set(),
          nonAgSlots: new Set(),
          subjectDaySlots: new Map(),
        },
      ]),
    );
  }

  /** Reports a problem. `cost` decides which of several attempts is the best one. */
  warn(message: string, cost: number) {
    this.warnings.push(message);
    this.penalty += cost;
  }

  // ── Lookups ─────────────────────────────────────────────────────────────────
  getSubject(id: number): Subject | undefined {
    return this.subjectById.get(id);
  }

  getMaxHours(cls: SchoolClass): number {
    return this.gradeConfigs.get(cls.grade_level)?.max_hours_per_day ?? DEFAULT_MAX_HOURS;
  }

  getMinHours(cls: SchoolClass): number {
    return this.gradeConfigs.get(cls.grade_level)?.min_hours_per_day ?? DEFAULT_MIN_HOURS;
  }

  getCoupledClasses(subject: Subject): SchoolClass[] {
    return subject.coupled_class_ids
      .filter((id) => !subject.excluded_class_ids.includes(id))
      .flatMap((id) => this.classes.find((c) => c.id === id) ?? []);
  }

  getExclusions(subjectId: number): Iterable<number> {
    return this.exclusions.get(subjectId) ?? [];
  }

  hasHoursLeft(teacher: Teacher): boolean {
    return effectiveHours(teacher) > this.teacherStates.get(teacher.id)!.assignedHours;
  }

  isBusy(teacher: Teacher, day: Weekday, slot: number): boolean {
    return this.teacherStates.get(teacher.id)!.busySlots.has(slotKey(day, slot));
  }

  isFree(teacher: Teacher, day: Weekday, slot: number): boolean {
    return isTeacherPresent(teacher, day, slot) && !this.isBusy(teacher, day, slot);
  }

  isDayFull(cls: SchoolClass, day: Weekday): boolean {
    return (this.classStates.get(cls.id)!.slotsPerDay.get(day) ?? 0) >= this.getMaxHours(cls);
  }

  /** Whether the subject allows the position and the day of the class has room for it. */
  isPossibleAt(subject: Subject, cls: SchoolClass, { day, slot }: Position): boolean {
    const { slots } = this.classStates.get(cls.id)!;
    return (
      getSubjectAllowedDays(subject).includes(day) &&
      getSubjectAllowedSlots(subject, this.getMaxHours(cls)).includes(slot) &&
      (slots.has(slotKey(day, slot)) || !this.isDayFull(cls, day))
    );
  }

  /** AGs only take place on days that reach the minimum of lessons without them. */
  hasMinimumWithoutAgs(cls: SchoolClass, day: Weekday): boolean {
    const hours = this.classStates.get(cls.id)!.nonAgSlotsPerDay.get(day) ?? 0;
    return hours >= this.getMinHours(cls);
  }

  /** The slots right before the first and right after the last lesson of the day. */
  getEdgeSlots(cls: SchoolClass, day: Weekday): number[] {
    const slots = slotsOfDay(this.classStates.get(cls.id)!.slots, day);
    if (slots.length === 0) return [];
    return [Math.min(...slots) - 1, Math.max(...slots) + 1];
  }

  /**
   * True if the same subject in another class or a mutually exclusive subject forbids
   * placing the subject at that time.
   */
  isParallelRestricted(subject: Subject, sk: string): boolean {
    if (subject.no_parallel_classes && this.subjectSlots.get(subject.id)?.has(sk)) return true;
    return [...this.getExclusions(subject.id)].some((id) => this.subjectSlots.get(id)?.has(sk));
  }

  /**
   * Lessons of partner subjects at the same time, e.g. Deutsch | LMS: moving only one of them
   * would strand the other one.
   */
  private isCoLocated(entry: DraftEntry): boolean {
    return this.entries.some(
      (e) =>
        e !== entry &&
        e.class_id === entry.class_id &&
        e.day === entry.day &&
        e.slot === entry.slot,
    );
  }

  /** Lessons that involve other lessons or classes stay where they are. */
  isMovable(entry: DraftEntry): boolean {
    return (
      !isCoupled(this.getSubject(entry.subject_id)!, entry.class_id) && !this.isCoLocated(entry)
    );
  }

  // ── Changes ─────────────────────────────────────────────────────────────────
  record({ cls, subject, day, slot }: PlannedLesson, teacher: Teacher, countsTeacherHour = true) {
    this.entries.push({
      class_id: cls.id,
      subject_id: subject.id,
      teacher_id: teacher.id,
      day,
      slot,
      is_double_staffed: false,
      class_name: cls.name,
      subject_name: subject.name,
      teacher_abbreviation: teacher.abbreviation,
      teacher_name: `${teacher.first_name} ${teacher.last_name}`,
    });
    if (countsTeacherHour) this.countHour(teacher, cls, subject, 1);
    this.occupy({ cls, subject, day, slot }, teacher);
  }

  private countHour(teacher: Teacher, cls: SchoolClass, subject: Subject, change: 1 | -1) {
    const state = this.teacherStates.get(teacher.id)!;
    const config = subject.grade_configs.find((g) => g.grade_level === cls.grade_level);
    const category: SubjectCategory = config?.category_override ?? subject.category;
    state.assignedHours += change;
    state[HOURS_FIELD[category]] += change;
  }

  private occupy({ cls, subject, day, slot }: PlannedLesson, teacher: Teacher) {
    const sk = slotKey(day, slot);
    const state = this.classStates.get(cls.id)!;
    this.teacherStates.get(teacher.id)!.busySlots.add(sk);
    // Lessons of one class at the same time (e.g. Religion | Philosophie) fill one slot
    if (!state.slots.has(sk)) increase(state.slotsPerDay, day, 1);
    state.slots.add(sk);
    if (!isAgAssignment(subject, cls.grade_level) && !state.nonAgSlots.has(sk)) {
      increase(state.nonAgSlotsPerDay, day, 1);
      state.nonAgSlots.add(sk);
    }
    addTo(state.subjectDaySlots, `${subject.id}-${day}`, slot);
    addTo(this.subjectSlots, subject.id, sk);
  }

  /** Moves a lesson that is alone in its slot, see `isMovable`. */
  moveEntry(index: number, { day, slot }: Position) {
    const entry = this.entries[index];
    const { cls, slots, nonAgSlots, slotsPerDay, nonAgSlotsPerDay, subjectDaySlots } =
      this.classStates.get(entry.class_id)!;
    const subject = this.getSubject(entry.subject_id)!;
    const { teacher, busySlots } = this.teacherStates.get(entry.teacher_id)!;
    const from = slotKey(entry.day, entry.slot);
    busySlots.delete(from);
    slots.delete(from);
    increase(slotsPerDay, entry.day, -1);
    if (nonAgSlots.delete(from)) increase(nonAgSlotsPerDay, entry.day, -1);
    subjectDaySlots.get(`${subject.id}-${entry.day}`)?.delete(entry.slot);
    this.subjectSlots.get(subject.id)?.delete(from);
    this.entries[index] = { ...entry, day, slot };
    this.occupy({ cls, subject, day, slot }, teacher);
  }

  /** Hands a lesson over to another teacher. */
  replaceTeacher(index: number, next: Teacher) {
    const entry = this.entries[index];
    const { cls } = this.classStates.get(entry.class_id)!;
    const subject = this.getSubject(entry.subject_id)!;
    const previous = this.teacherStates.get(entry.teacher_id)!;
    const sk = slotKey(entry.day, entry.slot);
    this.countHour(previous.teacher, cls, subject, -1);
    this.countHour(next, cls, subject, 1);
    previous.busySlots.delete(sk);
    this.teacherStates.get(next.id)!.busySlots.add(sk);
    this.entries[index] = {
      ...entry,
      teacher_id: next.id,
      teacher_abbreviation: next.abbreviation,
      teacher_name: `${next.first_name} ${next.last_name}`,
    };
    const key = lessonKey(cls.id, subject.id);
    if (this.locks.get(key) === previous.teacher.id) this.locks.set(key, next.id);
  }

  // ── Rules ───────────────────────────────────────────────────────────────────
  /**
   * Single source of truth for every change made after the lessons were placed: returns true
   * if taking `removed` out and putting `added` in keeps all subject and class rules.
   * Existing defects are tolerated, but no change may add a new one.
   */
  changeKeepsRules(removed: DraftEntry[], added: PlannedLesson[]): boolean {
    if (!added.every((lesson) => this.isAllowedAt(lesson, removed, added))) return false;
    const affected = new Map<string, { classId: number; day: Weekday }>();
    for (const { class_id: classId, day } of removed)
      affected.set(`${classId}-${day}`, { classId, day });
    for (const { cls, day } of added) affected.set(`${cls.id}-${day}`, { classId: cls.id, day });
    let newDefects = 0;
    for (const { classId, day } of affected.values()) {
      const change = this.countNewDefects(classId, day, removed, added);
      if (change === null) return false;
      newDefects += change;
    }
    return newDefects <= 0;
  }

  private isAllowedAt(
    lesson: PlannedLesson,
    removed: DraftEntry[],
    added: PlannedLesson[],
  ): boolean {
    const { cls, subject, day, slot } = lesson;
    if (!getSubjectAllowedDays(subject).includes(day)) return false;
    if (!getSubjectAllowedSlots(subject, this.getMaxHours(cls)).includes(slot)) return false;
    const isSimultaneous = (other: Position) => other.day === day && other.slot === slot;
    return (
      !this.entries.some(
        (e) =>
          isSimultaneous(e) &&
          !removed.includes(e) &&
          this.lessonsClash(lesson, e.subject_id, e.class_id),
      ) &&
      !added.some(
        (o) =>
          o !== lesson && isSimultaneous(o) && this.lessonsClash(lesson, o.subject.id, o.cls.id),
      )
    );
  }

  private lessonsClash({ subject, cls }: PlannedLesson, subjectId: number, classId: number) {
    return (
      (subject.no_parallel_classes && subjectId === subject.id && classId !== cls.id) ||
      !!this.exclusions.get(subject.id)?.has(subjectId)
    );
  }

  /** How many defects the day of a class gains, or null if the change breaks a rule. */
  private countNewDefects(
    classId: number,
    day: Weekday,
    removed: DraftEntry[],
    added: PlannedLesson[],
  ): number | null {
    const { cls } = this.classStates.get(classId)!;
    const toLesson = (e: DraftEntry) => ({ subject: this.getSubject(e.subject_id)!, slot: e.slot });
    const own = this.entries.filter((e) => e.class_id === classId && e.day === day);
    const after = own.filter((e) => !removed.includes(e)).map(toLesson);
    for (const { cls: other, subject, day: otherDay, slot } of added) {
      if (other.id !== classId || otherDay !== day) continue;
      const slots = new Set(after.filter((l) => l.subject.id === subject.id).map((l) => l.slot));
      if (subject.no_repeat_per_day && slots.size > 0) return null;
      if (wouldViolateDoublePeriodRule(slots, slot, subject.no_double_periods)) return null;
      after.push({ subject, slot });
    }
    if (new Set(after.map((l) => l.slot)).size > this.getMaxHours(cls)) return null;
    return countDayDefects(cls, after) - countDayDefects(cls, own.map(toLesson));
  }
}
