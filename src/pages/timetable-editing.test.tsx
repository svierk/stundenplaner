import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { confirm } from "@tauri-apps/plugin-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/services/database";
import { useClassStore } from "@/stores/class-store";
import { useSubjectStore } from "@/stores/subject-store";
import { useTeacherStore } from "@/stores/teacher-store";
import { useTimetableStore } from "@/stores/timetable-store";
import { subjectData, teacherData } from "@/test/form-data";
import { clearDatabase } from "@/test/memory-database";
import { choose, clickButton, renderPage } from "@/test/render-page";
import type { SubjectFormData } from "@/types";
import * as scheduler from "@/utils/scheduler";
import { TimetablePage } from "./timetable";

vi.mock("@tauri-apps/plugin-sql", () => import("@/test/memory-database"));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn(), open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readTextFile: vi.fn() }));

const classData = (name: string) => ({ name, grade_level: 1 as const, allow_free_periods: true });
const active = () => useTimetableStore.getState().activeTimetable;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(confirm).mockReset();
  clearDatabase();
  useSubjectStore.setState({ subjects: [] });
  useTeacherStore.setState({ teachers: [] });
  useClassStore.setState({ classes: [] });
  useTimetableStore.setState({ timetables: [], activeTimetable: null });
});

describe("generating a timetable", () => {
  const createConfig = async () => {
    await db.createClass(classData("1a"));
    await db.createSubject(subjectData());
    await db.createTeacher(teacherData());
  };

  it("needs subjects, teachers and classes", async () => {
    renderPage(<TimetablePage />);
    await clickButton("Stundenplan generieren");
    expect(await screen.findByText("Konfiguration unvollständig")).toBeVisible();
    expect(await db.getTimetables()).toEqual([]);
  });

  it("saves the timetable and shows it", async () => {
    await createConfig();
    renderPage(<TimetablePage />);
    await waitFor(() => expect(useSubjectStore.getState().subjects).toHaveLength(1));
    await clickButton("Stundenplan generieren");
    expect(await screen.findByText("Stundenplan generiert")).toBeVisible();
    expect(await db.getTimetables()).toHaveLength(1);
    expect(active()?.entries).toHaveLength(2);
    expect(screen.getByText("2 Wochenstunden")).toBeVisible();
  });

  it("shows the warnings on demand", async () => {
    await createConfig();
    vi.spyOn(scheduler, "generateTimetable").mockReturnValue({
      timetable: { name: "", generated_at: "", school_year: "", warnings: [] },
      entries: [],
      warnings: ["Deutsch fehlt"],
    });
    renderPage(<TimetablePage />);
    await waitFor(() => expect(useSubjectStore.getState().subjects).toHaveLength(1));
    await clickButton("Stundenplan generieren");
    expect(await screen.findByText("0 Einträge erstellt, 1 Warnungen.")).toBeVisible();
    expect(screen.queryByText("Deutsch fehlt")).toBeNull();
    await clickButton("1 Warnung");
    expect(screen.getByText("Deutsch fehlt")).toBeVisible();
  });

  it("reports if generating fails", async () => {
    await createConfig();
    vi.spyOn(scheduler, "generateTimetable").mockImplementation(() => {
      throw new Error("unlösbar");
    });
    renderPage(<TimetablePage />);
    await waitFor(() => expect(useSubjectStore.getState().subjects).toHaveLength(1));
    await clickButton("Stundenplan generieren");
    expect(await screen.findByText("Error: unlösbar")).toBeVisible();
    expect(screen.getByRole("button", { name: "Stundenplan generieren" })).toBeEnabled();
  });
});

describe("a saved timetable", () => {
  /** Class 1a has German on Monday and maths on Tuesday, class 1b the other way round. */
  const showTimetable = async (
    german: Partial<SubjectFormData> = {},
    maths: Partial<SubjectFormData> = {},
  ) => {
    const classIds = [await db.createClass(classData("1a")), await db.createClass(classData("1b"))];
    const mathsId = await db.createSubject(subjectData({ name: "Mathematik", ...maths }));
    const germanId = await db.createSubject(subjectData(german));
    const teacherIds = [
      await db.createTeacher(teacherData()),
      await db.createTeacher(teacherData({ last_name: "Berg", abbreviation: "Be" })),
    ];
    const lesson = (c: number, subject_id: number, day: 1 | 2, slot: number, teacher = c) => ({
      class_id: classIds[c],
      class_name: "",
      subject_id,
      subject_name: "",
      teacher_id: teacherIds[teacher],
      teacher_abbreviation: "",
      teacher_name: "",
      day,
      slot,
      is_double_staffed: false,
    });
    const id = await db.saveTimetable("Plan", "2026/2027", [
      lesson(0, germanId, 1, 1),
      lesson(0, mathsId, 2, 1),
      lesson(0, germanId, 2, 3, 1),
      lesson(1, mathsId, 1, 1),
      lesson(1, germanId, 2, 1),
    ]);
    await db.saveTimetable("Entwurf", "2026/2027", []);
    await useTimetableStore.getState().fetch();
    const { timetables, setActive } = useTimetableStore.getState();
    setActive(timetables.find((t) => t.id === id)!);
    renderPage(<TimetablePage />);
    await waitFor(() => expect(useTeacherStore.getState().teachers).toHaveLength(2));
    await waitFor(() => expect(useSubjectStore.getState().subjects).toHaveLength(2));
  };

  const plans = () => screen.getAllByText(/^Klasse \d|^\w+, Kim \(/).map((p) => p.textContent);

  it("shows all plans or a single one", async () => {
    await showTimetable();
    const filter = () => screen.getAllByRole("combobox")[1];
    expect(plans()).toEqual(["Klasse 1a", "Klasse 1b"]);
    await choose(filter(), "1b");
    expect(plans()).toEqual(["Klasse 1b"]);
    await userEvent.click(screen.getByRole("button", { name: "Lehrkräfte" }));
    expect(plans()).toEqual(["Abel, Kim (Ab)", "Berg, Kim (Be)"]);
    await choose(filter(), "Berg, Kim");
    expect(plans()).toEqual(["Berg, Kim (Be)"]);
    await userEvent.click(screen.getByRole("button", { name: "Klassen" }));
    expect(plans()).toEqual(["Klasse 1b"]);
  });

  it("selects another timetable or none", async () => {
    await showTimetable();
    const selection = () => screen.getAllByRole("combobox")[0];
    await choose(selection(), "Entwurf");
    expect(active()?.name).toBe("Entwurf");
    await choose(selection(), "– Keinen auswählen –");
    expect(screen.getByText("Kein Stundenplan ausgewählt")).toBeVisible();
  });

  it("deletes the shown timetable only after a confirmation", async () => {
    vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValue(true);
    vi.spyOn(db, "deleteTimetable").mockRejectedValueOnce("gesperrt");
    await showTimetable();
    await clickButton("Löschen");
    await clickButton("Löschen");
    expect(await screen.findByText("Fehler beim Löschen")).toBeVisible();
    expect(active()?.name).toBe("Plan");
    await clickButton("Löschen");
    expect(await screen.findByText("Stundenplan gelöscht")).toBeVisible();
    expect(active()).toBeNull();
    expect(await db.getTimetables()).toMatchObject([{ name: "Entwurf" }]);
  });

  it("deletes several timetables at once", async () => {
    vi.spyOn(db, "deleteTimetables").mockRejectedValueOnce("gesperrt");
    await showTimetable();
    await userEvent.click(screen.getByTitle("Stundenpläne verwalten"));
    await clickButton("Alle auswählen");
    await clickButton("Auswahl aufheben");
    await userEvent.click(screen.getByRole("checkbox", { name: "Entwurf" }));
    await clickButton("Alle auswählen");
    await clickButton("2 Löschen");
    expect(await screen.findByText("Fehler beim Löschen")).toBeInTheDocument();
    await clickButton("2 Löschen");
    expect(await screen.findByText("2 Stundenpläne gelöscht")).toBeVisible();
    expect(await db.getTimetables()).toEqual([]);
  });

  it("cancels renaming with Escape before it closes the dialog", async () => {
    await showTimetable();
    await userEvent.click(screen.getByTitle("Stundenpläne verwalten"));
    await userEvent.click(screen.getByTitle("Plan umbenennen"));
    await userEvent.type(screen.getByLabelText("Name des Stundenplans"), " 2{Escape}");
    expect(screen.getByTitle("Plan umbenennen")).toBeVisible();
    await userEvent.click(screen.getByTitle("Plan umbenennen"));
    await userEvent.click(screen.getByTitle("Umbenennen abbrechen"));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reports if renaming fails", async () => {
    vi.spyOn(db, "renameTimetable").mockRejectedValue("gesperrt");
    await showTimetable();
    await userEvent.click(screen.getByTitle("Stundenpläne verwalten"));
    await userEvent.click(screen.getByTitle("Plan umbenennen"));
    await userEvent.type(screen.getByLabelText("Name des Stundenplans"), " 2{Enter}");
    expect(await screen.findByText("Fehler beim Umbenennen")).toBeInTheDocument();
  });

  describe("dragging a lesson", () => {
    beforeEach(() => {
      // jsdom knows no active pointer for the simulated events
      vi.spyOn(Element.prototype, "setPointerCapture").mockReturnValue();
      vi.spyOn(Element.prototype, "releasePointerCapture").mockReturnValue();
    });

    afterEach(() => {
      Reflect.deleteProperty(document, "elementsFromPoint");
    });

    /** The cell of class 1a on this day in this lesson. */
    const cell = (day: number, slot: number) =>
      document.querySelector<HTMLElement>(`td[data-day="${day}"][data-slot="${slot}"]`)!;
    const tile = (day: number, slot: number) => cell(day, slot).firstElementChild!;
    /** Drags the German lesson on Monday; jsdom has no layout to find the target itself. */
    const drag = (target?: HTMLElement) => {
      Object.assign(document, { elementsFromPoint: () => (target ? [target] : []) });
      fireEvent.pointerDown(tile(1, 1));
      fireEvent.pointerMove(tile(1, 1), { clientX: 10, clientY: 10 });
      const isMarked = tile(2, 1).className.includes("ring-2");
      fireEvent.pointerUp(tile(1, 1));
      return isMarked;
    };

    it("swaps two lessons of the same teacher", async () => {
      await showTimetable();
      expect(drag(cell(2, 1))).toBe(true);
      expect(await within(cell(2, 1)).findByText("Deutsch")).toBeVisible();
      expect(within(cell(1, 1)).getByText("Mathematik")).toBeVisible();
      const [first, second] = await db.getTimetableEntries(active()!.id);
      expect([first.subject_name, second.subject_name]).toEqual(["Mathematik", "Deutsch"]);
    });

    it("swaps nothing without a suitable target", async () => {
      const swap = vi.spyOn(db, "swapTimetableEntries");
      await showTimetable();
      drag(); // outside of the plan
      drag(cell(1, 1)); // the same lesson
      drag(cell(5, 5)); // an empty cell
      drag(cell(2, 3)); // a lesson of another teacher
      fireEvent.pointerDown(tile(1, 1));
      fireEvent.pointerCancel(tile(1, 1));
      expect(tile(1, 1).className).not.toContain("opacity-50");
      expect(swap).not.toHaveBeenCalled();
    });

    it("reports if swapping fails", async () => {
      vi.spyOn(db, "swapTimetableEntries").mockRejectedValue("gesperrt");
      await showTimetable();
      drag(cell(2, 1));
      expect(await screen.findByText("Fehler beim Tauschen")).toBeVisible();
    });

    // Class 1b has maths on Monday and German on Tuesday in the first lesson. Class 1a has
    // another German lesson on Tuesday.
    it.each<[string, Partial<SubjectFormData>, Partial<SubjectFormData>]>([
      ["the day is not allowed", { allowed_days: [1] }, {}],
      ["the day is not allowed for the other subject", {}, { allowed_days: [2] }],
      ["no other class may have the subject then", { no_parallel_classes: true }, {}],
      ["no other class may have the other subject then", {}, { no_parallel_classes: true }],
      ["the subject may only take place once a day", { no_repeat_per_day: true }, {}],
    ])("swaps nothing if %s", async (_, german, maths) => {
      const swap = vi.spyOn(db, "swapTimetableEntries");
      await showTimetable(german, maths);
      expect(drag(cell(2, 1))).toBe(false);
      expect(swap).not.toHaveBeenCalled();
    });
  });
});
