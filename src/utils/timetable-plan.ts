import {
  getClassParts,
  getTeacherParts,
  type LessonPart,
} from "@/components/timetable/lesson-parts";
import { formatDate } from "@/lib/utils";
import { MAX_SLOTS_PER_DAY } from "@/types";
import type { SchoolClass, Teacher, Timetable, TimetableEntry } from "@/types";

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
}

export const getClassEntries = (timetable: Timetable, cls: SchoolClass) =>
  timetable.entries.filter((e) => e.class_id === cls.id);

/** Includes the lessons in which the teacher is the second one. */
export const getTeacherEntries = (timetable: Timetable, teacher: Teacher) =>
  timetable.entries.filter(
    (e) =>
      e.teacher_id === teacher.id || (e.is_double_staffed && e.second_teacher_id === teacher.id),
  );

/**
 * The hours per week of a class or a teacher. Lessons at the same time count once: parallel
 * subjects of a class as well as a lesson that a teacher gives to several classes.
 */
export const countWeeklyHours = (entries: TimetableEntry[]) =>
  new Set(entries.map((e) => `${e.day}-${e.slot}`)).size;

function getClassPlan(timetable: Timetable, cls: SchoolClass): Plan {
  return {
    name: `Klasse ${cls.name}`,
    title: `Stundenplan Klasse ${cls.name}`,
    schoolYear: timetable.school_year,
    entries: getClassEntries(timetable, cls),
    getParts: getClassParts,
  };
}

function getTeacherPlan(timetable: Timetable, teacher: Teacher): Plan {
  return {
    name: teacher.abbreviation,
    title: `Stundenplan ${teacher.first_name} ${teacher.last_name} (${teacher.abbreviation})`,
    schoolYear: timetable.school_year,
    entries: getTeacherEntries(timetable, teacher),
    getParts: (lessons) => getTeacherParts(lessons, teacher.id),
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
