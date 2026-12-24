import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { confirm } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/services/database";
import { useClassStore } from "@/stores/class-store";
import { useSubjectStore } from "@/stores/subject-store";
import { subjectData } from "@/test/form-data";
import { clearDatabase } from "@/test/memory-database";
import {
  choose,
  clickButton,
  clickCheckbox,
  fill,
  firstColumn,
  renderPage,
} from "@/test/render-page";
import { SubjectsPage } from "./subjects";

vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => import("@/test/memory-database"));

const nameInput = () => screen.getByPlaceholderText("z.B. Deutsch");
/** The part of the form below a heading. */
const section = (label: RegExp) => within(screen.getByText(label).parentElement!);
const clickIn = (label: RegExp, name: string) =>
  userEvent.click(section(label).getByRole("checkbox", { name }));

describe("SubjectsPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(confirm).mockReset();
    clearDatabase();
    useSubjectStore.setState({ subjects: [] });
    useClassStore.setState({ classes: [] });
  });

  it("creates a subject with the default settings", async () => {
    renderPage(<SubjectsPage />);
    await clickButton("Erstes Fach anlegen");
    expect(screen.getByRole("button", { name: "Speichern" })).toBeDisabled();
    expect(screen.getAllByText("Noch keine Klassen angelegt.")).toHaveLength(2);
    expect(screen.getByText("Noch keine anderen Fächer vorhanden.")).toBeVisible();
    await fill(nameInput(), " Musik ");
    await clickButton("Speichern");

    expect(await screen.findByText("Fach erstellt")).toBeVisible();
    expect(firstColumn()).toEqual(["Musik"]);
    expect(await db.getSubjects()).toMatchObject([
      subjectData({
        name: "Musik",
        category: "minor",
        grade_configs: ([1, 2, 3, 4] as const).map((grade_level) => ({
          grade_level,
          hours_per_week: 0,
          prefer_double_periods: false,
        })),
      }),
    ]);
  });

  it("creates a subject with all settings", async () => {
    const classId = await db.createClass({
      name: "1a",
      grade_level: 1,
      allow_free_periods: false,
    });
    const otherId = await db.createSubject(subjectData({ name: "Religion" }));
    renderPage(<SubjectsPage />);
    await clickButton("Neues Fach");
    await fill(nameInput(), "Philosophie");
    await choose(screen.getAllByRole("combobox")[0], "Hauptfach");

    // Grade levels: only 1 and 2, the first one with its own settings
    const grade = (level: number) =>
      within(screen.getByRole("row", { name: new RegExp(`^Klasse ${level}`) }));
    for (const level of [2, 3, 4]) {
      await userEvent.click(grade(level).getAllByRole("checkbox")[0]);
    }
    await userEvent.click(grade(2).getAllByRole("checkbox")[0]);
    await fill(grade(1).getByRole("spinbutton"), "3");
    await choose(grade(1).getByRole("combobox"), "AG");
    await clickCheckbox("Doppelstunde in Klasse 1 bevorzugt");

    // Removed and added again out of order
    await clickCheckbox("Montag");
    await clickCheckbox("Freitag");
    await clickCheckbox("Montag");
    for (const slot of [4, 2, 6, 6]) await clickCheckbox(`${slot}. Stunde`);

    await clickCheckbox("Keine Doppelstunden");
    await clickCheckbox("Doppelbesetzung nur nachrangig");
    await clickCheckbox("Nicht mehrfach am gleichen Tag");
    await clickCheckbox("Muss Randstunde sein");
    await clickCheckbox("Kein Parallelunterricht (klassenübergreifend)");
    await clickIn(/Auch nicht parallel zu/, "Religion");
    await clickIn(/Findet nicht statt in/, "1a");
    await clickIn(/gleichzeitig von derselben Lehrkraft/, "1a");
    await clickIn(/Findet parallel zu folgenden Fächern/, "Religion");
    await clickButton("Speichern");

    expect(await screen.findByText("Fach erstellt")).toBeVisible();
    const created = (await db.getSubjects()).find((s) => s.name === "Philosophie");
    expect(created).toMatchObject({
      category: "main",
      grade_configs: [
        {
          grade_level: 1,
          hours_per_week: 3,
          category_override: "activity",
          prefer_double_periods: true,
        },
        { grade_level: 2, hours_per_week: 0, prefer_double_periods: false },
      ],
      allowed_days: [1, 2, 3, 4],
      allowed_slots: [2, 4],
      no_double_periods: true,
      no_double_staffing: true,
      no_repeat_per_day: true,
      must_be_boundary: true,
      no_parallel_classes: true,
      no_parallel_subject_ids: [otherId],
      coupled_class_ids: [classId],
      excluded_class_ids: [classId],
      parallel_partner_subject_ids: [otherId],
    });
    expect(screen.getByText("(AG)")).toBeVisible();
  });

  it("removes links and forgets them without parallel lessons", async () => {
    const classId = await db.createClass({
      name: "1a",
      grade_level: 1,
      allow_free_periods: false,
    });
    const otherId = await db.createSubject(subjectData({ name: "Religion" }));
    await db.createSubject(
      subjectData({
        no_parallel_classes: true,
        no_parallel_subject_ids: [otherId],
        coupled_class_ids: [classId],
        excluded_class_ids: [classId],
        parallel_partner_subject_ids: [otherId],
      }),
    );
    renderPage(<SubjectsPage />);
    await clickButton("Deutsch bearbeiten");
    await clickCheckbox("Kein Parallelunterricht (klassenübergreifend)");
    await clickIn(/Findet nicht statt in/, "1a");
    await clickIn(/gleichzeitig von derselben Lehrkraft/, "1a");
    await clickIn(/Findet parallel zu folgenden Fächern/, "Religion");
    await clickButton("Speichern");

    expect(await screen.findByText("Fach aktualisiert")).toBeVisible();
    expect((await db.getSubjects())[0]).toMatchObject(subjectData());
  });

  it("closes the form with Escape", async () => {
    renderPage(<SubjectsPage />);
    await clickButton("Neues Fach");
    expect(screen.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the form open if saving fails", async () => {
    await db.createSubject(subjectData());
    vi.spyOn(db, "createSubject").mockRejectedValue("gesperrt");
    vi.spyOn(db, "updateSubject").mockRejectedValue("gesperrt");
    renderPage(<SubjectsPage />);
    await clickButton("Neues Fach");
    await fill(nameInput(), "Musik");
    await clickButton("Speichern");
    expect(await screen.findByText("Fehler beim Erstellen")).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Musik");

    await clickButton("Abbrechen");
    await clickButton("Deutsch bearbeiten");
    await clickButton("Speichern");
    expect(await screen.findByText("Fehler beim Speichern")).toBeInTheDocument();
  });

  it("deletes a subject only after a confirmation", async () => {
    await db.createSubject(subjectData());
    vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValue(true);
    const remove = vi.spyOn(db, "deleteSubject").mockRejectedValueOnce("gesperrt");
    renderPage(<SubjectsPage />);
    await clickButton("Deutsch löschen");
    expect(remove).not.toHaveBeenCalled();
    await clickButton("Deutsch löschen");
    expect(await screen.findByText("Fehler beim Löschen")).toBeVisible();
    await clickButton("Deutsch löschen");
    expect(await screen.findByText("Fach gelöscht")).toBeVisible();
    expect(screen.getByText("Noch keine Fächer angelegt")).toBeVisible();
  });

  it("sorts by every column", async () => {
    await db.createSubject(subjectData());
    await db.createSubject(
      subjectData({
        name: "Chor",
        category: "activity",
        grade_configs: [
          { grade_level: 1, hours_per_week: 1 },
          { grade_level: 2, hours_per_week: 1 },
        ],
      }),
    );
    renderPage(<SubjectsPage />);
    await screen.findByText("Chor");
    expect(firstColumn()).toEqual(["Chor", "Deutsch"]);
    const sortBy = (label: string) => userEvent.click(screen.getByText(label));
    await sortBy("Klassenstufen");
    expect(firstColumn()).toEqual(["Deutsch", "Chor"]);
    await sortBy("Kategorie");
    expect(firstColumn()).toEqual(["Chor", "Deutsch"]);
    await sortBy("Kategorie");
    expect(firstColumn()).toEqual(["Deutsch", "Chor"]);
    await sortBy("Fach");
    expect(firstColumn()).toEqual(["Chor", "Deutsch"]);
  });

  it("searches by name, category and grade level", async () => {
    await db.createSubject(subjectData());
    await db.createSubject(
      subjectData({
        name: "Chor",
        category: "minor",
        grade_configs: [{ grade_level: 3, hours_per_week: 1, category_override: "activity" }],
      }),
    );
    renderPage(<SubjectsPage />);
    const search = await screen.findByRole("searchbox", { name: "Suche nach Fach" });
    await fill(search, "deu");
    expect(firstColumn()).toEqual(["Deutsch"]);
    for (const text of ["nebenfach", "AG", "Kl. 3", "Klasse 3"]) {
      await fill(search, text);
      expect(firstColumn()).toEqual(["Chor"]);
    }
    await fill(search, "Sport");
    expect(firstColumn()).toEqual(["Keine Treffer für „Sport“"]);
  });

  it("reports if loading fails", async () => {
    vi.spyOn(db, "getSubjects").mockRejectedValue("gesperrt");
    renderPage(<SubjectsPage />);
    expect(await screen.findByText("Fehler beim Laden")).toBeVisible();
  });
});
