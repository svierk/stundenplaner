import { WEEKDAYS, type SchoolClass, type Subject, type Weekday } from "@/types";
import type { AssignmentList } from "./scheduler-assignments";
import type { DayBalance } from "./scheduler-balance";
import {
  canTeachSubject,
  getSubjectAllowedDays,
  getSubjectAllowedSlots,
  isAgAssignment,
  isCoupled,
  needsBoundary,
  slotKey,
} from "./scheduler-rules";
import { ALL_DAYS, type Assignment, type DraftEntry, type SchedulerState } from "./scheduler-state";

/**
 * How much a problem counts when comparing attempts. A missing lesson or a broken rule must
 * never be traded for a merely less convenient plan. Short days count per missing hour.
 */
export const PENALTY = {
  unplacedHour: 10,
  brokenRule: 10,
  hourBelowDayMinimum: 10,
  trainee: 3,
  notParallel: 1,
};

const dayName = (day: Weekday) => WEEKDAYS.find((d) => d.value === day)!.label;

/** Reports every hour that is missing and every rule the finished plan breaks. */
export class Report {
  private readonly state: SchedulerState;
  private readonly assignments: AssignmentList;
  private readonly balance: DayBalance;

  constructor(state: SchedulerState, assignments: AssignmentList, balance: DayBalance) {
    this.state = state;
    this.assignments = assignments;
    this.balance = balance;
  }

  run() {
    for (const assignment of this.assignments.getUnplaced()) this.reportUnplaced(assignment);
    for (const cls of this.state.classes) this.reportShortDays(cls);
    this.reportParallelLessons();
    for (const cls of this.state.classes) {
      this.reportSeparatePartners(cls);
      for (const day of ALL_DAYS) this.reportDay(cls, day);
    }
  }

  // ── Missing hours ───────────────────────────────────────────────────────────
  private reportUnplaced(assignment: Assignment) {
    const { cls, subject, remaining } = assignment;
    this.state.warn(
      `Klasse "${cls.name}", Fach "${subject.name}": ${remaining} Stunde(n) nicht einplanbar. ${this.findReason(assignment)}`,
      PENALTY.unplacedHour * remaining,
    );
  }

  private findReason({ cls, subject, fixedTeacherId }: Assignment): string {
    const { state } = this;
    const lockedTeacherId = fixedTeacherId ?? state.locks.get(`${cls.id}-${subject.id}`);
    const teachers = (fixedTeacherId === undefined ? state.teachers : state.allTeachers).filter(
      (t) =>
        lockedTeacherId === undefined ? canTeachSubject(t, subject.id) : t.id === lockedTeacherId,
    );
    if (teachers.length === 0) return "Keine Lehrkraft für dieses Fach konfiguriert.";
    const available = teachers.filter((t) => state.hasHoursLeft(t));
    if (available.length === 0) {
      return `Lehrkraft-Kapazität erschöpft (${teachers.map((t) => t.abbreviation).join(", ")}).`;
    }

    const isAg = isAgAssignment(subject, cls.grade_level);
    const days = getSubjectAllowedDays(subject).filter(
      (day) => !state.isDayFull(cls, day) && (!isAg || state.hasMinimumWithoutAgs(cls, day)),
    );
    if (days.length === 0) {
      return isAg
        ? "Kein Wochentag hat genug Pflicht-Stunden für AG-Platzierung (Minimum noch nicht erreicht)."
        : "Keine erlaubten Wochentage mehr verfügbar (alle voll belegt).";
    }
    const { slots } = state.classStates.get(cls.id)!;
    const free = days
      .flatMap((day) =>
        getSubjectAllowedSlots(subject, state.getMaxHours(cls)).map((slot) => ({ day, slot })),
      )
      .filter(({ day, slot }) => !slots.has(slotKey(day, slot)));
    if (free.length === 0) {
      return "Alle erlaubten Unterrichtsstunden für diese Klasse sind bereits belegt.";
    }

    const isRestricted = ({ day, slot }: (typeof free)[number]) =>
      state.isParallelRestricted(subject, slotKey(day, slot));
    const firstMatch = free.findIndex(
      (p) => !isRestricted(p) && available.some((t) => state.isFree(t, p.day, p.slot)),
    );
    const isBlocked = (firstMatch < 0 ? free : free.slice(0, firstMatch)).some(isRestricted);
    const names = available.map((t) => t.abbreviation).join(", ");
    return isBlocked
      ? `Lehrkraft (${names}) zur selben Zeit anderweitig verplant; freie Slots durch Parallelunterricht blockiert.`
      : `Lehrkraft (${names}) zur selben Zeit in einer anderen Klasse eingeplant.`;
  }

  /** Days on which some children have fewer lessons than the minimum of the grade. */
  private reportShortDays(cls: SchoolClass) {
    const minimum = this.state.getMinHours(cls);
    const units = this.balance.getUnits(cls.id);
    if (units.length === 0) return;
    for (const day of ALL_DAYS) {
      const hours = this.balance.countHours(units, day);
      if (hours >= minimum) continue;
      const suffix = this.balance.isSplitDay(units, day) ? "für alle Kinder " : "";
      this.state.warn(
        `Klasse "${cls.name}", ${dayName(day)}: nur ${hours} Stunde(n) ${suffix}geplant — Minimum für Klassenstufe ${cls.grade_level} ist ${minimum}.`,
        PENALTY.hourBelowDayMinimum * (minimum - hours),
      );
    }
  }

  // ── Broken rules ────────────────────────────────────────────────────────────
  private reportParallelLessons() {
    const bySlot = new Map<string, DraftEntry[]>();
    for (const e of this.state.entries) {
      const sk = slotKey(e.day, e.slot);
      bySlot.set(sk, [...(bySlot.get(sk) ?? []), e]);
    }
    for (const lessons of bySlot.values()) {
      const time = `${dayName(lessons[0].day)}, ${lessons[0].slot}. Stunde`;
      for (const subject of this.state.subjects) {
        this.reportParallelClasses(subject, lessons, time);
        this.reportExclusions(subject, lessons, time);
      }
    }
  }

  private reportParallelClasses(subject: Subject, lessons: DraftEntry[], time: string) {
    const own = lessons.filter((e) => e.subject_id === subject.id);
    const groups = new Set(
      own.map((e) => (subject.coupled_class_ids.includes(e.class_id) ? "group" : e.class_id)),
    );
    if (!subject.no_parallel_classes || groups.size <= 1) return;
    this.state.warn(
      `Fach "${subject.name}", ${time}: findet parallel in mehreren Klassen statt (${own.map((e) => e.class_name).join(", ")}).`,
      PENALTY.brokenRule,
    );
  }

  private reportExclusions(subject: Subject, lessons: DraftEntry[], time: string) {
    const isRunning = (id: number) => lessons.some((e) => e.subject_id === id);
    if (!isRunning(subject.id)) return;
    for (const otherId of this.state.getExclusions(subject.id)) {
      if (otherId < subject.id || !isRunning(otherId)) continue;
      this.state.warn(
        `Fächer "${subject.name}" und "${this.state.getSubject(otherId)?.name}", ${time}: dürfen nicht parallel stattfinden.`,
        PENALTY.brokenRule,
      );
    }
  }

  /** Partner subjects at different times. Coupled ones only join their partners if possible. */
  private reportSeparatePartners(cls: SchoolClass) {
    const getSlots = (subject: Subject) =>
      this.state.entries
        .filter((e) => e.class_id === cls.id && e.subject_id === subject.id)
        .map((e) => slotKey(e.day, e.slot));
    for (const subject of this.state.subjects) {
      if (isCoupled(subject)) continue;
      for (const partnerId of subject.parallel_partner_subject_ids) {
        const partner = this.state.getSubject(partnerId);
        if (!partner || partner.id < subject.id || isCoupled(partner)) continue;
        const own = getSlots(subject);
        const other = getSlots(partner);
        const [fewer, more] = own.length <= other.length ? [own, other] : [other, own];
        if (fewer.every((sk) => more.includes(sk))) continue;
        this.state.warn(
          `Klasse "${cls.name}", Fächer "${subject.name}" und "${partner.name}": konnten nicht parallel eingeplant werden.`,
          PENALTY.notParallel,
        );
      }
    }
  }

  private reportDay(cls: SchoolClass, day: Weekday) {
    const lessons = this.state.entries.filter((e) => e.class_id === cls.id && e.day === day);
    if (lessons.length === 0) return;
    const slots = new Set(lessons.map((e) => e.slot));
    const first = Math.min(...slots);
    const last = Math.max(...slots);
    if (!cls.allow_free_periods && last - first + 1 > slots.size) {
      this.state.warn(
        `Klasse "${cls.name}", ${dayName(day)}: Freistunde im Tagesablauf.`,
        PENALTY.brokenRule,
      );
    }
    for (const subject of this.state.subjects) {
      const own = new Set(lessons.filter((e) => e.subject_id === subject.id).map((e) => e.slot));
      for (const problem of this.findDayProblems(cls, subject, own, [first, last])) {
        this.state.warn(
          `Klasse "${cls.name}", Fach "${subject.name}", ${dayName(day)}: ${problem}.`,
          PENALTY.brokenRule,
        );
      }
    }
  }

  private findDayProblems(
    cls: SchoolClass,
    subject: Subject,
    slots: Set<number>,
    edges: number[],
  ): string[] {
    const own = [...slots];
    const problems: string[] = [];
    if (own.some((s) => slots.has(s + 1) && slots.has(s + 2))) {
      problems.push("mehr als zwei Stunden hintereinander");
    }
    const isRepeated = subject.no_repeat_per_day
      ? own.length > 1
      : subject.no_double_periods && own.some((s) => slots.has(s + 1));
    if (isRepeated) problems.push("mehrfach am selben Tag bzw. als Doppelstunde geplant");
    if (needsBoundary(subject, cls.grade_level) && own.some((s) => !edges.includes(s))) {
      problems.push("liegt nicht in einer Randstunde");
    }
    return problems;
  }
}
