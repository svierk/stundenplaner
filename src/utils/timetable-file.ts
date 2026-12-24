import type { SchoolClass, Subject, Teacher, Timetable, TimetableEntry } from "@/types";

/**
 * A single timetable as a file, to open it on another device. Every device has its own database
 * with its own ids, so the file also contains the classes, subjects and teachers of the
 * timetable. The import recognizes them by name or abbreviation and creates the missing ones.
 */

export const TIMETABLE_FILE_EXTENSION = "stundenplan";
const FORMAT = "stundenplaner-timetable";
const VERSION = 1;

type FileEntry = Pick<
  TimetableEntry,
  | "class_id"
  | "subject_id"
  | "teacher_id"
  | "day"
  | "slot"
  | "is_double_staffed"
  | "second_teacher_id"
  | "second_teacher_kind"
>;

export interface Configuration {
  classes: SchoolClass[];
  subjects: Subject[];
  teachers: Teacher[];
}

export interface TimetableFile extends Configuration {
  format: typeof FORMAT;
  version: number;
  name: string;
  school_year: string;
  warnings: string[];
  entries: FileEntry[];
}

export function createTimetableFile(timetable: Timetable, config: Configuration): string {
  const { entries } = timetable;
  const classIds = new Set(entries.map((e) => e.class_id));
  const subjectIds = new Set(entries.map((e) => e.subject_id));
  const teacherIds = new Set(entries.flatMap((e) => [e.teacher_id, e.second_teacher_id]));
  const file: TimetableFile = {
    format: FORMAT,
    version: VERSION,
    name: timetable.name,
    school_year: timetable.school_year,
    warnings: timetable.warnings,
    classes: config.classes.filter((c) => classIds.has(c.id)),
    subjects: config.subjects.filter((s) => subjectIds.has(s.id)),
    teachers: config.teachers
      .filter((t) => teacherIds.has(t.id))
      // The kind of duty can be personal and is not needed. The name must not be empty though,
      // because the form for teachers would then remove the hours as well.
      .map((t) => ({
        ...t,
        additional_duty_name: t.additional_duty_name ? "Zusatzaufgabe" : null,
      })),
    entries: entries.map((e) => ({
      class_id: e.class_id,
      subject_id: e.subject_id,
      teacher_id: e.teacher_id,
      day: e.day,
      slot: e.slot,
      is_double_staffed: e.is_double_staffed,
      second_teacher_id: e.second_teacher_id,
      second_teacher_kind: e.second_teacher_kind,
    })),
  };
  return JSON.stringify(file, null, 2);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isIntegerBetween = (value: unknown, min: number, max: number) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const hasArrays = (value: Record<string, unknown>, keys: string[]) =>
  keys.every((key) => Array.isArray(value[key]));

const isClass = (c: Record<string, unknown>) =>
  isText(c.name) && isIntegerBetween(c.grade_level, 1, 4);
const isSubject = (s: Record<string, unknown>) =>
  isText(s.name) &&
  isText(s.category) &&
  hasArrays(s, [
    "grade_configs",
    "allowed_days",
    "allowed_slots",
    "no_parallel_subject_ids",
    "coupled_class_ids",
    "parallel_partner_subject_ids",
    "excluded_class_ids",
  ]);
const isTeacher = (t: Record<string, unknown>) =>
  isText(t.abbreviation) &&
  typeof t.first_name === "string" &&
  typeof t.last_name === "string" &&
  typeof t.hours_per_week === "number" &&
  hasArrays(t, [
    "free_days",
    "allowed_subjects",
    "forbidden_subject_ids",
    "free_slots",
    "training_subjects",
  ]);
const DOUBLE_STAFF_KINDS = new Set(["normal", "mentored", "observation", "guided"]);

/** Reads a file and checks everything the import relies on. Throws a message for the user. */
export function parseTimetableFile(text: string): TimetableFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!isRecord(data) || data.format !== FORMAT) {
    throw new Error("Die Datei enthält keinen Stundenplan aus dieser App.");
  }
  if (typeof data.version !== "number" || data.version > VERSION) {
    throw new Error(
      "Die Datei stammt aus einer neueren Version der App. Bitte die App aktualisieren.",
    );
  }

  const damaged = new Error("Die Datei ist beschädigt oder unvollständig.");
  /** The ids of a list, provided that all its items are valid. */
  const readIds = (list: unknown, isValid: (item: Record<string, unknown>) => boolean) => {
    if (!Array.isArray(list)) throw damaged;
    const ids = list.map((item) => {
      if (!isRecord(item) || !Number.isInteger(item.id) || !isValid(item)) throw damaged;
      return item.id;
    });
    return new Set<unknown>(ids);
  };
  const classIds = readIds(data.classes, isClass);
  const subjectIds = readIds(data.subjects, isSubject);
  const teacherIds = readIds(data.teachers, isTeacher);
  const isEntry = (e: unknown) =>
    isRecord(e) &&
    classIds.has(e.class_id) &&
    subjectIds.has(e.subject_id) &&
    teacherIds.has(e.teacher_id) &&
    isIntegerBetween(e.day, 1, 5) &&
    isIntegerBetween(e.slot, 1, 20) &&
    typeof e.is_double_staffed === "boolean" &&
    (e.second_teacher_id === undefined || teacherIds.has(e.second_teacher_id)) &&
    (e.second_teacher_kind === undefined ||
      DOUBLE_STAFF_KINDS.has(e.second_teacher_kind as string));
  if (
    !isText(data.name) ||
    typeof data.school_year !== "string" ||
    !Array.isArray(data.warnings) ||
    !data.warnings.every((w) => typeof w === "string") ||
    !Array.isArray(data.entries) ||
    !data.entries.every(isEntry)
  ) {
    throw damaged;
  }
  return data as unknown as TimetableFile;
}

/** The counterparts of the file's classes, subjects and teachers on this device. */
export const findLocal = {
  class: (cls: SchoolClass, local: Configuration) =>
    local.classes.find((c) => c.name.trim() === cls.name.trim()),
  subject: (subject: Subject, local: Configuration) =>
    local.subjects.find((s) => s.name.trim() === subject.name.trim()),
  teacher: (teacher: Teacher, local: Configuration) =>
    local.teachers.find((t) => t.abbreviation.trim() === teacher.abbreviation.trim()),
};

/** What the import would add or has to assume, as lines for a confirmation. */
export function describeImport(file: TimetableFile, local: Configuration): string[] {
  const fullName = (t: Teacher) => `${t.first_name} ${t.last_name}`.trim();
  const list = (label: string, names: string[]) =>
    names.length > 0 ? [`${label}: ${names.join(", ")}`] : [];
  return [
    ...list(
      "Neue Klassen",
      file.classes.filter((c) => !findLocal.class(c, local)).map((c) => c.name),
    ),
    ...list(
      "Neue Fächer",
      file.subjects.filter((s) => !findLocal.subject(s, local)).map((s) => s.name),
    ),
    ...list(
      "Neue Lehrkräfte",
      file.teachers.filter((t) => !findLocal.teacher(t, local)).map(fullName),
    ),
    ...file.teachers.flatMap((t) => {
      const match = findLocal.teacher(t, local);
      return match && fullName(match) !== fullName(t)
        ? [
            `Das Kürzel ${t.abbreviation} gehört in der Datei zu ${fullName(t)}, hier zu ${fullName(match)}. ` +
              `Die Stunden werden ${fullName(match)} zugeordnet.`,
          ]
        : [];
    }),
  ];
}
