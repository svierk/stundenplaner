import type { Subject, TimetableEntry } from "@/types";
import { isCoupled } from "./scheduler-rules";

/** Whether two lessons of a class can swap places without breaking a rule of their subjects. */
export function isValidSwap(
  a: TimetableEntry,
  b: TimetableEntry,
  entries: TimetableEntry[],
  subjects: Subject[],
): boolean {
  return canTakePlace(a, b, entries, subjects) && canTakePlace(b, a, entries, subjects);
}

/** Whether `entry` may take the place of `target`, which leaves its slot. */
function canTakePlace(
  entry: TimetableEntry,
  target: TimetableEntry,
  entries: TimetableEntry[],
  subjects: Subject[],
): boolean {
  const subject = subjects.find((s) => s.id === entry.subject_id);
  if (!subject) return true;
  const { day, slot } = target;
  if (subject.allowed_days.length > 0 && !subject.allowed_days.includes(day)) return false;
  if (subject.allowed_slots.length > 0 && !subject.allowed_slots.includes(slot)) return false;
  // One class cannot be separated from the others of a coupled group
  if (isCoupled(subject, entry.class_id)) return false;

  const simultaneous = entries.filter(
    (e) => e.day === day && e.slot === slot && e.id !== target.id,
  );
  return (
    hasPartners(entry, subject, simultaneous) &&
    !hasParallelConflict(entry, subject, simultaneous) &&
    !breaksRepetitionRule(entry, target, subject, entries)
  );
}

const hasPartners = (entry: TimetableEntry, subject: Subject, simultaneous: TimetableEntry[]) =>
  subject.parallel_partner_subject_ids.every((id) =>
    simultaneous.some((e) => e.class_id === entry.class_id && e.subject_id === id),
  );

const hasParallelConflict = (
  entry: TimetableEntry,
  subject: Subject,
  simultaneous: TimetableEntry[],
) =>
  subject.no_parallel_classes &&
  simultaneous.some(
    (e) =>
      (e.subject_id === subject.id && e.class_id !== entry.class_id) ||
      subject.no_parallel_subject_ids.includes(e.subject_id),
  );

function breaksRepetitionRule(
  entry: TimetableEntry,
  { day, slot }: TimetableEntry,
  subject: Subject,
  entries: TimetableEntry[],
): boolean {
  const sameDay = entries.filter(
    (e) =>
      e.class_id === entry.class_id &&
      e.subject_id === subject.id &&
      e.day === day &&
      e.id !== entry.id,
  );
  if (subject.no_repeat_per_day && sameDay.length > 0) return true;
  return subject.no_double_periods && sameDay.some((e) => Math.abs(e.slot - slot) === 1);
}
