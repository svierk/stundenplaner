import type {
  Teacher,
  SchoolClass,
  Subject,
  Weekday,
  GradeLevel,
  GradeLevelConfig,
  DoubleStaffKind,
} from "@/types";
import {
  arePartners,
  canTeachSubject,
  effectiveHours,
  getSplitGroups,
  getSubjectAllowedDays,
  getSubjectAllowedSlots,
  isAgAssignment,
  isTeacherAvailableAtSlot,
  isTeacherAvailableOnDay,
  needsBoundary,
  prefersDoublePeriods,
  shuffle,
  teacherSubjectPriority,
} from "./scheduler-rules";

// Local search for a timetable: start with a rough plan and improve it step by step by
// moving and swapping lessons (simulated annealing). Two ideas make it effective:
//   - Lessons that must happen together (partner subjects, coupled classes) form one
//     package from the start and are always moved as a whole.
//   - The mentor hour, guided lessons and observation of a trainee are planned along with the
//     lessons instead of being squeezed in afterwards.

/** Demand of one class in one subject. `fixedTeacherId` marks hours only a trainee may teach. */
export interface SearchAssignment {
  cls: SchoolClass;
  subject: Subject;
  remaining: number;
  gradeLevel: GradeLevel;
  fixedTeacherId?: number;
}

export interface PlannedHour {
  assignment: SearchAssignment;
  teacherId: number;
  day: Weekday;
  slot: number;
  /** False for further classes of a coupled lesson: the teacher spends only one hour. */
  countsTeacherHour: boolean;
  second?: { teacherId: number; kind: DoubleStaffKind };
}

interface SearchInput {
  teachers: Teacher[];
  classes: SchoolClass[];
  subjects: Subject[];
  gradeLevelConfigs: GradeLevelConfig[];
  assignments: SearchAssignment[];
  /** `${class_id}-${subject_id}` → teacher who should take the hours a trainee leaves over. */
  substitutes: Map<string, number>;
}

// Broken rules. Every value is far above the soft costs, which only choose between valid plans.
const HARD = 1000;
const TEACHER_CONFLICT = 3 * HARD;
const TEACHER_UNAVAILABLE = 6 * HARD;
const TEACHER_OVERLOAD = 2 * HARD; // per hour
const PARALLEL_CONFLICT = 3 * HARD;
const CLASS_RULE = 2 * HARD;
const UNPLACED = 5 * HARD; // per class
const COMPANION_MISSING = 2 * HARD;

// Preferences
const FALLBACK_TEACHER = 400; // per hour
const NOT_DESIGNATED = 150; // per hour, although another teacher is designated
const TEACHER_GAP = 200; // per free period
const SPLIT_LESSONS = 400; // same subject and teacher twice a day, but not in a row
const MANY_LATE_STARTS = 400; // per day a class starts late beyond MAX_LATE_STARTS
const SINGLE_LESSON = 100; // per single lesson where double periods are preferred
const CROWDED_DAY = 300; // per hour beyond two of the same subject on one day
const LATE_START = 300; // per slot a class starts after the second one
const WORKLOAD = 4; // evens out main subjects between teachers

const MAX_LATE_STARTS = 2; // days per week a class may start after the first slot

const START_TEMPERATURE = 1600;
const END_TEMPERATURE = 40;
const MOVES_PER_PACKAGE = 8000;

interface TeacherOption {
  teacher: number;
  cost: number;
}

/** One teacher takes all hours of a class (or coupled group) in a subject. */
interface Role {
  options: TeacherOption[];
  preferred: TeacherOption[]; // options without extra cost
  current: TeacherOption;
  lessons: Lesson[];
  workload: number;
}

interface Lesson {
  subject: number;
  assignments: SearchAssignment[];
  fixedTeacher: number; // -1 if a role decides
  role: Role | null;
  companion: Companion | null;
  pack: Package;
}

/** Second teacher required by the trainee configuration. */
interface Companion {
  teacher: number;
  kind: DoubleStaffKind;
  hosts: Lesson[];
  host: Lesson | null;
  hostTeacher: number; // -1 if any teacher is fine
}

interface ClassPart {
  subjects: number[];
  sources: (Role | number)[]; // by subject: who teaches it, a role or a fixed teacher
  preferDouble: boolean[]; // by subject
  regular: boolean;
  wholeClass: boolean; // regular lesson for all children, unlike e.g. Religion
  boundary: boolean;
}

interface Package {
  lessons: Lesson[];
  classes: number[];
  parts: ClassPart[]; // by class index, only set for `classes`
  allowed: boolean[];
  position: number; // -1 while not placed
  overlay: boolean;
}

/** Plans all assignments. Hours that would break a rule are left out of the result. */
export function searchTimetable(input: SearchInput): PlannedHour[] {
  const { teachers, classes, subjects, gradeLevelConfigs, assignments, substitutes } = input;
  const gradeConfig = new Map(gradeLevelConfigs.map((g) => [g.grade_level, g]));
  const maxSlotOf = (cls: SchoolClass) => gradeConfig.get(cls.grade_level)?.max_hours_per_day ?? 6;
  const slotsPerDay = Math.max(1, ...classes.map(maxSlotOf));
  const positions = 5 * slotsPerDay;
  const dayOf = (position: number) => Math.floor(position / slotsPerDay);
  const toWeekday = (position: number) => (dayOf(position) + 1) as Weekday;
  const toSlot = (position: number) => (position % slotsPerDay) + 1;

  const teacherIndex = new Map(teachers.map((t, i) => [t.id, i]));
  const classIndex = new Map(classes.map((c, i) => [c.id, i]));
  const subjectIndex = new Map(subjects.map((s, i) => [s.id, i]));
  const capacity = teachers.map(effectiveHours);
  const minHours = classes.map((c) => gradeConfig.get(c.grade_level)?.min_hours_per_day ?? 4);
  // Subjects of which every child attends only one, by class
  const splitPartners = classes.map((c) => getSplitGroups(c, subjects));
  const splitGroups = splitPartners.map((partners) => {
    const groups = [...partners].map(([id, others]) =>
      [id, ...others].map((s) => subjectIndex.get(s)!),
    );
    const isCovered = (group: number[], i: number) =>
      groups.some((g, j) => j < i && group.every((s) => g.includes(s)));
    return groups.filter((g, i) => !isCovered(g, i));
  });
  const available = teachers.map((t) =>
    Array.from(
      { length: positions },
      (_, p) => isTeacherAvailableOnDay(t, toWeekday(p)) && isTeacherAvailableAtSlot(t, toSlot(p)),
    ),
  );

  const { packages, roles, companions } = buildPackages();
  if (packages.length === 0) return [];

  // ── State ───────────────────────────────────────────────────────────────────
  const occupied = new Int16Array(teachers.length * positions);
  const dayMask = new Int32Array(teachers.length * 5); // slots with a lesson, one bit each
  const gapsOfMask = Array.from({ length: 1 << slotsPerDay }, (_, mask) => countGaps(mask));
  const load = new Int32Array(teachers.length);
  const workload = new Float64Array(teachers.length);
  const cells: (Package | null)[] = Array(classes.length * positions).fill(null);
  const overlays: (Package | null)[] = Array(classes.length * positions).fill(null);
  const classDayCost = new Int32Array(classes.length * 5);
  const startsLate = new Uint8Array(classes.length * 5);
  const lateStarts = new Int32Array(classes.length);

  // Parallel restrictions: number of simultaneous lessons per restricted subject
  const restricted = subjects.map((s) => s.no_parallel_classes || isExcludedBySomeone(s));
  const exclusions: [number, number][] = [];
  subjects.forEach((s, i) => {
    if (!s.no_parallel_classes) return;
    for (const otherId of s.no_parallel_subject_ids) {
      const other = subjectIndex.get(otherId);
      if (other === undefined || other === i) continue;
      if (!exclusions.some(([a, b]) => (a === i && b === other) || (a === other && b === i)))
        exclusions.push([i, other]);
    }
  });
  const running = new Int16Array(subjects.length * positions);

  let cost = 0;

  for (const role of roles) {
    cost += role.current.cost;
    addLoad(role.current.teacher, role.lessons.length, role.workload);
  }
  for (const pack of packages) {
    cost += UNPLACED * pack.classes.length;
    for (const lesson of pack.lessons)
      if (lesson.fixedTeacher >= 0) addLoad(lesson.fixedTeacher, 1, 0);
  }
  for (const companion of companions) {
    addLoad(companion.teacher, 1, 0);
    cost += companionCost(companion);
  }
  for (let c = 0; c < classes.length; c++) for (let d = 0; d < 5; d++) refreshClassDay(c, d);

  // Rough start: hardest packages first, early slots first
  const freedom = (pack: Package) => pack.allowed.filter(Boolean).length / pack.classes.length;
  for (const pack of shuffle(packages).sort((a, b) => freedom(a) - freedom(b))) {
    const free = shuffle(Array.from({ length: positions }, (_, p) => p))
      .filter(
        (p) =>
          pack.allowed[p] &&
          pack.classes.every((c) => !cells[c * positions + p] && !overlays[c * positions + p]),
      )
      .sort((a, b) => toSlot(a) - toSlot(b));
    if (free.length > 0) place(pack, free[0]);
  }
  const movable = packages.filter((p) => !p.overlay && p.allowed.some(Boolean));

  // ── Search ──────────────────────────────────────────────────────────────────
  const adjustable = roles.filter((r) => r.options.length > 1);
  const guests = companions.filter((c) => c.hosts.length > 1);
  const totalMoves = packages.length * MOVES_PER_PACKAGE;
  let best = snapshot();
  let bestCost = cost;
  let temperature = START_TEMPERATURE;
  for (let move = 0; move < totalMoves; move++) {
    if (move % 1000 === 0) {
      temperature =
        START_TEMPERATURE * Math.pow(END_TEMPERATURE / START_TEMPERATURE, move / totalMoves);
    }
    const kind = Math.random();
    if (kind < 0.12) tryTeacherChange();
    else if (kind < 0.14) tryCompanionMove();
    else tryPackageMove();
    if (cost < bestCost) {
      bestCost = cost;
      best = snapshot();
    }
  }
  restore(best);
  return collectHours();

  // ── Moves ───────────────────────────────────────────────────────────────────
  function accept(before: number): boolean {
    return cost <= before || Math.random() < Math.exp((before - cost) / temperature);
  }

  function tryPackageMove() {
    if (movable.length === 0) return;
    const pack = pick(movable);
    const from = pack.position;
    const to = Math.floor(Math.random() * positions);
    if (to === from || !pack.allowed[to]) return;
    const displaced: Package[] = [];
    for (const c of pack.classes) {
      const other = cells[c * positions + to];
      if (!other || displaced.includes(other)) continue;
      if (from >= 0 && !other.allowed[from]) return;
      if (other.classes.length > 1 && !other.classes.every((o) => pack.classes.includes(o))) return;
      displaced.push(other);
    }
    const before = cost;
    if (from >= 0) unplace(pack);
    for (const other of displaced) unplace(other);
    place(pack, to);
    if (from >= 0) for (const other of displaced) place(other, from);
    if (accept(before)) return;
    unplace(pack);
    if (from >= 0) for (const other of displaced) unplace(other);
    for (const other of displaced) place(other, to);
    if (from >= 0) place(pack, from);
  }

  function tryTeacherChange() {
    if (adjustable.length === 0) return;
    const role = pick(adjustable);
    const previous = role.current;
    const next = pick(
      Math.random() < 0.9 && role.preferred.length > 0 ? role.preferred : role.options,
    );
    if (next === previous) return;
    const before = cost;
    // Half of the time swap with a role of the new teacher, so full teachers can trade hours
    let partner: Role | undefined;
    let partnerPrevious: TeacherOption | undefined;
    if (Math.random() < 0.5) {
      const partners = adjustable.filter((r) => r !== role && r.current.teacher === next.teacher);
      partner = partners.length > 0 ? pick(partners) : undefined;
      const partnerNext = partner?.options.find((o) => o.teacher === previous.teacher);
      if (partner && partnerNext) {
        partnerPrevious = partner.current;
        setTeacher(partner, partnerNext);
      }
    }
    setTeacher(role, next);
    if (accept(before)) return;
    setTeacher(role, previous);
    if (partner && partnerPrevious) setTeacher(partner, partnerPrevious);
  }

  function tryCompanionMove() {
    if (guests.length === 0) return;
    const companion = pick(guests);
    const previous = companion.host;
    const next = pick(companion.hosts);
    if (next.companion) return;
    const before = cost;
    setHost(companion, next);
    if (!accept(before)) setHost(companion, previous);
  }

  // ── State changes (each keeps `cost` up to date) ────────────────────────────
  function place(pack: Package, position: number) {
    pack.position = position;
    cost -= UNPLACED * pack.classes.length;
    const layer = pack.overlay ? overlays : cells;
    for (const c of pack.classes) {
      layer[c * positions + position] = pack;
      refreshClassDay(c, dayOf(position));
    }
    occupyAll(pack, position, 1);
  }

  function unplace(pack: Package) {
    const position = pack.position;
    pack.position = -1;
    cost += UNPLACED * pack.classes.length;
    const layer = pack.overlay ? overlays : cells;
    for (const c of pack.classes) {
      layer[c * positions + position] = null;
      refreshClassDay(c, dayOf(position));
    }
    occupyAll(pack, position, -1);
  }

  function occupyAll(pack: Package, position: number, change: 1 | -1) {
    for (const lesson of pack.lessons) {
      occupy(teacherOf(lesson), position, change);
      if (lesson.companion) {
        occupy(lesson.companion.teacher, position, change);
        cost -= COMPANION_MISSING * change;
      }
      if (restricted[lesson.subject]) {
        cost -= parallelCost(lesson.subject, position);
        running[lesson.subject * positions + position] += change;
        cost += parallelCost(lesson.subject, position);
      }
    }
  }

  function occupy(teacher: number, position: number, change: 1 | -1) {
    const key = teacher * positions + position;
    const before = occupied[key];
    occupied[key] = before + change;
    if (!available[teacher][position]) cost += TEACHER_UNAVAILABLE * change;
    if (change > 0 ? before > 0 : before > 1) {
      cost += TEACHER_CONFLICT * change;
      return;
    }
    const day = teacher * 5 + dayOf(position);
    const mask = dayMask[day] ^ (1 << (position % slotsPerDay));
    cost += (gapsOfMask[mask] - gapsOfMask[dayMask[day]]) * TEACHER_GAP;
    dayMask[day] = mask;
  }

  function setTeacher(role: Role, option: TeacherOption) {
    const { current } = role;
    for (const lesson of role.lessons) {
      if (lesson.pack.position >= 0) occupy(current.teacher, lesson.pack.position, -1);
      if (lesson.companion) cost -= wrongHostCost(lesson.companion);
    }
    addLoad(current.teacher, -role.lessons.length, -role.workload);
    role.current = option;
    addLoad(option.teacher, role.lessons.length, role.workload);
    cost += option.cost - current.cost;
    for (const lesson of role.lessons) {
      if (lesson.pack.position >= 0) occupy(option.teacher, lesson.pack.position, 1);
      if (lesson.companion) cost += wrongHostCost(lesson.companion);
    }
  }

  function setHost(companion: Companion, host: Lesson | null) {
    cost -= companionCost(companion);
    if (companion.host) {
      companion.host.companion = null;
      if (companion.host.pack.position >= 0)
        occupy(companion.teacher, companion.host.pack.position, -1);
    }
    companion.host = host;
    if (host) {
      host.companion = companion;
      if (host.pack.position >= 0) occupy(companion.teacher, host.pack.position, 1);
    }
    cost += companionCost(companion);
  }

  function addLoad(teacher: number, hours: number, work: number) {
    cost -= loadCost(teacher);
    load[teacher] += hours;
    workload[teacher] += work;
    cost += loadCost(teacher);
  }

  function refreshClassDay(c: number, day: number) {
    const key = c * 5 + day;
    const next = costOfClassDay(c, day);
    const late = isLateStart(c, day) ? 1 : 0;
    if (late !== startsLate[key]) {
      cost -= Math.max(0, lateStarts[c] - MAX_LATE_STARTS) * MANY_LATE_STARTS;
      lateStarts[c] += late - startsLate[key];
      cost += Math.max(0, lateStarts[c] - MAX_LATE_STARTS) * MANY_LATE_STARTS;
      startsLate[key] = late;
    }
    cost += next - classDayCost[key];
    classDayCost[key] = next;
  }

  // ── Costs ───────────────────────────────────────────────────────────────────
  function teacherOf(lesson: Lesson): number {
    return lesson.role ? lesson.role.current.teacher : lesson.fixedTeacher;
  }

  function loadCost(teacher: number): number {
    const even = Math.round((WORKLOAD * workload[teacher] ** 2) / Math.max(1, capacity[teacher]));
    return Math.max(0, load[teacher] - capacity[teacher]) * TEACHER_OVERLOAD + even;
  }

  function wrongHostCost(companion: Companion): number {
    if (!companion.host || companion.hostTeacher < 0) return 0;
    return teacherOf(companion.host) === companion.hostTeacher ? 0 : COMPANION_MISSING;
  }

  function companionCost(companion: Companion): number {
    const seated = !!companion.host && companion.host.pack.position >= 0;
    return (seated ? 0 : COMPANION_MISSING) + wrongHostCost(companion);
  }

  function parallelCost(subject: number, position: number): number {
    const count = running[subject * positions + position];
    let sum = subjects[subject].no_parallel_classes
      ? Math.max(0, count - 1) * PARALLEL_CONFLICT
      : 0;
    if (count === 0) return sum;
    for (const [a, b] of exclusions) {
      if (a !== subject && b !== subject) continue;
      if (running[(a === subject ? b : a) * positions + position] > 0) sum += PARALLEL_CONFLICT;
    }
    return sum;
  }

  function isLateStart(c: number, day: number): boolean {
    const start = c * positions + day * slotsPerDay;
    if (cells[start] || overlays[start]) return false;
    for (let s = 1; s < slotsPerDay; s++) if (cells[start + s] || overlays[start + s]) return true;
    return false;
  }

  // Lessons of split subjects count as far as every child has one of them that day
  function countSplitLessons(c: number, start: number): number {
    let lessons = 0;
    for (const group of splitGroups[c]) {
      let fewest = slotsPerDay;
      for (const subject of group) {
        let own = 0;
        for (let cell = start; cell < start + slotsPerDay; cell++) {
          if (cells[cell]?.parts[c].wholeClass || overlays[cell]?.parts[c].wholeClass) continue;
          if (hasSubject(cell, c, subject)) own++;
        }
        if (own < fewest) fewest = own;
        if (fewest === 0) break;
      }
      lessons += fewest;
    }
    return lessons;
  }

  function costOfClassDay(c: number, day: number): number {
    const start = c * positions + day * slotsPerDay;
    let first = -1;
    let last = -1;
    let used = 0;
    let regular = 0;
    let isSplit = false;
    let sum = 0;
    for (let s = 0; s < slotsPerDay; s++) {
      const pack = cells[start + s];
      const overlay = overlays[start + s];
      if (!pack && !overlay) continue;
      if (first < 0) first = s;
      last = s;
      used++;
      if (pack?.parts[c].wholeClass || overlay?.parts[c].wholeClass) regular++;
      else if (pack?.parts[c].regular || overlay?.parts[c].regular) isSplit = true;
      if (pack && overlay && !mayShareSlot(pack.parts[c], overlay.parts[c])) sum += 2 * CLASS_RULE;
    }
    if (isSplit) regular += countSplitLessons(c, start);
    if (regular < minHours[c]) sum += (minHours[c] - regular) * CLASS_RULE;
    if (used === 0) return sum;
    if (!classes[c].allow_free_periods) sum += (last - first + 1 - used) * CLASS_RULE;
    if (first > 1) sum += (first - 1) * LATE_START;
    for (let s = first; s <= last; s++) {
      const pack = cells[start + s];
      const overlay = overlays[start + s];
      if (pack) sum += costOfPart(pack.parts[c], c, start + first, start + s, start + last);
      if (overlay) sum += costOfPart(overlay.parts[c], c, start + first, start + s, start + last);
    }
    return sum;
  }

  // Compares a lesson with the others of the same day, which lasts from cell `first` to `last`
  function costOfPart(
    part: ClassPart,
    c: number,
    first: number,
    cell: number,
    last: number,
  ): number {
    let sum = part.boundary && cell !== first && cell !== last ? CLASS_RULE : 0;
    for (let i = 0; i < part.subjects.length; i++) {
      const subject = part.subjects[i];
      if (
        part.preferDouble[i] &&
        !(cell > first && hasSubject(cell - 1, c, subject)) &&
        !(cell < last && hasSubject(cell + 1, c, subject))
      ) {
        sum += SINGLE_LESSON;
      }
      let before = 0;
      let previous = -1; // latest lesson by the same teacher
      for (let o = first; o < cell; o++) {
        if (!hasSubject(o, c, subject)) continue;
        before++;
        if (sourceOf(o, c, subject) === part.sources[i]) previous = o;
      }
      if (before === 0) continue;
      if (previous >= 0 && previous < cell - 1) sum += SPLIT_LESSONS;
      if (subjects[subject].no_repeat_per_day) sum += CLASS_RULE;
      if (before >= 2) sum += CROWDED_DAY;
      if (!hasSubject(cell - 1, c, subject)) continue;
      if (subjects[subject].no_double_periods) sum += CLASS_RULE;
      if (cell - 2 >= first && hasSubject(cell - 2, c, subject)) sum += CLASS_RULE;
    }
    return sum;
  }

  function hasSubject(cell: number, c: number, subject: number): boolean {
    const pack = cells[cell];
    if (pack && pack.parts[c].subjects.includes(subject)) return true;
    const overlay = overlays[cell];
    return !!overlay && overlay.parts[c].subjects.includes(subject);
  }

  function sourceOf(cell: number, c: number, subject: number): Role | number | undefined {
    const own = cells[cell]?.parts[c];
    const index = own ? own.subjects.indexOf(subject) : -1;
    if (own && index >= 0) return own.sources[index];
    const overlay = overlays[cell]?.parts[c];
    return overlay?.sources[overlay.subjects.indexOf(subject)];
  }

  function mayShareSlot(a: ClassPart, b: ClassPart): boolean {
    return a.subjects.every((x) => b.subjects.every((y) => arePartners(subjects[x], subjects[y])));
  }

  // ── Snapshot and result ─────────────────────────────────────────────────────
  function snapshot() {
    return {
      positions: packages.map((p) => p.position),
      teachers: roles.map((r) => r.current),
      hosts: companions.map((c) => c.host),
    };
  }

  function restore(state: ReturnType<typeof snapshot>) {
    for (const pack of packages) if (pack.position >= 0) unplace(pack);
    roles.forEach((role, i) => setTeacher(role, state.teachers[i]));
    for (const companion of companions) setHost(companion, null);
    companions.forEach((companion, i) => setHost(companion, state.hosts[i]));
    packages.forEach((pack, i) => {
      if (state.positions[i] >= 0) place(pack, state.positions[i]);
    });
  }

  // Leaves out every hour that clashes with one already taken, so the caller can try
  // to repair it or report it as not placeable.
  function collectHours(): PlannedHour[] {
    const hours: PlannedHour[] = [];
    const taken = new Set<string>();
    const used = new Int32Array(teachers.length);
    const slotsOf = new Map<string, Set<number>>();
    const lessons = packages
      .filter((p) => p.position >= 0)
      .flatMap((p) => p.lessons)
      .sort((a, b) => Number(b.fixedTeacher >= 0) - Number(a.fixedTeacher >= 0));
    for (const lesson of lessons) {
      const { position } = lesson.pack;
      const subject = subjects[lesson.subject];
      const teacher = teacherOf(lesson);
      if (
        taken.has(`t${teacher}-${position}`) ||
        !available[teacher][position] ||
        used[teacher] >= capacity[teacher]
      )
        continue;
      if (subject.no_parallel_classes && taken.has(`s${lesson.subject}-${position}`)) continue;
      const excluded = exclusions.flatMap(([a, b]) =>
        a === lesson.subject ? [b] : b === lesson.subject ? [a] : [],
      );
      if (excluded.some((o) => taken.has(`s${o}-${position}`))) continue;
      const days = lesson.assignments.map(
        (a) => `${a.cls.id}-${lesson.subject}-${dayOf(position)}`,
      );
      const breaksRepetition = days.some((key) => {
        const own = slotsOf.get(key);
        if (!own) return false;
        const has = (offset: number) => own.has(position + offset);
        if (subject.no_repeat_per_day || (subject.no_double_periods && (has(-1) || has(1))))
          return true;
        return (has(-1) && has(-2)) || (has(1) && has(2)) || (has(-1) && has(1));
      });
      if (breaksRepetition) continue;

      taken.add(`t${teacher}-${position}`);
      taken.add(`s${lesson.subject}-${position}`);
      used[teacher]++;
      for (const key of days) slotsOf.set(key, (slotsOf.get(key) ?? new Set()).add(position));
      const { companion } = lesson;
      lesson.assignments.forEach((assignment, i) => {
        hours.push({
          assignment,
          teacherId: teachers[teacher].id,
          day: toWeekday(position),
          slot: toSlot(position),
          countsTeacherHour: i === 0,
          ...(i === 0 && companion && wrongHostCost(companion) === 0
            ? { second: { teacherId: teachers[companion.teacher].id, kind: companion.kind } }
            : {}),
        });
      });
    }
    return hours;
  }

  // ── Setup ───────────────────────────────────────────────────────────────────
  function isExcludedBySomeone(subject: Subject): boolean {
    return subjects.some(
      (s) => s.no_parallel_classes && s.no_parallel_subject_ids.includes(subject.id),
    );
  }

  function buildPackages(): { packages: Package[]; roles: Role[]; companions: Companion[] } {
    const packages: Package[] = [];
    const roles: Role[] = [];
    const regularTeachers = teachers.filter((t) => !t.is_trainee && effectiveHours(t) > 0);

    // One list entry per hour; hours of a trainee come first
    const hoursOf = (classId: number, subjectId: number): SearchAssignment[] =>
      assignments
        .filter((a) => a.cls.id === classId && a.subject.id === subjectId)
        .sort(
          (a, b) => Number(a.fixedTeacherId === undefined) - Number(b.fixedTeacherId === undefined),
        )
        .flatMap((a) => Array.from({ length: a.remaining }, () => a));

    const createRole = (
      subject: Subject,
      group: SearchAssignment[],
      hours: number,
    ): Role | null => {
      const substitute = substitutes.get(`${group[0].cls.id}-${subject.id}`);
      const rated = regularTeachers
        .filter((t) => canTeachSubject(t, subject.id))
        .map((t) => ({
          t,
          priority: Math.min(...group.map((a) => teacherSubjectPriority(t, subject.id, a.cls.id))),
        }));
      if (rated.length === 0) return null;
      const hasDesignated = rated.some((r) => r.priority === 1);
      const options = rated.map(({ t, priority }): TeacherOption => {
        let perHour =
          priority === 1
            ? 0
            : priority === 2
              ? hasDesignated
                ? NOT_DESIGNATED
                : 0
              : FALLBACK_TEACHER;
        if (substitute !== undefined)
          perHour = t.id === substitute ? 0 : perHour + FALLBACK_TEACHER;
        return { teacher: teacherIndex.get(t.id)!, cost: perHour * hours };
      });
      const gradeEntry = subject.grade_configs.find((g) => g.grade_level === group[0].gradeLevel);
      const isMain = (gradeEntry?.category_override ?? subject.category) === "main";
      const role: Role = {
        options,
        preferred: options.filter((o) => o.cost === 0),
        current: options[0],
        lessons: [],
        workload: hours * (isMain ? 3 : 1),
      };
      roles.push(role);
      return role;
    };

    // All hours of one subject for one class, or for the whole group if it is coupled
    const createLessons = (subject: Subject, group: SchoolClass[]): Lesson[] => {
      const lists = group.map((c) => hoursOf(c.id, subject.id)).filter((l) => l.length > 0);
      const rounds = Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) =>
        lists.flatMap((l) => (l[i] ? [l[i]] : [])),
      );
      const isFixed = (round: SearchAssignment[]) =>
        round.some((a) => a.fixedTeacherId !== undefined);
      const open = rounds.filter((r) => !isFixed(r));
      const role = open.length > 0 ? createRole(subject, open[0], open.length) : null;
      const lessons: Lesson[] = [];
      for (const round of rounds) {
        const fixed = round.find((a) => a.fixedTeacherId !== undefined)?.fixedTeacherId;
        if (fixed === undefined && !role) continue; // nobody may teach this subject
        const lesson: Lesson = {
          subject: subjectIndex.get(subject.id)!,
          assignments: round,
          fixedTeacher: fixed === undefined ? -1 : teacherIndex.get(fixed)!,
          role: fixed === undefined ? role : null,
          companion: null,
          pack: undefined as unknown as Package, // set by createPackage
        };
        if (lesson.role) lesson.role.lessons.push(lesson);
        lessons.push(lesson);
      }
      return lessons;
    };

    const createPackage = (lessons: Lesson[], overlay = false) => {
      const members = lessons.flatMap((l) =>
        l.assignments.map((a) => ({
          subject: l.subject,
          cls: a.cls,
          source: l.role ?? l.fixedTeacher,
        })),
      );
      const parts: ClassPart[] = [];
      for (const { subject, cls, source } of members) {
        const c = classIndex.get(cls.id)!;
        const part = (parts[c] ??= {
          subjects: [],
          sources: [],
          preferDouble: [],
          regular: false,
          wholeClass: false,
          boundary: false,
        });
        const isRegular = !isAgAssignment(subjects[subject], cls.grade_level);
        part.subjects.push(subject);
        part.sources.push(source);
        part.preferDouble.push(prefersDoublePeriods(subjects[subject], cls.grade_level));
        part.regular ||= isRegular;
        part.wholeClass ||= isRegular && !splitPartners[c].has(subjects[subject].id);
        part.boundary ||= needsBoundary(subjects[subject], cls.grade_level);
      }
      const allowed = Array.from({ length: positions }, (_, p) =>
        members.every(
          ({ subject, cls }) =>
            getSubjectAllowedDays(subjects[subject]).includes(toWeekday(p)) &&
            getSubjectAllowedSlots(subjects[subject], maxSlotOf(cls)).includes(toSlot(p)),
        ),
      );
      const pack: Package = {
        lessons,
        classes: [...new Set(members.map((m) => classIndex.get(m.cls.id)!))],
        parts,
        allowed,
        position: -1,
        overlay,
      };
      for (const lesson of lessons) lesson.pack = pack;
      packages.push(pack);
    };

    // Simultaneous lessons need different teachers, e.g. when a trainee teaches both partner subjects
    const findCounterpart = (candidates: Lesson[], together: Lesson[]): Lesson | undefined =>
      candidates.find(
        (l) => l.fixedTeacher < 0 || !together.some((o) => o.fixedTeacher === l.fixedTeacher),
      ) ?? candidates[0];

    const isCoupled = (s: Subject) => s.coupled_class_ids.length > 0;
    const single = new Map<string, Lesson[]>();
    for (const cls of classes) {
      for (const subject of subjects) {
        if (!isCoupled(subject))
          single.set(`${cls.id}-${subject.id}`, createLessons(subject, [cls]));
      }
    }
    const packed = new Set<Lesson>();
    const pack = (lessons: Lesson[], overlay = false) => {
      for (const lesson of lessons) packed.add(lesson);
      createPackage(lessons, overlay);
    };

    // Coupled groups take a lesson of their partner subject in every class with them,
    // e.g. LMS | Deutsch. A group with a single possible slot cannot expect all partner
    // teachers at that moment: it only may share the slot with its partners.
    const coupledLessons = new Map(
      subjects.filter(isCoupled).map((s) => [
        s.id,
        createLessons(
          s,
          classes.filter((c) => s.coupled_class_ids.includes(c.id)),
        ),
      ]),
    );
    for (const [subjectId, lessons] of coupledLessons) {
      const subject = subjects[subjectIndex.get(subjectId)!];
      const partners = subjects.filter((s) => arePartners(s, subject));
      const slotCount = subject.allowed_slots.length * subject.allowed_days.length;
      for (const lesson of lessons) {
        if (packed.has(lesson)) continue;
        if (slotCount === 1 && partners.length > 0) {
          pack([lesson], true);
          continue;
        }
        const together = [lesson];
        for (const partner of partners) {
          if (isCoupled(partner)) {
            const other = findCounterpart(
              coupledLessons.get(partner.id)!.filter((l) => !packed.has(l)),
              together,
            );
            if (other) together.push(other);
            continue;
          }
          for (const { cls } of lesson.assignments) {
            const open = (single.get(`${cls.id}-${partner.id}`) ?? []).filter(
              (l) => !packed.has(l),
            );
            const counterpart = findCounterpart(shuffle(open), together);
            if (counterpart) together.push(counterpart);
          }
        }
        pack(together);
      }
    }

    // Partner subjects within one class, e.g. Religion | Philosophie
    for (const cls of classes) {
      for (const subject of subjects) {
        if (isCoupled(subject)) continue;
        const open = (s: Subject) =>
          (single.get(`${cls.id}-${s.id}`) ?? []).filter((l) => !packed.has(l));
        const partners = subjects.filter(
          (s) => s !== subject && !isCoupled(s) && arePartners(s, subject),
        );
        // The subject with the most hours leads, so every partner hour finds its counterpart
        const lead = [subject, ...partners].sort((a, b) => open(b).length - open(a).length)[0];
        if (partners.length > 0 && lead !== subject) continue;
        for (const lesson of open(subject)) {
          const together = [lesson];
          for (const partner of partners) {
            const counterpart = findCounterpart(open(partner), together);
            if (counterpart) together.push(counterpart);
          }
          pack(together);
        }
      }
    }
    for (const lessons of single.values())
      for (const lesson of lessons) if (!packed.has(lesson)) pack([lesson]);

    assignInitialTeachers(roles);
    return { packages, roles, companions: createCompanions(packages.flatMap((p) => p.lessons)) };
  }

  // Roles with the fewest suitable teachers choose first
  function assignInitialTeachers(roles: Role[]) {
    const left = [...capacity];
    for (const t of teachers) {
      for (const cfg of t.training_subjects) {
        const mentor =
          cfg.mentor_teacher_id === null ? undefined : teacherIndex.get(cfg.mentor_teacher_id);
        if (t.is_trainee && mentor !== undefined) left[mentor]--;
      }
    }
    const choice = (r: Role) => r.preferred.length || Infinity;
    for (const role of shuffle(roles).sort(
      (a, b) => choice(a) - choice(b) || b.lessons.length - a.lessons.length,
    )) {
      const ranked = shuffle(role.options).sort((a, b) => a.cost - b.cost);
      role.current = ranked.find((o) => left[o.teacher] >= role.lessons.length) ?? ranked[0];
      left[role.current.teacher] -= role.lessons.length;
    }
  }

  function createCompanions(lessons: Lesson[]): Companion[] {
    const companions: Companion[] = [];
    const add = (count: number, companion: Omit<Companion, "host">) => {
      if (companion.hosts.length === 0) return;
      for (let i = 0; i < count; i++) {
        const created: Companion = { ...companion, host: null };
        const host = shuffle(companion.hosts)
          .sort(
            (a, b) =>
              Number(teacherOf(b) === companion.hostTeacher) -
              Number(teacherOf(a) === companion.hostTeacher),
          )
          .find((l) => !l.companion);
        if (host) {
          host.companion = created;
          created.host = host;
        }
        companions.push(created);
      }
    };
    teachers.forEach((trainee, teacher) => {
      if (!trainee.is_trainee) return;
      for (const cfg of trainee.training_subjects) {
        const mentor =
          cfg.mentor_teacher_id === null ? undefined : teacherIndex.get(cfg.mentor_teacher_id);
        if (mentor === undefined) continue;
        const own = lessons.filter((l) => l.subject === subjectIndex.get(cfg.subject_id));
        const regular = own.filter((l) => l.role);
        add(1, {
          teacher: mentor,
          kind: "mentored",
          hosts: own.filter((l) => l.fixedTeacher === teacher),
          hostTeacher: -1,
        });
        add(cfg.guided_hours, { teacher, kind: "guided", hosts: regular, hostTeacher: mentor });
        add(cfg.observation_hours, {
          teacher,
          kind: "observation",
          hosts: regular,
          hostTeacher: -1,
        });
      }
    });
    return companions;
  }
}

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function countGaps(mask: number): number {
  if (mask === 0) return 0;
  const bits = mask.toString(2);
  const used = bits.split("1").length - 1;
  return bits.lastIndexOf("1") + 1 - used;
}
