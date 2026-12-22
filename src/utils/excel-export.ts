import * as XLSX from "xlsx";
import type { Timetable, SchoolClass, Teacher, TimetableEntry, Weekday } from "@/types";
import { WEEKDAYS } from "@/types";

const DAY_LABELS = WEEKDAYS.map((w) => w.label);

// Marker suffix for the second teacher: (M) mentor-accompanied independent hour of a trainee,
// (H) observation, (A) guided lesson, no suffix for regular double staffing.
const KIND_SUFFIX: Record<string, string> = {
  mentored: " (M)",
  observation: " (H)",
  guided: " (A)",
  normal: "",
};
const KIND_LABEL: Record<string, string> = {
  mentored: "Begleitung",
  observation: "Hospitation",
  guided: "Anleitung",
  normal: "Doppelbesetzung",
};

function secondTeacherSuffix(entry: TimetableEntry): string {
  if (!entry.is_double_staffed || !entry.second_teacher_abbreviation) return "";
  return ` + ${entry.second_teacher_abbreviation}${KIND_SUFFIX[entry.second_teacher_kind ?? "normal"]}`;
}

export function exportTimetableToExcel(
  timetable: Timetable,
  classes: SchoolClass[],
  teachers: Teacher[],
  _subjects: unknown,
): Uint8Array {
  const wb = XLSX.utils.book_new();

  // ── Sheet per class ──────────────────────────────────────────────────────
  for (const cls of classes) {
    const classEntries = timetable.entries.filter((e) => e.class_id === cls.id);
    if (classEntries.length === 0) continue;

    const maxSlot = classEntries.reduce((m, e) => Math.max(m, e.slot), 0);

    const headerRow = ["Stunde", ...DAY_LABELS];
    const dataRows: string[][] = [headerRow];

    for (let slot = 1; slot <= maxSlot; slot++) {
      const row: string[] = [`${slot}.`];
      for (const wd of [1, 2, 3, 4, 5] as Weekday[]) {
        const entry = classEntries.find((e) => e.day === wd && e.slot === slot);
        if (entry) {
          row.push(`${entry.subject_name}\n${entry.teacher_abbreviation}${secondTeacherSuffix(entry)}`);
        } else {
          row.push("");
        }
      }
      dataRows.push(row);
    }

    const ws = XLSX.utils.aoa_to_sheet(dataRows);
    ws["!cols"] = [{ wch: 8 }, ...DAY_LABELS.map(() => ({ wch: 18 }))];
    XLSX.utils.book_append_sheet(wb, ws, `Klasse ${cls.name}`);
  }

  // ── Teacher overview sheet ────────────────────────────────────────────────
  const teacherRows: string[][] = [["Lehrkraft", "Kürzel", "Std/Wo geplant", "Std/Wo verf.", "Auslastung %"]];
  for (const teacher of teachers) {
    // Count both primary lessons and second-teacher attachments (double staffing,
    // trainee observation, guided lessons and mentoring) — all occupy an hour of the teacher's week.
    // A lesson taught to several classes at once has one entry per class but counts once.
    const assigned = new Set(
      timetable.entries
        .filter((e) => e.teacher_id === teacher.id || (e.is_double_staffed && e.second_teacher_id === teacher.id))
        .map((e) => `${e.day}-${e.slot}`),
    ).size;
    const available = Math.max(0, teacher.hours_per_week - teacher.additional_duty_hours);
    const pct = available > 0 ? Math.round((assigned / available) * 100) : 0;
    teacherRows.push([
      `${teacher.last_name}, ${teacher.first_name}`,
      teacher.abbreviation,
      assigned.toString(),
      available.toString(),
      `${pct}%`,
    ]);
  }
  const teacherWs = XLSX.utils.aoa_to_sheet(teacherRows);
  teacherWs["!cols"] = [{ wch: 25 }, { wch: 8 }, { wch: 15 }, { wch: 12 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, teacherWs, "Lehrkräfte-Übersicht");

  // ── Teacher timetable sheet ───────────────────────────────────────────────
  for (const teacher of teachers) {
    // Include second-teacher attachments so trainees (and double-staffed regular teachers)
    // get a complete personal plan.
    const teacherEntries = timetable.entries.filter(
      (e) => e.teacher_id === teacher.id || (e.is_double_staffed && e.second_teacher_id === teacher.id),
    );
    if (teacherEntries.length === 0) continue;

    const maxSlot = teacherEntries.reduce((m, e) => Math.max(m, e.slot), 0);

    const headerRow = ["Stunde", ...DAY_LABELS];
    const dataRows: string[][] = [headerRow];

    for (let slot = 1; slot <= maxSlot; slot++) {
      const row: string[] = [`${slot}.`];
      for (const wd of [1, 2, 3, 4, 5] as Weekday[]) {
        const entry = teacherEntries.find((e) => e.day === wd && e.slot === slot);
        if (entry) {
          const isSecondary = entry.teacher_id !== teacher.id;
          const label = isSecondary
            ? ` (${KIND_LABEL[entry.second_teacher_kind ?? "normal"]})`
            : "";
          row.push(`${entry.subject_name}\n${entry.class_name}${label}`);
        } else {
          row.push("");
        }
      }
      dataRows.push(row);
    }

    const ws = XLSX.utils.aoa_to_sheet(dataRows);
    ws["!cols"] = [{ wch: 8 }, ...DAY_LABELS.map(() => ({ wch: 18 }))];
    const sheetName = teacher.abbreviation.slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  const buffer = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Uint8Array(buffer);
}
