import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { confirm, open, save } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useClassStore } from "@/stores/class-store";
import { useTeacherStore } from "@/stores/teacher-store";
import { useTimetableStore } from "@/stores/timetable-store";
import { subjectData, teacherData } from "@/test/form-data";
import type { SchoolClass, Subject, Teacher, Timetable } from "@/types";
import { renameTimetable } from "@/services/database";
import { importTimetable } from "@/services/timetable-import";
import { exportClassPlans, exportTeacherPlans } from "@/utils/excel-export";
import { exportOverview } from "@/utils/overview-export";
import { exportPlansToPdf } from "@/utils/pdf-export";
import { createTimetableFile } from "@/utils/timetable-file";
import { TimetablePage } from "./timetable";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn(), open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readTextFile: vi.fn() }));
vi.mock("@/services/timetable-import", () => ({ importTimetable: vi.fn() }));
vi.mock("@/services/database", () => ({
  getSubjects: async () => [],
  getTeachers: async () => useTeacherStore.getState().teachers,
  getClasses: async () => useClassStore.getState().classes,
  getTimetables: async () => useTimetableStore.getState().timetables,
  getGradeLevelConfigs: async () => [],
  renameTimetable: vi.fn(),
}));
vi.mock("@/utils/excel-export", () => ({
  exportClassPlans: vi.fn(() => new Uint8Array([1])),
  exportTeacherPlans: vi.fn(() => new Uint8Array([2])),
}));
vi.mock("@/utils/overview-export", () => ({ exportOverview: vi.fn(() => new Uint8Array([4])) }));
vi.mock("@/utils/pdf-export", () => ({ exportPlansToPdf: vi.fn(() => new Uint8Array([3])) }));

const classes = [
  { id: 1, name: "1a" },
  { id: 2, name: "1b" },
] as SchoolClass[];
const teachers = [{ id: 1, first_name: "Kim", last_name: "Abel", abbreviation: "Ab" }] as Teacher[];
const timetable = {
  id: 1,
  name: "Plan",
  school_year: "2026/2027",
  warnings: [],
  entries: classes.map((c) => ({
    id: c.id,
    class_id: c.id,
    class_name: c.name,
    subject_id: 1,
    subject_name: "Deutsch",
    teacher_id: 1,
    teacher_abbreviation: "Ab",
    day: 1,
    slot: c.id,
    is_double_staffed: false,
  })),
} as unknown as Timetable;

describe("TimetablePage", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(save).mockResolvedValue("/tmp/plan");
    useClassStore.setState({ classes });
    useTeacherStore.setState({ teachers });
    useTimetableStore.setState({ timetables: [timetable], activeTimetable: timetable });
    // The page loads its data after the first rendering
    await act(async () => render(<TimetablePage />));
  });

  const click = (title: string) => userEvent.click(screen.getByTitle(title));
  const showTeachers = () => userEvent.click(screen.getByRole("button", { name: "Lehrkräfte" }));
  const proposedName = () => vi.mocked(save).mock.calls[0][0]?.defaultPath;

  it("exports all classes or a single one", async () => {
    await click("Alle Klassen als Excel-Datei exportieren");
    expect(proposedName()).toBe("Stundenplan_2026-2027_Alle_Klassen.xlsx");
    expect(exportClassPlans).toHaveBeenLastCalledWith(timetable, classes);
    expect(invoke).toHaveBeenCalledWith("save_file", { path: "/tmp/plan", data: [1] });

    await click("Klasse 1b als Excel-Datei exportieren");
    expect(exportClassPlans).toHaveBeenLastCalledWith(timetable, [classes[1]]);
  });

  it("exports all teachers or a single one", async () => {
    await showTeachers();
    await click("Alle Lehrkräfte als Excel-Datei exportieren");
    expect(exportTeacherPlans).toHaveBeenLastCalledWith(timetable, teachers, {
      withWorkload: true,
    });

    vi.mocked(save).mockClear();
    await click("Abel, Kim (Ab) als Excel-Datei exportieren");
    expect(proposedName()).toBe("Stundenplan_2026-2027_Abel_Kim.xlsx");
    expect(exportTeacherPlans).toHaveBeenLastCalledWith(timetable, [teachers[0]], {
      withWorkload: false,
    });
  });

  it("exports all plans or a single one as PDF", async () => {
    const plans = () => vi.mocked(exportPlansToPdf).mock.lastCall?.[0].map((plan) => plan.name);
    await click("Alle Klassen als PDF-Datei exportieren");
    expect(proposedName()).toBe("Stundenplan_2026-2027_Alle_Klassen.pdf");
    expect(plans()).toEqual(["Klasse 1a", "Klasse 1b"]);
    expect(invoke).toHaveBeenCalledWith("save_file", { path: "/tmp/plan", data: [3] });

    await click("Klasse 1b als PDF-Datei exportieren");
    expect(plans()).toEqual(["Klasse 1b"]);

    await showTeachers();
    await click("Abel, Kim (Ab) als PDF-Datei exportieren");
    expect(plans()).toEqual(["Ab"]);
  });

  it("writes nothing when the dialog is cancelled", async () => {
    vi.mocked(save).mockResolvedValue(null);
    await click("Alle Klassen als Excel-Datei exportieren");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("exports the overview of all classes", async () => {
    await click(
      "Fächerverteilung, Hauptstundenplan, Lehrer- und Klassenplanung als Excel-Datei exportieren",
    );
    expect(proposedName()).toBe("Stundenplan_2026-2027_Gesamtübersicht.xlsx");
    expect(exportOverview).toHaveBeenCalledWith({ timetable, classes, subjects: [], teachers });
  });

  it("shows the hours per week of classes and teachers", async () => {
    expect(screen.getAllByText("1 Wochenstunde")).toHaveLength(2);
    await showTeachers();
    expect(screen.getByText("2 Wochenstunden")).toBeTruthy();
  });

  it("shows all class teachers next to the name of the class", async () => {
    expect(screen.queryByText(/Klassenleitung/)).toBeNull();
    const own = { is_class_teacher: true, own_class_id: 1 };
    const second = { ...teachers[0], id: 2, first_name: "Toni", last_name: "Berg" };
    act(() =>
      useTeacherStore.setState({ teachers: [teachers[0], second].map((t) => ({ ...t, ...own })) }),
    );
    expect(screen.getByText("Klassenleitung: Kim Abel, Toni Berg")).toBeTruthy();
  });

  it("renames a timetable", async () => {
    await click("Stundenpläne verwalten");
    await click("Plan umbenennen");
    const input = screen.getByLabelText("Name des Stundenplans");
    await userEvent.clear(input);
    expect(screen.getByTitle("Namen speichern")).toHaveProperty("disabled", true);
    await userEvent.type(input, " Entwurf 2 {Enter}");
    expect(renameTimetable).toHaveBeenCalledWith(1, "Entwurf 2");
    expect(useTimetableStore.getState().activeTimetable?.name).toBe("Entwurf 2");
  });

  it("saves a timetable as a file", async () => {
    await click("Stundenpläne verwalten");
    await click("Plan als Datei weitergeben");
    expect(proposedName()).toBe("Plan.stundenplan");
    const { data } = vi.mocked(invoke).mock.lastCall![1] as { data: number[] };
    const file = JSON.parse(new TextDecoder().decode(new Uint8Array(data)));
    expect(file).toMatchObject({ name: "Plan", entries: [{ class_id: 1 }, { class_id: 2 }] });
  });

  describe("import", () => {
    const config = {
      classes: [{ id: 7, name: "1a", grade_level: 1 }] as SchoolClass[],
      subjects: [],
      teachers: [],
    };
    const importFile = async (text: string) => {
      vi.mocked(open).mockResolvedValue("/tmp/plan.stundenplan");
      vi.mocked(readTextFile).mockResolvedValue(text);
      await click("Stundenplan aus einer Datei importieren");
    };
    const plan = { ...timetable, entries: [] };

    it("imports under a new name if the name is taken", async () => {
      await importFile(createTimetableFile(plan, config));
      expect(vi.mocked(importTimetable).mock.lastCall?.[2]).toBe("Plan (importiert)");
    });

    it("asks first if the import adds something", async () => {
      vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const file = createTimetableFile(
        { ...timetable, entries: [timetable.entries[0]] },
        {
          classes: [{ id: 1, name: "3c", grade_level: 3 }] as SchoolClass[],
          subjects: [{ ...subjectData(), id: 1, created_at: "" } as Subject],
          teachers: [{ ...teacherData(), id: 1, created_at: "" }],
        },
      );
      await importFile(file);
      expect(vi.mocked(confirm).mock.lastCall?.[0]).toContain("Neue Klassen: 3c");
      expect(importTimetable).not.toHaveBeenCalled();
      await importFile(file);
      expect(importTimetable).toHaveBeenCalledOnce();
    });

    it("rejects other files", async () => {
      await importFile("{}");
      expect(importTimetable).not.toHaveBeenCalled();
    });
  });
});
