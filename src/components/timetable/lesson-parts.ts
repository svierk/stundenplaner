import type { DoubleStaffKind, TimetableEntry } from "@/types";

// Marks why a second teacher is present: (M) mentor accompanies an independent hour of a
// trainee, (H) observation, (A) guided lesson, no marker for regular double staffing.
export const KIND_SUFFIX: Record<DoubleStaffKind, string> = {
  mentored: " (M)",
  observation: " (H)",
  guided: " (A)",
  normal: "",
};
export const KIND_LABEL: Record<DoubleStaffKind, string> = {
  mentored: "Begleitung",
  observation: "Hospitation",
  guided: "Anleitung",
  normal: "Doppelbesetzung",
};

/** One subject within a tile. */
export interface LessonPart {
  subject: string;
  /** Class view: abbreviation of the teacher. Teacher view: the class or classes. */
  detail: string;
  /** The other teacher of a double-staffed lesson. */
  colleague?: string;
  /** Green instead of blue. Class view: double-staffed. Teacher view: joins someone else's lesson. */
  isHighlighted: boolean;
  tooltip: string;
}

export const hasSecondTeacher = (e: TimetableEntry) =>
  e.is_double_staffed && !!e.second_teacher_abbreviation;

function describeSecondTeacher(e: TimetableEntry): string {
  if (!hasSecondTeacher(e)) return "";
  return ` + ${e.second_teacher_abbreviation} (${KIND_LABEL[e.second_teacher_kind ?? "normal"]})`;
}

/** The lessons of one class at the same time: one part per subject. */
export function getClassParts(lessons: TimetableEntry[]): LessonPart[] {
  return lessons.map((e) => ({
    subject: e.subject_name ?? "",
    detail: e.teacher_abbreviation ?? "",
    colleague: hasSecondTeacher(e)
      ? `+ ${e.second_teacher_abbreviation}${KIND_SUFFIX[e.second_teacher_kind ?? "normal"]}`
      : undefined,
    isHighlighted: hasSecondTeacher(e),
    tooltip: `${e.subject_name}: ${e.teacher_abbreviation}${describeSecondTeacher(e)}`,
  }));
}

/**
 * The lessons of one teacher at the same time. A lesson taught to several classes at once
 * is a single part that lists the classes.
 */
export function getTeacherParts(lessons: TimetableEntry[], teacherId: number): LessonPart[] {
  const bySubject = new Map<number, TimetableEntry[]>();
  for (const e of lessons) bySubject.set(e.subject_id, [...(bySubject.get(e.subject_id) ?? []), e]);
  return [...bySubject.values()].map((group) => {
    const classes = group.map((e) => e.class_name).join(", ");
    const e = group.find(hasSecondTeacher) ?? group[0];
    const suffix = KIND_SUFFIX[e.second_teacher_kind ?? "normal"];
    let colleague: string | undefined;
    if (hasSecondTeacher(e)) {
      colleague =
        e.teacher_id === teacherId
          ? `+ ${e.second_teacher_abbreviation}${suffix}`
          : `bei ${e.teacher_abbreviation}${suffix}`;
    }
    return {
      subject: e.subject_name ?? "",
      detail: classes,
      colleague,
      isHighlighted: e.teacher_id !== teacherId,
      tooltip: `${e.subject_name}, ${classes}: ${e.teacher_abbreviation}${describeSecondTeacher(e)}`,
    };
  });
}
