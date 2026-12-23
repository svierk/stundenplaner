import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useClassStore } from "@/stores/class-store";
import { useTeacherStore } from "@/stores/teacher-store";
import { useTimetableStore } from "@/stores/timetable-store";
import type { SchoolClass, Teacher, Timetable } from "@/types";
import { exportClassPlans, exportTeacherPlans } from "@/utils/excel-export";
import { exportPlansToPdf } from "@/utils/pdf-export";
import { TimetablePage } from "./timetable";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@/services/database", () => ({
  getSubjects: async () => [],
  getTeachers: async () => useTeacherStore.getState().teachers,
  getClasses: async () => useClassStore.getState().classes,
  getTimetables: async () => useTimetableStore.getState().timetables,
  getGradeLevelConfigs: async () => [],
}));
vi.mock("@/utils/excel-export", () => ({
  exportClassPlans: vi.fn(() => new Uint8Array([1])),
  exportTeacherPlans: vi.fn(() => new Uint8Array([2])),
}));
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

describe("export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(save).mockResolvedValue("/tmp/plan");
    useClassStore.setState({ classes });
    useTeacherStore.setState({ teachers });
    useTimetableStore.setState({ timetables: [timetable], activeTimetable: timetable });
    render(<TimetablePage />);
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
});
