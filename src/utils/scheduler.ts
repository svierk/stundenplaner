import type { GradeLevelConfig, SchedulerResult, SchoolClass, Subject, Teacher } from "@/types";
import { AssignmentList } from "./scheduler-assignments";
import { DayBalance } from "./scheduler-balance";
import { LessonPlacement } from "./scheduler-placement";
import { Repair } from "./scheduler-repair";
import { PENALTY, Report } from "./scheduler-report";
import { DoubleStaffing, TraineeSupport, type PlannedCompanion } from "./scheduler-second-teachers";
import { lessonKey, SchedulerState } from "./scheduler-state";
import { searchTimetable } from "./timetable-search";

interface Configuration {
  teachers: Teacher[];
  classes: SchoolClass[];
  subjects: Subject[];
  gradeLevelConfigs: GradeLevelConfig[];
}

/** "search" places all lessons with the local search, "random" one by one in random order. */
type Strategy = "search" | "random";

interface Attempt {
  result: SchedulerResult;
  penalty: number;
}

export function generateTimetable(
  teachers: Teacher[],
  classes: SchoolClass[],
  subjects: Subject[],
  gradeLevelConfigs: GradeLevelConfig[],
  maxAttempts = 1000,
  searchRuns = 2,
): SchedulerResult {
  const configuration = { teachers, classes, subjects, gradeLevelConfigs };
  // If the search finds no complete plan, there probably is none. Random orderings may split
  // a subject between teachers, which the search never does.
  const strategies = [
    ...Array.from({ length: searchRuns }, (): Strategy => "search"),
    ...Array.from({ length: maxAttempts }, (): Strategy => "random"),
  ];
  let best: Attempt | null = null;
  for (const strategy of strategies) {
    const attempt = runAttempt(configuration, strategy, best?.penalty ?? Infinity);
    if (attempt && attempt.penalty < (best?.penalty ?? Infinity)) best = attempt;
    if (best?.penalty === 0) break;
  }
  return best!.result;
}

/** Returns null if the attempt cannot beat `penaltyLimit`, the best penalty so far. */
function runAttempt(
  configuration: Configuration,
  strategy: Strategy,
  penaltyLimit: number,
): Attempt | null {
  const { teachers, classes, subjects, gradeLevelConfigs } = configuration;
  const state = new SchedulerState(teachers, classes, subjects, gradeLevelConfigs);
  const assignments = new AssignmentList(state);
  let companions: PlannedCompanion[] = [];
  if (strategy === "search") companions = runSearch(configuration, state, assignments);
  else new LessonPlacement(state, assignments).run();
  new Repair(state, assignments).run();

  // The remaining steps never place missing lessons, so an attempt that already costs
  // more than the best plan can be dropped here.
  const missingHours = assignments.getUnplaced().reduce((sum, a) => sum + a.remaining, 0);
  if (missingHours * PENALTY.unplacedHour >= penaltyLimit) return null;

  const balance = new DayBalance(state);
  balance.run();
  new Report(state, assignments, balance).run();
  new TraineeSupport(state).run(companions);
  new DoubleStaffing(state).run();

  const { entries, warnings, penalty } = state;
  const timetable = {
    name: "",
    generated_at: new Date().toISOString(),
    school_year: "",
    warnings,
  };
  return { result: { timetable, entries, warnings }, penalty };
}

/** Takes over the plan of the local search and returns the second teachers it needs. */
function runSearch(
  { teachers, classes, subjects, gradeLevelConfigs }: Configuration,
  state: SchedulerState,
  { items, substitutes }: AssignmentList,
): PlannedCompanion[] {
  const companions: PlannedCompanion[] = [];
  const hours = searchTimetable({
    teachers,
    classes,
    subjects,
    gradeLevelConfigs,
    assignments: items.filter((a) => a.remaining > 0),
    substitutes,
  });
  for (const { assignment, teacherId, day, slot, countsTeacherHour, second } of hours) {
    const { cls, subject, fixedTeacherId } = assignment;
    const { teacher } = state.teacherStates.get(teacherId)!;
    state.record({ cls, subject, day, slot }, teacher, countsTeacherHour);
    assignment.remaining--;
    if (fixedTeacherId === undefined) state.locks.set(lessonKey(cls.id, subject.id), teacher.id);
    // Attached at the end, because the steps in between may still move lessons
    if (second) companions.push({ entry: state.entries[state.entries.length - 1], ...second });
  }
  return companions;
}
