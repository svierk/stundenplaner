import type { DoubleStaffKind, Subject, Teacher, TrainingSubjectConfig } from "@/types";
import { getAddedFreePeriods, getGapScore } from "./scheduler-gaps";
import { PENALTY } from "./scheduler-report";
import {
  canTeachSubject,
  effectiveHours,
  getDesiredLessons,
  isTeacherPresent,
  shuffle,
  slotKey,
  sortByRanks,
  teacherSubjectPriority,
} from "./scheduler-rules";
import {
  slotsOfDay,
  type DraftEntry,
  type SchedulerState,
  type TeacherState,
} from "./scheduler-state";

/** Second teacher the local search has planned for a lesson. */
export interface PlannedCompanion {
  entry: DraftEntry;
  teacherId: number;
  kind: DoubleStaffKind;
}

function setSecondTeacher(entry: DraftEntry, teacher: Teacher, kind: DoubleStaffKind) {
  entry.is_double_staffed = true;
  entry.second_teacher_id = teacher.id;
  entry.second_teacher_abbreviation = teacher.abbreviation;
  entry.second_teacher_name = `${teacher.first_name} ${teacher.last_name}`;
  entry.second_teacher_kind = kind;
}

/**
 * Second teachers required by the training of a trainee (LiV). In every training subject:
 *   1. The mentor accompanies one independent lesson ("mentored"), even in subjects that
 *      should not be double-staffed.
 *   2. The trainee joins lessons of the mentor ("guided"). Comes before the observation,
 *      because there are fewer suitable lessons.
 *   3. The trainee observes lessons of the chosen teachers, or of any regular teacher if none
 *      is chosen ("observation").
 * Has to run before `DoubleStaffing`, which skips lessons that already have a second teacher.
 */
export class TraineeSupport {
  private readonly state: SchedulerState;

  constructor(state: SchedulerState) {
    this.state = state;
  }

  run(planned: PlannedCompanion[]) {
    // Companions planned by the local search come first, as long as they still fit
    for (const { entry, teacherId, kind } of planned) {
      const { teacher } = this.state.teacherStates.get(teacherId)!;
      if (this.canJoin(teacher, entry)) this.attach(entry, teacher, kind);
    }
    for (const trainee of this.state.trainees) {
      for (const config of trainee.training_subjects) this.support(trainee, config);
    }
  }

  private support(trainee: Teacher, config: TrainingSubjectConfig) {
    const subject = this.state.getSubject(config.subject_id);
    if (!subject) return;
    const label = `LiV "${trainee.abbreviation}", Fach "${subject.name}"`;
    const mentor = this.state.allTeachers.find((t) => t.id === config.mentor_teacher_id);
    if (!mentor) {
      this.warn(`${label}: keine Ausbildungslehrkraft konfiguriert.`);
      return;
    }
    if (!this.addMentorHour(trainee, mentor, subject)) {
      this.warn(
        `${label}: begleitete EU-Stunde mit Ausbildungslehrkraft "${mentor.abbreviation}" konnte nicht eingeplant werden.`,
      );
    }
    const guided = this.joinLessons(trainee, subject, "guided", config.guided_hours, [mentor.id]);
    if (guided < config.guided_hours) {
      this.warn(
        `${label}: nur ${guided} von ${config.guided_hours} Stunde(n) Unterricht unter Anleitung eingeplant.`,
      );
    }
    const chosen = this.state.teachers.filter((t) => config.observation_teacher_ids.includes(t.id));
    const hosts = (chosen.length > 0 ? chosen : this.state.teachers).map((t) => t.id);
    const hours = config.observation_hours;
    const observed = this.joinLessons(trainee, subject, "observation", hours, hosts);
    if (observed < hours) {
      const names = chosen.map((t) => t.abbreviation).join(", ");
      const limit = names && ` bei den gewählten Lehrkräften (${names})`;
      this.warn(`${label}: nur ${observed} von ${hours} Hospitationsstunde(n)${limit} eingeplant.`);
    }
  }

  private warn(message: string) {
    this.state.warn(message, PENALTY.trainee);
  }

  private canJoin(teacher: Teacher, { day, slot }: DraftEntry): boolean {
    return this.state.hasHoursLeft(teacher) && this.state.isFree(teacher, day, slot);
  }

  private attach(entry: DraftEntry, teacher: Teacher, kind: DoubleStaffKind) {
    const state = this.state.teacherStates.get(teacher.id)!;
    setSecondTeacher(entry, teacher, kind);
    state.assignedHours++;
    state.doubleHours++;
    state.busySlots.add(slotKey(entry.day, entry.slot));
  }

  /** Lessons without a second teacher, those next to other lessons of `guest` first. */
  private getOpenLessons(subject: Subject, teacherIds: number[], guest: Teacher): DraftEntry[] {
    const state = this.state.teacherStates.get(guest.id)!;
    return sortByRanks(
      this.state.entries.filter(
        (e) =>
          e.subject_id === subject.id && teacherIds.includes(e.teacher_id) && !e.is_double_staffed,
      ),
      (e) => [getGapScore(state, e.day, e.slot)],
    );
  }

  private addMentorHour(trainee: Teacher, mentor: Teacher, subject: Subject): boolean {
    const hasMentorHour = this.state.entries.some(
      (e) =>
        e.subject_id === subject.id &&
        e.teacher_id === trainee.id &&
        e.second_teacher_kind === "mentored",
    );
    if (hasMentorHour) return true;
    const lesson = this.getOpenLessons(subject, [trainee.id], mentor).find((e) =>
      this.canJoin(mentor, e),
    );
    if (!lesson) return false;
    this.attach(lesson, mentor, "mentored");
    return true;
  }

  /** Adds the trainee to lessons of the teachers and returns the number of hours reached. */
  private joinLessons(
    trainee: Teacher,
    subject: Subject,
    kind: DoubleStaffKind,
    hours: number,
    teacherIds: number[],
  ): number {
    let joined = this.state.entries.filter(
      (e) =>
        e.subject_id === subject.id &&
        e.second_teacher_id === trainee.id &&
        e.second_teacher_kind === kind,
    ).length;
    for (const lesson of this.getOpenLessons(subject, teacherIds, trainee)) {
      if (joined >= hours) break;
      if (!this.canJoin(trainee, lesson)) continue;
      this.attach(lesson, trainee, kind);
      joined++;
    }
    return joined;
  }
}

/** What makes the hour of a second teacher less suitable. */
const COST = { lastResort: 1000, freePeriod: 50, newDay: 10, priority: 5 };
/** An hour that is still missing on a short day is worth this much. */
const SHORT_DAY_BONUS = 40;
const MAX_ROUNDS = 20;

/** A lesson and a teacher who could join it. */
interface Option {
  lesson: DraftEntry[];
  state: TeacherState;
  key: string; // of the slot
  cost: number; // without free periods
}

interface Change {
  taken: Option;
  /** The teacher of `replaced` finds `replacement` instead. */
  replaced?: Option;
  replacement?: Option;
  cost: number;
}

/**
 * Turns the remaining hours of the teachers into second teachers. The hours go where they
 * fill a free period of the teacher, or at least create none, and to days on which a teacher
 * with many hours has too few. Subjects marked with `no_double_staffing` only get one if no
 * other lesson can use the hour.
 */
export class DoubleStaffing {
  private readonly state: SchedulerState;
  private readonly chosen = new Map<DraftEntry[], Option>();
  private readonly options: Map<TeacherState, Option[]>;
  private readonly slotsPerDay: number;

  constructor(state: SchedulerState) {
    this.state = state;
    this.slotsPerDay = Math.max(1, ...state.classes.map((c) => state.getMaxHours(c)));
    this.options = this.collectOptions();
  }

  run() {
    this.distributeHours();
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (!this.improve()) break;
    }
    for (const { lesson, state } of this.chosen.values()) {
      for (const entry of lesson) setSecondTeacher(entry, state.teacher, "normal");
    }
  }

  // A lesson taught to several classes at once has one entry per class but needs
  // only one second teacher, who spends one hour on it.
  private getOpenLessons(): DraftEntry[][] {
    const lessons = new Map<string, DraftEntry[]>();
    for (const entry of this.state.entries) {
      const key = `${entry.teacher_id}-${entry.subject_id}-${slotKey(entry.day, entry.slot)}`;
      if (!lessons.has(key)) lessons.set(key, []);
      lessons.get(key)!.push(entry);
    }
    return shuffle(
      [...lessons.values()].filter((lesson) => !lesson.some((e) => e.is_double_staffed)),
    );
  }

  private collectOptions(): Map<TeacherState, Option[]> {
    const options = new Map<TeacherState, Option[]>();
    for (const lesson of this.getOpenLessons()) {
      const { teacher_id, subject_id, class_id, day, slot } = lesson[0];
      const isLastResort = this.state.getSubject(subject_id)!.no_double_staffing;
      for (const t of this.state.teachers) {
        if (t.id === teacher_id || !canTeachSubject(t, subject_id)) continue;
        if (!isTeacherPresent(t, day, slot)) continue;
        const state = this.state.teacherStates.get(t.id)!;
        const cost =
          (isLastResort ? COST.lastResort : 0) +
          teacherSubjectPriority(t, subject_id, class_id) * COST.priority;
        if (!options.has(state)) options.set(state, []);
        options.get(state)!.push({ lesson, state, key: slotKey(day, slot), cost });
      }
    }
    return options;
  }

  private add(option: Option) {
    this.chosen.set(option.lesson, option);
    option.state.busySlots.add(option.key);
  }

  private remove(option: Option) {
    this.chosen.delete(option.lesson);
    option.state.busySlots.delete(option.key);
  }

  /** Change in cost if the teacher takes the lesson as well. */
  private getCost({ lesson, state, cost }: Option): number {
    const { day, slot } = lesson[0];
    const isNewDay = getGapScore(state, day, slot) === 1;
    const freePeriods = getAddedFreePeriods(state, day, slot);
    const lessons = slotsOfDay(state.busySlots, day).length;
    const isShortDay = lessons < getDesiredLessons(state.teacher, day, this.slotsPerDay);
    return (
      cost +
      freePeriods * COST.freePeriod +
      (isNewDay ? COST.newDay : 0) -
      (isShortDay ? SHORT_DAY_BONUS : 0)
    );
  }

  private findCheapest(state: TeacherState): Change | null {
    let best: Change | null = null;
    for (const option of this.options.get(state)!) {
      if (this.chosen.has(option.lesson) || state.busySlots.has(option.key)) continue;
      const cost = this.getCost(option);
      if (!best || cost < best.cost) best = { taken: option, cost };
    }
    return best;
  }

  /** Teachers take turns, those with the most hours left in proportion to their hours first. */
  private distributeHours() {
    const getOpenShare = ({ teacher, assignedHours }: TeacherState) =>
      (effectiveHours(teacher) - assignedHours) / (effectiveHours(teacher) || 1);
    let waiting = [...this.options.keys()];
    while (waiting.length > 0) {
      waiting = waiting
        .filter((s) => this.state.hasHoursLeft(s.teacher))
        .sort((a, b) => getOpenShare(b) - getOpenShare(a));
      if (waiting.length === 0) return;
      const [state] = waiting;
      const next = this.findCheapest(state);
      if (!next) {
        waiting.shift();
        continue;
      }
      this.add(next.taken);
      state.assignedHours++;
      state.doubleHours++;
    }
  }

  /**
   * The first choices did not know the later ones: moves hours as long as that helps, also by
   * taking a lesson over from another teacher who finds a different one.
   */
  private improve(): boolean {
    let isImproved = false;
    // A copy, because the loop changes the choices
    const choices = Array.from(this.chosen.values());
    for (const current of choices) {
      if (this.chosen.get(current.lesson) !== current) continue;
      this.remove(current);
      const { taken, replaced, replacement } = this.findBestChange(current);
      if (replaced) this.remove(replaced);
      this.add(taken);
      if (replacement) this.add(replacement);
      if (taken !== current) isImproved = true;
    }
    return isImproved;
  }

  private findBestChange(current: Option): Change {
    let best: Change = { taken: current, cost: this.getCost(current) };
    for (const option of this.options.get(current.state)!) {
      if (option.state.busySlots.has(option.key)) continue;
      const holder = this.chosen.get(option.lesson);
      const change = holder
        ? this.getTakeover(option, holder)
        : { taken: option, cost: this.getCost(option) };
      if (change && change.cost < best.cost) best = change;
    }
    return best;
  }

  private getTakeover(option: Option, holder: Option): Change | null {
    this.remove(holder);
    const saved = this.getCost(holder);
    const own = this.getCost(option);
    this.add(option);
    const other = this.findCheapest(holder.state);
    this.remove(option);
    this.add(holder);
    if (!other) return null;
    return {
      taken: option,
      replaced: holder,
      replacement: other.taken,
      cost: own + other.cost - saved,
    };
  }
}
