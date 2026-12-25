import type { SchoolClass, Subject, Teacher, TrainingSubjectConfig } from "@/types";
import {
  canTeachSubject,
  effectiveHours,
  getSubjectAllowedDays,
  isAgAssignment,
  isCoupled,
  shuffle,
  sortByRanks,
  teacherSubjectPriority,
} from "./scheduler-rules";
import { lessonKey, type Assignment, type SchedulerState } from "./scheduler-state";

/** Allowed for this class or for all classes, not only as a fallback. */
export const isSubjectAllowedForClass = (teacher: Teacher, subjectId: number, classId: number) =>
  teacherSubjectPriority(teacher, subjectId, classId) <= 2;

/** Allowed for this subject with an explicit restriction to this class. */
export const isDesignatedForClass = (teacher: Teacher, subjectId: number, classId: number) =>
  teacherSubjectPriority(teacher, subjectId, classId) === 1;

/** All hours that have to be placed, and which teacher and class take the lead. */
export class AssignmentList {
  readonly items: Assignment[];
  /** Teachers who take the hours a trainee leaves over, by `lessonKey`. */
  readonly substitutes = new Map<string, number>();
  private readonly state: SchedulerState;
  /** Coupled classes whose lessons are placed together with those of the leading class. */
  private readonly followers = new Set<string>();
  private readonly reservedFor = new Map<number, Assignment[]>();

  constructor(state: SchedulerState) {
    this.state = state;
    this.items = this.collectDemand();
    for (const trainee of state.trainees) {
      for (const config of trainee.training_subjects) this.splitOffTrainee(trainee, config);
    }
    this.items = this.sortByDifficulty(this.items);
    this.seedLocks();
    for (const subject of state.subjects) this.chooseLeader(subject);
    this.reserveCapacity();
  }

  isFollower({ cls, subject }: Assignment): boolean {
    return this.followers.has(lessonKey(cls.id, subject.id));
  }

  /** Assignments of a class and subject that still need hours. */
  getOpen(classId: number, subjectId: number): Assignment[] {
    return this.items.filter(
      (a) => a.cls.id === classId && a.subject.id === subjectId && a.remaining > 0,
    );
  }

  /** Classes that attend the lessons of the group together with `cls` and still need hours. */
  getFollowers(subject: Subject, cls: SchoolClass): SchoolClass[] {
    if (!isCoupled(subject, cls.id)) return [];
    return this.state
      .getCoupledClasses(subject)
      .filter((c) => c.id !== cls.id && this.getOpen(c.id, subject.id).length > 0);
  }

  /** Hours that were not placed. A lesson missing for a whole group only counts once. */
  getUnplaced(): Assignment[] {
    const open = this.items.filter((a) => a.remaining > 0);
    const leaders = open.filter((a) => !this.isFollower(a));
    const isCovered = ({ subject, remaining }: Assignment) =>
      leaders
        .filter((l) => l.subject.id === subject.id && isCoupled(subject, l.cls.id))
        .reduce((sum, l) => sum + l.remaining, 0) >= remaining;
    return open.filter((a) => !this.isFollower(a) || !isCovered(a));
  }

  /**
   * True if the teacher still has hours beyond the demand reserved for them. `key` is the
   * lesson being placed, so that its own demand does not count twice.
   */
  hasFreeCapacity(teacher: Teacher, key: string): boolean {
    const assigned = this.state.teacherStates.get(teacher.id)!.assignedHours;
    const reserved = (this.reservedFor.get(teacher.id) ?? [])
      .filter((a) => lessonKey(a.cls.id, a.subject.id) !== key)
      .reduce((sum, a) => sum + Math.max(0, a.remaining), 0);
    return effectiveHours(teacher) - assigned > reserved;
  }

  // The classes are shuffled so that each attempt explores a different leader for coupled
  // groups and a different order in which the grades compete for slots.
  private collectDemand(): Assignment[] {
    return shuffle(this.state.classes).flatMap((cls) =>
      this.state.subjects.flatMap((subject): Assignment[] => {
        const config = subject.grade_configs.find((g) => g.grade_level === cls.grade_level);
        if (!config || config.hours_per_week <= 0) return [];
        if (subject.excluded_class_ids.includes(cls.id)) return [];
        return [{ cls, subject, remaining: config.hours_per_week, gradeLevel: cls.grade_level }];
      }),
    );
  }

  // Takes the independent hours of a trainee out of the regular demand and adds them again
  // with a fixed teacher. `remaining` thereby limits both parts. A substitute teacher, if
  // there is one, is preferred for the hours that are left.
  private splitOffTrainee(trainee: Teacher, config: TrainingSubjectConfig) {
    const subject = this.state.getSubject(config.subject_id);
    if (!subject) return;
    let budget = config.independent_hours;
    for (const classId of this.getTrainingClassIds(subject, config)) {
      if (budget <= 0) break;
      const base = this.items.find((a) => a.cls.id === classId && a.subject.id === subject.id);
      const hours = Math.min(budget, base?.remaining ?? 0);
      if (!base || hours <= 0) continue;
      base.remaining -= hours;
      budget -= hours;
      this.items.push({ ...base, remaining: hours, fixedTeacherId: trainee.id });
      if (base.remaining > 0 && config.substitute_teacher_id) {
        this.substitutes.set(lessonKey(classId, subject.id), config.substitute_teacher_id);
      }
    }
    if (budget > 0) {
      this.state.warn(
        `LiV "${trainee.abbreviation}", Fach "${subject.name}": ${budget} EU-Stunde(n) übersteigen den Bedarf der gewählten Klasse(n).`,
        0,
      );
    }
  }

  // One teacher teaches a coupled subject to all classes at once and spends one hour on it.
  // The hours are therefore taken from a single class, which then leads the group. Classes
  // outside of the group have their own lessons.
  private getTrainingClassIds(subject: Subject, config: TrainingSubjectConfig): number[] {
    const chosen = [...config.independent_class_ids].sort((a, b) => a - b);
    const group = subject.coupled_class_ids
      .filter((id) => !subject.excluded_class_ids.includes(id))
      .sort((a, b) => a - b);
    const own = chosen.filter((id) => !isCoupled(subject, id));
    const leaders = chosen.filter((id) => group.includes(id));
    if (own.length > 0 && leaders.length === 0) return own;
    return [...[...leaders, ...group].slice(0, 1), ...own];
  }

  /** The most restricted lessons come first, before others take their only possible slots. */
  private sortByDifficulty(assignments: Assignment[]): Assignment[] {
    const first = (condition: boolean) => (condition ? 0 : 1);
    const last = (condition: boolean) => (condition ? 1 : 0);
    return sortByRanks(assignments, ({ cls, subject, gradeLevel, fixedTeacherId, remaining }) => {
      const { teachers } = this.state;
      const isAg = isAgAssignment(subject, gradeLevel);
      const hasFixedSlot = subject.allowed_slots.length > 0 && subject.allowed_days.length > 0;
      const isBoundary = !isAg && subject.must_be_boundary;
      const isDesignated =
        fixedTeacherId !== undefined ||
        teachers.some((t) => isDesignatedForClass(t, subject.id, cls.id));
      const isGroup = isCoupled(subject, cls.id);
      const slotCount = subject.allowed_slots.length || 99; // 99: no restriction
      return [
        // AGs with an exact day and slot: the school day fills in around them
        first(isAg && hasFixedSlot),
        // Other AGs need enough regular lessons on their day
        last(isAg),
        last(isBoundary && !isGroup),
        first(!isAg && hasFixedSlot),
        // Needs all classes of the group at one of a few slots
        first(isGroup && subject.allowed_slots.length > 0),
        // Before the partner subject gets placed class by class with different teachers
        first(isGroup && subject.parallel_partner_subject_ids.length > 0),
        first(isBoundary && isGroup),
        first(isDesignated),
        getSubjectAllowedDays(subject).length * slotCount,
        isGroup ? -subject.coupled_class_ids.length : 0,
        teachers.filter((t) => isSubjectAllowedForClass(t, subject.id, cls.id)).length,
        -remaining,
      ];
    });
  }

  // Without a lock from the start, the first lesson would go to any teacher who happens to be
  // free, and the designated one would lose the class for good.
  private seedLocks() {
    const { locks, teachers } = this.state;
    for (const [key, teacherId] of this.substitutes) locks.set(key, teacherId);
    for (const { cls, subject, fixedTeacherId } of this.items) {
      const key = lessonKey(cls.id, subject.id);
      if (fixedTeacherId !== undefined || locks.has(key)) continue;
      const designated = teachers.filter(
        (t) => isDesignatedForClass(t, subject.id, cls.id) && canTeachSubject(t, subject.id),
      );
      if (designated.length === 1) locks.set(key, designated[0].id);
    }
  }

  // All classes of a coupled group are placed together with the leading one. That is the
  // class with the hours of a trainee, so that both parts of its demand lead the group, or
  // else the one with the most hours.
  private chooseLeader(subject: Subject) {
    const group = this.items.filter(
      (a) => a.subject.id === subject.id && isCoupled(subject, a.cls.id),
    );
    if (group.length === 0) return;
    const [{ cls: leader }] = sortByRanks(group, (a) => [
      a.fixedTeacherId === undefined ? 1 : 0,
      -a.remaining,
    ]);
    for (const { cls } of group) {
      if (cls.id !== leader.id) this.followers.add(lessonKey(cls.id, subject.id));
    }
  }

  // Teachers keep enough hours for the classes they are designated for. Otherwise subjects
  // that anyone may teach would use them up first.
  private reserveCapacity() {
    for (const assignment of this.items) {
      const { cls, subject, fixedTeacherId } = assignment;
      const teacherId = this.state.locks.get(lessonKey(cls.id, subject.id));
      if (fixedTeacherId !== undefined || teacherId === undefined) continue;
      this.reservedFor.set(teacherId, [...(this.reservedFor.get(teacherId) ?? []), assignment]);
    }
  }
}
