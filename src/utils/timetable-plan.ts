import {
  getClassParts,
  getTeacherParts,
  hasSecondTeacher,
  KIND_LABEL,
  KIND_SUFFIX,
  type LessonPart,
} from "@/components/timetable/lesson-parts";
import { formatDate } from "@/lib/utils";
import { MAX_SLOTS_PER_DAY } from "@/types";
import type { DoubleStaffKind, SchoolClass, Teacher, Timetable, TimetableEntry } from "@/types";

// The colors of the app (index.css and lesson-tile.tsx) on a white background
export const PLAN_COLOR = {
  text: "0F172A",
  muted: "5C6F8A",
  primary: "2563EB",
  emerald: "047857",
  tile: "E9EFFD",
  tileBorder: "D3E0FB",
  highlightedTile: "ECFDF5",
  highlightedTileBorder: "6EE7B7",
  header: "EAF0F6",
  border: "C5D0DE",
};

/** One timetable, independent of the file format. */
export interface Plan {
  /** Short name, e.g. for the sheet. */
  name: string;
  title: string;
  schoolYear: string;
  entries: TimetableEntry[];
  getParts: (lessons: TimetableEntry[]) => LessonPart[];
  /** Lines of entries. A line may break between two entries, but not within one. */
  legend: string[][];
}

export const getClassEntries = (timetable: Timetable, cls: SchoolClass) =>
  timetable.entries.filter((e) => e.class_id === cls.id);

/** Includes the lessons in which the teacher is the second one. */
export const getTeacherEntries = (timetable: Timetable, teacher: Teacher) =>
  timetable.entries.filter(
    (e) =>
      e.teacher_id === teacher.id || (e.is_double_staffed && e.second_teacher_id === teacher.id),
  );

/** Explains the markers behind the second teacher, but only those that occur in the plan. */
function describeMarkers(entries: TimetableEntry[]): string[] {
  const kinds = new Set(entries.filter(hasSecondTeacher).map((e) => e.second_teacher_kind));
  const marked: DoubleStaffKind[] = ["mentored", "observation", "guided"];
  return marked
    .filter((kind) => kinds.has(kind))
    .map((kind) => `${KIND_SUFFIX[kind].trim()} ${KIND_LABEL[kind]}`);
}

function describeTeachers(entries: TimetableEntry[]): string[] {
  const names = new Map<string, string>();
  for (const e of entries) {
    names.set(e.teacher_abbreviation ?? "", e.teacher_name ?? "");
    if (hasSecondTeacher(e)) names.set(e.second_teacher_abbreviation!, e.second_teacher_name ?? "");
  }
  return [...names]
    .filter(([abbreviation, name]) => abbreviation && name)
    .sort(([a], [b]) => a.localeCompare(b, "de"))
    .map(([abbreviation, name]) => `${abbreviation} = ${name}`);
}

function getClassPlan(timetable: Timetable, cls: SchoolClass): Plan {
  const entries = getClassEntries(timetable, cls);
  return {
    name: `Klasse ${cls.name}`,
    title: `Stundenplan Klasse ${cls.name}`,
    schoolYear: timetable.school_year,
    entries,
    getParts: getClassParts,
    legend: [
      describeTeachers(entries),
      entries.some(hasSecondTeacher) ? ["Grün: Doppelbesetzung"] : [],
      describeMarkers(entries),
    ].filter((line) => line.length > 0),
  };
}

function getTeacherPlan(timetable: Timetable, teacher: Teacher): Plan {
  const entries = getTeacherEntries(timetable, teacher);
  return {
    name: teacher.abbreviation,
    title: `Stundenplan ${teacher.first_name} ${teacher.last_name} (${teacher.abbreviation})`,
    schoolYear: timetable.school_year,
    entries,
    getParts: (lessons) => getTeacherParts(lessons, teacher.id),
    legend: [
      entries.some((e) => e.teacher_id !== teacher.id) ? ["Grün: Doppelbesetzung"] : [],
      describeMarkers(entries),
    ].filter((line) => line.length > 0),
  };
}

/** The plans of the given classes. Classes without lessons are left out. */
export const getClassPlans = (timetable: Timetable, classes: SchoolClass[]): Plan[] =>
  classes.map((cls) => getClassPlan(timetable, cls)).filter((p) => p.entries.length > 0);

/** The plans of the given teachers. Teachers without lessons are left out. */
export const getTeacherPlans = (timetable: Timetable, teachers: Teacher[]): Plan[] =>
  teachers.map((teacher) => getTeacherPlan(timetable, teacher)).filter((p) => p.entries.length > 0);

export const getSubtitle = (plan: Pick<Plan, "schoolYear">) =>
  `Schuljahr ${plan.schoolYear}, Stand ${formatDate(new Date().toISOString())}`;

export const getLastSlot = (plan: Plan) =>
  plan.entries.reduce((max, e) => Math.max(max, e.slot), MAX_SLOTS_PER_DAY);

/** File name without characters that Windows or macOS forbid, e.g. the slash of the school year. */
export const getFileName = (name: string, extension: string) =>
  `${name.replace(/[/\\:*?"<>|]/g, "-").replace(/\s+/g, "_")}.${extension}`;

export const getExportFileName = (timetable: Timetable, subject: string, extension: string) =>
  getFileName(`Stundenplan ${timetable.school_year} ${subject}`, extension);
