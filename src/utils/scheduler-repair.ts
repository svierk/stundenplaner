import type { Teacher, Weekday } from "@/types";
import { isSubjectAllowedForClass, type AssignmentList } from "./scheduler-assignments";
import {
  canTeachSubject,
  getSubjectAllowedDays,
  getSubjectAllowedSlots,
  isAgAssignment,
  isCoupled,
  isTeacherPresent,
  shuffle,
  slotKey,
} from "./scheduler-rules";
import {
  lessonKey,
  type Assignment,
  type PlannedLesson,
  type Position,
  type SchedulerState,
} from "./scheduler-state";

const MAX_ROUNDS = 10;

/** An hour that is still missing. */
interface MissingHour {
  assignment: Assignment;
  key: string;
  lockedTeacherId?: number;
  /** Teachers who may take the hour if the lock allows it. */
  pool: Teacher[];
  /** An independent hour of a trainee, which nobody else may teach. */
  isFixed: boolean;
}

/** Finds a place for missing hours by moving other lessons or handing them over. */
export class Repair {
  private readonly state: SchedulerState;
  private readonly assignments: AssignmentList;

  constructor(state: SchedulerState, assignments: AssignmentList) {
    this.state = state;
    this.assignments = assignments;
  }

  run() {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let hasProgress = false;
      for (const assignment of shuffle(this.assignments.items)) {
        if (this.canRepair(assignment) && this.repairHour(assignment)) hasProgress = true;
      }
      if (!hasProgress) break;
    }
    for (const assignment of shuffle(this.assignments.items)) {
      if (this.canRepair(assignment)) this.repairWithTwoMoves(assignment);
    }
  }

  // A coupled lesson needs all classes at once. Placing it only for the leading class would
  // silently drop it for the others.
  private canRepair(assignment: Assignment): boolean {
    return assignment.remaining > 0 && !isCoupled(assignment.subject, assignment.cls.id);
  }

  private describe(assignment: Assignment): MissingHour {
    const key = lessonKey(assignment.cls.id, assignment.subject.id);
    const isFixed = assignment.fixedTeacherId !== undefined;
    return {
      assignment,
      key,
      isFixed,
      lockedTeacherId: assignment.fixedTeacherId ?? this.state.locks.get(key),
      pool: isFixed ? this.state.allTeachers : this.state.teachers,
    };
  }

  private place({ assignment, key, isFixed }: MissingHour, teacher: Teacher, position: Position) {
    const { cls, subject } = assignment;
    this.state.record({ cls, subject, ...position }, teacher);
    if (!isFixed) this.state.locks.set(key, teacher.id);
    assignment.remaining--;
  }

  private isAllowed({ lockedTeacherId, assignment }: MissingHour, teacher: Teacher): boolean {
    return (
      (lockedTeacherId === undefined || teacher.id === lockedTeacherId) &&
      canTeachSubject(teacher, assignment.subject.id)
    );
  }

  /** Slots of the day that are worth a try. */
  private getSlots({ cls, subject }: Assignment, day: Weekday): number[] {
    if (this.state.isDayFull(cls, day)) return [];
    const isAg = isAgAssignment(subject, cls.grade_level);
    if (isAg && !this.state.hasMinimumWithoutAgs(cls, day)) return [];
    const allowed = getSubjectAllowedSlots(subject, this.state.getMaxHours(cls));
    if (!isAg && !subject.must_be_boundary) return allowed;
    const edges = this.state.getEdgeSlots(cls, day);
    // An AG needs lessons it can follow
    const slots = edges.length > 0 || isAg ? edges : [1];
    return slots.filter((slot) => allowed.includes(slot));
  }

  // ── One change ──────────────────────────────────────────────────────────────
  private repairHour(assignment: Assignment): boolean {
    const { cls, subject } = assignment;
    const { slots, subjectDaySlots } = this.state.classStates.get(cls.id)!;
    const hour = this.describe(assignment);
    for (const day of shuffle(getSubjectAllowedDays(subject))) {
      const isRepeated =
        subject.no_repeat_per_day && !!subjectDaySlots.get(`${subject.id}-${day}`)?.size;
      if (isRepeated) continue;
      for (const slot of this.getSlots(assignment, day)) {
        const isPlaced = slots.has(slotKey(day, slot))
          ? this.replaceLesson(hour, { day, slot })
          : this.useFreeSlot(hour, { day, slot });
        if (isPlaced) return true;
      }
    }
    return false;
  }

  /** The class has another lesson at that time, which moves somewhere else. */
  private replaceLesson(hour: MissingHour, position: Position): boolean {
    const { assignment, pool, isFixed } = hour;
    const { cls, subject } = assignment;
    const { day, slot } = position;
    const index = this.state.entries.findIndex(
      (e) => e.class_id === cls.id && e.day === day && e.slot === slot,
    );
    const entry = this.state.entries[index];
    // Lessons of trainees are part of their training and stay where they are
    if (!this.isMovable(index) || this.isTaughtByTrainee(index)) return false;
    // The teacher of the other lesson is free as soon as that lesson has moved
    const canCome = (t: Teacher) =>
      canTeachSubject(t, subject.id) &&
      this.state.hasHoursLeft(t) &&
      isTeacherPresent(t, day, slot) &&
      (t.id === entry.teacher_id || !this.state.isBusy(t, day, slot));
    const teacher =
      shuffle(pool).find((t) => this.isAllowed(hour, t) && canCome(t)) ??
      (isFixed ? undefined : shuffle(this.state.teachers).find(canCome));
    if (!teacher || !this.relocate(index, [{ cls, subject, day, slot }])) return false;
    this.place(hour, teacher, position);
    return true;
  }

  private useFreeSlot(hour: MissingHour, position: Position): boolean {
    const { assignment, pool, isFixed } = hour;
    const { cls, subject } = assignment;
    const { day, slot } = position;
    let teachers = shuffle(pool).filter(
      (t) => this.isAllowed(hour, t) && isTeacherPresent(t, day, slot),
    );
    if (teachers.length === 0 && !isFixed) {
      teachers = shuffle(this.state.teachers).filter(
        (t) => canTeachSubject(t, subject.id) && isTeacherPresent(t, day, slot),
      );
    }
    const lesson: PlannedLesson = { cls, subject, day, slot };
    const fits = this.state.changeKeepsRules([], [lesson]);
    const teacher = teachers.find((t) => this.makeAvailable(t, lesson, fits, isFixed));
    if (!teacher) return false;
    this.place(hour, teacher, position);
    return true;
  }

  /** Frees the teacher for the lesson if necessary. False if that is not possible. */
  private makeAvailable(
    teacher: Teacher,
    lesson: PlannedLesson,
    fits: boolean,
    isFixed: boolean,
  ): boolean {
    const { day, slot } = lesson;
    const hasHoursLeft = this.state.hasHoursLeft(teacher);
    if (this.state.isBusy(teacher, day, slot)) {
      const index = this.findLessonOf(teacher, lesson);
      return hasHoursLeft && this.isMovable(index) && this.relocate(index, [lesson]);
    }
    // A trainee must not give own lessons away
    return fits && (hasHoursLeft || (!isFixed && this.handOverLesson(teacher)));
  }

  /** Another teacher takes over a lesson, so that `teacher` has an hour left. */
  private handOverLesson(teacher: Teacher): boolean {
    const { entries } = this.state;
    for (let index = 0; index < entries.length; index++) {
      const { teacher_id, subject_id, class_id, day, slot } = entries[index];
      if (teacher_id !== teacher.id || isCoupled(this.state.getSubject(subject_id)!, class_id))
        continue;
      const next = shuffle(this.state.teachers).find(
        (t) =>
          t.id !== teacher.id &&
          isSubjectAllowedForClass(t, subject_id, class_id) &&
          this.state.hasHoursLeft(t) &&
          this.state.isFree(t, day, slot),
      );
      if (!next) continue;
      this.state.replaceTeacher(index, next);
      return true;
    }
    return false;
  }

  // ── Moving lessons ──────────────────────────────────────────────────────────
  private findLessonOf(teacher: Teacher, { day, slot }: Position): number {
    return this.state.entries.findIndex(
      (e) => e.teacher_id === teacher.id && e.day === day && e.slot === slot,
    );
  }

  private isTaughtByTrainee(index: number): boolean {
    return this.state.trainees.some((t) => t.id === this.state.entries[index].teacher_id);
  }

  private isMovable(index: number): boolean {
    return index >= 0 && this.state.isMovable(this.state.entries[index]);
  }

  /** Moves a lesson so that the `incoming` ones fit in, but not to the position `avoid`. */
  private relocate(index: number, incoming: PlannedLesson[], avoid?: string): boolean {
    const entry = this.state.entries[index];
    const { cls, slots } = this.state.classStates.get(entry.class_id)!;
    const { teacher } = this.state.teacherStates.get(entry.teacher_id)!;
    const subject = this.state.getSubject(entry.subject_id)!;
    const canMoveTo = (day: Weekday, slot: number) =>
      slotKey(day, slot) !== avoid &&
      !slots.has(slotKey(day, slot)) &&
      !this.state.isDayFull(cls, day) &&
      this.state.isFree(teacher, day, slot) &&
      this.state.changeKeepsRules([entry], [{ cls, subject, day, slot }, ...incoming]);
    for (const day of shuffle(getSubjectAllowedDays(subject))) {
      const slot = getSubjectAllowedSlots(subject, this.state.getMaxHours(cls)).find((s) =>
        canMoveTo(day, s),
      );
      if (slot === undefined) continue;
      this.state.moveEntry(index, { day, slot });
      return true;
    }
    return false;
  }

  // ── Two changes ─────────────────────────────────────────────────────────────
  /** Last resort: moves up to two lessons to free a teacher for the missing hour. */
  private repairWithTwoMoves(assignment: Assignment) {
    const { cls, subject } = assignment;
    const hour = this.describe(assignment);
    const { slots } = this.state.classStates.get(cls.id)!;
    for (const day of shuffle(getSubjectAllowedDays(subject))) {
      for (const slot of shuffle(this.getSlots(assignment, day))) {
        if (slots.has(slotKey(day, slot))) continue;
        const lesson: PlannedLesson = { cls, subject, day, slot };
        const teacher = shuffle(hour.pool).find(
          (t) =>
            this.isAllowed(hour, t) &&
            this.state.hasHoursLeft(t) &&
            isTeacherPresent(t, day, slot) &&
            this.freeTeacher(t, lesson),
        );
        if (!teacher) continue;
        this.place(hour, teacher, { day, slot });
        return;
      }
    }
  }

  private freeTeacher(teacher: Teacher, lesson: PlannedLesson): boolean {
    if (!this.state.isBusy(teacher, lesson.day, lesson.slot))
      return this.state.changeKeepsRules([], [lesson]);
    const index = this.findLessonOf(teacher, lesson);
    const entry = this.state.entries[index];
    // Cheap check: the lesson has to fit in once the other one is gone
    if (!this.state.changeKeepsRules([entry], [lesson])) return false;
    if (teacher.is_trainee || !this.isMovable(index)) return false;
    const avoid = slotKey(lesson.day, lesson.slot);
    if (this.relocate(index, [], avoid)) return this.keepIfFitting(lesson, [[index, entry]]);
    return this.moveOutOfTheWay(teacher, index, lesson, avoid);
  }

  /** Moves a second lesson of the teacher, so that the one at `index` can take its place. */
  private moveOutOfTheWay(
    teacher: Teacher,
    index: number,
    lesson: PlannedLesson,
    avoid: string,
  ): boolean {
    const entry = this.state.entries[index];
    const { cls } = this.state.classStates.get(entry.class_id)!;
    const subject = this.state.getSubject(entry.subject_id)!;
    for (const day of shuffle(getSubjectAllowedDays(subject))) {
      for (const slot of getSubjectAllowedSlots(subject, this.state.getMaxHours(cls))) {
        if (slotKey(day, slot) === avoid || !this.state.isBusy(teacher, day, slot)) continue;
        const otherIndex = this.findLessonOf(teacher, { day, slot });
        const other = this.state.entries[otherIndex];
        if (!this.isMovable(otherIndex) || !this.relocate(otherIndex, [], avoid)) continue;
        if (!this.relocate(index, [], avoid)) this.state.moveEntry(otherIndex, other);
        else if (
          this.keepIfFitting(lesson, [
            [index, entry],
            [otherIndex, other],
          ])
        )
          return true;
      }
    }
    return false;
  }

  /** Takes the moves back if the lesson does not fit in after all. */
  private keepIfFitting(lesson: PlannedLesson, moves: [index: number, from: Position][]): boolean {
    if (this.state.changeKeepsRules([], [lesson])) return true;
    for (const [index, from] of moves) this.state.moveEntry(index, from);
    return false;
  }
}
