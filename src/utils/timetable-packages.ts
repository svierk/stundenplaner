import type {
  DoubleStaffKind,
  GradeLevel,
  GradeLevelConfig,
  SchoolClass,
  Subject,
  Teacher,
  Weekday,
} from "@/types";
import {
  arePartners,
  canTeachSubject,
  effectiveHours,
  getSplitGroups,
  getSubjectAllowedDays,
  getSubjectAllowedSlots,
  isAgAssignment,
  hasGroup,
  isCoupled,
  needsBoundary,
  prefersDoublePeriods,
  shuffle,
  sortByRanks,
  teacherSubjectPriority,
} from "./scheduler-rules";

// Building blocks of the local search in timetable-search.ts: lessons that must happen
// together (partner subjects, coupled classes) form one package.

/** Demand of one class in one subject. `fixedTeacherId` marks hours only a trainee may teach. */
export interface SearchAssignment {
  cls: SchoolClass;
  subject: Subject;
  remaining: number;
  gradeLevel: GradeLevel;
  fixedTeacherId?: number;
}

export interface SearchInput {
  teachers: Teacher[];
  classes: SchoolClass[];
  subjects: Subject[];
  gradeLevelConfigs: GradeLevelConfig[];
  assignments: SearchAssignment[];
  /** `${class_id}-${subject_id}` → teacher who should take the hours a trainee leaves over. */
  substitutes: Map<string, number>;
}

export const FALLBACK_TEACHER = 400; // per hour
const NOT_DESIGNATED = 150; // per hour, although another teacher is designated

export interface TeacherOption {
  teacher: number;
  cost: number;
}

/** One teacher takes all hours of a class (or coupled group) in a subject. */
export interface Role {
  options: TeacherOption[];
  preferred: TeacherOption[]; // options without extra cost
  current: TeacherOption;
  lessons: Lesson[];
  workload: number;
}

export interface Lesson {
  subject: number;
  assignments: SearchAssignment[];
  fixedTeacher: number; // -1 if a role decides
  role: Role | null;
  companion: Companion | null;
  pack: Package;
}

/** Second teacher required by the trainee configuration. */
export interface Companion {
  teacher: number;
  kind: DoubleStaffKind;
  hosts: Lesson[];
  host: Lesson | null;
  hostTeachers: number[]; // empty if any teacher is fine
}

export interface ClassPart {
  subjects: number[];
  preferDouble: boolean[]; // by subject
  regular: boolean;
  wholeClass: boolean; // regular lesson for all children, unlike e.g. Religion
  boundary: boolean;
}

export interface Package {
  lessons: Lesson[];
  classes: number[];
  parts: ClassPart[]; // by class index, only set for `classes`
  allowed: boolean[];
  position: number; // -1 while not placed
  overlay: boolean;
}

export const teacherOf = (lesson: Lesson): number =>
  lesson.role ? lesson.role.current.teacher : lesson.fixedTeacher;

const toIndex = (items: { id: number }[]) => new Map(items.map((item, i) => [item.id, i]));

/** The search works with positions and indexes instead of days, slots and IDs. */
export class SearchGrid {
  readonly slotsPerDay: number;
  readonly positions: number;
  readonly teachers: Map<number, number>;
  readonly classes: Map<number, number>;
  readonly subjects: Map<number, number>;
  readonly minHours: number[];
  /** By class: subjects of which every child attends only one, see `getSplitGroups`. */
  readonly splitPartners: Map<number, number[]>[];
  private readonly gradeConfig: Map<GradeLevel, GradeLevelConfig>;

  constructor({ teachers, classes, subjects, gradeLevelConfigs }: SearchInput) {
    this.gradeConfig = new Map(gradeLevelConfigs.map((g) => [g.grade_level, g]));
    this.slotsPerDay = Math.max(1, ...classes.map((c) => this.getMaxSlot(c)));
    this.positions = 5 * this.slotsPerDay;
    this.teachers = toIndex(teachers);
    this.classes = toIndex(classes);
    this.subjects = toIndex(subjects);
    this.minHours = classes.map((c) => this.gradeConfig.get(c.grade_level)?.min_hours_per_day ?? 4);
    this.splitPartners = classes.map((c) => getSplitGroups(c, subjects));
  }

  getMaxSlot(cls: SchoolClass): number {
    return this.gradeConfig.get(cls.grade_level)?.max_hours_per_day ?? 6;
  }

  toWeekday(position: number): Weekday {
    return (Math.floor(position / this.slotsPerDay) + 1) as Weekday;
  }

  toSlot(position: number): number {
    return (position % this.slotsPerDay) + 1;
  }
}

interface SearchElements {
  packages: Package[];
  roles: Role[];
  companions: Companion[];
}

export function buildPackages(input: SearchInput, grid: SearchGrid): SearchElements {
  return new PackageBuilder(input, grid).build();
}

class PackageBuilder {
  private readonly input: SearchInput;
  private readonly grid: SearchGrid;
  private readonly packages: Package[] = [];
  private readonly roles: Role[] = [];
  /** Lessons of a class that are not coupled, by class and subject. */
  private readonly single = new Map<string, Lesson[]>();
  /** Lessons of coupled groups, by subject. */
  private readonly coupled = new Map<number, Lesson[]>();
  private readonly packed = new Set<Lesson>();

  constructor(input: SearchInput, grid: SearchGrid) {
    this.input = input;
    this.grid = grid;
  }

  build(): SearchElements {
    const { classes, subjects } = this.input;
    const coupled = subjects.filter(hasGroup);
    const getSingle = (cls: SchoolClass) => subjects.filter((s) => !isCoupled(s, cls.id));
    for (const cls of classes) {
      for (const subject of getSingle(cls))
        this.single.set(`${cls.id}-${subject.id}`, this.createLessons(subject, [cls]));
    }
    for (const subject of coupled) {
      const group = classes.filter((c) => isCoupled(subject, c.id));
      this.coupled.set(subject.id, this.createLessons(subject, group));
    }
    for (const subject of coupled) this.packCoupledLessons(subject);
    for (const cls of classes) {
      for (const subject of getSingle(cls)) this.packPartnerLessons(cls, subject);
    }
    for (const lessons of this.single.values()) {
      for (const lesson of lessons.filter((l) => !this.packed.has(l))) this.pack([lesson]);
    }
    this.assignInitialTeachers();
    const companions = this.createCompanions(this.packages.flatMap((p) => p.lessons));
    return { packages: this.packages, roles: this.roles, companions };
  }

  // ── Lessons ─────────────────────────────────────────────────────────────────
  /** One list entry per hour; hours of a trainee come first. */
  private getHours(classId: number, subjectId: number): SearchAssignment[] {
    const own = this.input.assignments.filter(
      (a) => a.cls.id === classId && a.subject.id === subjectId,
    );
    return sortByRanks(own, (a) => [a.fixedTeacherId === undefined ? 1 : 0]).flatMap((a) =>
      Array.from({ length: a.remaining }, () => a),
    );
  }

  /** All hours of one subject for one class, or for the whole group if it is coupled. */
  private createLessons(subject: Subject, group: SchoolClass[]): Lesson[] {
    const lists = group.map((c) => this.getHours(c.id, subject.id)).filter((l) => l.length > 0);
    const rounds = Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => {
      const assignments = lists.flatMap((l) => (l[i] ? [l[i]] : []));
      const fixed = assignments.find((a) => a.fixedTeacherId !== undefined)?.fixedTeacherId;
      return { assignments, fixed };
    });
    const open = rounds.filter((r) => r.fixed === undefined);
    const role =
      open.length > 0 ? this.createRole(subject, open[0].assignments, open.length) : null;
    return rounds.flatMap(({ assignments, fixed }) => {
      if (fixed === undefined && !role) return []; // nobody may teach this subject
      const lesson: Lesson = {
        subject: this.grid.subjects.get(subject.id)!,
        assignments,
        fixedTeacher: fixed === undefined ? -1 : this.grid.teachers.get(fixed)!,
        role: fixed === undefined ? role : null,
        companion: null,
        pack: undefined as unknown as Package, // set by createPackage
      };
      lesson.role?.lessons.push(lesson);
      return [lesson];
    });
  }

  private createRole(subject: Subject, group: SearchAssignment[], hours: number): Role | null {
    const substitute = this.input.substitutes.get(`${group[0].cls.id}-${subject.id}`);
    const rated = this.input.teachers
      .filter((t) => !t.is_trainee && effectiveHours(t) > 0 && canTeachSubject(t, subject.id))
      .map((t) => ({
        id: t.id,
        priority: Math.min(...group.map((a) => teacherSubjectPriority(t, subject.id, a.cls.id))),
      }));
    if (rated.length === 0) return null;
    // By priority: designated for the class, allowed in general, only as a fallback
    const hasDesignated = rated.some((r) => r.priority === 1);
    const costs = [0, 0, hasDesignated ? NOT_DESIGNATED : 0, FALLBACK_TEACHER];
    const options = rated.map(({ id, priority }): TeacherOption => {
      const extra = substitute === undefined ? 0 : FALLBACK_TEACHER;
      const perHour = id === substitute ? 0 : costs[priority] + extra;
      return { teacher: this.grid.teachers.get(id)!, cost: perHour * hours };
    });
    const config = subject.grade_configs.find((g) => g.grade_level === group[0].gradeLevel);
    const isMain = (config?.category_override ?? subject.category) === "main";
    const role: Role = {
      options,
      preferred: options.filter((o) => o.cost === 0),
      current: options[0],
      lessons: [],
      workload: hours * (isMain ? 3 : 1),
    };
    this.roles.push(role);
    return role;
  }

  // ── Packages ────────────────────────────────────────────────────────────────
  /**
   * Coupled groups take a lesson of their partner subject in every class with them, e.g.
   * LMS | Deutsch. A group with a single possible slot cannot expect all partner teachers at
   * that moment: it only may share the slot with its partners.
   */
  private packCoupledLessons(subject: Subject) {
    const partners = this.input.subjects.filter((s) => arePartners(s, subject));
    const slotCount = subject.allowed_slots.length * subject.allowed_days.length;
    for (const lesson of this.coupled.get(subject.id)!) {
      if (this.packed.has(lesson)) continue;
      if (slotCount === 1 && partners.length > 0) {
        this.pack([lesson], true);
        continue;
      }
      const together = [lesson];
      for (const candidates of partners.flatMap((p) => this.getPartnerLessons(lesson, p))) {
        const counterpart = this.findCounterpart(candidates, together);
        if (counterpart) together.push(counterpart);
      }
      this.pack(together);
    }
  }

  /** Open lessons of the partner subject: one list for its group and one for every other class. */
  private getPartnerLessons(lesson: Lesson, partner: Subject): Lesson[][] {
    const isOpen = (l: Lesson) => !this.packed.has(l);
    const group = this.coupled.get(partner.id);
    const others = lesson.assignments.filter((a) => !isCoupled(partner, a.cls.id));
    return [
      ...(group ? [group.filter(isOpen)] : []),
      ...others.map((a) => shuffle(this.single.get(`${a.cls.id}-${partner.id}`)!.filter(isOpen))),
    ];
  }

  /** Partner subjects within one class, e.g. Religion | Philosophie. */
  private packPartnerLessons(cls: SchoolClass, subject: Subject) {
    const partners = this.input.subjects.filter(
      (s) => s !== subject && !isCoupled(s, cls.id) && arePartners(s, subject),
    );
    const getOpen = (s: Subject) =>
      this.single.get(`${cls.id}-${s.id}`)!.filter((l) => !this.packed.has(l));
    // The subject with the most hours leads, so every partner hour finds its counterpart
    const [lead] = sortByRanks([subject, ...partners], (s) => [-getOpen(s).length]);
    if (lead !== subject) return;
    for (const lesson of getOpen(subject)) {
      const together = [lesson];
      for (const partner of partners) {
        const counterpart = this.findCounterpart(getOpen(partner), together);
        if (counterpart) together.push(counterpart);
      }
      this.pack(together);
    }
  }

  // Simultaneous lessons need different teachers, e.g. when a trainee teaches both partner subjects
  private findCounterpart(candidates: Lesson[], together: Lesson[]): Lesson | undefined {
    const isDifferent = (l: Lesson) =>
      l.fixedTeacher < 0 || !together.some((o) => o.fixedTeacher === l.fixedTeacher);
    return candidates.find(isDifferent) ?? candidates[0];
  }

  private pack(lessons: Lesson[], overlay = false) {
    const { positions } = this.grid;
    const { subjects } = this.input;
    const members = lessons.flatMap((l) =>
      l.assignments.map((a) => ({
        subject: subjects[l.subject],
        cls: a.cls,
      })),
    );
    const parts: ClassPart[] = [];
    for (const { subject, cls } of members) {
      const c = this.grid.classes.get(cls.id)!;
      parts[c] ??= {
        subjects: [],
        preferDouble: [],
        regular: false,
        wholeClass: false,
        boundary: false,
      };
      const part = parts[c];
      const isRegular = !isAgAssignment(subject, cls.grade_level);
      part.subjects.push(this.grid.subjects.get(subject.id)!);
      part.preferDouble.push(prefersDoublePeriods(subject, cls.grade_level));
      part.regular ||= isRegular;
      part.wholeClass ||= isRegular && !this.grid.splitPartners[c].has(subject.id);
      part.boundary ||= needsBoundary(subject, cls.grade_level);
    }
    const isAllowed = (position: number) =>
      members.every(
        ({ subject, cls }) =>
          getSubjectAllowedDays(subject).includes(this.grid.toWeekday(position)) &&
          getSubjectAllowedSlots(subject, this.grid.getMaxSlot(cls)).includes(
            this.grid.toSlot(position),
          ),
      );
    const pack: Package = {
      lessons,
      classes: [...new Set(members.map((m) => this.grid.classes.get(m.cls.id)!))],
      parts,
      allowed: Array.from({ length: positions }, (_, p) => isAllowed(p)),
      position: -1,
      overlay,
    };
    for (const lesson of lessons) {
      lesson.pack = pack;
      this.packed.add(lesson);
    }
    this.packages.push(pack);
  }

  // ── Teachers ────────────────────────────────────────────────────────────────
  private getMentor(mentorId: number | null): number | undefined {
    return mentorId === null ? undefined : this.grid.teachers.get(mentorId);
  }

  /** Roles with the fewest suitable teachers choose first. */
  private assignInitialTeachers() {
    const left = this.input.teachers.map(effectiveHours);
    for (const trainee of this.input.teachers.filter((t) => t.is_trainee)) {
      for (const { mentor_teacher_id } of trainee.training_subjects) {
        const mentor = this.getMentor(mentor_teacher_id);
        if (mentor !== undefined) left[mentor]--;
      }
    }
    const ordered = sortByRanks(shuffle(this.roles), (r) => [
      r.preferred.length || Infinity,
      -r.lessons.length,
    ]);
    for (const role of ordered) {
      const ranked = sortByRanks(shuffle(role.options), (o) => [o.cost]);
      role.current = ranked.find((o) => left[o.teacher] >= role.lessons.length) ?? ranked[0];
      left[role.current.teacher] -= role.lessons.length;
    }
  }

  private createCompanions(lessons: Lesson[]): Companion[] {
    return this.input.teachers.flatMap((trainee, teacher) => {
      if (!trainee.is_trainee) return [];
      return trainee.training_subjects.flatMap((config) => {
        const mentor = this.getMentor(config.mentor_teacher_id);
        if (mentor === undefined) return [];
        const subject = this.grid.subjects.get(config.subject_id);
        const own = lessons.filter((l) => l.subject === subject);
        const independent = own.filter((l) => l.fixedTeacher === teacher);
        const regular = own.filter((l) => l.role);
        const { guided_hours, observation_hours, observation_teacher_ids } = config;
        const observed = observation_teacher_ids.flatMap((id) => this.grid.teachers.get(id) ?? []);
        return [
          ...this.seat(1, { teacher: mentor, kind: "mentored", hosts: independent }),
          ...this.seat(guided_hours, { teacher, kind: "guided", hosts: regular }, [mentor]),
          ...this.seat(
            observation_hours,
            { teacher, kind: "observation", hosts: regular },
            observed,
          ),
        ];
      });
    });
  }

  /** Finds a first lesson for each hour, if possible one of `hostTeachers`. */
  private seat(
    count: number,
    companion: Pick<Companion, "teacher" | "kind" | "hosts">,
    hostTeachers: number[] = [],
  ): Companion[] {
    if (companion.hosts.length === 0) return [];
    return Array.from({ length: count }, () => {
      const created: Companion = { ...companion, hostTeachers, host: null };
      const host = sortByRanks(shuffle(companion.hosts), (l) => [
        hostTeachers.includes(teacherOf(l)) ? 0 : 1,
      ]).find((l) => !l.companion);
      if (host) {
        host.companion = created;
        created.host = host;
      }
      return created;
    });
  }
}
