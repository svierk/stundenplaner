import type { SchoolClass, Weekday } from "@/types";
import {
  countLessonsPerChild,
  getSplitGroups,
  isAgAssignment,
  isCoupled,
  isTeacherPresent,
  shuffle,
  slotKey,
} from "./scheduler-rules";
import {
  ALL_DAYS,
  type DraftEntry,
  type PlannedLesson,
  type Position,
  type SchedulerState,
} from "./scheduler-state";

/** All lessons a class has at the same time (e.g. Religion | Philosophie). They move together. */
export interface LessonUnit extends Position {
  classId: number;
  lessons: DraftEntry[];
}

interface UnitMove extends Position {
  unit: LessonUnit;
}

/** Counts the lessons of a day and evens out days that are below the minimum. */
export class DayBalance {
  private readonly state: SchedulerState;
  private readonly entriesByClass: Map<number, DraftEntry[]>;
  private readonly splitGroups: Map<number, Map<number, number[]>>;

  constructor(state: SchedulerState) {
    this.state = state;
    this.entriesByClass = new Map(
      state.classes.map((c) => [c.id, state.entries.filter((e) => e.class_id === c.id)]),
    );
    this.splitGroups = new Map(state.classes.map((c) => [c.id, getSplitGroups(c, state.subjects)]));
  }

  /**
   * Moves lessons from longer days onto days below the minimum. If a teacher is busy at the
   * new time, the other lesson swaps places or moves to a free slot. If the lesson leaves a
   * gap, the first or last lesson of its old day closes it.
   * Runs before second teachers are assigned. Only `entries` and `busySlots` are kept up to
   * date from here on, no longer the state of the classes.
   */
  run() {
    for (const cls of this.state.classes) {
      for (const day of ALL_DAYS) {
        while (this.countHours(this.getUnits(cls.id), day) < this.state.getMinHours(cls)) {
          if (!this.fillDay(cls, day)) break;
        }
      }
    }
  }

  getUnits(classId: number): LessonUnit[] {
    const units = new Map<string, LessonUnit>();
    for (const e of this.entriesByClass.get(classId)!) {
      const sk = slotKey(e.day, e.slot);
      if (!units.has(sk)) units.set(sk, { classId, day: e.day, slot: e.slot, lessons: [] });
      units.get(sk)!.lessons.push(e);
    }
    return [...units.values()];
  }

  /**
   * Lessons that count towards the minimum per day: AGs do not, and Religion or Philosophie
   * only as far as every child has one of them that day.
   */
  countHours(units: LessonUnit[], day: Weekday): number {
    if (units.length === 0) return 0;
    const regular = units
      .filter((u) => u.day === day)
      .map((u) => u.lessons.filter((e) => !this.isAg(e)).map((e) => e.subject_id));
    return countLessonsPerChild(regular, this.splitGroups.get(units[0].classId)!);
  }

  /** Whether some lesson of the day is only for a part of the children. */
  isSplitDay(units: LessonUnit[], day: Weekday): boolean {
    return units.some(
      (u) =>
        u.day === day && u.lessons.some((e) => this.splitGroups.get(u.classId)!.has(e.subject_id)),
    );
  }

  private isAg(entry: DraftEntry): boolean {
    const { cls } = this.state.classStates.get(entry.class_id)!;
    return isAgAssignment(this.state.getSubject(entry.subject_id)!, cls.grade_level);
  }

  private isAgUnit(unit: LessonUnit): boolean {
    return unit.lessons.every((e) => this.isAg(e));
  }

  private isMovable(unit: LessonUnit): boolean {
    return unit.lessons.every((e) => !isCoupled(this.state.getSubject(e.subject_id)!, e.class_id));
  }

  private isBusy(teacherId: number, day: Weekday, slot: number): boolean {
    return this.state.teacherStates.get(teacherId)!.busySlots.has(slotKey(day, slot));
  }

  private fillDay(cls: SchoolClass, day: Weekday): boolean {
    const units = this.getUnits(cls.id);
    const taken = new Set(units.filter((u) => u.day === day).map((u) => u.slot));
    const freeSlots = Array.from({ length: this.state.getMaxHours(cls) }, (_, i) => i + 1).filter(
      (slot) => !taken.has(slot),
    );
    const hours = this.countHours(units, day);
    const donors = units.filter(
      (u) =>
        u.day !== day &&
        this.isMovable(u) &&
        this.countHours([...units, { ...u, day }], day) > hours &&
        this.countHours(units, u.day) > this.state.getMinHours(cls),
    );
    return shuffle(donors).some((donor) => {
      const closers = this.getClosers(units, donor);
      return freeSlots.some((slot) => this.moveDonor({ unit: donor, day, slot }, closers));
    });
  }

  /** Alternatives to close the gap that the lesson leaves; none is needed at the edge. */
  private getClosers(units: LessonUnit[], donor: LessonUnit): UnitMove[][] {
    const { day, slot } = donor;
    const sameDay = units.filter((u) => u.day === day);
    const slots = sameDay.map((u) => u.slot);
    const edges = new Set([Math.min(...slots), Math.max(...slots)]);
    const closers = sameDay
      .filter((u) => u !== donor && edges.has(u.slot) && this.isMovable(u))
      .map((unit): UnitMove[] => [{ unit, day, slot }]);
    return edges.has(slot) ? [[], ...closers] : closers;
  }

  private moveDonor(move: UnitMove, closers: UnitMove[][]): boolean {
    const { unit, day, slot } = move;
    const busy = unit.lessons.filter((e) => this.isBusy(e.teacher_id, day, slot));
    if (busy.length > 1) return false;
    const alternatives = busy.length === 1 ? this.getBlockerMoves(busy[0].teacher_id, move) : [[]];
    return closers.some((closer) =>
      alternatives.some((moves) => this.apply([move, ...closer, ...moves])),
    );
  }

  /** Moves that free the teacher without making another day too short. */
  private getBlockerMoves(teacherId: number, { day, slot }: Position): UnitMove[][] {
    const blocking = this.state.entries.find(
      (e) => e.teacher_id === teacherId && e.day === day && e.slot === slot,
    )!;
    const { cls } = this.state.classStates.get(blocking.class_id)!;
    const units = this.getUnits(cls.id);
    const blocker = units.find((u) => u.lessons.includes(blocking))!;
    if (!this.isMovable(blocker)) return [];
    const isAg = this.isAgUnit(blocker);
    const swaps = units
      .filter((u) => u !== blocker && this.isMovable(u) && this.isAgUnit(u) === isAg)
      .map((u) => [
        { unit: blocker, day: u.day, slot: u.slot },
        { unit: u, day, slot },
      ]);
    if (!isAg && this.countHours(units, day) <= this.state.getMinHours(cls)) return shuffle(swaps);
    const taken = new Set(units.map((u) => slotKey(u.day, u.slot)));
    const relocations = ALL_DAYS.flatMap((d) =>
      Array.from({ length: this.state.getMaxHours(cls) }, (_, i) => i + 1)
        .filter((s) => !taken.has(slotKey(d, s)))
        .map((s): UnitMove[] => [{ unit: blocker, day: d, slot: s }]),
    );
    return shuffle([...relocations, ...swaps]);
  }

  /** Applies all moves at once if the teachers are free and no rule gets broken. */
  private apply(moves: UnitMove[]): boolean {
    const toKeys = (unit: LessonUnit, { day, slot }: Position) =>
      unit.lessons.map((e) => `${e.teacher_id}|${slotKey(day, slot)}`);
    const freed = new Set(moves.flatMap((m) => toKeys(m.unit, m.unit)));
    const claimed = moves.flatMap((m) => toKeys(m.unit, m));
    if (new Set(claimed).size !== claimed.length) return false;
    const canTeach = (e: DraftEntry, { day, slot }: Position) =>
      isTeacherPresent(this.state.teacherStates.get(e.teacher_id)!.teacher, day, slot) &&
      (!this.isBusy(e.teacher_id, day, slot) || freed.has(`${e.teacher_id}|${slotKey(day, slot)}`));
    if (!moves.every((m) => m.unit.lessons.every((e) => canTeach(e, m)))) return false;
    const removed = moves.flatMap((m) => m.unit.lessons);
    const added = moves.flatMap(({ unit, day, slot }) =>
      unit.lessons.map((e): PlannedLesson => ({
        cls: this.state.classStates.get(e.class_id)!.cls,
        subject: this.state.getSubject(e.subject_id)!,
        day,
        slot,
      })),
    );
    if (!this.state.changeKeepsRules(removed, added)) return false;
    for (const e of removed)
      this.state.teacherStates.get(e.teacher_id)!.busySlots.delete(slotKey(e.day, e.slot));
    for (const { unit, day, slot } of moves) {
      for (const e of unit.lessons) {
        Object.assign(e, { day, slot });
        this.state.teacherStates.get(e.teacher_id)!.busySlots.add(slotKey(day, slot));
      }
    }
    return true;
  }
}
