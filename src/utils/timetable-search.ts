import { WEEKDAYS } from "@/types";
import type { DoubleStaffKind, Subject, Weekday } from "@/types";
import {
  arePartners,
  effectiveHours,
  getDesiredLessons,
  isTeacherPresent,
  shuffle,
} from "./scheduler-rules";
import { wouldViolateDoublePeriodRule } from "./scheduler-state";
import {
  buildPackages,
  SearchGrid,
  teacherOf,
  type ClassPart,
  type Companion,
  type Lesson,
  type Package,
  type Role,
  type SearchAssignment,
  type SearchInput,
  type TeacherOption,
} from "./timetable-packages";

// Local search for a timetable: start with a rough plan and improve it step by step by
// moving and swapping lessons (simulated annealing). Two ideas make it effective:
//   - Lessons that must happen together (partner subjects, coupled classes) form one
//     package from the start and are always moved as a whole.
//   - The mentor hour, guided lessons and observation of a trainee are planned along with the
//     lessons instead of being squeezed in afterwards.

export interface PlannedHour {
  assignment: SearchAssignment;
  teacherId: number;
  day: Weekday;
  slot: number;
  /** False for further classes of a coupled lesson: the teacher spends only one hour. */
  countsTeacherHour: boolean;
  second?: { teacherId: number; kind: DoubleStaffKind };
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
const TEACHER_GAP = 200; // per free period
const SHORT_DAY = 200; // per lesson a teacher with many hours has too few on a day
const SPLIT_LESSONS = 400; // same subject twice a day, but not in a row
const MANY_LATE_STARTS = 400; // per day a class starts late beyond MAX_LATE_STARTS
const SINGLE_LESSON = 100; // per single lesson where double periods are preferred
const CROWDED_DAY = 300; // per hour beyond two of the same subject on one day
const LATE_START = 300; // per slot a class starts after the second one
const WORKLOAD = 4; // evens out main subjects between teachers

const MAX_LATE_STARTS = 2; // days per week a class may start after the first slot

const START_TEMPERATURE = 1600;
const END_TEMPERATURE = 40;
const MOVES_PER_PACKAGE = 8000;

function wrongHostCost(companion: Companion): number {
  const { host, hostTeachers } = companion;
  if (!host || hostTeachers.length === 0) return 0;
  return hostTeachers.includes(teacherOf(host)) ? 0 : COMPANION_MISSING;
}

function companionCost(companion: Companion): number {
  const seated = !!companion.host && companion.host.pack.position >= 0;
  return (seated ? 0 : COMPANION_MISSING) + wrongHostCost(companion);
}

/** Plans all assignments. Hours that would break a rule are left out of the result. */
export function searchTimetable(input: SearchInput): PlannedHour[] {
  const { teachers, classes, subjects } = input;
  const grid = new SearchGrid(input);
  const { slotsPerDay, positions, minHours } = grid;
  const dayOf = (position: number) => Math.floor(position / slotsPerDay);
  const capacity = teachers.map(effectiveHours);
  // Subjects of which every child attends only one, by class
  const splitGroups = grid.splitPartners.map((partners) => {
    const groups = [...partners].map(([id, others]) =>
      [id, ...others].map((s) => grid.subjects.get(s)!),
    );
    const isCovered = (group: number[], i: number) =>
      groups.some((g, j) => j < i && group.every((s) => g.includes(s)));
    return groups.filter((g, i) => !isCovered(g, i));
  });
  const available = teachers.map((t) =>
    Array.from({ length: positions }, (_, p) =>
      isTeacherPresent(t, grid.toWeekday(p), grid.toSlot(p)),
    ),
  );

  const { packages, roles, companions } = buildPackages(input, grid);
  if (packages.length === 0) return [];

  // ── State ───────────────────────────────────────────────────────────────────
  const occupied = new Int16Array(teachers.length * positions);
  const dayMask = new Int32Array(teachers.length * 5); // slots with a lesson, one bit each
  const gapsOfMask = Array.from({ length: 1 << slotsPerDay }, (_, mask) => countGaps(mask));
  const lessonsOfMask = gapsOfMask.map((_, mask) => countLessons(mask));
  const desiredLessons = teachers.flatMap((t) =>
    WEEKDAYS.map((day) => getDesiredLessons(t, day.value, slotsPerDay)),
  );
  // By teacher: lessons missing on days with less than desired
  const missingLessons = teachers.map((_, t) =>
    desiredLessons.slice(t * 5, t * 5 + 5).reduce((sum, lessons) => sum + lessons, 0),
  );
  const load = new Int32Array(teachers.length);
  const workload = new Float64Array(teachers.length);
  const cells: (Package | null)[] = new Array(classes.length * positions).fill(null);
  const overlays: (Package | null)[] = new Array(classes.length * positions).fill(null);
  const classDayCost = new Int32Array(classes.length * 5);
  const startsLate = new Uint8Array(classes.length * 5);
  const lateStarts = new Int32Array(classes.length);

  // Parallel restrictions: number of simultaneous lessons per restricted subject
  const restricted = subjects.map((s) => s.no_parallel_classes || isExcludedBySomeone(s));
  const exclusions = getExclusions(subjects, grid);
  const running = new Int16Array(subjects.length * positions);

  let cost = 0;

  let temperature = START_TEMPERATURE;

  addInitialCosts();
  placeRoughly();
  const movable = packages.filter((p) => !p.overlay && p.allowed.some(Boolean));
  const adjustable = roles.filter((r) => r.options.length > 1);
  const guests = companions.filter((c) => c.hosts.length > 1);
  improve();
  return collectHours();

  function addInitialCosts() {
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
  }

  /** Rough start: hardest packages first, early slots first. */
  function placeRoughly() {
    const freedom = (pack: Package) => pack.allowed.filter(Boolean).length / pack.classes.length;
    for (const pack of shuffle(packages).sort((a, b) => freedom(a) - freedom(b))) {
      const free = shuffle(Array.from({ length: positions }, (_, p) => p))
        .filter(
          (p) =>
            pack.allowed[p] &&
            pack.classes.every((c) => !cells[c * positions + p] && !overlays[c * positions + p]),
        )
        .sort((a, b) => grid.toSlot(a) - grid.toSlot(b));
      if (free.length > 0) place(pack, free[0]);
    }
  }

  function improve() {
    const totalMoves = packages.length * MOVES_PER_PACKAGE;
    let best = snapshot();
    let bestCost = cost;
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
  }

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
    const displaced = getDisplaced(pack, to);
    if (!displaced) return;
    const before = cost;
    swapPackages(pack, to, displaced, from);
    if (!accept(before)) swapPackages(pack, from, displaced, to);
  }

  /** Packages that have to make room. Null if they cannot take over the old position. */
  function getDisplaced(pack: Package, to: number): Package[] | null {
    const from = pack.position;
    const displaced: Package[] = [];
    for (const c of pack.classes) {
      const other = cells[c * positions + to];
      if (!other || displaced.includes(other)) continue;
      if (from >= 0 && !other.allowed[from]) return null;
      if (!other.classes.every((o) => pack.classes.includes(o))) return null;
      displaced.push(other);
    }
    return displaced;
  }

  /** Moves a package and those it swaps places with. -1 stands for "not placed". */
  function swapPackages(pack: Package, to: number, others: Package[], othersTo: number) {
    if (pack.position >= 0) unplace(pack);
    for (const other of others) if (other.position >= 0) unplace(other);
    if (to >= 0) place(pack, to);
    if (othersTo >= 0) for (const other of others) place(other, othersTo);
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
    if (desiredLessons[day] > 0) {
      cost -= shortDayCost(teacher);
      missingLessons[teacher] += countMissing(day, mask) - countMissing(day, dayMask[day]);
      cost += shortDayCost(teacher);
    }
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
  function loadCost(teacher: number): number {
    const even = Math.round((WORKLOAD * workload[teacher] ** 2) / Math.max(1, capacity[teacher]));
    const overload = Math.max(0, load[teacher] - capacity[teacher]) * TEACHER_OVERLOAD;
    return overload + even + shortDayCost(teacher);
  }

  function countMissing(day: number, mask: number): number {
    return Math.max(0, desiredLessons[day] - lessonsOfMask[mask]);
  }

  /** Hours that are left become second teachers later, they can still fill the short days. */
  function shortDayCost(teacher: number): number {
    const left = Math.max(0, capacity[teacher] - load[teacher]);
    return Math.max(0, missingLessons[teacher] - left) * SHORT_DAY;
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

  /** Lessons that count towards the minimum of the day for every child. */
  function countRegularLessons(c: number, start: number): number {
    let lessons = 0;
    let isSplit = false;
    for (let cell = start; cell < start + slotsPerDay; cell++) {
      const part = cells[cell]?.parts[c];
      const overlay = overlays[cell]?.parts[c];
      if (part?.wholeClass || overlay?.wholeClass) lessons++;
      else if (part?.regular || overlay?.regular) isSplit = true;
    }
    return isSplit ? lessons + countSplitLessons(c, start) : lessons;
  }

  // Lessons of split subjects count as far as every child has one of them that day
  function countSplitLessons(c: number, start: number): number {
    let lessons = 0;
    for (const group of splitGroups[c]) {
      let fewest = slotsPerDay;
      for (const subject of group) {
        fewest = Math.min(fewest, countPartialLessons(c, start, subject));
        if (fewest === 0) break;
      }
      lessons += fewest;
    }
    return lessons;
  }

  function countPartialLessons(c: number, start: number, subject: number): number {
    let lessons = 0;
    for (let cell = start; cell < start + slotsPerDay; cell++) {
      if (cells[cell]?.parts[c].wholeClass || overlays[cell]?.parts[c].wholeClass) continue;
      if (hasSubject(cell, c, subject)) lessons++;
    }
    return lessons;
  }

  function costOfClassDay(c: number, day: number): number {
    const start = c * positions + day * slotsPerDay;
    const regular = countRegularLessons(c, start);
    let sum = Math.max(0, minHours[c] - regular) * CLASS_RULE;
    let first = start;
    let last = start + slotsPerDay - 1;
    while (first <= last && !cells[first] && !overlays[first]) first++;
    while (last > first && !cells[last] && !overlays[last]) last--;
    if (first > last) return sum;
    for (let cell = first; cell <= last; cell++) sum += costOfCell(c, first, cell, last);
    return sum + Math.max(0, first - start - 1) * LATE_START;
  }

  function costOfCell(c: number, first: number, cell: number, last: number): number {
    const pack = cells[cell];
    const overlay = overlays[cell];
    if (!pack && !overlay) return classes[c].allow_free_periods ? 0 : CLASS_RULE;
    let sum = pack ? costOfPart(pack.parts[c], c, first, cell, last) : 0;
    if (!overlay) return sum;
    sum += costOfPart(overlay.parts[c], c, first, cell, last);
    return pack && !mayShareSlot(pack.parts[c], overlay.parts[c]) ? sum + 2 * CLASS_RULE : sum;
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
      if (cell > first) sum += costOfRepetition(subject, c, first, cell);
    }
    return sum;
  }

  /** Compares a lesson with earlier ones of the same subject on that day. */
  function costOfRepetition(subject: number, c: number, first: number, cell: number): number {
    let before = 0;
    for (let o = first; o < cell; o++) if (hasSubject(o, c, subject)) before++;
    if (before === 0) return 0;
    const { no_repeat_per_day, no_double_periods } = subjects[subject];
    let sum = no_repeat_per_day ? CLASS_RULE : 0;
    if (before >= 2) sum += CROWDED_DAY;
    if (!hasSubject(cell - 1, c, subject)) return sum + SPLIT_LESSONS;
    if (no_double_periods) sum += CLASS_RULE;
    if (cell - 2 >= first && hasSubject(cell - 2, c, subject)) sum += CLASS_RULE;
    return sum;
  }

  function hasSubject(cell: number, c: number, subject: number): boolean {
    return (
      !!cells[cell]?.parts[c].subjects.includes(subject) ||
      !!overlays[cell]?.parts[c].subjects.includes(subject)
    );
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
      const isExcluded = exclusions.some(
        (pair) =>
          pair.includes(lesson.subject) &&
          pair.some((s) => s !== lesson.subject && taken.has(`s${s}-${position}`)),
      );
      if (isExcluded) continue;
      const days = lesson.assignments.map(
        (a) => `${a.cls.id}-${lesson.subject}-${dayOf(position)}`,
      );
      const breaksRepetition = days.some((key) => {
        const own = slotsOf.get(key);
        if (!own) return false;
        return (
          subject.no_repeat_per_day ||
          wouldViolateDoublePeriodRule(own, position, subject.no_double_periods)
        );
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
          day: grid.toWeekday(position),
          slot: grid.toSlot(position),
          countsTeacherHour: i === 0,
          ...(i === 0 && companion && wrongHostCost(companion) === 0
            ? { second: { teacherId: teachers[companion.teacher].id, kind: companion.kind } }
            : {}),
        });
      });
    }
    return hours;
  }

  function isExcludedBySomeone(subject: Subject): boolean {
    return subjects.some(
      (s) => s.no_parallel_classes && s.no_parallel_subject_ids.includes(subject.id),
    );
  }
}

/** Pairs of subjects that must not take place at the same time. */
function getExclusions(subjects: Subject[], grid: SearchGrid): [number, number][] {
  const pairs = new Map<string, [number, number]>();
  for (const subject of subjects.filter((s) => s.no_parallel_classes)) {
    const own = grid.subjects.get(subject.id)!;
    for (const id of subject.no_parallel_subject_ids) {
      const other = grid.subjects.get(id);
      if (other === undefined || other === own) continue;
      pairs.set([own, other].sort((a, b) => a - b).join("-"), [own, other]);
    }
  }
  return [...pairs.values()];
}

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

const countLessons = (mask: number) => mask.toString(2).split("1").length - 1;

function countGaps(mask: number): number {
  if (mask === 0) return 0;
  return mask.toString(2).lastIndexOf("1") + 1 - countLessons(mask);
}
