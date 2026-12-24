import type { Weekday } from "@/types";
import { ALL_DAYS, slotsOfDay, type TeacherState } from "./scheduler-state";

const countGaps = (slots: number[]) =>
  slots.length > 1 ? Math.max(...slots) - Math.min(...slots) + 1 - slots.length : 0;

/** Slots without a lesson between the first and the last one of each day. */
export function countTeacherFreePeriods({ busySlots }: TeacherState): number {
  return ALL_DAYS.reduce((sum, day) => sum + countGaps(slotsOfDay(busySlots, day)), 0);
}

/** By how many free periods the day of a teacher changes with another lesson. */
export function getAddedFreePeriods({ busySlots }: TeacherState, day: Weekday, slot: number) {
  const slots = slotsOfDay(busySlots, day);
  return countGaps([...slots, slot]) - countGaps(slots);
}

/**
 * How well another lesson fits into the timetable of a teacher:
 * 0 = next to or between the lessons of that day, 1 = first lesson on that day,
 * 2 = leaves a free period
 */
export function getGapScore(state: TeacherState | null, day: Weekday, slot: number): number {
  const slots = state ? slotsOfDay(state.busySlots, day) : [];
  if (slots.length === 0) return 1;
  const first = Math.min(...slots);
  const last = Math.max(...slots);
  const isAdjacent = slot === first - 1 || slot === last + 1;
  return isAdjacent || (slot > first && slot < last) ? 0 : 2;
}
