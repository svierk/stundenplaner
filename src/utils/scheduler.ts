import type {
  Teacher,
  SchoolClass,
  Subject,
  TimetableEntry,
  Weekday,
  SchedulerResult,
  GradeLevel,
  GradeLevelConfig,
  DoubleStaffKind,
} from "@/types";
import {
  canTeachSubject,
  countLessonsPerChild,
  effectiveHours,
  getSplitGroups,
  getSubjectAllowedDays,
  getSubjectAllowedSlots,
  isAgAssignment,
  isTeacherAvailableAtSlot,
  isTeacherAvailableOnDay,
  needsBoundary,
  shuffle,
  slotKey,
  teacherSubjectPriority,
} from "./scheduler-rules";
import { searchTimetable } from "./timetable-search";

// Second teacher the local search has planned for a lesson
interface PlannedCompanion {
  entry: Omit<TimetableEntry, "id" | "timetable_id">;
  teacherId: number;
  kind: DoubleStaffKind;
}

interface SlotKey {
  day: Weekday;
  slot: number;
}

interface TeacherState {
  teacher: Teacher;
  assignedHours: number;
  mainHours: number; // primary Hauptfach teaching hours
  minorHours: number; // primary Nebenfach teaching hours
  agHours: number; // primary AG teaching hours
  doubleHours: number; // secondary double-staffing hours (counted toward capacity but no extra prep)
  busySlots: Set<string>;
}

interface ClassState {
  cls: SchoolClass;
  hoursAssigned: Map<number, number>;
  slotsPerDay: Map<Weekday, number>; // total slots per day (non-AG + AG) — used for max constraint
  nonAgSlotsPerDay: Map<Weekday, number>; // non-AG slots per day — used for min constraint
  slots: Set<string>;
  nonAgSlots: Set<string>; // slot keys of non-AG lessons — for gap-free anchor calculation
  subjectDaySlots: Map<string, Set<number>>;
}

// Returns true if the teacher is explicitly allowed for this subject in this class.
// An allowed subject with no class restriction counts for any class.
function isSubjectAllowedForClass(teacher: Teacher, subjectId: number, classId: number): boolean {
  if (teacher.forbidden_subject_ids.includes(subjectId)) return false;
  const entry = teacher.allowed_subjects.find((a) => a.subject_id === subjectId);
  if (!entry) return false;
  return entry.class_ids.length === 0 || entry.class_ids.includes(classId);
}

// Returns true if this teacher is specifically designated for this subject in this class
// (allowed subject with an explicit, non-empty class restriction that includes classId).
function isDesignatedForClass(teacher: Teacher, subjectId: number, classId: number): boolean {
  if (teacher.forbidden_subject_ids.includes(subjectId)) return false;
  const entry = teacher.allowed_subjects.find((a) => a.subject_id === subjectId);
  return !!entry && entry.class_ids.length > 0 && entry.class_ids.includes(classId);
}

function wouldViolateDoublePeriodRule(
  existingSlots: Set<number>,
  slot: number,
  noDoublePeriods: boolean,
): boolean {
  const hasLeft = existingSlots.has(slot - 1);
  const hasRight = existingSlots.has(slot + 1);

  if (noDoublePeriods && (hasLeft || hasRight)) return true;

  // Max 2 consecutive: adding this slot must not create a run of 3
  const runLeft = hasLeft ? (existingSlots.has(slot - 2) ? 2 : 1) : 0;
  const runRight = hasRight ? (existingSlots.has(slot + 2) ? 2 : 1) : 0;
  return runLeft + 1 + runRight > 2;
}

/**
 * Counts "free" (teaching-free) periods for a teacher across their working days.
 * A free period is a slot between their first and last slot of the day where they have no assignment.
 */
function countTeacherFreePeriods(teacherState: TeacherState): number {
  const byDay = new Map<Weekday, number[]>();
  for (const key of teacherState.busySlots) {
    const [d, s] = key.split("-").map(Number);
    const day = d as Weekday;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day)!.push(s);
  }
  let freePeriods = 0;
  for (const [, slots] of byDay) {
    const sorted = [...slots].sort((a, b) => a - b);
    if (sorted.length < 2) continue;
    const range = sorted[sorted.length - 1] - sorted[0] + 1;
    freePeriods += range - sorted.length;
  }
  return freePeriods;
}

/**
 * Scores placing a lesson at (day, slot) for a teacher from a gap-avoidance perspective.
 * 0 = extends or fills an existing block on that day (best)
 * 1 = teacher has no lessons on that day yet (neutral — new day, no gap created)
 * 2 = would create an intra-day gap (worst)
 */
function teacherSlotGapScore(state: TeacherState | null, day: Weekday, slot: number): number {
  if (!state) return 1;
  const daySlots: number[] = [];
  for (const key of state.busySlots) {
    const [d, s] = key.split("-").map(Number);
    if (d === day) daySlots.push(s);
  }
  if (daySlots.length === 0) return 1;
  const min = Math.min(...daySlots);
  const max = Math.max(...daySlots);
  if (slot === min - 1 || slot === max + 1 || (slot > min && slot < max)) return 0;
  return 2;
}

export function generateTimetable(
  teachers: Teacher[],
  classes: SchoolClass[],
  subjects: Subject[],
  gradeLevelConfigs: GradeLevelConfig[],
  maxAttempts = 1000,
  searchRuns = 2,
): SchedulerResult {
  let best: { result: SchedulerResult; penalty: number } | null = null;
  const attempt = (strategy: Strategy) => {
    const candidate = _runScheduler(
      teachers,
      classes,
      subjects,
      gradeLevelConfigs,
      best?.penalty ?? Infinity,
      strategy,
    );
    if (candidate && (!best || candidate.penalty < best.penalty)) best = candidate;
    return best?.penalty === 0;
  };
  for (let i = 0; i < searchRuns; i++) {
    if (attempt("search")) return best!.result;
  }
  // The configuration probably cannot be fulfilled completely. Random orderings may
  // split a subject between teachers, which the search never does.
  for (let i = 0; i < maxAttempts; i++) {
    if (attempt("random")) break;
  }
  return best!.result;
}

// "search" places all lessons with the local search, "random" one by one in random order
type Strategy = "search" | "random";

// How much a problem counts when comparing attempts. A missing lesson or a broken rule
// must never be traded for a merely less convenient plan. Short days count per missing hour.
const PENALTY = {
  unplacedHour: 10,
  brokenRule: 10,
  hourBelowDayMinimum: 10,
  trainee: 3,
  notParallel: 1,
};

// What makes a second teacher's hour less suitable
const DOUBLE_STAFFING_COST = { lastResort: 1000, freePeriod: 50, newDay: 10, priority: 5 };

// Returns null if the attempt cannot beat `penaltyLimit`, the best penalty so far.
function _runScheduler(
  allTeachers: Teacher[],
  classes: SchoolClass[],
  subjects: Subject[],
  gradeLevelConfigs: GradeLevelConfig[],
  penaltyLimit: number,
  strategy: Strategy,
): { result: SchedulerResult; penalty: number } | null {
  const warnings: string[] = [];
  let penalty = 0;
  const warn = (message: string, cost: number) => {
    warnings.push(message);
    penalty += cost;
  };
  const entries: Omit<TimetableEntry, "id" | "timetable_id">[] = [];

  // Trainees (LiV, Lehrkräfte im Vorbereitungsdienst) are excluded from all regular teacher
  // selection — their teaching is driven exclusively by their trainee configuration
  // (fixed independent assignments + post-pass attachments). With no trainee present, `teachers`
  // equals `allTeachers` and every trainee code path is a no-op.
  const teachers = allTeachers.filter((t) => !t.is_trainee);
  const trainees = allTeachers.filter((t) => t.is_trainee);

  // Shuffle class order so each attempt explores a different leader/follower assignment
  // for coupled groups and a different slot-competition order across grades.
  const workingClasses = shuffle([...classes]);

  // Tracks globally used (day, slot) pairs per subject for no_parallel_classes enforcement
  const subjectGlobalSlots = new Map<number, Set<string>>();

  // Precompute bidirectional mutual exclusion map from no_parallel_subject_ids.
  // If subject A lists B, neither can occupy the same (day, slot) regardless of which is scheduled first.
  const mutualExclusions = new Map<number, Set<number>>();
  for (const subject of subjects) {
    if (!subject.no_parallel_classes || subject.no_parallel_subject_ids.length === 0) continue;
    for (const otherId of subject.no_parallel_subject_ids) {
      if (!mutualExclusions.has(subject.id)) mutualExclusions.set(subject.id, new Set());
      mutualExclusions.get(subject.id)!.add(otherId);
      if (!mutualExclusions.has(otherId)) mutualExclusions.set(otherId, new Set());
      mutualExclusions.get(otherId)!.add(subject.id);
    }
  }

  // True if a parallel restriction (same subject in another class, or a mutually
  // exclusive subject) forbids placing `subject` at the given slot.
  const isParallelRestricted = (subject: Subject, sk: string): boolean => {
    if (subject.no_parallel_classes && subjectGlobalSlots.get(subject.id)?.has(sk)) return true;
    const excluded = mutualExclusions.get(subject.id);
    return !!excluded && [...excluded].some((id) => subjectGlobalSlots.get(id)?.has(sk));
  };

  const maxHoursPerDayByGrade = new Map(
    gradeLevelConfigs.map((c) => [c.grade_level, c.max_hours_per_day]),
  );
  const minHoursPerDayByGrade = new Map(
    gradeLevelConfigs.map((c) => [c.grade_level, c.min_hours_per_day]),
  );

  const teacherStates = new Map<number, TeacherState>(
    allTeachers.map((t) => [
      t.id,
      {
        teacher: t,
        assignedHours: 0,
        mainHours: 0,
        minorHours: 0,
        agHours: 0,
        doubleHours: 0,
        busySlots: new Set(),
      },
    ]),
  );

  const classStates = new Map<number, ClassState>(
    classes.map((c) => [
      c.id,
      {
        cls: c,
        hoursAssigned: new Map(),
        slotsPerDay: new Map(),
        nonAgSlotsPerDay: new Map(),
        slots: new Set(),
        nonAgSlots: new Set(),
        subjectDaySlots: new Map(),
      },
    ]),
  );

  // Build list of all (class, subject, requiredHours) to schedule, sorted by most constrained first
  interface Assignment {
    cls: SchoolClass;
    subject: Subject;
    remaining: number;
    gradeLevel: GradeLevel;
    // Set for independent trainee hours: only this teacher may be placed, no lock relaxation.
    fixedTeacherId?: number;
    // Rounds this assignment deferred because its designated teacher was busy.
    deferrals?: number;
  }

  const assignments: Assignment[] = [];
  for (const cls of workingClasses) {
    for (const subject of subjects) {
      const gradeConfig = subject.grade_configs.find((gc) => gc.grade_level === cls.grade_level);
      if (!gradeConfig || gradeConfig.hours_per_week <= 0) continue;
      if (subject.excluded_class_ids.includes(cls.id)) continue;
      assignments.push({
        cls,
        subject,
        remaining: gradeConfig.hours_per_week,
        gradeLevel: cls.grade_level,
      });
    }
  }

  // ── Independent hours of trainees ─────────────────────────────────────────────────────────────
  // Carve the trainee's independent hours out of the regular class-subject
  // assignments and re-add them as fixed-teacher assignments. The independent budget is thereby
  // enforced structurally via `remaining`. If demand remains in the base assignment and
  // a substitute teacher is configured, the classSubjectTeacher lock is seeded with the
  // substitute so the leftover hours prefer that teacher.
  //
  // Coupled subjects: the group is taught to all coupled classes simultaneously by ONE
  // teacher, and only the leader placement counts a teacher hour. The independent hours are
  // therefore carved from a single group assignment; that class is forced to be the
  // group leader when coupledFollowers is built below, so both the fixed and the
  // residual assignment drive full group placements.
  const traineeSubstituteSeeds: [string, number][] = [];
  for (const trainee of trainees) {
    for (const cfg of trainee.training_subjects) {
      const cfgSubject = subjects.find((s) => s.id === cfg.subject_id);
      if (!cfgSubject) continue;
      let budget = cfg.independent_hours;
      const isCoupledCfg = cfgSubject.coupled_class_ids.length > 0;
      const carveClassIds: number[] = [];
      if (isCoupledCfg) {
        const groupIds = cfgSubject.coupled_class_ids.filter(
          (id) => !cfgSubject.excluded_class_ids.includes(id),
        );
        const carveId =
          [...cfg.independent_class_ids]
            .sort((a, b) => a - b)
            .find((id) => groupIds.includes(id)) ?? [...groupIds].sort((a, b) => a - b)[0];
        if (carveId !== undefined) carveClassIds.push(carveId);
      } else {
        carveClassIds.push(...[...cfg.independent_class_ids].sort((a, b) => a - b));
      }
      for (const classId of carveClassIds) {
        if (budget <= 0) break;
        const base = assignments.find(
          (a) => a.cls.id === classId && a.subject.id === cfg.subject_id,
        );
        if (!base) continue;
        const take = Math.min(budget, base.remaining);
        if (take <= 0) continue;
        base.remaining -= take;
        budget -= take;
        assignments.push({
          cls: base.cls,
          subject: base.subject,
          remaining: take,
          gradeLevel: base.gradeLevel,
          fixedTeacherId: trainee.id,
        });
        if (base.remaining > 0 && cfg.substitute_teacher_id) {
          traineeSubstituteSeeds.push([`${classId}-${cfg.subject_id}`, cfg.substitute_teacher_id]);
        }
      }
      if (budget > 0) {
        warnings.push(
          `LiV "${trainee.abbreviation}", Fach "${cfgSubject.name}": ${budget} EU-Stunde(n) übersteigen den Bedarf der gewählten Klasse(n).`,
        );
      }
    }
  }

  // Sort assignments: most-constrained first so that tightly-restricted subjects are placed
  // before less-constrained ones can occupy their only available slots.
  //
  // Priority order:
  //   1. AG subjects last (need non-AG already scheduled at boundary)
  //   2. "Ultra-constrained" FIRST: coupled group + slot restriction.
  //      These need ALL coupled classes simultaneously free at a specific slot.
  //      Must run before even designated subjects, which would otherwise claim those slots.
  //   3. Designated teacher first (guaranteed resource → resolve early)
  //   4. Fewest slot-day combinations: days × (slots || ALL_SLOTS)
  //   5. Coupled groups before uncoupled at same slot constraint
  //   6. Fewer eligible teachers
  //   7. More hours remaining
  assignments.sort((a, b) => {
    const isAgA = isAgAssignment(a.subject, a.gradeLevel);
    const isAgB = isAgAssignment(b.subject, b.gradeLevel);
    // Fixed AGs have both allowed_days AND allowed_slots fully specified — zero placement
    // variability. They must be placed before any other subject so the school day can fill
    // in around them (e.g. FrAG at Friday slot 6 → non-AGs fill slots 1–5 afterwards).
    const isFixedAgA =
      isAgA && a.subject.allowed_slots.length > 0 && a.subject.allowed_days.length > 0;
    const isFixedAgB =
      isAgB && b.subject.allowed_slots.length > 0 && b.subject.allowed_days.length > 0;
    if (isFixedAgA !== isFixedAgB) return isFixedAgA ? -1 : 1;
    // Regular AGs sort last (need non-AG minimum already on the day)
    if (isAgA !== isAgB) return isAgA ? 1 : -1;
    // Uncoupled boundary subjects (Randstunden) sort after regular subjects but before AGs.
    // Coupled boundary subjects (e.g. EngProfi) are NOT moved to the back — they need to run
    // early so regular subjects can't occupy the few available boundary slots first.
    const isUncoupledBoundA =
      !isAgA && a.subject.must_be_boundary && a.subject.coupled_class_ids.length === 0;
    const isUncoupledBoundB =
      !isAgB && b.subject.must_be_boundary && b.subject.coupled_class_ids.length === 0;
    if (isUncoupledBoundA !== isUncoupledBoundB) return isUncoupledBoundA ? 1 : -1;
    // Fixed-slot non-AGs (allowed_days AND allowed_slots both specified): exactly one valid
    // position per class, like Kath. Religion on Mon-1. Sort before everything else so other
    // subjects can't claim their single valid slot first. Fixed AGs already handled above.
    const isFixedSlotA =
      !isAgA && a.subject.allowed_slots.length > 0 && a.subject.allowed_days.length > 0;
    const isFixedSlotB =
      !isAgB && b.subject.allowed_slots.length > 0 && b.subject.allowed_days.length > 0;
    if (isFixedSlotA !== isFixedSlotB) return isFixedSlotA ? -1 : 1;
    // Ultra-constrained: coupled group WITH slot restriction — must be placed absolutely first
    // so that no other subject (even a designated one) can claim their required slots.
    const isUCA = a.subject.coupled_class_ids.length > 0 && a.subject.allowed_slots.length > 0;
    const isUCB = b.subject.coupled_class_ids.length > 0 && b.subject.allowed_slots.length > 0;
    if (isUCA !== isUCB) return isUCA ? -1 : 1;
    // Coupled + partner: must drive before the partner's designated teachers fill slots.
    // Without this, the partner (e.g. Deutsch) sorts first via the designation check below
    // and independently co-places the coupled subject per-class with different teachers.
    const isCPA =
      a.subject.coupled_class_ids.length > 0 && a.subject.parallel_partner_subject_ids.length > 0;
    const isCPB =
      b.subject.coupled_class_ids.length > 0 && b.subject.parallel_partner_subject_ids.length > 0;
    if (isCPA !== isCPB) return isCPA ? -1 : 1;
    // Coupled boundary: coupled + must_be_boundary (e.g. EngProfi). Must run before regular
    // uncoupled subjects so their teacher's boundary slots are not claimed first.
    const isCoupledBoundA =
      !isAgA && a.subject.must_be_boundary && a.subject.coupled_class_ids.length > 0;
    const isCoupledBoundB =
      !isAgB && b.subject.must_be_boundary && b.subject.coupled_class_ids.length > 0;
    if (isCoupledBoundA !== isCoupledBoundB) return isCoupledBoundA ? -1 : 1;
    const hasDesA =
      a.fixedTeacherId !== undefined ||
      teachers.some((t) => isDesignatedForClass(t, a.subject.id, a.cls.id));
    const hasDesB =
      b.fixedTeacherId !== undefined ||
      teachers.some((t) => isDesignatedForClass(t, b.subject.id, b.cls.id));
    if (hasDesA !== hasDesB) return hasDesA ? -1 : 1;
    const ALL_SLOTS = 99; // proxy for "no slot restriction"
    const slotsA = a.subject.allowed_slots.length > 0 ? a.subject.allowed_slots.length : ALL_SLOTS;
    const slotsB = b.subject.allowed_slots.length > 0 ? b.subject.allowed_slots.length : ALL_SLOTS;
    const constraintA = getSubjectAllowedDays(a.subject).length * slotsA;
    const constraintB = getSubjectAllowedDays(b.subject).length * slotsB;
    if (constraintA !== constraintB) return constraintA - constraintB;
    if (a.subject.coupled_class_ids.length !== b.subject.coupled_class_ids.length) {
      return b.subject.coupled_class_ids.length - a.subject.coupled_class_ids.length;
    }
    const eligibleA = teachers.filter((t) =>
      isSubjectAllowedForClass(t, a.subject.id, a.cls.id),
    ).length;
    const eligibleB = teachers.filter((t) =>
      isSubjectAllowedForClass(t, b.subject.id, b.cls.id),
    ).length;
    if (eligibleA !== eligibleB) return eligibleA - eligibleB;
    return b.remaining - a.remaining;
  });

  // Tracks which teacher is locked in for each (class, subject) pair
  const classSubjectTeacher = new Map<string, number>();
  // Seed locks so trainee leftover hours prefer the configured substitute teacher.
  for (const [key, teacherId] of traineeSubstituteSeeds) classSubjectTeacher.set(key, teacherId);
  // Seed locks for designated teachers (allowed subject restricted to this class).
  // Without seeding, the first placement locks whichever eligible teacher happens to
  // be free at that instant — if the designated teacher is momentarily busy, the lock
  // permanently lands on a fallback teacher and cascades into capacity dead-ends.
  for (const a of assignments) {
    if (a.fixedTeacherId !== undefined) continue;
    const csKey = `${a.cls.id}-${a.subject.id}`;
    if (classSubjectTeacher.has(csKey)) continue; // trainee substitute seeds take precedence
    const designated = teachers.filter(
      (t) => isDesignatedForClass(t, a.subject.id, a.cls.id) && canTeachSubject(t, a.subject.id),
    );
    if (designated.length === 1) classSubjectTeacher.set(csKey, designated[0].id);
  }

  // ── Parallel scheduling pre-processing ──────────────────────────────────────
  //
  // coupled_class_ids: the subject must be taught to all listed classes simultaneously
  // by the SAME teacher. The first class encountered in the assignments list is the
  // "leader"; follower assignments are skipped and handled during leader placement.
  //
  // parallel_partner_subject_id: a partner subject must be placed at the exact same
  // (day, slot) for the same class with a DIFFERENT teacher (hard constraint).
  // Bidirectionality: both subjects point to each other, but only the one with the
  // lower subject-id drives the co-placement to prevent double-scheduling.

  // Build set of "follower" assignment keys that will be handled by their group leader.
  const coupledFollowers = new Set<string>(); // "${class_id}-${subject_id}"
  for (const subject of subjects) {
    if (subject.coupled_class_ids.length === 0) continue;
    // Find all assignments for this subject that involve one of the coupled classes
    const groupAssignments = assignments.filter(
      (a) => a.subject.id === subject.id && subject.coupled_class_ids.includes(a.cls.id),
    );
    if (groupAssignments.length === 0) continue;
    // Leader CLASS: the class of the trainee split (fixed assignment) if present — its
    // fixed and residual assignments both drive group placements — else the first
    // occurrence. Followers are marked per class, so a split leader class (two
    // assignments) is never accidentally marked as its own follower.
    const fixedGa = groupAssignments.find((a) => a.fixedTeacherId !== undefined);
    const leaderClassId = (fixedGa ?? groupAssignments[0]).cls.id;
    for (const ga of groupAssignments) {
      if (ga.cls.id !== leaderClassId) coupledFollowers.add(`${ga.cls.id}-${subject.id}`);
    }
  }

  // ── Designated capacity reservation ─────────────────────────────────────────
  // Teachers with seeded (designated / substitute) demand must keep enough capacity
  // for it. Without reservation, fungible subjects (Kunst, Musik, Englisch, …) grab
  // e.g. Lü early via fairness ranking, and the designated 1b/3b-Mathe hours later
  // fail with "Kapazität erschöpft". The reserve shrinks as designated hours are
  // placed (assignment.remaining decreases), regardless of who ends up teaching them.
  const designatedAssignmentsByTeacher = new Map<number, Assignment[]>();
  for (const a of assignments) {
    if (a.fixedTeacherId !== undefined) continue;
    const seeded = classSubjectTeacher.get(`${a.cls.id}-${a.subject.id}`);
    if (seeded === undefined) continue;
    if (!designatedAssignmentsByTeacher.has(seeded)) designatedAssignmentsByTeacher.set(seeded, []);
    designatedAssignmentsByTeacher.get(seeded)!.push(a);
  }
  const reservedRemaining = (tId: number, excludeCsKey?: string): number => {
    const list = designatedAssignmentsByTeacher.get(tId);
    if (!list) return 0;
    let sum = 0;
    for (const a of list) {
      if (excludeCsKey !== undefined && `${a.cls.id}-${a.subject.id}` === excludeCsKey) continue;
      if (a.remaining > 0) sum += a.remaining;
    }
    return sum;
  };
  // True if `t` still has capacity beyond the demand reserved for them. Pass the
  // csKey of the assignment being placed so its own demand is not double-counted.
  const hasFreeCapacity = (t: Teacher, excludeCsKey?: string): boolean => {
    const assigned = teacherStates.get(t.id)?.assignedHours ?? 0;
    return effectiveHours(t) - assigned > reservedRemaining(t.id, excludeCsKey);
  };

  // Pick the partner assignment a placement with teacher `t` may consume for
  // (classId, pId). Trainee splits create two assignments per class+subject: the
  // fixed one may only be consumed by its trainee, the residual only by regular teachers.
  const pickPartnerAssignment = (
    clsId: number,
    pId: number,
    t: Teacher,
  ): Assignment | undefined => {
    const list = assignments.filter(
      (a) => a.cls.id === clsId && a.subject.id === pId && a.remaining > 0,
    );
    if (t.is_trainee) return list.find((a) => a.fixedTeacherId === t.id);
    return list.find((a) => a.fixedTeacherId === undefined);
  };

  // Rank classes deterministically for staggered start/end times.
  // Each class alternates its preferred start slot (1 or 2) per day based on
  // (rank + day) parity, so adjacent classes have complementary schedules.
  const classRank = new Map<number, number>();
  [...classes]
    .sort((a, b) =>
      a.grade_level !== b.grade_level
        ? a.grade_level - b.grade_level
        : a.name.localeCompare(b.name),
    )
    .forEach((c, i) => classRank.set(c.id, i));

  // ── Constrained-boundary day reservation ────────────────────────────────────
  // Some teachers have very few available teaching days (e.g. Ka: only Thu+Fri).
  // Their subjects are always must_be_boundary and are deferred to the end of the
  // main loop. Without pre-emption, regular subjects can fill those days to max
  // and leave no valid boundary position. This map records which (class, day) pairs
  // must keep the last slot open until the class's boundary subjects are placed.
  //
  // A teacher is "constrained" if they have ≥ 3 free weekdays (≤ 2 working days).
  const classBoundaryReservedDays = new Map<number, Set<Weekday>>();
  for (const { cls, subject } of assignments) {
    if (!subject.must_be_boundary || subject.coupled_class_ids.length > 0) continue;
    if (isAgAssignment(subject, cls.grade_level)) continue;
    const subjectAllowedDays = getSubjectAllowedDays(subject);
    for (const teacher of teachers) {
      if (!canTeachSubject(teacher, subject.id)) continue;
      if (teacher.free_days.length < 3) continue; // ≥ 3 free days = ≤ 2 working days
      const teacherAvailableDays = subjectAllowedDays.filter((d) =>
        isTeacherAvailableOnDay(teacher, d),
      );
      if (teacherAvailableDays.length === 0) continue;
      let reserved = classBoundaryReservedDays.get(cls.id);
      if (!reserved) {
        reserved = new Set<Weekday>();
        classBoundaryReservedDays.set(cls.id, reserved);
      }
      for (const d of teacherAvailableDays) reserved.add(d);
    }
  }

  const plannedHours =
    strategy === "search"
      ? searchTimetable({
          teachers: allTeachers,
          classes,
          subjects,
          gradeLevelConfigs,
          assignments: assignments.filter((a) => a.remaining > 0),
          substitutes: new Map(traineeSubstituteSeeds),
        })
      : null;

  // ── Round-robin main scheduling loop ────────────────────────────────────────
  // Each outer iteration places at most ONE hour per assignment, cycling through
  // all assignments before repeating. This prevents highly-constrained assignments
  // from monopolising teacher slots before later assignments have had a chance to
  // claim their few valid positions. The loop exits when no assignment makes
  // progress in a full cycle (either all placed or truly stuck).
  let mainLoopProgress = !plannedHours;
  while (mainLoopProgress) {
    mainLoopProgress = false;

    for (const assignment of assignments) {
      const { cls, subject } = assignment;

      // Skip follower assignments in coupled groups — handled by the group leader
      if (coupledFollowers.has(`${cls.id}-${subject.id}`)) continue;

      // Skip if this assignment is already fully placed
      if (assignment.remaining <= 0) continue;

      // Skip partner assignments driven by a lower-ID subject in the parallel group.
      // Exception: if this subject has coupled_class_ids but the driver does not, this
      // subject must always drive so the coupled group is handled by a single leader pass.
      // Second exception: if remaining > 0 the driver failed to co-place us (e.g. because
      // not all partners were available simultaneously); process independently in that case.
      if (subject.parallel_partner_subject_ids.length > 0) {
        const drivingPartner = subjects.find(
          (s) => s.id < subject.id && s.parallel_partner_subject_ids.includes(subject.id),
        );
        if (drivingPartner) {
          const thisCoupled = subject.coupled_class_ids.length > 0;
          const partnerCoupled = drivingPartner.coupled_class_ids.length > 0;
          if (!(thisCoupled && !partnerCoupled)) {
            // Only skip if the driver already placed us (remaining = 0).
            // If remaining > 0 the driver skipped co-placement; schedule independently.
            if (assignment.remaining === 0) continue;
          }
        }
      }

      const classState = classStates.get(cls.id)!;
      const allowedDays = getSubjectAllowedDays(subject);
      const gradeMaxSlot = maxHoursPerDayByGrade.get(cls.grade_level) ?? 6;
      const gradeMinSlot = minHoursPerDayByGrade.get(cls.grade_level) ?? 4;
      const allowedSlots = getSubjectAllowedSlots(subject, gradeMaxSlot);
      const csKey = `${cls.id}-${subject.id}`;

      const isAg = isAgAssignment(subject, cls.grade_level);
      const isBoundary = !isAg && subject.must_be_boundary;

      // Defer uncoupled boundary subjects until all regular (non-boundary, non-AG) subjects
      // for this class are fully placed. Without this, a boundary subject placed at e.g.
      // slot 4 can become interior when a later round adds slot 5 for a regular subject.
      if (isBoundary && subject.coupled_class_ids.length === 0) {
        const anyRegularRemaining = assignments.some(
          (a) =>
            a.cls.id === cls.id &&
            a.remaining > 0 &&
            !isAgAssignment(a.subject, a.gradeLevel) &&
            !a.subject.must_be_boundary &&
            !coupledFollowers.has(`${a.cls.id}-${a.subject.id}`),
        );
        if (anyRegularRemaining) continue;
      }

      {
        // Read the lock fresh every round so it takes effect from the 2nd hour onward.
        // Fixed-teacher assignments (independent trainee hours) always lock to their trainee.
        const lockedTeacherId = assignment.fixedTeacherId ?? classSubjectTeacher.get(csKey);
        let placed = false;

        // Determine which teacher state to use for gap-avoidance scoring.
        const gapScoringState: TeacherState | null =
          lockedTeacherId !== undefined
            ? (teacherStates.get(lockedTeacherId) ?? null)
            : (() => {
                const best = teachers
                  .filter(
                    (t) =>
                      canTeachSubject(t, subject.id) &&
                      effectiveHours(t) > (teacherStates.get(t.id)?.assignedHours ?? 0),
                  )
                  .sort(
                    (a, b) =>
                      teacherSubjectPriority(a, subject.id, cls.id) -
                      teacherSubjectPriority(b, subject.id, cls.id),
                  )[0];
                return best ? (teacherStates.get(best.id) ?? null) : null;
              })();

        const candidateSlots: SlotKey[] = [];

        if (isAg) {
          const globalSlots = subjectGlobalSlots.get(subject.id);
          const excluded = mutualExclusions.get(subject.id);
          const isBlocked = (sk: string) =>
            (subject.no_parallel_classes && !!globalSlots?.has(sk)) ||
            !!(excluded && [...excluded].some((id) => subjectGlobalSlots.get(id)?.has(sk)));

          if (subject.allowed_slots.length > 0 && subject.allowed_days.length > 0) {
            // Fixed AG (exact day + slot specified): place directly, no boundary or non-AG minimum
            // check needed. Sorted first so the school day fills in around this lesson.
            for (const day of shuffle(allowedDays)) {
              const totalCount = classState.slotsPerDay.get(day) ?? 0;
              if (totalCount >= gradeMaxSlot) continue;
              for (const slot of allowedSlots) {
                const sk = slotKey(day, slot);
                if (classState.slots.has(sk)) continue;
                if (isBlocked(sk)) continue;
                candidateSlots.push({ day, slot });
              }
            }
          } else {
            // Regular AG: must sit at the boundary of the day (before the first lesson or after
            // the last lesson). A day is only eligible once it already has >= gradeMinSlot
            // non-AG lessons so the minimum is met regardless of the AG.
            // For coupled AGs, ALL classes in the group must satisfy the non-AG minimum.
            const agFollowerClasses = subject.coupled_class_ids
              .filter((id) => id !== cls.id && !subject.excluded_class_ids.includes(id))
              .map((id) => ({
                cls: classes.find((c) => c.id === id)!,
                state: classStates.get(id)!,
              }))
              .filter((f) => f.cls && f.state);
            for (const day of shuffle(allowedDays)) {
              const nonAgCount = classState.nonAgSlotsPerDay.get(day) ?? 0;
              const totalCount = classState.slotsPerDay.get(day) ?? 0;
              if (nonAgCount < gradeMinSlot) continue; // min must be met by non-AG alone
              if (totalCount >= gradeMaxSlot) continue; // AG counts toward max
              // All follower classes must also have enough non-AG lessons on this day
              if (
                agFollowerClasses.some((f) => {
                  const fGradeMin = minHoursPerDayByGrade.get(f.cls.grade_level) ?? gradeMinSlot;
                  const fNonAg = f.state.nonAgSlotsPerDay.get(day) ?? 0;
                  return fNonAg < fGradeMin;
                })
              )
                continue;

              const daySlotNums: number[] = [];
              for (const key of classState.slots) {
                const [d, s] = key.split("-").map(Number);
                if (d === day) daySlotNums.push(s);
              }
              if (daySlotNums.length === 0) continue;

              const minSl = Math.min(...daySlotNums);
              const maxSl = Math.max(...daySlotNums);

              for (const slot of [minSl - 1, maxSl + 1]) {
                if (slot < 1 || slot > gradeMaxSlot) continue;
                // Respect explicit allowed_slots restriction if configured
                if (subject.allowed_slots.length > 0 && !subject.allowed_slots.includes(slot))
                  continue;
                const sk = slotKey(day, slot);
                if (classState.slots.has(sk)) continue;
                if (isBlocked(sk)) continue;
                candidateSlots.push({ day, slot });
              }
            }
          }
        } else if (isBoundary) {
          // Randstunden: must be placed at the edge of the day (first or last slot).
          // Unlike AGs they count as regular lessons and don't require the min to be met first.
          for (const day of shuffle(allowedDays)) {
            const totalCount = classState.slotsPerDay.get(day) ?? 0;
            if (totalCount >= gradeMaxSlot) continue;

            const daySlotNums: number[] = [];
            for (const key of classState.slots) {
              const [d, s] = key.split("-").map(Number);
              if (d === day) daySlotNums.push(s);
            }
            const globalSlots = subjectGlobalSlots.get(subject.id);
            const excluded = mutualExclusions.get(subject.id);
            const isBlocked = (sk: string) =>
              (subject.no_parallel_classes && !!globalSlots?.has(sk)) ||
              !!(excluded && [...excluded].some((id) => subjectGlobalSlots.get(id)?.has(sk)));

            if (daySlotNums.length === 0) {
              // No lessons yet on this day — slot 1 is implicitly a boundary
              const sk = slotKey(day, 1);
              if (
                !classState.slots.has(sk) &&
                (subject.allowed_slots.length === 0 || subject.allowed_slots.includes(1)) &&
                !isBlocked(sk)
              ) {
                candidateSlots.push({ day, slot: 1 });
              }
            } else {
              const minSl = Math.min(...daySlotNums);
              const maxSl = Math.max(...daySlotNums);
              for (const slot of [minSl - 1, maxSl + 1]) {
                if (slot < 1 || slot > gradeMaxSlot) continue;
                if (subject.allowed_slots.length > 0 && !subject.allowed_slots.includes(slot))
                  continue;
                const sk = slotKey(day, slot);
                if (classState.slots.has(sk)) continue;
                if (isBlocked(sk)) continue;
                candidateSlots.push({ day, slot });
              }
            }
          }
        } else {
          // Non-AG: standard slot selection.
          // Day priority: started-but-below-min non-AG (0) → empty (1) → at-or-above-min (2).
          // Within group, prefer days that keep the scoring teacher's schedule compact.
          const orderedDays = shuffle(allowedDays).sort((a, b) => {
            const nonAgA = classState.nonAgSlotsPerDay.get(a) ?? 0;
            const nonAgB = classState.nonAgSlotsPerDay.get(b) ?? 0;
            const totalA = classState.slotsPerDay.get(a) ?? 0;
            const totalB = classState.slotsPerDay.get(b) ?? 0;
            const ga = nonAgA === 0 ? 1 : nonAgA < gradeMinSlot ? 0 : 2;
            const gb = nonAgB === 0 ? 1 : nonAgB < gradeMinSlot ? 0 : 2;
            if (ga !== gb) return ga - gb;
            if (!cls.allow_free_periods) {
              const rv = classRank.get(cls.id) ?? 0;
              const cs = gradeMaxSlot - gradeMinSlot >= 1;
              const nextSlotA = totalA + (cs && (rv + (a as number)) % 2 === 0 ? 2 : 1);
              const nextSlotB = totalB + (cs && (rv + (b as number)) % 2 === 0 ? 2 : 1);
              const tgA = teacherSlotGapScore(gapScoringState, a, nextSlotA);
              const tgB = teacherSlotGapScore(gapScoringState, b, nextSlotB);
              if (tgA !== tgB) return tgA - tgB;
            }
            return nonAgA - nonAgB;
          });

          for (const day of orderedDays) {
            const totalDayCount = classState.slotsPerDay.get(day) ?? 0;
            // On days reserved for a constrained teacher's boundary subject, cap one slot
            // below max so the boundary slot is still available when the subject defers here.
            const reservedDays = classBoundaryReservedDays.get(cls.id);
            const boundaryStillPending =
              reservedDays?.has(day) &&
              assignments.some(
                (a) =>
                  a.cls.id === cls.id &&
                  a.remaining > 0 &&
                  !isAgAssignment(a.subject, a.gradeLevel) &&
                  a.subject.must_be_boundary &&
                  a.subject.coupled_class_ids.length === 0,
              );
            const effectiveMax = boundaryStillPending ? gradeMaxSlot - 1 : gradeMaxSlot;
            if (totalDayCount >= effectiveMax) continue;

            const sdKey = `${subject.id}-${day}`;
            const subjectSlotsOnDay = classState.subjectDaySlots.get(sdKey) ?? new Set<number>();
            if (subject.no_repeat_per_day && subjectSlotsOnDay.size > 0) continue;
            const globalSlots = subjectGlobalSlots.get(subject.id);
            const excluded = mutualExclusions.get(subject.id);

            const isParallelBlocked = (sk: string) => {
              if (subject.no_parallel_classes && globalSlots?.has(sk)) return true;
              if (excluded) {
                for (const excId of excluded) {
                  if (subjectGlobalSlots.get(excId)?.has(sk)) return true;
                }
              }
              return false;
            };

            // Staggered start: even (rank+day) parity → prefer slot 2, odd → slot 1.
            // Only stagger when max > min so the minimum lesson count per day is still reachable.
            const rankVal = classRank.get(cls.id) ?? 0;
            const canStagger = gradeMaxSlot - gradeMinSlot >= 1;
            const startSlotForDay = canStagger && (rankVal + (day as number)) % 2 === 0 ? 2 : 1;

            if (!cls.allow_free_periods) {
              // Determine effective starting slot for this class on this day.
              // Priority:
              // 1. If lessons are already placed on this day (e.g. by a coupled group),
              //    anchor from their minimum slot to avoid gaps.
              // 2. If the subject has allowed_slots restrictions that conflict with the
              //    stagger offset, use the minimum allowed slot instead.
              // 3. Otherwise apply the stagger formula.
              let effectiveStart = startSlotForDay;
              let dayMinPlaced = Infinity;
              // Anchor only on non-AG slots so a fixed AG at e.g. slot 6 (placed first) doesn't
              // pull effectiveStart to 6 and block the rest of the day from being filled.
              for (const key of classState.nonAgSlots) {
                const [d, s] = key.split("-").map(Number);
                if (d === (day as number)) dayMinPlaced = Math.min(dayMinPlaced, s);
              }
              if (dayMinPlaced !== Infinity) {
                effectiveStart = dayMinPlaced;
              } else if (
                subject.allowed_slots.length > 0 &&
                !subject.allowed_slots.includes(startSlotForDay)
              ) {
                effectiveStart = allowedSlots[0] ?? startSlotForDay;
              }
              // Use non-AG count as the offset so fixed AGs (placed first at boundary slots)
              // don't shift effectiveStart and leave gaps in the consecutive non-AG block.
              const nonAgDayCount = classState.nonAgSlotsPerDay.get(day) ?? 0;
              const nextSlot = effectiveStart + nonAgDayCount;
              const sk = slotKey(day, nextSlot);
              if (
                nextSlot <= gradeMaxSlot &&
                allowedSlots.includes(nextSlot) &&
                !classState.slots.has(sk) &&
                !wouldViolateDoublePeriodRule(
                  subjectSlotsOnDay,
                  nextSlot,
                  subject.no_double_periods,
                ) &&
                !isParallelBlocked(sk)
              ) {
                candidateSlots.push({ day, slot: nextSlot });
              }
              // For slot-restricted subjects: also try prepending before the existing block.
              // A slot at dayMinPlaced−1 is adjacent to the first lesson → no gap created.
              // This handles the case where designated subjects filled slots 2..N first, leaving
              // slot 1 available for a subject that is restricted to slot 1.
              if (dayMinPlaced !== Infinity && subject.allowed_slots.length > 0) {
                const prependSlot = dayMinPlaced - 1;
                const prependSk = slotKey(day, prependSlot);
                if (
                  prependSlot >= 1 &&
                  allowedSlots.includes(prependSlot) &&
                  !classState.slots.has(prependSk) &&
                  !wouldViolateDoublePeriodRule(
                    subjectSlotsOnDay,
                    prependSlot,
                    subject.no_double_periods,
                  ) &&
                  !isParallelBlocked(prependSk)
                ) {
                  candidateSlots.push({ day, slot: prependSlot });
                }
              }
            } else {
              // Collect valid slots, shuffle for randomness, then sort by teacher gap score.
              const daySlots = shuffle(allowedSlots).filter((slot) => {
                const sk = slotKey(day, slot);
                return (
                  !classState.slots.has(sk) &&
                  !wouldViolateDoublePeriodRule(
                    subjectSlotsOnDay,
                    slot,
                    subject.no_double_periods,
                  ) &&
                  !isParallelBlocked(sk)
                );
              });
              daySlots.sort((slotA, slotB) => {
                const gapA = teacherSlotGapScore(gapScoringState, day, slotA);
                const gapB = teacherSlotGapScore(gapScoringState, day, slotB);
                if (gapA !== gapB) return gapA - gapB;
                // When placing the first lesson on a day, bias toward startSlotForDay
                if (totalDayCount === 0)
                  return Math.abs(slotA - startSlotForDay) - Math.abs(slotB - startSlotForDay);
                return 0;
              });
              for (const slot of daySlots) candidateSlots.push({ day, slot });
            }
          }

          // Final global sort for free-period classes: class-day group first, then teacher gap.
          if (cls.allow_free_periods) {
            candidateSlots.sort((a, b) => {
              const nonAgA = classState.nonAgSlotsPerDay.get(a.day) ?? 0;
              const nonAgB = classState.nonAgSlotsPerDay.get(b.day) ?? 0;
              const ga = nonAgA === 0 ? 1 : nonAgA < gradeMinSlot ? 0 : 2;
              const gb = nonAgB === 0 ? 1 : nonAgB < gradeMinSlot ? 0 : 2;
              if (ga !== gb) return ga - gb;
              return (
                teacherSlotGapScore(gapScoringState, a.day, a.slot) -
                teacherSlotGapScore(gapScoringState, b.day, b.slot)
              );
            });
          }
        }

        // Rank eligible teachers by:
        //   1) subject priority (designated > allowed > fallback)
        //   2) fewer intra-day free-period gaps
        //   3) fairness: lower weighted primary workload (Hauptfach=3, Nebenfach/AG=1)
        //      so that heavy and light subjects are spread evenly across the team
        //   4) remaining capacity as final tiebreaker
        const sortTeachers = (list: Teacher[]) =>
          list.sort((a, b) => {
            if (lockedTeacherId !== undefined) {
              if (a.id === lockedTeacherId && b.id !== lockedTeacherId) return -1;
              if (b.id === lockedTeacherId && a.id !== lockedTeacherId) return 1;
            }
            const prioA = teacherSubjectPriority(a, subject.id, cls.id);
            const prioB = teacherSubjectPriority(b, subject.id, cls.id);
            if (prioA !== prioB) return prioA - prioB;
            const stateA = teacherStates.get(a.id)!;
            const stateB = teacherStates.get(b.id)!;
            const freesA = countTeacherFreePeriods(stateA);
            const freesB = countTeacherFreePeriods(stateB);
            if (freesA !== freesB) return freesA - freesB;
            const capA = effectiveHours(a) || 1;
            const capB = effectiveHours(b) || 1;
            const loadA = (stateA.mainHours * 3 + stateA.minorHours + stateA.agHours) / capA;
            const loadB = (stateB.mainHours * 3 + stateB.minorHours + stateB.agHours) / capB;
            if (Math.abs(loadA - loadB) > 0.05) return loadA - loadB;
            return (
              effectiveHours(b) - stateB.assignedHours - (effectiveHours(a) - stateA.assignedHours)
            );
          });

        // Build initial eligible list respecting the teacher lock.
        // Fixed assignments (independent trainee hours) source from allTeachers so the trainee is findable.
        let eligibleTeachers = sortTeachers(
          shuffle(assignment.fixedTeacherId !== undefined ? allTeachers : teachers).filter((t) => {
            if (lockedTeacherId !== undefined) {
              return (
                t.id === lockedTeacherId &&
                effectiveHours(t) > (teacherStates.get(t.id)?.assignedHours ?? 0)
              );
            }
            if (!canTeachSubject(t, subject.id)) return false;
            if (!hasFreeCapacity(t, csKey)) return false;
            return true;
          }),
        );

        // Lock-relaxation: if the locked teacher is EXHAUSTED, fall back to any eligible
        // teacher. If the locked teacher is merely busy at every candidate slot of THIS
        // round, behavior depends on designation: a DESIGNATED teacher (subject restricted
        // to this class) defers — later rounds offer new candidate slots and the repair
        // phase is the last resort — while fungible locks (no designation) relax so
        // interchangeable subjects (Kunst, Musik, …) keep flowing. Eagerly relaxing
        // designated locks caused cascades where e.g. the 1b-Mathe lock permanently
        // migrated from the designated teacher to a fallback with too little capacity.
        // Fixed assignments never relax — independent trainee hours must not fall to another teacher.
        if (lockedTeacherId !== undefined && assignment.fixedTeacherId === undefined) {
          const lockedT = teachers.find((t) => t.id === lockedTeacherId);
          const lockedExhausted =
            !lockedT ||
            effectiveHours(lockedT) <= (teacherStates.get(lockedTeacherId)?.assignedHours ?? 0);
          const lockedBusy =
            !lockedExhausted &&
            !candidateSlots.some(({ day: cd, slot: cs }) => {
              const ts = teacherStates.get(lockedTeacherId)!;
              return (
                !ts.busySlots.has(slotKey(cd, cs)) &&
                isTeacherAvailableOnDay(lockedT!, cd) &&
                isTeacherAvailableAtSlot(lockedT!, cs)
              );
            });
          // Designated teachers get a grace period: defer up to N rounds so later rounds
          // can offer new candidate slots (other subjects fill around them), then allow
          // busy-relaxation as escape hatch so the assignment cannot starve entirely.
          const MAX_DESIGNATED_DEFERRALS = 1;
          const lockedIsDesignated =
            !!lockedT &&
            isDesignatedForClass(lockedT, subject.id, cls.id) &&
            (assignment.deferrals ?? 0) < MAX_DESIGNATED_DEFERRALS;
          if (lockedExhausted || (lockedBusy && !lockedIsDesignated)) {
            eligibleTeachers = sortTeachers(
              shuffle(teachers).filter((t) => {
                if (!canTeachSubject(t, subject.id)) return false;
                if (!hasFreeCapacity(t, csKey)) return false;
                return true;
              }),
            );
          }
        }

        for (const candidate of candidateSlots) {
          const { day, slot } = candidate;
          const sk = slotKey(day, slot);

          // ── Coupled-class pre-check ──────────────────────────────────────────
          // Follower classes may share the slot with a DIFFERENT subject (e.g. "Mathe | LMS"
          // when Deutsch is unavailable in that class) — only block if this exact subject
          // is already placed there. The leader class itself always needs a free slot.
          const followerClasses = subject.coupled_class_ids
            .filter((id) => id !== cls.id && !subject.excluded_class_ids.includes(id))
            .map((id) => ({ cls: classes.find((c) => c.id === id)!, state: classStates.get(id)! }))
            .filter((f) => f.cls && f.state);
          if (
            followerClasses.some((f) => {
              const sdKey = `${subject.id}-${day}`;
              return f.state.subjectDaySlots.get(sdKey)?.has(slot) ?? false;
            })
          )
            continue;

          const partnerIds = subject.parallel_partner_subject_ids;
          // Coupled subjects must always be placed (their slot is constrained); partner
          // co-placement is best-effort. Non-coupled subjects use a hard constraint:
          // skip this slot if any partner subject cannot be co-placed.
          const isCoupledSubject = subject.coupled_class_ids.length > 0;

          const teacher = eligibleTeachers.find((t) => {
            if (!isTeacherAvailableOnDay(t, day)) return false;
            if (!isTeacherAvailableAtSlot(t, slot)) return false;
            const ts = teacherStates.get(t.id)!;
            return !ts.busySlots.has(sk);
          });

          if (!teacher) continue;

          // Re-resolve partner teachers for all partner subjects.
          // Partners are split into two categories:
          //   • Coupled partners (have coupled_class_ids): resolved once at the GROUP level with a
          //     single teacher covering all of the partner's coupled classes simultaneously.
          //     Only attempted when the current subject is also coupled.
          //   • Uncoupled partners: resolved per-class (leader gets its own teacher, each follower
          //     gets its own teacher). All-or-nothing per class.
          // Non-coupled primaries: hard constraint — skip slot if any uncoupled partner fails for leader.
          // Coupled primaries: primary is always placed; partner co-placement is best-effort.
          const leaderPartnerTeachers = new Map<number, Teacher>();
          const followerPartnerTeachers = new Map<number, Map<number, Teacher>>();
          const coupledPartnerTeachers = new Map<number, Teacher>(); // pId → teacher (whole group)
          if (partnerIds.length > 0) {
            const usedPartnerIds = new Set<number>([teacher.id]);

            // ── Phase 1: coupled partner resolution (group level) ──────────────────
            if (isCoupledSubject) {
              for (const pId of partnerIds) {
                const pSubj = subjects.find((s) => s.id === pId);
                if (!pSubj || pSubj.coupled_class_ids.length === 0) continue; // uncoupled → Phase 2
                if (isParallelRestricted(pSubj, sk)) continue;

                const pGroupIds = pSubj.coupled_class_ids.filter(
                  (id) => !pSubj.excluded_class_ids.includes(id),
                );
                // All of the coupled partner's classes must be free at sk
                if (pGroupIds.some((id) => classStates.get(id)?.slots.has(sk))) continue;
                // Skip if every class in the group is already fully placed
                const pGroupRemaining = assignments.filter(
                  (a) => pGroupIds.includes(a.cls.id) && a.subject.id === pId && a.remaining > 0,
                );
                if (pGroupRemaining.length === 0) continue;

                // Prefer the trainee when a fixed independent assignment of this partner still has
                // remaining hours (trainee split); those hours may only be taught by the trainee.
                let pt: Teacher | undefined;
                const pFixed = pGroupRemaining.find((a) => a.fixedTeacherId !== undefined);
                if (pFixed) {
                  const trainee = allTeachers.find((t) => t.id === pFixed.fixedTeacherId);
                  if (trainee && !usedPartnerIds.has(trainee.id)) {
                    const ts = teacherStates.get(trainee.id)!;
                    if (
                      effectiveHours(trainee) > ts.assignedHours &&
                      isTeacherAvailableOnDay(trainee, day) &&
                      isTeacherAvailableAtSlot(trainee, slot) &&
                      !ts.busySlots.has(sk)
                    ) {
                      pt = trainee;
                    }
                  }
                }
                // Regular teachers may only serve hours outside the fixed independent budget.
                if (!pt && pGroupRemaining.some((a) => a.fixedTeacherId === undefined)) {
                  const locked = classSubjectTeacher.get(`${cls.id}-${pId}`);
                  pt = shuffle(teachers)
                    .sort(
                      (a, b) =>
                        teacherSubjectPriority(a, pId, cls.id) -
                        teacherSubjectPriority(b, pId, cls.id),
                    )
                    .find((t) => {
                      if (usedPartnerIds.has(t.id)) return false;
                      if (locked !== undefined && t.id !== locked) return false;
                      if (!canTeachSubject(t, pId)) return false;
                      const ts = teacherStates.get(t.id)!;
                      if (!hasFreeCapacity(t, `${cls.id}-${pId}`)) return false;
                      if (!isTeacherAvailableOnDay(t, day)) return false;
                      if (!isTeacherAvailableAtSlot(t, slot)) return false;
                      return !ts.busySlots.has(sk);
                    });
                }
                if (pt) {
                  usedPartnerIds.add(pt.id);
                  coupledPartnerTeachers.set(pId, pt);
                }
                // Best-effort: coupled primary is placed even if no partner teacher found
              }
            }

            // ── Phase 2: uncoupled partner resolution (per class) ──────────────────
            // Helper: find all uncoupled-partner teachers for one class.
            // Uses tentative reservation; usedPartnerIds committed only on full success.
            const resolveUncoupledPartnersForClass = (
              targetClsId: number,
            ): Map<number, Teacher> | null => {
              const tentative = new Map<number, Teacher>();
              const tentativeIds: number[] = [];
              for (const pId of partnerIds) {
                const pSubj = subjects.find((s) => s.id === pId);
                // Coupled partners handled above; uncoupled subjects cannot drive coupled groups
                if (pSubj && pSubj.coupled_class_ids.length > 0) continue;
                const pAssList = assignments.filter(
                  (a) => a.cls.id === targetClsId && a.subject.id === pId && a.remaining > 0,
                );
                if (pAssList.length === 0) continue; // already placed
                if (pSubj && isParallelRestricted(pSubj, sk)) return null;
                // Prefer the trainee when a fixed independent assignment of this partner still has
                // remaining hours (trainee split); those may only be taught by the trainee.
                let pt: Teacher | undefined;
                const pFixed = pAssList.find((a) => a.fixedTeacherId !== undefined);
                if (pFixed) {
                  const trainee = allTeachers.find((t) => t.id === pFixed.fixedTeacherId);
                  if (
                    trainee &&
                    !usedPartnerIds.has(trainee.id) &&
                    !tentativeIds.includes(trainee.id)
                  ) {
                    const ts = teacherStates.get(trainee.id)!;
                    if (
                      effectiveHours(trainee) > ts.assignedHours &&
                      isTeacherAvailableOnDay(trainee, day) &&
                      isTeacherAvailableAtSlot(trainee, slot) &&
                      !ts.busySlots.has(sk)
                    ) {
                      pt = trainee;
                    }
                  }
                }
                // Regular teachers may only serve hours outside the fixed independent budget.
                if (!pt && pAssList.some((a) => a.fixedTeacherId === undefined)) {
                  const locked = classSubjectTeacher.get(`${targetClsId}-${pId}`);
                  pt = shuffle(teachers)
                    .sort(
                      (a, b) =>
                        teacherSubjectPriority(a, pId, targetClsId) -
                        teacherSubjectPriority(b, pId, targetClsId),
                    )
                    .find((t) => {
                      if (usedPartnerIds.has(t.id)) return false;
                      if (tentativeIds.includes(t.id)) return false;
                      if (locked !== undefined && t.id !== locked) return false;
                      if (!canTeachSubject(t, pId)) return false;
                      const ts = teacherStates.get(t.id)!;
                      if (!hasFreeCapacity(t, `${targetClsId}-${pId}`)) return false;
                      if (!isTeacherAvailableOnDay(t, day)) return false;
                      if (!isTeacherAvailableAtSlot(t, slot)) return false;
                      return !ts.busySlots.has(sk);
                    });
                }
                if (pt) {
                  tentative.set(pId, pt);
                  tentativeIds.push(pt.id);
                } else {
                  return null; // partner unavailable for this class
                }
              }
              for (const id of tentativeIds) usedPartnerIds.add(id);
              return tentative;
            };

            // Leader class (uncoupled partners)
            const leaderResult = resolveUncoupledPartnersForClass(cls.id);
            if (leaderResult) {
              for (const [k, v] of leaderResult) leaderPartnerTeachers.set(k, v);
            } else if (!isCoupledSubject) {
              continue; // hard constraint: skip slot entirely
            }

            // Follower classes (uncoupled partners)
            if (followerClasses.length > 0) {
              let followersOk = true;
              for (const { cls: fCls, state: fState } of followerClasses) {
                // Shared slot (another subject already occupies it in this class):
                // no partner co-placement there — the existing subject takes its place.
                if (fState.slots.has(sk)) continue;
                const fResult = resolveUncoupledPartnersForClass(fCls.id);
                if (fResult) {
                  followerPartnerTeachers.set(fCls.id, fResult);
                } else if (!isCoupledSubject) {
                  followersOk = false;
                  break;
                }
              }
              if (!isCoupledSubject && !followersOk) continue;
            }
          }

          // Lock (or update) this teacher to this class+subject pair.
          // If a fallback teacher was used (lock relaxation), update so subsequent hours
          // of the same subject for the same class use the same teacher consistently.
          // Fixed assignments (independent trainee hours) must NOT write the lock: the shared csKey belongs
          // to the residual assignment (substitute seed) — overwriting it would send the
          // leftover hours to arbitrary teachers.
          if (assignment.fixedTeacherId === undefined) classSubjectTeacher.set(csKey, teacher.id);

          // Helper: record one placed lesson for a class+subject+teacher at (day, slot).
          // When the class already occupies this slot (partner co-placement like
          // "Deutsch | LMS" / "KathRel | Religion | Philosophie", or coupled follower
          // sharing like "Mathe | LMS"), the slot-count bookkeeping is skipped: one
          // physical period must count exactly ONCE toward day caps and minimums.
          const recordPlacement = (
            targetCls: SchoolClass,
            targetState: ClassState,
            subj: Subject,
            t: Teacher,
            countTeacherHour: boolean,
            pDay: Weekday = day,
            pSlot: number = slot,
          ) => {
            const pSk = slotKey(pDay, pSlot);
            const tState = teacherStates.get(t.id)!;
            const gc = subj.grade_configs.find((g) => g.grade_level === targetCls.grade_level);
            const cat = gc?.category_override ?? subj.category;
            const ag = isAgAssignment(subj, targetCls.grade_level);
            const slotAlreadyCounted = targetState.slots.has(pSk);

            entries.push({
              class_id: targetCls.id,
              subject_id: subj.id,
              teacher_id: t.id,
              day: pDay,
              slot: pSlot,
              is_double_staffed: false,
              class_name: targetCls.name,
              subject_name: subj.name,
              teacher_abbreviation: t.abbreviation,
              teacher_name: `${t.first_name} ${t.last_name}`,
            });

            if (countTeacherHour) {
              tState.assignedHours++;
              if (cat === "main") tState.mainHours++;
              else if (cat === "activity") tState.agHours++;
              else tState.minorHours++;
            }
            tState.busySlots.add(pSk);
            if (!slotAlreadyCounted) {
              targetState.slots.add(pSk);
              targetState.slotsPerDay.set(pDay, (targetState.slotsPerDay.get(pDay) ?? 0) + 1);
              if (!ag) {
                targetState.nonAgSlotsPerDay.set(
                  pDay,
                  (targetState.nonAgSlotsPerDay.get(pDay) ?? 0) + 1,
                );
                targetState.nonAgSlots.add(pSk);
              }
            }
            targetState.hoursAssigned.set(
              subj.id,
              (targetState.hoursAssigned.get(subj.id) ?? 0) + 1,
            );
            const sdKey = `${subj.id}-${pDay}`;
            if (!targetState.subjectDaySlots.has(sdKey))
              targetState.subjectDaySlots.set(sdKey, new Set());
            targetState.subjectDaySlots.get(sdKey)!.add(pSlot);
            if (!subjectGlobalSlots.has(subj.id)) subjectGlobalSlots.set(subj.id, new Set());
            subjectGlobalSlots.get(subj.id)!.add(pSk);
          };

          // Place the primary lesson (leader class)
          recordPlacement(cls, classState, subject, teacher, true);

          // ── Place follower classes (coupled group, same teacher, one hour credit) ──
          for (const { cls: fCls, state: fState } of followerClasses) {
            recordPlacement(fCls, fState, subject, teacher, false);
            // Decrement the follower assignment's remaining count
            const fAssignment = assignments.find(
              (a) => a.cls.id === fCls.id && a.subject.id === subject.id,
            );
            if (fAssignment) fAssignment.remaining--;
          }

          // ── Place all partner subjects ────────────────────────────────────────
          if (partnerIds.length > 0) {
            // Coupled partners: place for ALL of the partner's coupled classes with one teacher
            for (const [pId, pTeacher] of coupledPartnerTeachers) {
              const pSubj = subjects.find((s) => s.id === pId)!;
              const pGroupIds = pSubj.coupled_class_ids.filter(
                (id) => !pSubj.excluded_class_ids.includes(id),
              );
              let firstPlacement = true;
              for (const cId of pGroupIds) {
                const cCls = classes.find((c) => c.id === cId);
                const cState = classStates.get(cId);
                if (!cCls || !cState) continue;
                // Fixed-aware pick: a trainee consumes its fixed independent assignment, regular
                // teachers only the residual. Skip the class if nothing consumable.
                const pAss = pickPartnerAssignment(cId, pId, pTeacher);
                if (!pAss) continue;
                const pCsKey = `${cId}-${pId}`;
                if (!pTeacher.is_trainee && !classSubjectTeacher.has(pCsKey))
                  classSubjectTeacher.set(pCsKey, pTeacher.id);
                recordPlacement(cCls, cState, pSubj, pTeacher, firstPlacement);
                pAss.remaining--;
                firstPlacement = false;
              }
            }

            // Uncoupled partners: per-class placement (leader + each follower)
            for (const pId of partnerIds) {
              const partnerSubject = subjects.find((s) => s.id === pId);
              if (!partnerSubject || partnerSubject.coupled_class_ids.length > 0) continue; // coupled handled above

              // Leader class
              const pTeacher = leaderPartnerTeachers.get(pId);
              if (pTeacher) {
                const pAss = pickPartnerAssignment(cls.id, pId, pTeacher);
                if (pAss) {
                  const pCsKey = `${cls.id}-${pId}`;
                  if (!pTeacher.is_trainee && !classSubjectTeacher.has(pCsKey))
                    classSubjectTeacher.set(pCsKey, pTeacher.id);
                  recordPlacement(cls, classState, partnerSubject, pTeacher, true);
                  pAss.remaining--;
                }
              }

              // Follower classes
              for (const { cls: fCls, state: fState } of followerClasses) {
                const fPT = followerPartnerTeachers.get(fCls.id)?.get(pId);
                if (!fPT) continue;
                const fPAss = pickPartnerAssignment(fCls.id, pId, fPT);
                if (!fPAss) continue;
                const fPCsKey = `${fCls.id}-${pId}`;
                if (!fPT.is_trainee && !classSubjectTeacher.has(fPCsKey))
                  classSubjectTeacher.set(fPCsKey, fPT.id);
                recordPlacement(fCls, fState, partnerSubject, fPT, true);
                fPAss.remaining--;
              }
            }
          }

          assignment.remaining--;

          // ── Greedy double period ────────────────────────────────────────────────
          // Main subjects whose (designated) teacher serves several classes benefit
          // from two consecutive hours: the teacher banks a double in one class and is
          // free for the other class the rest of the day (mirrors real-world plans).
          // Only for simple subjects: uncoupled, no uncoupled partners, doubles allowed,
          // at most one double per day (skip if an adjacent earlier hour exists).
          if (
            assignment.remaining > 0 &&
            !isAg &&
            !isBoundary &&
            !subject.no_double_periods &&
            !subject.no_repeat_per_day &&
            subject.coupled_class_ids.length === 0 &&
            subject.parallel_partner_subject_ids.every(
              (pid) => (subjects.find((s) => s.id === pid)?.coupled_class_ids.length ?? 0) > 0,
            )
          ) {
            const dSlot = slot + 1;
            const dSk = slotKey(day, dSlot);
            const ts = teacherStates.get(teacher.id)!;
            const dayReserved = classBoundaryReservedDays.get(cls.id);
            const dblBoundaryPending =
              dayReserved?.has(day) &&
              assignments.some(
                (a) =>
                  a.cls.id === cls.id &&
                  a.remaining > 0 &&
                  !isAgAssignment(a.subject, a.gradeLevel) &&
                  a.subject.must_be_boundary &&
                  a.subject.coupled_class_ids.length === 0,
              );
            const dblEffMax = dblBoundaryPending ? gradeMaxSlot - 1 : gradeMaxSlot;
            const dblSubjDay =
              classState.subjectDaySlots.get(`${subject.id}-${day}`) ?? new Set<number>();
            const dblGlobal = subjectGlobalSlots.get(subject.id);
            const dblExcl = mutualExclusions.get(subject.id);
            const dblParallelBlocked =
              (subject.no_parallel_classes && !!dblGlobal?.has(dSk)) ||
              !!(dblExcl && [...dblExcl].some((id) => subjectGlobalSlots.get(id)?.has(dSk)));
            if (
              dSlot <= gradeMaxSlot &&
              (classState.slotsPerDay.get(day) ?? 0) < dblEffMax &&
              (subject.allowed_slots.length === 0 || subject.allowed_slots.includes(dSlot)) &&
              !classState.slots.has(dSk) &&
              !wouldViolateDoublePeriodRule(dblSubjDay, dSlot, subject.no_double_periods) &&
              !ts.busySlots.has(dSk) &&
              isTeacherAvailableAtSlot(teacher, dSlot) &&
              (lockedTeacherId === teacher.id
                ? effectiveHours(teacher) > ts.assignedHours
                : hasFreeCapacity(teacher, csKey)) &&
              !dblParallelBlocked
            ) {
              recordPlacement(cls, classState, subject, teacher, true, day, dSlot);
              assignment.remaining--;
            }
          }

          placed = true;
          break;
        }

        if (placed) mainLoopProgress = true;
        else if (lockedTeacherId !== undefined && assignment.fixedTeacherId === undefined) {
          assignment.deferrals = (assignment.deferrals ?? 0) + 1;
        }
      }
    }
  } // end while (mainLoopProgress)

  // Diagnose why an assignment could not be placed (called only for unresolved warnings).
  const diagnoseFailure = (assignment: {
    cls: SchoolClass;
    subject: Subject;
    remaining: number;
    gradeLevel: GradeLevel;
    fixedTeacherId?: number;
  }): string => {
    const { cls: dCls, subject: dSubj } = assignment;
    const dState = classStates.get(dCls.id)!;
    const dGradeMax = maxHoursPerDayByGrade.get(dCls.grade_level) ?? 6;
    const dGradeMin = minHoursPerDayByGrade.get(dCls.grade_level) ?? 4;
    const dIsAg = isAgAssignment(dSubj, dCls.grade_level);
    const dCsKey = `${dCls.id}-${dSubj.id}`;
    const dLockedId = assignment.fixedTeacherId ?? classSubjectTeacher.get(dCsKey);
    const dAllowedDays = getSubjectAllowedDays(dSubj);
    const dAllowedSlots = getSubjectAllowedSlots(dSubj, dGradeMax);

    const eligible = (assignment.fixedTeacherId !== undefined ? allTeachers : teachers).filter(
      (t) => {
        if (dLockedId !== undefined) return t.id === dLockedId;
        return canTeachSubject(t, dSubj.id);
      },
    );
    if (eligible.length === 0) return "Keine Lehrkraft für dieses Fach konfiguriert.";

    const withCapacity = eligible.filter(
      (t) => effectiveHours(t) > (teacherStates.get(t.id)?.assignedHours ?? 0),
    );
    if (withCapacity.length === 0) {
      const abbrs = eligible.map((t) => t.abbreviation).join(", ");
      return `Lehrkraft-Kapazität erschöpft (${abbrs}).`;
    }

    let anyValidDay = false;
    let anyFreeClassSlot = false;
    let anyFreeTeacherSlot = false;
    let blockedByParallel = false;

    for (const day of dAllowedDays) {
      const dayTotal = dState.slotsPerDay.get(day) ?? 0;
      if (dayTotal >= dGradeMax) continue;
      if (dIsAg) {
        const nonAg = dState.nonAgSlotsPerDay.get(day) ?? 0;
        if (nonAg < dGradeMin) continue;
      }
      anyValidDay = true;

      for (const slot of dAllowedSlots) {
        const sk = slotKey(day, slot);
        if (dState.slots.has(sk)) continue;
        anyFreeClassSlot = true;

        const globalSlots = subjectGlobalSlots.get(dSubj.id);
        const excluded = mutualExclusions.get(dSubj.id);
        const isParallelBlocked =
          (dSubj.no_parallel_classes && !!globalSlots?.has(sk)) ||
          !!(excluded && [...excluded].some((id) => subjectGlobalSlots.get(id)?.has(sk)));
        if (isParallelBlocked) {
          blockedByParallel = true;
          continue;
        }

        for (const t of withCapacity) {
          const ts = teacherStates.get(t.id)!;
          if (
            isTeacherAvailableOnDay(t, day) &&
            isTeacherAvailableAtSlot(t, slot) &&
            !ts.busySlots.has(sk)
          ) {
            anyFreeTeacherSlot = true;
            break;
          }
        }
        if (anyFreeTeacherSlot) break;
      }
      if (anyFreeTeacherSlot) break;
    }

    if (!anyValidDay) {
      return dIsAg
        ? "Kein Wochentag hat genug Pflicht-Stunden für AG-Platzierung (Minimum noch nicht erreicht)."
        : "Keine erlaubten Wochentage mehr verfügbar (alle voll belegt).";
    }
    if (!anyFreeClassSlot && blockedByParallel)
      return "Alle verfügbaren Slots durch Parallelunterricht-Einschränkung blockiert.";
    if (!anyFreeClassSlot)
      return "Alle erlaubten Unterrichtsstunden für diese Klasse sind bereits belegt.";
    if (blockedByParallel)
      return `Lehrkraft (${withCapacity.map((t) => t.abbreviation).join(", ")}) zur selben Zeit anderweitig verplant; freie Slots durch Parallelunterricht blockiert.`;
    return `Lehrkraft (${withCapacity.map((t) => t.abbreviation).join(", ")}) zur selben Zeit in einer anderen Klasse eingeplant.`;
  };

  // Warning emission happens AFTER the repair and backtracking passes (see
  // emitUnplacedWarnings below) so that repaired hours no longer produce warnings
  // and the multi-attempt loop in generateTimetable optimises on the true result.
  const getUnplacedAssignments = () =>
    assignments.filter((assignment) => {
      if (assignment.remaining <= 0) return false;
      const { cls, subject } = assignment;
      if (coupledFollowers.has(`${cls.id}-${subject.id}`)) return false;
      // Only warn for assignments that are responsible for placing themselves
      // (partners driven by a lower-ID subject emit no independent warning).
      if (subject.parallel_partner_subject_ids.length > 0) {
        const drivingPartner = subjects.find(
          (s) => s.id < subject.id && s.parallel_partner_subject_ids.includes(subject.id),
        );
        if (drivingPartner) {
          const thisCoupled = subject.coupled_class_ids.length > 0;
          const partnerCoupled = drivingPartner.coupled_class_ids.length > 0;
          if (!(thisCoupled && !partnerCoupled)) return false;
        }
      }
      return true;
    });
  const emitUnplacedWarnings = () => {
    for (const assignment of getUnplacedAssignments()) {
      const { cls, subject } = assignment;
      const reason = diagnoseFailure(assignment);
      warn(
        `Klasse "${cls.name}", Fach "${subject.name}": ${assignment.remaining} Stunde(n) nicht einplanbar. ${reason}`,
        PENALTY.unplacedHour * assignment.remaining,
      );
    }
  };

  // ── Repair phase ──────────────────────────────────────────────────────────────
  // For each still-unplaced assignment, try to free up a valid slot by moving a
  // blocking entry (the teacher's existing lesson at that slot) to another location.
  // Runs up to 5 rounds or until no further progress can be made.

  type DraftEntry = Omit<TimetableEntry, "id" | "timetable_id">;
  interface PlannedLesson {
    cls: SchoolClass;
    subject: Subject;
    day: Weekday;
    slot: number;
  }
  const subjectById = new Map(subjects.map((s) => [s.id, s]));

  // Counts free periods and boundary lessons that ended up inside the day.
  const countDayDefects = (
    cls: SchoolClass,
    lessons: { subject: Subject; slot: number }[],
  ): number => {
    if (lessons.length === 0) return 0;
    const slots = new Set(lessons.map((l) => l.slot));
    const first = Math.min(...slots);
    const last = Math.max(...slots);
    const gaps = cls.allow_free_periods ? 0 : last - first + 1 - slots.size;
    const interior = lessons.filter(
      (l) => l.slot !== first && l.slot !== last && needsBoundary(l.subject, cls.grade_level),
    ).length;
    return gaps + interior;
  };

  const lessonsClash = (a: PlannedLesson, subjectId: number, classId: number): boolean =>
    (a.subject.no_parallel_classes && subjectId === a.subject.id && classId !== a.cls.id) ||
    !!mutualExclusions.get(a.subject.id)?.has(subjectId);

  // Single source of truth for every change made after the main loop: returns true if
  // taking `removed` out and putting `added` in keeps all subject and class rules.
  // Existing defects are tolerated, but no change may add a new one.
  const changeKeepsRules = (removed: DraftEntry[], added: PlannedLesson[]): boolean => {
    for (const a of added) {
      const gradeMax = maxHoursPerDayByGrade.get(a.cls.grade_level) ?? 6;
      if (!getSubjectAllowedDays(a.subject).includes(a.day)) return false;
      if (!getSubjectAllowedSlots(a.subject, gradeMax).includes(a.slot)) return false;
      for (const e of entries) {
        if (e.day !== a.day || e.slot !== a.slot || removed.includes(e)) continue;
        if (lessonsClash(a, e.subject_id, e.class_id)) return false;
      }
      for (const o of added) {
        if (o === a || o.day !== a.day || o.slot !== a.slot) continue;
        if (lessonsClash(a, o.subject.id, o.cls.id)) return false;
      }
    }

    const affected = new Set([
      ...removed.map((e) => `${e.class_id}-${e.day}`),
      ...added.map((a) => `${a.cls.id}-${a.day}`),
    ]);
    let defectDelta = 0;
    for (const key of affected) {
      const [classId, day] = key.split("-").map(Number);
      const cls = classStates.get(classId)!.cls;
      const before: { subject: Subject; slot: number }[] = [];
      const after: { subject: Subject; slot: number }[] = [];
      for (const e of entries) {
        if (e.class_id !== classId || e.day !== day) continue;
        const lesson = { subject: subjectById.get(e.subject_id)!, slot: e.slot };
        before.push(lesson);
        if (!removed.includes(e)) after.push(lesson);
      }
      for (const a of added) {
        if (a.cls.id !== classId || a.day !== day) continue;
        const sameSubject = new Set(
          after.filter((l) => l.subject.id === a.subject.id).map((l) => l.slot),
        );
        if (a.subject.no_repeat_per_day && sameSubject.size > 0) return false;
        if (wouldViolateDoublePeriodRule(sameSubject, a.slot, a.subject.no_double_periods))
          return false;
        after.push({ subject: a.subject, slot: a.slot });
      }
      if (
        new Set(after.map((l) => l.slot)).size > (maxHoursPerDayByGrade.get(cls.grade_level) ?? 6)
      )
        return false;
      defectDelta += countDayDefects(cls, after) - countDayDefects(cls, before);
    }
    return defectDelta <= 0;
  };

  // An entry is co-located when another entry of the same class sits at the same
  // (day, slot) — a placed partner pair (Deutsch | LMS) or a shared coupled slot
  // (Mathe | LMS). Moving one of them would strand the other, so repair and
  // backtracking must not relocate such entries. Entries of partner-capable
  // subjects WITHOUT an actual co-located companion are safe to move (this matters:
  // a blanket partner-guard made every Deutsch lesson in grade 1 immovable).
  const isEntryCoLocated = (e: Omit<TimetableEntry, "id" | "timetable_id">): boolean =>
    entries.some(
      (e2) => e2 !== e && e2.class_id === e.class_id && e2.day === e.day && e2.slot === e.slot,
    );

  // Standalone record helper used by the repair phase (takes explicit day/slot).
  const repairRecord = (
    targetCls: SchoolClass,
    targetState: ClassState,
    subj: Subject,
    t: Teacher,
    rDay: Weekday,
    rSlot: number,
    countTeacherHour: boolean,
  ) => {
    const rSk = slotKey(rDay, rSlot);
    const tState = teacherStates.get(t.id)!;
    const gc = subj.grade_configs.find((g) => g.grade_level === targetCls.grade_level);
    const cat = gc?.category_override ?? subj.category;
    const ag = isAgAssignment(subj, targetCls.grade_level);
    entries.push({
      class_id: targetCls.id,
      subject_id: subj.id,
      teacher_id: t.id,
      day: rDay,
      slot: rSlot,
      is_double_staffed: false,
      class_name: targetCls.name,
      subject_name: subj.name,
      teacher_abbreviation: t.abbreviation,
      teacher_name: `${t.first_name} ${t.last_name}`,
    });
    if (countTeacherHour) {
      tState.assignedHours++;
      if (cat === "main") tState.mainHours++;
      else if (cat === "activity") tState.agHours++;
      else tState.minorHours++;
    }
    tState.busySlots.add(rSk);
    // Lessons of one class at the same time (e.g. Religion | Philosophie) fill one slot
    if (!targetState.slots.has(rSk)) {
      targetState.slotsPerDay.set(rDay, (targetState.slotsPerDay.get(rDay) ?? 0) + 1);
    }
    targetState.slots.add(rSk);
    if (!ag && !targetState.nonAgSlots.has(rSk)) {
      targetState.nonAgSlotsPerDay.set(rDay, (targetState.nonAgSlotsPerDay.get(rDay) ?? 0) + 1);
      targetState.nonAgSlots.add(rSk);
    }
    targetState.hoursAssigned.set(subj.id, (targetState.hoursAssigned.get(subj.id) ?? 0) + 1);
    const sdKey = `${subj.id}-${rDay}`;
    if (!targetState.subjectDaySlots.has(sdKey)) targetState.subjectDaySlots.set(sdKey, new Set());
    targetState.subjectDaySlots.get(sdKey)!.add(rSlot);
    if (!subjectGlobalSlots.has(subj.id)) subjectGlobalSlots.set(subj.id, new Set());
    subjectGlobalSlots.get(subj.id)!.add(rSk);
  };

  // Take over the plan of the local search. Second teachers are attached further below,
  // because the steps in between may still move lessons.
  const plannedCompanions: PlannedCompanion[] = [];
  for (const hour of plannedHours ?? []) {
    const { cls, subject, fixedTeacherId } = hour.assignment;
    const teacher = teacherStates.get(hour.teacherId)!.teacher;
    repairRecord(
      cls,
      classStates.get(cls.id)!,
      subject,
      teacher,
      hour.day,
      hour.slot,
      hour.countsTeacherHour,
    );
    hour.assignment.remaining--;
    if (fixedTeacherId === undefined)
      classSubjectTeacher.set(`${cls.id}-${subject.id}`, teacher.id);
    if (hour.second) plannedCompanions.push({ entry: entries[entries.length - 1], ...hour.second });
  }

  for (let repairRound = 0; repairRound < 10; repairRound++) {
    let anyProgress = false;

    for (const assignment of shuffle(assignments.slice())) {
      if (assignment.remaining <= 0) continue;
      if (coupledFollowers.has(`${assignment.cls.id}-${assignment.subject.id}`)) continue;

      const { cls, subject } = assignment;
      // Coupled groups need every class at once — placing only the leader class here
      // would silently drop the lesson for the others.
      if (subject.coupled_class_ids.length > 0) continue;
      const classState = classStates.get(cls.id)!;
      const gradeMaxSlot = maxHoursPerDayByGrade.get(cls.grade_level) ?? 6;
      const allowedDays = getSubjectAllowedDays(subject);
      const allowedSlots = getSubjectAllowedSlots(subject, gradeMaxSlot);
      const isAg = isAgAssignment(subject, cls.grade_level);
      const isBoundary = !isAg && subject.must_be_boundary;
      const csKey = `${cls.id}-${subject.id}`;
      const lockedTeacherId = assignment.fixedTeacherId ?? classSubjectTeacher.get(csKey);
      const isFixed = assignment.fixedTeacherId !== undefined;
      const repairPool = isFixed ? allTeachers : teachers;

      let placed = false;

      for (const targetDay of shuffle(allowedDays)) {
        if (placed) break;
        const totalDayCount = classState.slotsPerDay.get(targetDay) ?? 0;
        if (totalDayCount >= gradeMaxSlot) continue;
        const sdKey = `${subject.id}-${targetDay}`;
        if (
          subject.no_repeat_per_day &&
          (classState.subjectDaySlots.get(sdKey) ?? new Set()).size > 0
        )
          continue;

        // Determine candidate target slots (mirrors main-loop logic)
        const targetSlots: number[] = [];
        if (isBoundary || isAg) {
          // AGs require the day to already have enough non-AG lessons (same rule as main loop)
          if (isAg) {
            const nonAgCount = classState.nonAgSlotsPerDay.get(targetDay) ?? 0;
            const gradeMin = minHoursPerDayByGrade.get(cls.grade_level) ?? 4;
            if (nonAgCount < gradeMin) continue;
          }
          const dayNums: number[] = [];
          for (const key of classState.slots) {
            const [d, s] = key.split("-").map(Number);
            if (d === targetDay) dayNums.push(s);
          }
          if (dayNums.length === 0) {
            // AGs cannot be placed on a day with no existing lessons (they need a boundary to attach to)
            if (!isAg && allowedSlots.includes(1)) targetSlots.push(1);
          } else {
            const minS = Math.min(...dayNums);
            const maxS = Math.max(...dayNums);
            if (minS - 1 >= 1 && allowedSlots.includes(minS - 1)) targetSlots.push(minS - 1);
            if (maxS + 1 <= gradeMaxSlot && allowedSlots.includes(maxS + 1))
              targetSlots.push(maxS + 1);
          }
        } else {
          // changeKeepsRules rejects slots that would leave a free period
          targetSlots.push(...allowedSlots);
        }

        for (const targetSlot of targetSlots) {
          if (placed) break;
          const targetSk = slotKey(targetDay, targetSlot);
          const lesson: PlannedLesson = { cls, subject, day: targetDay, slot: targetSlot };

          // Case D: target slot is occupied by a different subject for this class.
          // Try to move that blocking class entry to an alternative slot, then place here.
          if (classState.slots.has(targetSk)) {
            const dBlockIdx = entries.findIndex(
              (e) => e.class_id === cls.id && e.day === targetDay && e.slot === targetSlot,
            );
            if (dBlockIdx < 0) continue;
            const dBlock = entries[dBlockIdx];
            const dSubj = subjects.find((s) => s.id === dBlock.subject_id);
            if (!dSubj) continue;
            if (dSubj.coupled_class_ids.length > 0) continue;
            if (isEntryCoLocated(dBlock)) continue;
            const dTeacher = teachers.find((t) => t.id === dBlock.teacher_id);
            if (!dTeacher) continue;
            const dTState = teacherStates.get(dTeacher.id)!;
            const dAllowedDays = getSubjectAllowedDays(dSubj);
            const dAllowedSlots = getSubjectAllowedSlots(dSubj, gradeMaxSlot);
            // Require a teacher for U at targetSk (check before committing to the move).
            // Fixed assignments (independent trainee hours) never fall back to another teacher.
            const uTeacher =
              shuffle(repairPool).find((t) => {
                if (lockedTeacherId !== undefined && t.id !== lockedTeacherId) return false;
                if (!canTeachSubject(t, subject.id)) return false;
                const ts = teacherStates.get(t.id)!;
                if (effectiveHours(t) <= ts.assignedHours) return false;
                if (!isTeacherAvailableOnDay(t, targetDay)) return false;
                if (!isTeacherAvailableAtSlot(t, targetSlot)) return false;
                return !ts.busySlots.has(targetSk) || t.id === dTeacher.id;
              }) ??
              (isFixed
                ? undefined
                : shuffle(teachers).find((t) => {
                    if (!canTeachSubject(t, subject.id)) return false;
                    const ts = teacherStates.get(t.id)!;
                    if (effectiveHours(t) <= ts.assignedHours) return false;
                    if (!isTeacherAvailableOnDay(t, targetDay)) return false;
                    if (!isTeacherAvailableAtSlot(t, targetSlot)) return false;
                    return !ts.busySlots.has(targetSk) || t.id === dTeacher.id;
                  }));
            if (!uTeacher) continue;
            let dMoved = false;
            outerD: for (const altDay of shuffle(dAllowedDays)) {
              for (const altSlot of dAllowedSlots) {
                if (altDay === targetDay && altSlot === targetSlot) continue;
                const altSk = slotKey(altDay, altSlot);
                if (classState.slots.has(altSk)) continue;
                if (dTState.busySlots.has(altSk)) continue;
                if (altSlot > gradeMaxSlot) continue;
                if ((classState.slotsPerDay.get(altDay) ?? 0) >= gradeMaxSlot) continue;
                if (!isTeacherAvailableOnDay(dTeacher, altDay)) continue;
                if (!isTeacherAvailableAtSlot(dTeacher, altSlot)) continue;
                if (
                  !changeKeepsRules(
                    [dBlock],
                    [{ cls, subject: dSubj, day: altDay, slot: altSlot }, lesson],
                  )
                )
                  continue;
                // Also ensure uTeacher is free at targetSk after the move
                if (uTeacher.id === dTeacher.id && altSk === targetSk) continue; // can't move to same spot we need
                const uTs = teacherStates.get(uTeacher.id)!;
                if (uTeacher.id !== dTeacher.id && uTs.busySlots.has(targetSk)) continue;
                // Perform the move of the blocking class entry
                const dFromSk = slotKey(dBlock.day as Weekday, dBlock.slot);
                const dIsAg = isAgAssignment(dSubj, cls.grade_level);
                dTState.busySlots.delete(dFromSk);
                classState.slots.delete(dFromSk);
                classState.slotsPerDay.set(
                  dBlock.day as Weekday,
                  Math.max(0, (classState.slotsPerDay.get(dBlock.day as Weekday) ?? 0) - 1),
                );
                if (!dIsAg)
                  classState.nonAgSlotsPerDay.set(
                    dBlock.day as Weekday,
                    Math.max(0, (classState.nonAgSlotsPerDay.get(dBlock.day as Weekday) ?? 0) - 1),
                  );
                const dOldSdk = `${dSubj.id}-${dBlock.day}`;
                classState.subjectDaySlots.get(dOldSdk)?.delete(dBlock.slot);
                subjectGlobalSlots.get(dSubj.id)?.delete(dFromSk);
                entries[dBlockIdx] = { ...entries[dBlockIdx], day: altDay, slot: altSlot };
                dTState.busySlots.add(altSk);
                classState.slots.add(altSk);
                classState.slotsPerDay.set(altDay, (classState.slotsPerDay.get(altDay) ?? 0) + 1);
                if (!dIsAg)
                  classState.nonAgSlotsPerDay.set(
                    altDay,
                    (classState.nonAgSlotsPerDay.get(altDay) ?? 0) + 1,
                  );
                const dNewSdk = `${dSubj.id}-${altDay}`;
                if (!classState.subjectDaySlots.has(dNewSdk))
                  classState.subjectDaySlots.set(dNewSdk, new Set());
                classState.subjectDaySlots.get(dNewSdk)!.add(altSlot);
                if (!subjectGlobalSlots.has(dSubj.id)) subjectGlobalSlots.set(dSubj.id, new Set());
                subjectGlobalSlots.get(dSubj.id)!.add(altSk);
                // Place the unplaced assignment at the now-free slot
                repairRecord(cls, classState, subject, uTeacher, targetDay, targetSlot, true);
                if (!isFixed) classSubjectTeacher.set(csKey, uTeacher.id);
                assignment.remaining--;
                placed = true;
                anyProgress = true;
                dMoved = true;
                break outerD;
              }
            }
            if (dMoved) break;
            continue; // class slot still occupied, skip
          }

          // Find eligible teachers (respects existing lock, or any eligible if unlocked)
          const repairEligible = shuffle(repairPool).filter((t) => {
            if (lockedTeacherId !== undefined && t.id !== lockedTeacherId) return false;
            if (!canTeachSubject(t, subject.id)) return false;
            if (!isTeacherAvailableOnDay(t, targetDay)) return false;
            if (!isTeacherAvailableAtSlot(t, targetSlot)) return false;
            return true;
          });
          // Expand to all eligible if locked teacher isn't available here.
          // Fixed assignments (independent trainee hours) never expand to other teachers.
          const allEligible =
            repairEligible.length > 0 || isFixed
              ? repairEligible
              : shuffle(teachers).filter((t) => {
                  if (!canTeachSubject(t, subject.id)) return false;
                  if (!isTeacherAvailableOnDay(t, targetDay)) return false;
                  if (!isTeacherAvailableAtSlot(t, targetSlot)) return false;
                  return true;
                });

          const fitsDirectly = changeKeepsRules([], [lesson]);

          for (const repairTeacher of allEligible) {
            const rtState = teacherStates.get(repairTeacher.id)!;

            // Case A: teacher is free AND has capacity → direct placement
            if (
              fitsDirectly &&
              effectiveHours(repairTeacher) > rtState.assignedHours &&
              !rtState.busySlots.has(targetSk)
            ) {
              repairRecord(cls, classState, subject, repairTeacher, targetDay, targetSlot, true);
              if (!isFixed) classSubjectTeacher.set(csKey, repairTeacher.id);
              assignment.remaining--;
              placed = true;
              anyProgress = true;
              break;
            }

            // Case B: teacher is busy → try to move the blocking entry
            if (
              rtState.busySlots.has(targetSk) &&
              effectiveHours(repairTeacher) > rtState.assignedHours
            ) {
              const blockIdx = entries.findIndex(
                (e) =>
                  e.teacher_id === repairTeacher.id && e.day === targetDay && e.slot === targetSlot,
              );
              if (blockIdx < 0) continue;
              const block = entries[blockIdx];

              const blockSubject = subjects.find((s) => s.id === block.subject_id);
              const blockClass = classes.find((c) => c.id === block.class_id);
              if (!blockSubject || !blockClass) continue;
              // Don't disturb coupled entries or actually co-located pairs
              if (blockSubject.coupled_class_ids.length > 0) continue;
              if (isEntryCoLocated(block)) continue;

              const blockClassState = classStates.get(blockClass.id)!;
              const blockGradeMax = maxHoursPerDayByGrade.get(blockClass.grade_level) ?? 6;
              const blockAllowedDays = getSubjectAllowedDays(blockSubject);
              const blockAllowedSlots = getSubjectAllowedSlots(blockSubject, blockGradeMax);

              let altFound = false;
              outer: for (const altDay of shuffle(blockAllowedDays)) {
                for (const altSlot of blockAllowedSlots) {
                  if (altDay === targetDay && altSlot === targetSlot) continue;
                  const altSk = slotKey(altDay, altSlot);
                  if (blockClassState.slots.has(altSk)) continue;
                  if (rtState.busySlots.has(altSk)) continue;
                  if (altSlot > blockGradeMax) continue;
                  if ((blockClassState.slotsPerDay.get(altDay) ?? 0) >= blockGradeMax) continue;
                  if (!isTeacherAvailableOnDay(repairTeacher, altDay)) continue;
                  if (!isTeacherAvailableAtSlot(repairTeacher, altSlot)) continue;
                  if (
                    !changeKeepsRules(
                      [block],
                      [
                        { cls: blockClass, subject: blockSubject, day: altDay, slot: altSlot },
                        lesson,
                      ],
                    )
                  )
                    continue;

                  // Perform the move
                  const fromSk = slotKey(block.day as Weekday, block.slot);
                  const blockAg = isAgAssignment(blockSubject, blockClass.grade_level);
                  rtState.busySlots.delete(fromSk);
                  blockClassState.slots.delete(fromSk);
                  blockClassState.slotsPerDay.set(
                    block.day as Weekday,
                    Math.max(0, (blockClassState.slotsPerDay.get(block.day as Weekday) ?? 0) - 1),
                  );
                  if (!blockAg)
                    blockClassState.nonAgSlotsPerDay.set(
                      block.day as Weekday,
                      Math.max(
                        0,
                        (blockClassState.nonAgSlotsPerDay.get(block.day as Weekday) ?? 0) - 1,
                      ),
                    );
                  const oldSdKey = `${blockSubject.id}-${block.day}`;
                  blockClassState.subjectDaySlots.get(oldSdKey)?.delete(block.slot);
                  subjectGlobalSlots.get(blockSubject.id)?.delete(fromSk);

                  entries[blockIdx] = { ...entries[blockIdx], day: altDay, slot: altSlot };

                  rtState.busySlots.add(altSk);
                  blockClassState.slots.add(altSk);
                  blockClassState.slotsPerDay.set(
                    altDay,
                    (blockClassState.slotsPerDay.get(altDay) ?? 0) + 1,
                  );
                  if (!blockAg)
                    blockClassState.nonAgSlotsPerDay.set(
                      altDay,
                      (blockClassState.nonAgSlotsPerDay.get(altDay) ?? 0) + 1,
                    );
                  const newSdKey = `${blockSubject.id}-${altDay}`;
                  if (!blockClassState.subjectDaySlots.has(newSdKey))
                    blockClassState.subjectDaySlots.set(newSdKey, new Set());
                  blockClassState.subjectDaySlots.get(newSdKey)!.add(altSlot);
                  if (!subjectGlobalSlots.has(blockSubject.id))
                    subjectGlobalSlots.set(blockSubject.id, new Set());
                  subjectGlobalSlots.get(blockSubject.id)!.add(altSk);

                  altFound = true;
                  break outer;
                }
              }
              if (!altFound) continue;

              // Place the unplaced assignment at the now-free slot
              repairRecord(cls, classState, subject, repairTeacher, targetDay, targetSlot, true);
              if (!isFixed) classSubjectTeacher.set(csKey, repairTeacher.id);
              assignment.remaining--;
              placed = true;
              anyProgress = true;
              break;
            }

            // Case C does not apply to fixed assignments: it would reassign one of the
            // the trainee's own (fixed) lessons to another teacher to free capacity.
            if (isFixed) continue;

            // Case C: teacher is free at this slot but has hit their hours_per_week cap.
            // Try to free one capacity unit by reassigning one of their existing entries
            // to a different eligible teacher — leaving room to place the unplaced assignment.
            if (
              fitsDirectly &&
              !rtState.busySlots.has(targetSk) &&
              effectiveHours(repairTeacher) <= rtState.assignedHours
            ) {
              // Find an entry taught by repairTeacher that a different teacher could cover.
              let swapDone = false;
              for (let eIdx = 0; eIdx < entries.length; eIdx++) {
                if (placed) break;
                const e = entries[eIdx];
                if (e.teacher_id !== repairTeacher.id) continue;
                const eSubj = subjects.find((s) => s.id === e.subject_id);
                const eCls = classes.find((c) => c.id === e.class_id);
                if (!eSubj || !eCls) continue;
                // Coupled entries need ONE teacher for the whole group — never swap.
                // Partner entries may swap teachers freely: the entry stays at its slot,
                // and the busySlots check below keeps the two partner teachers distinct.
                if (eSubj.coupled_class_ids.length > 0) continue;
                const eSk = slotKey(e.day as Weekday, e.slot);
                // Find an alternative teacher who can take over this entry
                const altT = shuffle(teachers).find((t2) => {
                  if (t2.id === repairTeacher.id) return false;
                  if (!isSubjectAllowedForClass(t2, e.subject_id, e.class_id)) return false;
                  const t2s = teacherStates.get(t2.id)!;
                  if (effectiveHours(t2) <= t2s.assignedHours) return false;
                  if (!isTeacherAvailableOnDay(t2, e.day as Weekday)) return false;
                  if (!isTeacherAvailableAtSlot(t2, e.slot)) return false;
                  return !t2s.busySlots.has(eSk);
                });
                if (!altT) continue;
                // Perform the teacher swap on this entry
                const altTs = teacherStates.get(altT.id)!;
                const eGc = eSubj.grade_configs.find((g) => g.grade_level === eCls.grade_level);
                const eCat = eGc?.category_override ?? eSubj.category;
                const eIsAg = isAgAssignment(eSubj, eCls.grade_level);
                // Deduct from repairTeacher
                rtState.assignedHours--;
                if (eCat === "main") rtState.mainHours--;
                else if (eIsAg) rtState.agHours--;
                else rtState.minorHours--;
                rtState.busySlots.delete(eSk);
                // Add to altT
                altTs.assignedHours++;
                if (eCat === "main") altTs.mainHours++;
                else if (eIsAg) altTs.agHours++;
                else altTs.minorHours++;
                altTs.busySlots.add(eSk);
                // Update entry and lock
                entries[eIdx] = {
                  ...entries[eIdx],
                  teacher_id: altT.id,
                  teacher_abbreviation: altT.abbreviation,
                  teacher_name: `${altT.first_name} ${altT.last_name}`,
                };
                const eCsKey = `${e.class_id}-${e.subject_id}`;
                if (classSubjectTeacher.get(eCsKey) === repairTeacher.id) {
                  classSubjectTeacher.set(eCsKey, altT.id);
                }
                swapDone = true;
                // Now repairTeacher has capacity — place the unplaced assignment
                repairRecord(cls, classState, subject, repairTeacher, targetDay, targetSlot, true);
                classSubjectTeacher.set(csKey, repairTeacher.id);
                assignment.remaining--;
                placed = true;
                anyProgress = true;
                break;
              }
              if (swapDone) break;
            }
          }
        }
      }
    }

    if (!anyProgress) break;
  }

  // ── Backtracking pass ─────────────────────────────────────────────────────────
  // For each still-unplaced assignment, attempt depth-2 conflict resolution:
  // move up to two blocking entries to free a (teacher, day, slot) for the stuck assignment.
  // Only simple (non-coupled, non-partner) entries are moved to avoid cascade side-effects.
  // Returns an undo function on success so the caller can reverse if a deeper step fails.
  type UndoFn = () => void;

  const tryMoveEntryBt = (eIdx: number, avoidSk?: string): UndoFn | null => {
    const e = entries[eIdx];
    const eSubj = subjects.find((s) => s.id === e.subject_id);
    const eCls = classes.find((c) => c.id === e.class_id);
    if (!eSubj || !eCls) return null;
    if (eSubj.coupled_class_ids.length > 0) return null;
    if (isEntryCoLocated(e)) return null;
    const eT = teachers.find((t) => t.id === e.teacher_id);
    if (!eT) return null;
    const eTs = teacherStates.get(eT.id)!;
    const eCs = classStates.get(eCls.id)!;
    const eGMax = maxHoursPerDayByGrade.get(eCls.grade_level) ?? 6;
    const eAD = getSubjectAllowedDays(eSubj);
    const eAS = getSubjectAllowedSlots(eSubj, eGMax);
    const fromSk = slotKey(e.day as Weekday, e.slot);

    for (const altDay of shuffle(eAD)) {
      for (const altSlot of eAS) {
        const altSk = slotKey(altDay, altSlot);
        if (altSk === fromSk) continue;
        if (avoidSk && altSk === avoidSk) continue;
        if (eCs.slots.has(altSk)) continue;
        if (eTs.busySlots.has(altSk)) continue;
        if (altSlot > eGMax) continue;
        if ((eCs.slotsPerDay.get(altDay) ?? 0) >= eGMax) continue;
        if (!isTeacherAvailableOnDay(eT, altDay)) continue;
        if (!isTeacherAvailableAtSlot(eT, altSlot)) continue;
        if (!changeKeepsRules([e], [{ cls: eCls, subject: eSubj, day: altDay, slot: altSlot }]))
          continue;

        // Perform move
        const eIsAg = isAgAssignment(eSubj, eCls.grade_level);
        eTs.busySlots.delete(fromSk);
        eCs.slots.delete(fromSk);
        eCs.slotsPerDay.set(
          e.day as Weekday,
          Math.max(0, (eCs.slotsPerDay.get(e.day as Weekday) ?? 0) - 1),
        );
        if (!eIsAg)
          eCs.nonAgSlotsPerDay.set(
            e.day as Weekday,
            Math.max(0, (eCs.nonAgSlotsPerDay.get(e.day as Weekday) ?? 0) - 1),
          );
        eCs.subjectDaySlots.get(`${eSubj.id}-${e.day}`)?.delete(e.slot);
        subjectGlobalSlots.get(eSubj.id)?.delete(fromSk);
        entries[eIdx] = { ...entries[eIdx], day: altDay, slot: altSlot };
        eTs.busySlots.add(altSk);
        eCs.slots.add(altSk);
        eCs.slotsPerDay.set(altDay, (eCs.slotsPerDay.get(altDay) ?? 0) + 1);
        if (!eIsAg) eCs.nonAgSlotsPerDay.set(altDay, (eCs.nonAgSlotsPerDay.get(altDay) ?? 0) + 1);
        const newSdk = `${eSubj.id}-${altDay}`;
        if (!eCs.subjectDaySlots.has(newSdk)) eCs.subjectDaySlots.set(newSdk, new Set());
        eCs.subjectDaySlots.get(newSdk)!.add(altSlot);
        if (!subjectGlobalSlots.has(eSubj.id)) subjectGlobalSlots.set(eSubj.id, new Set());
        subjectGlobalSlots.get(eSubj.id)!.add(altSk);

        // Return undo function
        return () => {
          eTs.busySlots.delete(altSk);
          eCs.slots.delete(altSk);
          eCs.slotsPerDay.set(altDay, Math.max(0, (eCs.slotsPerDay.get(altDay) ?? 0) - 1));
          if (!eIsAg)
            eCs.nonAgSlotsPerDay.set(
              altDay,
              Math.max(0, (eCs.nonAgSlotsPerDay.get(altDay) ?? 0) - 1),
            );
          eCs.subjectDaySlots.get(newSdk)?.delete(altSlot);
          subjectGlobalSlots.get(eSubj.id)?.delete(altSk);
          entries[eIdx] = { ...entries[eIdx], day: e.day as Weekday, slot: e.slot };
          eTs.busySlots.add(fromSk);
          eCs.slots.add(fromSk);
          eCs.slotsPerDay.set(e.day as Weekday, (eCs.slotsPerDay.get(e.day as Weekday) ?? 0) + 1);
          if (!eIsAg)
            eCs.nonAgSlotsPerDay.set(
              e.day as Weekday,
              (eCs.nonAgSlotsPerDay.get(e.day as Weekday) ?? 0) + 1,
            );
          const oldSdk2 = `${eSubj.id}-${e.day}`;
          if (!eCs.subjectDaySlots.has(oldSdk2)) eCs.subjectDaySlots.set(oldSdk2, new Set());
          eCs.subjectDaySlots.get(oldSdk2)!.add(e.slot);
          if (!subjectGlobalSlots.has(eSubj.id)) subjectGlobalSlots.set(eSubj.id, new Set());
          subjectGlobalSlots.get(eSubj.id)!.add(fromSk);
        };
      }
    }
    return null;
  };

  for (const assignment of shuffle(assignments.slice())) {
    if (assignment.remaining <= 0) continue;
    if (coupledFollowers.has(`${assignment.cls.id}-${assignment.subject.id}`)) continue;

    const { cls: btCls, subject: btSubj } = assignment;
    if (btSubj.coupled_class_ids.length > 0) continue; // see repair phase
    const btClassState = classStates.get(btCls.id)!;
    const btGradeMax = maxHoursPerDayByGrade.get(btCls.grade_level) ?? 6;
    const btGradeMin = minHoursPerDayByGrade.get(btCls.grade_level) ?? 4;
    const btAllowedDays = getSubjectAllowedDays(btSubj);
    const btAllowedSlots = getSubjectAllowedSlots(btSubj, btGradeMax);
    const btCsKey = `${btCls.id}-${btSubj.id}`;
    const btLockedId = assignment.fixedTeacherId ?? classSubjectTeacher.get(btCsKey);
    const btIsFixed = assignment.fixedTeacherId !== undefined;
    const btIsAg = isAgAssignment(btSubj, btCls.grade_level);
    const btIsBoundary = !btIsAg && btSubj.must_be_boundary;

    let btPlaced = false;

    for (const btDay of shuffle(btAllowedDays)) {
      if (btPlaced) break;
      if (btIsAg) {
        const nonAg = btClassState.nonAgSlotsPerDay.get(btDay) ?? 0;
        if (nonAg < btGradeMin) continue;
      }
      if ((btClassState.slotsPerDay.get(btDay) ?? 0) >= btGradeMax) continue;

      // Compute candidate slots (mirrors repair logic)
      const btSlots: number[] = [];
      if (btIsBoundary || btIsAg) {
        const dayNums: number[] = [];
        for (const key of btClassState.slots) {
          const [d, s] = key.split("-").map(Number);
          if (d === btDay) dayNums.push(s);
        }
        if (dayNums.length === 0 && !btIsAg && btAllowedSlots.includes(1)) btSlots.push(1);
        else {
          const minS = Math.min(...dayNums);
          const maxS = Math.max(...dayNums);
          if (minS - 1 >= 1 && btAllowedSlots.includes(minS - 1)) btSlots.push(minS - 1);
          if (maxS + 1 <= btGradeMax && btAllowedSlots.includes(maxS + 1)) btSlots.push(maxS + 1);
        }
      } else {
        for (const s of btAllowedSlots) {
          if (s <= btGradeMax) btSlots.push(s);
        }
      }

      for (const btSlot of shuffle(btSlots)) {
        if (btPlaced) break;
        const btSk = slotKey(btDay, btSlot);
        const btLesson: PlannedLesson = { cls: btCls, subject: btSubj, day: btDay, slot: btSlot };

        // Must have a free class slot
        if (btClassState.slots.has(btSk)) continue;

        // Find an eligible teacher that is free at this slot
        const eligForBt = shuffle(btIsFixed ? allTeachers : teachers).filter((t) => {
          if (btLockedId !== undefined && t.id !== btLockedId) return false;
          if (!canTeachSubject(t, btSubj.id)) return false;
          const ts = teacherStates.get(t.id)!;
          if (effectiveHours(t) <= ts.assignedHours) return false;
          if (!isTeacherAvailableOnDay(t, btDay)) return false;
          if (!isTeacherAvailableAtSlot(t, btSlot)) return false;
          return true;
        });

        for (const btT of eligForBt) {
          if (btPlaced) break;
          const btTs = teacherStates.get(btT.id)!;
          if (!btTs.busySlots.has(btSk)) {
            if (!changeKeepsRules([], [btLesson])) continue;
            // Depth-0: teacher free → place directly (should have been caught by repair)
            repairRecord(btCls, btClassState, btSubj, btT, btDay, btSlot, true);
            if (!btIsFixed) classSubjectTeacher.set(btCsKey, btT.id);
            assignment.remaining--;
            btPlaced = true;
            break;
          }
          // Depth-1: teacher busy → find their blocking entry and move it
          const d1Idx = entries.findIndex(
            (e) => e.teacher_id === btT.id && e.day === btDay && e.slot === btSlot,
          );
          if (d1Idx < 0) continue;
          // Cheap rejection: the lesson must fit once its blocker is gone
          if (!changeKeepsRules([entries[d1Idx]], [btLesson])) continue;
          const d1Undo = tryMoveEntryBt(d1Idx, btSk);
          if (d1Undo && !changeKeepsRules([], [btLesson])) {
            d1Undo();
            continue;
          }
          if (d1Undo) {
            repairRecord(btCls, btClassState, btSubj, btT, btDay, btSlot, true);
            if (!btIsFixed) classSubjectTeacher.set(btCsKey, btT.id);
            assignment.remaining--;
            btPlaced = true;
            break;
          }
          // Depth-2: blocking entry can't move directly.
          // Find what's blocking IT and move that first, then retry.
          const d1Entry = entries[d1Idx];
          const d1Subj = subjects.find((s) => s.id === d1Entry.subject_id);
          if (!d1Subj) continue;
          if (d1Subj.coupled_class_ids.length > 0) continue;
          if (isEntryCoLocated(d1Entry)) continue;
          const d1T = teachers.find((t) => t.id === d1Entry.teacher_id);
          if (!d1T) continue;
          const d1Ts = teacherStates.get(d1T.id)!;
          const d1AD = getSubjectAllowedDays(d1Subj);
          const d1GMax =
            maxHoursPerDayByGrade.get(
              classes.find((c) => c.id === d1Entry.class_id)?.grade_level ?? 1,
            ) ?? 6;
          const d1AS = getSubjectAllowedSlots(d1Subj, d1GMax);

          for (const d2Day of shuffle(d1AD)) {
            if (btPlaced) break;
            for (const d2Slot of d1AS) {
              if (btPlaced) break;
              const d2Sk = slotKey(d2Day, d2Slot);
              if (d2Sk === slotKey(d1Entry.day as Weekday, d1Entry.slot)) continue;
              if (d2Sk === btSk) continue;
              if (d1Ts.busySlots.has(d2Sk)) {
                // d1T is also busy at this alternative — find that blocker and move it (depth-2 move)
                const d2Idx = entries.findIndex(
                  (e) => e.teacher_id === d1T.id && e.day === d2Day && e.slot === d2Slot,
                );
                if (d2Idx < 0) continue;
                const d2Undo = tryMoveEntryBt(d2Idx, btSk);
                if (!d2Undo) continue;
                // Now d1T is free at d2Sk — try to move d1Entry there
                const d1UndoNow = tryMoveEntryBt(d1Idx, btSk);
                if (d1UndoNow && !changeKeepsRules([], [btLesson])) {
                  d1UndoNow();
                  d2Undo();
                } else if (d1UndoNow) {
                  repairRecord(btCls, btClassState, btSubj, btT, btDay, btSlot, true);
                  if (!btIsFixed) classSubjectTeacher.set(btCsKey, btT.id);
                  assignment.remaining--;
                  btPlaced = true;
                  break;
                } else {
                  d2Undo(); // undo depth-2 move
                }
              }
            }
          }
        }
      }
    }
  }

  // The remaining steps never place missing lessons, so an attempt that already costs
  // more than the best plan can be dropped here.
  const unplacedHours = getUnplacedAssignments().reduce((sum, a) => sum + a.remaining, 0);
  if (unplacedHours * PENALTY.unplacedHour >= penaltyLimit) return null;

  // ── Day-minimum balancing ─────────────────────────────────────────────────────
  // All hours may be placed and yet a single day can sit below the grade minimum
  // while another day is above it. Move lessons from longer days onto the short day.
  // Two obstacles are resolved in the same step:
  //   - the teacher is busy at the new slot: that other lesson swaps places with a
  //     lesson of its own class, or moves to a free slot
  //   - the lesson leaves a gap in its old day: the first or last lesson closes it
  // Runs before the trainee/double-staffing passes, so no entry has a second teacher yet.
  // Class state maps are not updated here; everything below works on `entries`.
  const ALL_DAYS: Weekday[] = [1, 2, 3, 4, 5];
  const entriesByClass = new Map<number, DraftEntry[]>(
    classes.map((c) => [c.id, entries.filter((e) => e.class_id === c.id)]),
  );
  const isAgEntry = (e: DraftEntry) =>
    isAgAssignment(subjectById.get(e.subject_id)!, classStates.get(e.class_id)!.cls.grade_level);

  // All lessons a class has at the same time (e.g. Religion | Philosophie) move together.
  interface LessonUnit {
    classId: number;
    day: Weekday;
    slot: number;
    lessons: DraftEntry[];
  }
  interface UnitMove {
    unit: LessonUnit;
    day: Weekday;
    slot: number;
  }
  const unitsOfClass = (classId: number): LessonUnit[] => {
    const units = new Map<string, LessonUnit>();
    for (const e of entriesByClass.get(classId) ?? []) {
      const sk = slotKey(e.day, e.slot);
      if (!units.has(sk)) units.set(sk, { classId, day: e.day, slot: e.slot, lessons: [] });
      units.get(sk)!.lessons.push(e);
    }
    return [...units.values()];
  };
  // Lessons shared by several classes stay where they are.
  const isMovable = (unit: LessonUnit) =>
    unit.lessons.every((e) => subjectById.get(e.subject_id)!.coupled_class_ids.length === 0);
  const minHoursOf = (cls: SchoolClass) => minHoursPerDayByGrade.get(cls.grade_level) ?? 4;
  // Lessons that count towards the day minimum: AGs do not, and Religion or Philosophie
  // only as far as every child has one of them that day.
  const splitGroupsByClass = new Map(classes.map((c) => [c.id, getSplitGroups(c, subjects)]));
  const countRegularHours = (units: LessonUnit[], day: Weekday) =>
    units.length === 0
      ? 0
      : countLessonsPerChild(
          units
            .filter((u) => u.day === day)
            .map((u) => u.lessons.filter((e) => !isAgEntry(e)).map((e) => e.subject_id)),
          splitGroupsByClass.get(units[0].classId)!,
        );
  const isTeacherFreeFor = (unit: LessonUnit, day: Weekday, slot: number, freed: Set<string>) =>
    unit.lessons.every((e) => {
      const state = teacherStates.get(e.teacher_id)!;
      const sk = slotKey(day, slot);
      return (
        isTeacherAvailableOnDay(state.teacher, day) &&
        isTeacherAvailableAtSlot(state.teacher, slot) &&
        (!state.busySlots.has(sk) || freed.has(`${e.teacher_id}|${sk}`))
      );
    });
  const teacherKeys = (unit: LessonUnit, day: Weekday, slot: number) =>
    unit.lessons.map((e) => `${e.teacher_id}|${slotKey(day, slot)}`);

  // Applies all moves at once if teachers are free and no rule gets broken.
  const tryUnitMoves = (moves: UnitMove[]): boolean => {
    const freed = new Set(moves.flatMap((m) => teacherKeys(m.unit, m.unit.day, m.unit.slot)));
    const claimed = moves.flatMap((m) => teacherKeys(m.unit, m.day, m.slot));
    if (new Set(claimed).size !== claimed.length) return false;
    if (!moves.every((m) => isTeacherFreeFor(m.unit, m.day, m.slot, freed))) return false;
    const removed = moves.flatMap((m) => m.unit.lessons);
    const added = moves.flatMap((m) =>
      m.unit.lessons.map((e): PlannedLesson => ({
        cls: classStates.get(e.class_id)!.cls,
        subject: subjectById.get(e.subject_id)!,
        day: m.day,
        slot: m.slot,
      })),
    );
    if (!changeKeepsRules(removed, added)) return false;
    for (const e of removed)
      teacherStates.get(e.teacher_id)!.busySlots.delete(slotKey(e.day, e.slot));
    for (const m of moves) {
      for (const e of m.unit.lessons) {
        e.day = m.day;
        e.slot = m.slot;
        teacherStates.get(e.teacher_id)!.busySlots.add(slotKey(m.day, m.slot));
      }
    }
    return true;
  };

  // Moves that take `blocker` out of its slot without shortening another day too much.
  const getBlockerMoves = (blocker: LessonUnit): UnitMove[][] => {
    const { cls } = classStates.get(blocker.classId)!;
    const units = unitsOfClass(cls.id);
    const swaps = units
      .filter((u) => (u.day !== blocker.day || u.slot !== blocker.slot) && isMovable(u))
      .filter((u) => u.lessons.every(isAgEntry) === blocker.lessons.every(isAgEntry))
      .map((u) => [
        { unit: blocker, day: u.day, slot: u.slot },
        { unit: u, day: blocker.day, slot: blocker.slot },
      ]);
    const relocations: UnitMove[][] = [];
    if (
      countRegularHours(units, blocker.day) > minHoursOf(cls) ||
      blocker.lessons.every(isAgEntry)
    ) {
      const taken = new Set(units.map((u) => slotKey(u.day, u.slot)));
      const maxSlot = maxHoursPerDayByGrade.get(cls.grade_level) ?? 6;
      for (const day of ALL_DAYS) {
        for (let slot = 1; slot <= maxSlot; slot++) {
          if (!taken.has(slotKey(day, slot))) relocations.push([{ unit: blocker, day, slot }]);
        }
      }
    }
    return shuffle([...relocations, ...swaps]);
  };

  const tryFillDay = (cls: SchoolClass, day: Weekday): boolean => {
    const units = unitsOfClass(cls.id);
    const maxSlot = maxHoursPerDayByGrade.get(cls.grade_level) ?? 6;
    const taken = new Set(units.filter((u) => u.day === day).map((u) => u.slot));
    const freeSlots = Array.from({ length: maxSlot }, (_, i) => i + 1).filter((s) => !taken.has(s));
    const donors = units.filter(
      (u) =>
        u.day !== day &&
        isMovable(u) &&
        countRegularHours([...units, { ...u, day }], day) > countRegularHours(units, day) &&
        countRegularHours(units, u.day) > minHoursOf(cls),
    );
    for (const donor of shuffle(donors)) {
      const donorDay = units.filter((u) => u.day === donor.day);
      const slots = donorDay.map((u) => u.slot);
      const edges = [Math.min(...slots), Math.max(...slots)];
      const closers: UnitMove[][] = edges.includes(donor.slot) ? [[]] : [];
      for (const unit of donorDay) {
        if (unit === donor || !edges.includes(unit.slot) || !isMovable(unit)) continue;
        closers.push([{ unit, day: donor.day, slot: donor.slot }]);
      }
      for (const slot of freeSlots) {
        const sk = slotKey(day, slot);
        const move: UnitMove = { unit: donor, day, slot };
        const busy = donor.lessons.filter((e) =>
          teacherStates.get(e.teacher_id)!.busySlots.has(sk),
        );
        if (busy.length > 1) continue;
        let blockerMoves: UnitMove[][] = [[]];
        if (busy.length === 1) {
          const blocking = entries.find(
            (e) => e.teacher_id === busy[0].teacher_id && e.day === day && e.slot === slot,
          );
          const blocker =
            blocking && unitsOfClass(blocking.class_id).find((u) => u.lessons.includes(blocking));
          if (!blocker || !isMovable(blocker)) continue;
          blockerMoves = getBlockerMoves(blocker);
        }
        for (const closer of closers) {
          if (blockerMoves.some((moves) => tryUnitMoves([move, ...closer, ...moves]))) return true;
        }
      }
    }
    return false;
  };

  for (const { cls } of classStates.values()) {
    for (const day of ALL_DAYS) {
      while (countRegularHours(unitsOfClass(cls.id), day) < minHoursOf(cls)) {
        if (!tryFillDay(cls, day)) break;
      }
    }
  }

  // Emit warnings for whatever repair and backtracking could not resolve.
  emitUnplacedWarnings();

  // Warn about days on which some children have fewer lessons than the grade-level minimum.
  const dayNames = ["", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"];
  for (const { cls } of classStates.values()) {
    const gradeMin = minHoursOf(cls);
    const units = unitsOfClass(cls.id);
    if (units.length === 0) continue;
    for (const day of ALL_DAYS) {
      const hours = countRegularHours(units, day);
      if (hours < gradeMin) {
        const isSplit = units.some(
          (u) =>
            u.day === day &&
            u.lessons.some((e) => splitGroupsByClass.get(cls.id)!.has(e.subject_id)),
        );
        warn(
          `Klasse "${cls.name}", ${dayNames[day]}: nur ${hours} Stunde(n) ${isSplit ? "für alle Kinder " : ""}geplant — Minimum für Klassenstufe ${cls.grade_level} ist ${gradeMin}.`,
          PENALTY.hourBelowDayMinimum * (gradeMin - hours),
        );
      }
    }
  }

  // Report every rule the finished plan still breaks, so nothing goes unnoticed and
  // generateTimetable prefers attempts without violations.
  const at = (day: number, slot: number) => `${dayNames[day]}, ${slot}. Stunde`;
  const lessonsBySlot = new Map<string, DraftEntry[]>();
  for (const e of entries) {
    const sk = slotKey(e.day, e.slot);
    if (!lessonsBySlot.has(sk)) lessonsBySlot.set(sk, []);
    lessonsBySlot.get(sk)!.push(e);
  }
  for (const lessons of lessonsBySlot.values()) {
    const { day, slot } = lessons[0];
    for (const subject of subjects) {
      const own = lessons.filter((e) => e.subject_id === subject.id);
      if (own.length === 0) continue;
      const groups = new Set(
        own.map((e) => (subject.coupled_class_ids.includes(e.class_id) ? "group" : e.class_id)),
      );
      if (subject.no_parallel_classes && groups.size > 1) {
        warn(
          `Fach "${subject.name}", ${at(day, slot)}: findet parallel in mehreren Klassen statt (${own.map((e) => e.class_name).join(", ")}).`,
          PENALTY.brokenRule,
        );
      }
      for (const otherId of mutualExclusions.get(subject.id) ?? []) {
        if (otherId < subject.id || !lessons.some((e) => e.subject_id === otherId)) continue;
        warn(
          `Fächer "${subject.name}" und "${subjectById.get(otherId)?.name}", ${at(day, slot)}: dürfen nicht parallel stattfinden.`,
          PENALTY.brokenRule,
        );
      }
    }
  }
  for (const { cls } of classStates.values()) {
    const classLessons = entries.filter((e) => e.class_id === cls.id);
    // Pairs with a coupled subject are best effort by design (see partner resolution)
    for (const subject of subjects) {
      if (subject.coupled_class_ids.length > 0) continue;
      const slotsOf = (id: number) =>
        classLessons.filter((e) => e.subject_id === id).map((e) => slotKey(e.day, e.slot));
      for (const partnerId of subject.parallel_partner_subject_ids) {
        const partner = subjectById.get(partnerId);
        if (!partner || partner.id < subject.id || partner.coupled_class_ids.length > 0) continue;
        const own = slotsOf(subject.id);
        const other = slotsOf(partner.id);
        const [fewer, more] = own.length <= other.length ? [own, other] : [other, own];
        if (fewer.some((sk) => !more.includes(sk))) {
          warn(
            `Klasse "${cls.name}", Fächer "${subject.name}" und "${partner.name}": konnten nicht parallel eingeplant werden.`,
            PENALTY.notParallel,
          );
        }
      }
    }
    for (const day of [1, 2, 3, 4, 5] as Weekday[]) {
      const dayLessons = classLessons.filter((e) => e.day === day);
      if (dayLessons.length === 0) continue;
      const slots = new Set(dayLessons.map((e) => e.slot));
      const first = Math.min(...slots);
      const last = Math.max(...slots);
      if (!cls.allow_free_periods && last - first + 1 > slots.size) {
        warn(
          `Klasse "${cls.name}", ${dayNames[day]}: Freistunde im Tagesablauf.`,
          PENALTY.brokenRule,
        );
      }
      for (const subject of subjects) {
        const own = [
          ...new Set(dayLessons.filter((e) => e.subject_id === subject.id).map((e) => e.slot)),
        ];
        if (own.length === 0) continue;
        const has = (slot: number) => own.includes(slot);
        if (own.some((s) => has(s + 1) && has(s + 2))) {
          warn(
            `Klasse "${cls.name}", Fach "${subject.name}", ${dayNames[day]}: mehr als zwei Stunden hintereinander.`,
            PENALTY.brokenRule,
          );
        }
        if (
          subject.no_repeat_per_day
            ? own.length > 1
            : subject.no_double_periods && own.some((s) => has(s + 1))
        ) {
          warn(
            `Klasse "${cls.name}", Fach "${subject.name}", ${dayNames[day]}: mehrfach am selben Tag bzw. als Doppelstunde geplant.`,
            PENALTY.brokenRule,
          );
        }
        if (needsBoundary(subject, cls.grade_level) && own.some((s) => s !== first && s !== last)) {
          warn(
            `Klasse "${cls.name}", Fach "${subject.name}", ${dayNames[day]}: liegt nicht in einer Randstunde.`,
            PENALTY.brokenRule,
          );
        }
      }
    }
  }

  // Subjects that are double-staffed only after all others
  const lastResortSubjectIds = new Set(
    subjects.filter((s) => s.no_double_staffing).map((s) => s.id),
  );

  // Trainee attachments (mandatory mentor hour, guided lessons, observation)
  // MUST run before generic double staffing so they can claim mentor capacity and
  // trainee slots first; _assignDoubleStaffing skips entries that are already staffed.
  const warningsBeforeTrainee = warnings.length;
  _assignTraineeAttachments(
    entries,
    allTeachers,
    subjects,
    teacherStates,
    warnings,
    plannedCompanions,
  );
  penalty += (warnings.length - warningsBeforeTrainee) * PENALTY.trainee;

  // Try to assign double staffing for remaining teacher capacity
  _assignDoubleStaffing(entries, teachers, teacherStates, lastResortSubjectIds);

  const result: SchedulerResult = {
    timetable: {
      name: "",
      generated_at: new Date().toISOString(),
      school_year: "",
      warnings,
    },
    entries,
    warnings,
  };
  return { result, penalty };
}

// Attach trainee-specific second-teacher placements onto existing entries:
//   1. Mandatory mentor hour: exactly one independent lesson per training subject is co-taught
//      by the mentor (kind "mentored"). Deliberately ignores subject.no_double_staffing —
//      this is a training requirement, not generic capacity-filling double staffing.
//   2. Guided lessons: the trainee joins the mentor's lessons in the training
//      subject (kind "guided"). Runs before observation since mentor lessons are scarcer.
//   3. Observation: the trainee observes any other regular teacher's lessons in the training
//      subject (kind "observation").
// Guided and observation hours count against the trainee's global effectiveHours cap.
function _assignTraineeAttachments(
  entries: Omit<TimetableEntry, "id" | "timetable_id">[],
  allTeachers: Teacher[],
  subjects: Subject[],
  teacherStates: Map<number, TeacherState>,
  warnings: string[],
  planned: PlannedCompanion[],
) {
  const trainees = allTeachers.filter((t) => t.is_trainee);
  const traineeIds = new Set(trainees.map((t) => t.id));

  const attach = (
    entry: Omit<TimetableEntry, "id" | "timetable_id">,
    second: Teacher,
    kind: DoubleStaffKind,
  ) => {
    const ts = teacherStates.get(second.id)!;
    entry.is_double_staffed = true;
    entry.second_teacher_id = second.id;
    entry.second_teacher_abbreviation = second.abbreviation;
    entry.second_teacher_name = `${second.first_name} ${second.last_name}`;
    entry.second_teacher_kind = kind;
    ts.assignedHours++;
    ts.doubleHours++;
    ts.busySlots.add(slotKey(entry.day, entry.slot));
  };

  // Companions planned by the local search come first, as long as they still fit
  for (const { entry, teacherId, kind } of planned) {
    const state = teacherStates.get(teacherId)!;
    if (
      state.assignedHours < effectiveHours(state.teacher) &&
      isTeacherAvailableOnDay(state.teacher, entry.day) &&
      isTeacherAvailableAtSlot(state.teacher, entry.slot) &&
      !state.busySlots.has(slotKey(entry.day, entry.slot))
    ) {
      attach(entry, state.teacher, kind);
    }
  }

  for (const trainee of trainees) {
    const traineeState = teacherStates.get(trainee.id)!;

    for (const cfg of trainee.training_subjects) {
      const subj = subjects.find((s) => s.id === cfg.subject_id);
      if (!subj) continue;
      const mentor = allTeachers.find((t) => t.id === cfg.mentor_teacher_id);
      if (!mentor) {
        warnings.push(
          `LiV "${trainee.abbreviation}", Fach "${subj.name}": keine Ausbildungslehrkraft konfiguriert.`,
        );
        continue;
      }
      const mentorState = teacherStates.get(mentor.id)!;
      const countAttached = (kind: DoubleStaffKind) =>
        entries.filter(
          (e) =>
            e.subject_id === cfg.subject_id &&
            e.second_teacher_id === trainee.id &&
            e.second_teacher_kind === kind,
        ).length;
      const hasMentorHour = entries.some(
        (e) =>
          e.subject_id === cfg.subject_id &&
          e.teacher_id === trainee.id &&
          e.second_teacher_kind === "mentored",
      );

      // ── 1. Mandatory mentor-accompanied independent hour ─────────────────────────────
      const independentEntries = entries.filter(
        (e) =>
          e.teacher_id === trainee.id && e.subject_id === cfg.subject_id && !e.is_double_staffed,
      );
      const mentorTarget = independentEntries
        .filter(
          (e) =>
            isTeacherAvailableOnDay(mentor, e.day) &&
            isTeacherAvailableAtSlot(mentor, e.slot) &&
            !mentorState.busySlots.has(slotKey(e.day, e.slot)) &&
            mentorState.assignedHours < effectiveHours(mentor),
        )
        .sort(
          (a, b) =>
            teacherSlotGapScore(mentorState, a.day, a.slot) -
            teacherSlotGapScore(mentorState, b.day, b.slot),
        )[0];
      if (!hasMentorHour && mentorTarget) {
        attach(mentorTarget, mentor, "mentored");
      } else if (!hasMentorHour) {
        warnings.push(
          `LiV "${trainee.abbreviation}", Fach "${subj.name}": begleitete EU-Stunde mit Ausbildungslehrkraft "${mentor.abbreviation}" konnte nicht eingeplant werden.`,
        );
      }

      // ── 2. Guided lessons (mentor's lessons, any class) ─────────
      let guidedBudget = cfg.guided_hours - countAttached("guided");
      if (guidedBudget > 0) {
        const candidates = entries
          .filter(
            (e) =>
              e.teacher_id === mentor.id && e.subject_id === cfg.subject_id && !e.is_double_staffed,
          )
          .sort(
            (a, b) =>
              teacherSlotGapScore(traineeState, a.day, a.slot) -
              teacherSlotGapScore(traineeState, b.day, b.slot),
          );
        for (const e of candidates) {
          if (guidedBudget <= 0) break;
          if (traineeState.assignedHours >= effectiveHours(trainee)) break;
          const sk = slotKey(e.day, e.slot);
          if (traineeState.busySlots.has(sk)) continue;
          if (!isTeacherAvailableOnDay(trainee, e.day)) continue;
          if (!isTeacherAvailableAtSlot(trainee, e.slot)) continue;
          attach(e, trainee, "guided");
          guidedBudget--;
        }
        if (guidedBudget > 0) {
          warnings.push(
            `LiV "${trainee.abbreviation}", Fach "${subj.name}": nur ${cfg.guided_hours - guidedBudget} von ${cfg.guided_hours} Stunde(n) Unterricht unter Anleitung eingeplant.`,
          );
        }
      }

      // ── 3. Observation (any regular teacher's lessons in the subject) ───────
      let observationBudget = cfg.observation_hours - countAttached("observation");
      if (observationBudget > 0) {
        const candidates = entries
          .filter(
            (e) =>
              e.subject_id === cfg.subject_id &&
              e.teacher_id !== trainee.id &&
              !traineeIds.has(e.teacher_id) &&
              !e.is_double_staffed,
          )
          .sort(
            (a, b) =>
              teacherSlotGapScore(traineeState, a.day, a.slot) -
              teacherSlotGapScore(traineeState, b.day, b.slot),
          );
        for (const e of candidates) {
          if (observationBudget <= 0) break;
          if (traineeState.assignedHours >= effectiveHours(trainee)) break;
          const sk = slotKey(e.day, e.slot);
          if (traineeState.busySlots.has(sk)) continue;
          if (!isTeacherAvailableOnDay(trainee, e.day)) continue;
          if (!isTeacherAvailableAtSlot(trainee, e.slot)) continue;
          attach(e, trainee, "observation");
          observationBudget--;
        }
        if (observationBudget > 0) {
          warnings.push(
            `LiV "${trainee.abbreviation}", Fach "${subj.name}": nur ${cfg.observation_hours - observationBudget} von ${cfg.observation_hours} Hospitationsstunde(n) eingeplant.`,
          );
        }
      }
    }
  }
}

// Turns remaining teacher capacity into second teachers. Subjects in
// `lastResortSubjectIds` are only considered once no other lesson can use the capacity.
// Hours go where they fill a free period of the teacher, or at least create none.
function _assignDoubleStaffing(
  entries: Omit<TimetableEntry, "id" | "timetable_id">[],
  teachers: Teacher[],
  teacherStates: Map<number, TeacherState>,
  lastResortSubjectIds: Set<number>,
) {
  // A lesson taught to several classes at once has one entry per class but needs
  // only one second teacher, who spends one hour on it.
  const lessons = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = `${entry.teacher_id}-${entry.subject_id}-${slotKey(entry.day, entry.slot)}`;
    if (!lessons.has(key)) lessons.set(key, []);
    lessons.get(key)!.push(entry);
  }
  const open = shuffle(
    [...lessons.values()].filter((lesson) => !lesson.some((e) => e.is_double_staffed)),
  );

  interface Option {
    lesson: typeof entries;
    state: TeacherState;
    cost: number; // without free periods
  }
  const options: Option[] = [];
  for (const lesson of open) {
    const { teacher_id, subject_id, class_id, day, slot } = lesson[0];
    for (const t of teachers) {
      if (t.id === teacher_id || !canTeachSubject(t, subject_id)) continue;
      if (!isTeacherAvailableOnDay(t, day) || !isTeacherAvailableAtSlot(t, slot)) continue;
      const cost =
        (lastResortSubjectIds.has(subject_id) ? DOUBLE_STAFFING_COST.lastResort : 0) +
        teacherSubjectPriority(t, subject_id, class_id) * DOUBLE_STAFFING_COST.priority;
      options.push({ lesson, state: teacherStates.get(t.id)!, cost });
    }
  }
  const chosen = new Map<typeof entries, Option>();
  const keyOf = (o: Option) => slotKey(o.lesson[0].day, o.lesson[0].slot);
  const isPossible = (o: Option) => !chosen.has(o.lesson) && !o.state.busySlots.has(keyOf(o));
  const add = (o: Option) => {
    chosen.set(o.lesson, o);
    o.state.busySlots.add(keyOf(o));
  };
  const remove = (o: Option) => {
    chosen.delete(o.lesson);
    o.state.busySlots.delete(keyOf(o));
  };
  // Change in cost if the teacher takes the lesson as well
  const costOf = (o: Option): number => {
    const before = countTeacherFreePeriods(o.state);
    const isNewDay = teacherSlotGapScore(o.state, o.lesson[0].day, o.lesson[0].slot) === 1;
    o.state.busySlots.add(keyOf(o));
    const after = countTeacherFreePeriods(o.state);
    o.state.busySlots.delete(keyOf(o));
    return (
      o.cost +
      (after - before) * DOUBLE_STAFFING_COST.freePeriod +
      (isNewDay ? DOUBLE_STAFFING_COST.newDay : 0)
    );
  };
  const cheapest = (candidates: Option[]) => {
    let best: { option: Option; cost: number } | null = null;
    for (const option of candidates) {
      const cost = costOf(option);
      if (!best || cost < best.cost) best = { option, cost };
    }
    return best;
  };

  const byTeacher = new Map<TeacherState, Option[]>();
  for (const o of options) byTeacher.set(o.state, [...(byTeacher.get(o.state) ?? []), o]);
  // Teachers take turns, those with the most hours left in proportion to their hours first
  const openShare = (s: TeacherState) =>
    (effectiveHours(s.teacher) - s.assignedHours) / (effectiveHours(s.teacher) || 1);
  let waiting = [...byTeacher.keys()];
  while (waiting.length > 0) {
    waiting = waiting
      .filter((s) => s.assignedHours < effectiveHours(s.teacher))
      .sort((a, b) => openShare(b) - openShare(a));
    const state = waiting[0];
    if (!state) break;
    const next = cheapest(byTeacher.get(state)!.filter(isPossible));
    if (!next) {
      waiting.shift();
      continue;
    }
    add(next.option);
    state.assignedHours++;
    state.doubleHours++;
  }

  // The first choices did not know the later ones: move hours as long as that helps,
  // also by taking a lesson over from another teacher who finds a different one.
  for (let round = 0, improved = true; improved && round < 20; round++) {
    improved = false;
    for (const current of [...chosen.values()]) {
      if (chosen.get(current.lesson) !== current) continue;
      remove(current);
      const currentCost = costOf(current);
      let bestChange: { taken: Option; replaced?: Option; replacement?: Option; cost: number } = {
        taken: current,
        cost: currentCost,
      };
      for (const option of byTeacher.get(current.state)!) {
        if (option.state.busySlots.has(keyOf(option))) continue;
        const holder = chosen.get(option.lesson);
        if (!holder) {
          const cost = costOf(option);
          if (cost < bestChange.cost) bestChange = { taken: option, cost };
          continue;
        }
        remove(holder);
        const saved = costOf(holder);
        const own = costOf(option);
        add(option);
        const other = cheapest(byTeacher.get(holder.state)!.filter(isPossible));
        remove(option);
        add(holder);
        const cost = other ? own + other.cost - saved : Infinity;
        if (other && cost < bestChange.cost)
          bestChange = { taken: option, replaced: holder, replacement: other.option, cost };
      }
      if (bestChange.replaced) remove(bestChange.replaced);
      add(bestChange.taken);
      if (bestChange.replacement) add(bestChange.replacement);
      if (bestChange.taken !== current) improved = true;
    }
  }

  for (const { lesson, state } of chosen.values()) {
    const { teacher } = state;
    for (const e of lesson) {
      e.is_double_staffed = true;
      e.second_teacher_id = teacher.id;
      e.second_teacher_abbreviation = teacher.abbreviation;
      e.second_teacher_name = `${teacher.first_name} ${teacher.last_name}`;
      e.second_teacher_kind = "normal";
    }
  }
}
