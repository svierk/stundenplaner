import type { SchoolClass, Subject, Teacher, Weekday } from "@/types";
import { isDesignatedForClass, type AssignmentList } from "./scheduler-assignments";
import {
  arePartners,
  canTeachSubject,
  compareRanks,
  effectiveHours,
  getSubjectAllowedDays,
  getSubjectAllowedSlots,
  isAgAssignment,
  hasGroup,
  isCoupled,
  isTeacherAvailableOnDay,
  shuffle,
  slotKey,
  sortByRanks,
  teacherSubjectPriority,
} from "./scheduler-rules";
import {
  lessonKey,
  slotsOfDay,
  wouldViolateDoublePeriodRule,
  type Assignment,
  type ClassState,
  type Position,
  type SchedulerState,
  type TeacherState,
} from "./scheduler-state";
import { countTeacherFreePeriods, getGapScore } from "./scheduler-gaps";

/** Rounds an assignment waits for its busy designated teacher before others may take over. */
const MAX_DEFERRALS = 1;
/** Differences in workload below this value do not count. */
const LOAD_TOLERANCE = 0.05;

/** What the steps for placing one hour of an assignment have in common. */
interface Context {
  assignment: Assignment;
  cls: SchoolClass;
  subject: Subject;
  key: string;
  classState: ClassState;
  allowedDays: Weekday[];
  allowedSlots: number[];
  lockedTeacherId?: number;
  /** Teacher whose timetable should stay compact. */
  likelyTeacher: TeacherState | null;
}

/** Teachers of the partner subjects at one position. */
interface Partners {
  /** Coupled partner subjects: one teacher for the whole group, by subject. */
  coupled: Map<number, Teacher>;
  /** Other partner subjects: by class and subject. */
  byClass: Map<number, Map<number, Teacher>>;
}

/**
 * Places the lessons one by one in random order. Every round places at most one hour per
 * assignment, so that no assignment takes all slots before the others had their turn.
 */
export class LessonPlacement {
  private readonly state: SchedulerState;
  private readonly assignments: AssignmentList;
  /** Position of the class among all classes, decides on which days it starts later. */
  private readonly classRank: Map<number, number>;
  private readonly reservedDays: Map<number, Set<Weekday>>;

  constructor(state: SchedulerState, assignments: AssignmentList) {
    this.state = state;
    this.assignments = assignments;
    const ordered = [...state.classes].sort(
      (a, b) => a.grade_level - b.grade_level || a.name.localeCompare(b.name),
    );
    this.classRank = new Map(ordered.map((c, i) => [c.id, i]));
    this.reservedDays = this.getReservedDays();
  }

  run() {
    let hasProgress = true;
    while (hasProgress) {
      hasProgress = false;
      for (const assignment of this.assignments.items) {
        if (this.placeHour(assignment)) hasProgress = true;
      }
    }
  }

  // Teachers who work on one or two days only: their boundary subjects come last, so
  // the last slot of these days has to stay open for them.
  private getReservedDays(): Map<number, Set<Weekday>> {
    const reserved = new Map<number, Set<Weekday>>();
    const rareTeachers = this.state.teachers.filter((t) => t.free_days.length >= 3);
    for (const assignment of this.assignments.items) {
      if (!this.isLateBoundary(assignment)) continue;
      const { cls, subject } = assignment;
      const days = rareTeachers
        .filter((t) => canTeachSubject(t, subject.id))
        .flatMap((t) =>
          getSubjectAllowedDays(subject).filter((d) => isTeacherAvailableOnDay(t, d)),
        );
      reserved.set(cls.id, new Set([...(reserved.get(cls.id) ?? []), ...days]));
    }
    return reserved;
  }

  /** Boundary subjects that wait until the regular lessons of the class are placed. */
  private isLateBoundary({ cls, subject, gradeLevel }: Assignment): boolean {
    return (
      subject.must_be_boundary &&
      !isCoupled(subject, cls.id) &&
      !isAgAssignment(subject, gradeLevel)
    );
  }

  private hasOpenRegularLessons(cls: SchoolClass): boolean {
    return this.assignments.items.some(
      (a) =>
        a.cls.id === cls.id &&
        a.remaining > 0 &&
        !isAgAssignment(a.subject, a.gradeLevel) &&
        !a.subject.must_be_boundary &&
        !this.assignments.isFollower(a),
    );
  }

  private placeHour(assignment: Assignment): boolean {
    const { cls, subject, fixedTeacherId } = assignment;
    if (assignment.remaining <= 0 || this.assignments.isFollower(assignment)) return false;
    // A boundary lesson would end up inside the day if regular lessons were added later
    if (this.isLateBoundary(assignment) && this.hasOpenRegularLessons(cls)) return false;

    const key = lessonKey(cls.id, subject.id);
    const lockedTeacherId = fixedTeacherId ?? this.state.locks.get(key);
    const context: Context = {
      assignment,
      cls,
      subject,
      key,
      classState: this.state.classStates.get(cls.id)!,
      allowedDays: getSubjectAllowedDays(subject),
      allowedSlots: getSubjectAllowedSlots(subject, this.state.getMaxHours(cls)),
      lockedTeacherId,
      likelyTeacher: this.getLikelyTeacher(cls, subject, lockedTeacherId),
    };
    const positions = this.getPositions(context);
    const teachers = this.getTeachers(context, positions);
    if (positions.some((position) => this.tryPosition(context, teachers, position))) return true;
    if (lockedTeacherId !== undefined && fixedTeacherId === undefined) {
      assignment.deferrals = (assignment.deferrals ?? 0) + 1;
    }
    return false;
  }

  private getLikelyTeacher(
    cls: SchoolClass,
    subject: Subject,
    lockedTeacherId?: number,
  ): TeacherState | null {
    const { teachers, teacherStates } = this.state;
    if (lockedTeacherId !== undefined) return teacherStates.get(lockedTeacherId) ?? null;
    const [best] = sortByRanks(
      teachers.filter((t) => canTeachSubject(t, subject.id) && this.state.hasHoursLeft(t)),
      (t) => [teacherSubjectPriority(t, subject.id, cls.id)],
    ) as (Teacher | undefined)[];
    return best ? teacherStates.get(best.id)! : null;
  }

  // ── Positions ───────────────────────────────────────────────────────────────
  /** Possible positions for the next hour, the best ones first. */
  private getPositions(context: Context): Position[] {
    const { subject, cls } = context;
    if (isAgAssignment(subject, cls.grade_level)) {
      return subject.allowed_slots.length > 0 && subject.allowed_days.length > 0
        ? this.getFixedPositions(context)
        : this.getAgPositions(context);
    }
    if (subject.must_be_boundary) return this.getBoundaryPositions(context);
    return cls.allow_free_periods
      ? this.getScatteredPositions(context)
      : this.getCompactPositions(context);
  }

  private isOpen({ subject, allowedSlots, classState }: Context, { day, slot }: Position) {
    const sk = slotKey(day, slot);
    return (
      allowedSlots.includes(slot) &&
      !classState.slots.has(sk) &&
      !this.state.isParallelRestricted(subject, sk)
    );
  }

  /** Open, and neither a third lesson in a row nor a double period that is not allowed. */
  private isOpenForRegular(context: Context, position: Position): boolean {
    const { subject } = context;
    const own = this.getOwnSlots(context, position.day);
    return (
      this.isOpen(context, position) &&
      !wouldViolateDoublePeriodRule(own, position.slot, subject.no_double_periods)
    );
  }

  private getOwnSlots({ classState, subject }: Context, day: Weekday): Set<number> {
    return classState.subjectDaySlots.get(`${subject.id}-${day}`) ?? new Set();
  }

  /** AGs with an exact day and slot. The school day fills in around them. */
  private getFixedPositions(context: Context): Position[] {
    return shuffle(context.allowedDays)
      .filter((day) => !this.state.isDayFull(context.cls, day))
      .flatMap((day) => context.allowedSlots.map((slot) => ({ day, slot })))
      .filter((position) => this.isOpen(context, position));
  }

  /**
   * Other AGs take place before the first or after the last lesson, on days that reach the
   * minimum of lessons without them, for all classes that take part.
   */
  private getAgPositions(context: Context): Position[] {
    const classes = [context.cls, ...this.assignments.getFollowers(context.subject, context.cls)];
    return shuffle(context.allowedDays)
      .filter(
        (day) =>
          classes.every((c) => this.state.hasMinimumWithoutAgs(c, day)) &&
          !this.state.isDayFull(context.cls, day),
      )
      .flatMap((day) => this.state.getEdgeSlots(context.cls, day).map((slot) => ({ day, slot })))
      .filter((position) => this.isOpen(context, position));
  }

  /** Boundary lessons count as regular ones, so they may also be the first of a day. */
  private getBoundaryPositions(context: Context): Position[] {
    return shuffle(context.allowedDays)
      .filter((day) => !this.state.isDayFull(context.cls, day))
      .flatMap((day) => {
        const edges = this.state.getEdgeSlots(context.cls, day);
        return (edges.length > 0 ? edges : [1]).map((slot) => ({ day, slot }));
      })
      .filter((position) => this.isOpen(context, position));
  }

  /** Days with less lessons than the minimum come first, then empty ones, then the others. */
  private getDayRank({ cls, classState }: Context, day: Weekday): number {
    const hours = classState.nonAgSlotsPerDay.get(day) ?? 0;
    if (hours === 0) return 1;
    return hours < this.state.getMinHours(cls) ? 0 : 2;
  }

  // Classes take turns with starting at the second slot, so that they do not all need their
  // teachers at the same time. Only if the minimum per day is still possible that way.
  private getStartSlot(cls: SchoolClass, day: Weekday): number {
    const canStartLate = this.state.getMaxHours(cls) > this.state.getMinHours(cls);
    return canStartLate && (this.classRank.get(cls.id)! + day) % 2 === 0 ? 2 : 1;
  }

  /** The limit per day, minus a slot that is reserved for a boundary subject. */
  private hasRoom(cls: SchoolClass, day: Weekday): boolean {
    const isReserved =
      !!this.reservedDays.get(cls.id)?.has(day) &&
      this.assignments.items.some(
        (a) => a.cls.id === cls.id && a.remaining > 0 && this.isLateBoundary(a),
      );
    const used = this.state.classStates.get(cls.id)!.slotsPerDay.get(day) ?? 0;
    return used < this.state.getMaxHours(cls) - (isReserved ? 1 : 0);
  }

  private canUseDay(context: Context, day: Weekday): boolean {
    const isRepeated = context.subject.no_repeat_per_day && this.getOwnSlots(context, day).size > 0;
    return this.hasRoom(context.cls, day) && !isRepeated;
  }

  /** Regular lessons without free periods: right after or before the lessons of the day. */
  private getCompactPositions(context: Context): Position[] {
    const { cls, classState, likelyTeacher } = context;
    return sortByRanks(shuffle(context.allowedDays), (day) => {
      const nextSlot = (classState.slotsPerDay.get(day) ?? 0) + this.getStartSlot(cls, day);
      return [
        this.getDayRank(context, day),
        getGapScore(likelyTeacher, day, nextSlot),
        classState.nonAgSlotsPerDay.get(day) ?? 0,
      ];
    })
      .filter((day) => this.canUseDay(context, day))
      .flatMap((day) => this.getAdjacentSlots(context, day).map((slot) => ({ day, slot })))
      .filter((position) => this.isOpenForRegular(context, position));
  }

  private getAdjacentSlots(context: Context, day: Weekday): number[] {
    const { cls, subject, allowedSlots, classState } = context;
    // An AG with a fixed slot must not count: it may be far away from the other lessons
    const placed = slotsOfDay(classState.nonAgSlots, day);
    if (placed.length > 0) {
      const first = Math.min(...placed);
      const next = first + (classState.nonAgSlotsPerDay.get(day) ?? 0);
      return subject.allowed_slots.length > 0 ? [next, first - 1] : [next];
    }
    const start = this.getStartSlot(cls, day);
    return [allowedSlots.includes(start) ? start : (allowedSlots[0] ?? start)];
  }

  /** Regular lessons of classes that may have free periods: any slot of the day. */
  private getScatteredPositions(context: Context): Position[] {
    const { cls, classState, likelyTeacher } = context;
    const days = sortByRanks(shuffle(context.allowedDays), (day) => [
      this.getDayRank(context, day),
      classState.nonAgSlotsPerDay.get(day) ?? 0,
    ]);
    const positions = days
      .filter((day) => this.canUseDay(context, day))
      .flatMap((day) => {
        const isEmpty = !classState.slotsPerDay.get(day);
        const start = this.getStartSlot(cls, day);
        const open = shuffle(context.allowedSlots)
          .map((slot) => ({ day, slot }))
          .filter((position) => this.isOpenForRegular(context, position));
        return sortByRanks(open, ({ slot }) => [
          getGapScore(likelyTeacher, day, slot),
          isEmpty ? Math.abs(slot - start) : 0,
        ]);
      });
    return sortByRanks(positions, ({ day, slot }) => [
      this.getDayRank(context, day),
      getGapScore(likelyTeacher, day, slot),
    ]);
  }

  // ── Teachers ────────────────────────────────────────────────────────────────
  /** Teachers for the next hour, the best ones first. */
  private getTeachers(context: Context, positions: Position[]): Teacher[] {
    const { assignment, key, subject, lockedTeacherId } = context;
    const isFixed = assignment.fixedTeacherId !== undefined;
    const canTakeOver = (t: Teacher) =>
      canTeachSubject(t, subject.id) && this.assignments.hasFreeCapacity(t, key);
    const own = shuffle(isFixed ? this.state.allTeachers : this.state.teachers).filter((t) =>
      lockedTeacherId === undefined
        ? canTakeOver(t)
        : t.id === lockedTeacherId && this.state.hasHoursLeft(t),
    );
    // Independent hours of a trainee must not fall to another teacher
    if (lockedTeacherId === undefined || isFixed || !this.mayReplaceTeacher(context, positions)) {
      return this.sortTeachers(context, own);
    }
    return this.sortTeachers(context, shuffle(this.state.teachers).filter(canTakeOver));
  }

  // Others may take over if the teacher has no hours left. If the teacher is only busy at
  // all positions, a designated one gets another chance in a later round.
  private mayReplaceTeacher(context: Context, positions: Position[]): boolean {
    const { assignment, subject, cls, lockedTeacherId } = context;
    const teacher = this.state.teachers.find((t) => t.id === lockedTeacherId);
    if (!teacher || !this.state.hasHoursLeft(teacher)) return true;
    if (positions.some(({ day, slot }) => this.state.isFree(teacher, day, slot))) return false;
    return (
      !isDesignatedForClass(teacher, subject.id, cls.id) ||
      (assignment.deferrals ?? 0) >= MAX_DEFERRALS
    );
  }

  /**
   * Suitable teachers first, then those with few free periods, then those with a low
   * workload. Main subjects count three times to spread them evenly across the team.
   */
  private sortTeachers(context: Context, teachers: Teacher[]): Teacher[] {
    const { subject, cls, lockedTeacherId } = context;
    const rated = teachers.map((teacher) => {
      const state = this.state.teacherStates.get(teacher.id)!;
      const hours = effectiveHours(teacher);
      return {
        teacher,
        ranks: [
          teacher.id === lockedTeacherId ? 0 : 1,
          teacherSubjectPriority(teacher, subject.id, cls.id),
          countTeacherFreePeriods(state),
        ],
        load: (state.mainHours * 3 + state.minorHours + state.agHours) / (hours || 1),
        hoursLeft: hours - state.assignedHours,
      };
    });
    rated.sort((a, b) => {
      const load = a.load - b.load;
      const byLoad = Math.abs(load) > LOAD_TOLERANCE ? load : b.hoursLeft - a.hoursLeft;
      return compareRanks(a.ranks, b.ranks) || byLoad;
    });
    return rated.map(({ teacher }) => teacher);
  }

  // ── Placing ─────────────────────────────────────────────────────────────────
  private tryPosition(context: Context, teachers: Teacher[], position: Position): boolean {
    const { assignment, cls, subject, key } = context;
    const { day, slot } = position;
    const followers = this.assignments.getFollowers(subject, cls);
    const canJoin = (c: SchoolClass) =>
      this.state.isPossibleAt(subject, c, position) && this.canShareSlot(subject, c, position);
    if (!followers.every(canJoin)) return false;
    const teacher = teachers.find((t) => this.state.isFree(t, day, slot));
    if (!teacher) return false;
    const partners = this.findPartners(context, followers, teacher, position);
    if (!partners) return false;

    // The lock belongs to the regular hours, not to those of a trainee
    if (assignment.fixedTeacherId === undefined) this.state.locks.set(key, teacher.id);
    this.state.record({ cls, subject, day, slot }, teacher);
    for (const follower of followers) {
      this.state.record({ cls: follower, subject, day, slot }, teacher, false);
      const other = this.assignments.items.find(
        (a) => a.cls.id === follower.id && a.subject.id === subject.id,
      );
      if (other) other.remaining--;
    }
    this.placePartners(context, followers, partners, position);
    assignment.remaining--;
    this.tryDoublePeriod(context, teacher, position);
    return true;
  }

  /** The slot is free or only has partner subjects, e.g. Deutsch | LMS but not Mathe | LMS. */
  private canShareSlot(subject: Subject, cls: SchoolClass, { day, slot }: Position): boolean {
    return this.state.entries
      .filter((e) => e.class_id === cls.id && e.day === day && e.slot === slot)
      .every((e) => arePartners(this.state.getSubject(e.subject_id)!, subject));
  }

  /**
   * Two hours in a row are good for teachers with several classes: they are free for the
   * other class for the rest of the day. Only for subjects that stand on their own.
   */
  private tryDoublePeriod(context: Context, teacher: Teacher, { day, slot }: Position) {
    const { assignment, cls, subject, key, lockedTeacherId } = context;
    const next: Position = { day, slot: slot + 1 };
    const isSuitable =
      !isAgAssignment(subject, cls.grade_level) &&
      !subject.must_be_boundary &&
      !subject.no_double_periods &&
      !subject.no_repeat_per_day &&
      !isCoupled(subject, cls.id) &&
      subject.parallel_partner_subject_ids.every((id) => {
        const partner = this.state.getSubject(id);
        return !!partner && isCoupled(partner, cls.id);
      });
    if (assignment.remaining <= 0 || !isSuitable) return;
    if (!this.hasRoom(cls, day) || !this.isOpenForRegular(context, next)) return;
    if (!this.state.isFree(teacher, day, next.slot)) return;
    const hasCapacity =
      lockedTeacherId === teacher.id
        ? this.state.hasHoursLeft(teacher)
        : this.assignments.hasFreeCapacity(teacher, key);
    if (!hasCapacity) return;
    this.state.record({ cls, subject, ...next }, teacher);
    assignment.remaining--;
  }

  // ── Partner subjects ────────────────────────────────────────────────────────
  /**
   * Teachers for all partner subjects at the position. Coupled subjects have few positions
   * and are placed even without their partners. For others the result is null if a partner
   * subject has no teacher.
   */
  private findPartners(
    { subject, cls }: Context,
    followers: SchoolClass[],
    teacher: Teacher,
    position: Position,
  ): Partners | null {
    const used = new Set([teacher.id]);
    const partners: Partners = { coupled: new Map(), byClass: new Map() };
    const subjects = subject.parallel_partner_subject_ids.flatMap(
      (id) => this.state.getSubject(id) ?? [],
    );
    if (isCoupled(subject, cls.id)) {
      for (const partner of subjects.filter(hasGroup)) {
        const found = this.findGroupTeacher(partner, cls, used, position);
        if (!found) continue;
        used.add(found.id);
        partners.coupled.set(partner.id, found);
      }
    }
    const getSingle = (c: SchoolClass) => subjects.filter((s) => !isCoupled(s, c.id));
    const own = this.findClassTeachers(getSingle(cls), cls, used, position);
    if (own) partners.byClass.set(cls.id, own);
    else if (!isCoupled(subject, cls.id)) return null;
    for (const follower of followers) {
      // The subject that is already there takes the place of the partner subject
      const { slots } = this.state.classStates.get(follower.id)!;
      if (slots.has(slotKey(position.day, position.slot))) continue;
      const found = this.findClassTeachers(getSingle(follower), follower, used, position);
      if (found) partners.byClass.set(follower.id, found);
    }
    return partners;
  }

  /** One teacher who teaches a coupled partner subject to all of its classes. */
  private findGroupTeacher(
    partner: Subject,
    cls: SchoolClass,
    used: Set<number>,
    position: Position,
  ): Teacher | undefined {
    const sk = slotKey(position.day, position.slot);
    if (this.state.isParallelRestricted(partner, sk)) return undefined;
    const open = this.state
      .getCoupledClasses(partner)
      .flatMap((c) => this.assignments.getOpen(c.id, partner.id));
    const isPossible = open.every(
      (a) =>
        this.state.isPossibleAt(partner, a.cls, position) &&
        !this.state.classStates.get(a.cls.id)!.slots.has(sk),
    );
    return isPossible ? this.findPartnerTeacher(open, partner, cls, used, position) : undefined;
  }

  /** Teachers for the partner subjects in one class. Null if one of them has none. */
  private findClassTeachers(
    partners: Subject[],
    cls: SchoolClass,
    used: Set<number>,
    position: Position,
  ): Map<number, Teacher> | null {
    const found = new Map<number, Teacher>();
    const taken = new Set(used);
    for (const partner of partners) {
      const open = this.assignments.getOpen(cls.id, partner.id);
      if (open.length === 0) continue; // already placed
      const isPossible =
        this.state.isPossibleAt(partner, cls, position) &&
        !this.state.isParallelRestricted(partner, slotKey(position.day, position.slot));
      if (!isPossible) return null;
      const teacher = this.findPartnerTeacher(open, partner, cls, taken, position);
      if (!teacher) return null;
      found.set(partner.id, teacher);
      taken.add(teacher.id);
    }
    for (const id of taken) used.add(id);
    return found;
  }

  private findPartnerTeacher(
    open: Assignment[],
    partner: Subject,
    cls: SchoolClass,
    used: Set<number>,
    { day, slot }: Position,
  ): Teacher | undefined {
    const canCome = (t: Teacher) => !used.has(t.id) && this.state.isFree(t, day, slot);
    // Hours that belong to a trainee come first, nobody else may teach them
    const fixedId = open.find((a) => a.fixedTeacherId !== undefined)?.fixedTeacherId;
    const trainee = this.state.trainees.find((t) => t.id === fixedId);
    if (trainee && canCome(trainee) && this.state.hasHoursLeft(trainee)) return trainee;
    if (open.every((a) => a.fixedTeacherId !== undefined)) return undefined;
    const key = lessonKey(cls.id, partner.id);
    const locked = this.state.locks.get(key);
    return sortByRanks(shuffle(this.state.teachers), (t) => [
      teacherSubjectPriority(t, partner.id, cls.id),
    ]).find(
      (t) =>
        canCome(t) &&
        (locked === undefined || t.id === locked) &&
        canTeachSubject(t, partner.id) &&
        this.assignments.hasFreeCapacity(t, key),
    );
  }

  private placePartners(
    { subject, cls }: Context,
    followers: SchoolClass[],
    partners: Partners,
    position: Position,
  ) {
    for (const [id, teacher] of partners.coupled) {
      const partner = this.state.getSubject(id)!;
      let isFirst = true;
      for (const c of this.state.getCoupledClasses(partner)) {
        if (this.placePartner(c, partner, teacher, position, isFirst)) isFirst = false;
      }
    }
    for (const id of subject.parallel_partner_subject_ids) {
      for (const c of [cls, ...followers]) {
        const teacher = partners.byClass.get(c.id)?.get(id);
        if (teacher) this.placePartner(c, this.state.getSubject(id)!, teacher, position, true);
      }
    }
  }

  private placePartner(
    cls: SchoolClass,
    partner: Subject,
    teacher: Teacher,
    { day, slot }: Position,
    countsTeacherHour: boolean,
  ): boolean {
    // A trainee may only use the own hours, everybody else only the remaining ones
    const assignment = this.assignments
      .getOpen(cls.id, partner.id)
      .find((a) => a.fixedTeacherId === (teacher.is_trainee ? teacher.id : undefined));
    if (!assignment) return false;
    const key = lessonKey(cls.id, partner.id);
    if (!teacher.is_trainee && !this.state.locks.has(key)) this.state.locks.set(key, teacher.id);
    this.state.record({ cls, subject: partner, day, slot }, teacher, countsTeacherHour);
    assignment.remaining--;
    return true;
  }
}
