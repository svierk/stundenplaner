import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { confirm } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/services/database";
import { useClassStore } from "@/stores/class-store";
import { teacherData } from "@/test/form-data";
import { clearDatabase } from "@/test/memory-database";
import {
  choose,
  clickButton,
  clickCheckbox,
  fill,
  firstColumn,
  renderPage,
} from "@/test/render-page";
import { ClassesPage } from "./classes";

vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => import("@/test/memory-database"));

const nameInput = () => screen.getByPlaceholderText("z.B. 3a");

describe("ClassesPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(confirm).mockReset();
    clearDatabase();
    useClassStore.setState({ classes: [] });
  });

  const createClasses = async () => {
    const first = await db.createClass({ name: "1a", grade_level: 1, allow_free_periods: true });
    await db.createClass({ name: "2a", grade_level: 2, allow_free_periods: false });
    await db.createTeacher(teacherData({ is_class_teacher: true, own_class_id: first }));
  };

  it("creates a class", async () => {
    renderPage(<ClassesPage />);
    await clickButton("Erste Klasse anlegen");
    expect(screen.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await fill(nameInput(), " 3b ");
    await choose(screen.getByRole("combobox"), "Klasse 3");
    await clickCheckbox("Freistunden erlauben");
    await clickButton("Speichern");

    expect(await screen.findByText("Klasse erstellt")).toBeVisible();
    expect(firstColumn()).toEqual(["3b"]);
    expect(await db.getClasses()).toMatchObject([
      { name: "3b", grade_level: 3, allow_free_periods: true },
    ]);
  });

  it("starts every new class with an empty form", async () => {
    renderPage(<ClassesPage />);
    await clickButton("Neue Klasse");
    await fill(nameInput(), "3b");
    await clickButton("Speichern");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await clickButton("Neue Klasse");
    expect(nameInput()).toHaveValue("");
  });

  it("changes a class", async () => {
    await createClasses();
    renderPage(<ClassesPage />);
    await clickButton("1a bearbeiten");
    expect(nameInput()).toHaveValue("1a");
    await fill(nameInput(), "1c");
    await clickButton("Speichern");
    expect(await screen.findByText("Klasse aktualisiert")).toBeVisible();
    expect(firstColumn()).toEqual(["1c", "2a"]);
  });

  it("closes the form with Escape", async () => {
    renderPage(<ClassesPage />);
    await clickButton("Neue Klasse");
    expect(screen.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the form open if saving fails", async () => {
    await createClasses();
    renderPage(<ClassesPage />);
    await clickButton("Neue Klasse");
    await fill(nameInput(), "1a");
    await clickButton("Speichern");
    expect(await screen.findByText("Fehler beim Erstellen")).toBeInTheDocument();
    expect(nameInput()).toHaveValue("1a");

    await clickButton("Abbrechen");
    await clickButton("2a bearbeiten");
    await fill(nameInput(), "1a");
    await clickButton("Speichern");
    expect(await screen.findByText("Fehler beim Speichern")).toBeInTheDocument();
  });

  it("deletes a class only after a confirmation", async () => {
    await createClasses();
    vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValue(true);
    renderPage(<ClassesPage />);
    await clickButton("1a löschen");
    expect(confirm).toHaveBeenCalledWith(
      'Klasse "1a" wirklich löschen?',
      expect.objectContaining({ okLabel: "Löschen", cancelLabel: "Abbrechen" }),
    );
    expect(firstColumn()).toEqual(["1a", "2a"]);
    await clickButton("1a löschen");
    expect(await screen.findByText("Klasse gelöscht")).toBeVisible();
    expect(firstColumn()).toEqual(["2a"]);

    vi.spyOn(db, "deleteClass").mockRejectedValue("gesperrt");
    await clickButton("2a löschen");
    expect(await screen.findByText("Fehler beim Löschen")).toBeVisible();
    expect(firstColumn()).toEqual(["2a"]);
  });

  it("deletes nothing while the question is open", async () => {
    await createClasses();
    const remove = vi.spyOn(db, "deleteClass");
    let answer = (_: boolean) => {};
    vi.mocked(confirm).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderPage(<ClassesPage />);
    await clickButton("1a löschen");
    expect(confirm).toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    answer(true);
    expect(await screen.findByText("Klasse gelöscht")).toBeVisible();
  });

  it("sorts by every column", async () => {
    await createClasses();
    renderPage(<ClassesPage />);
    expect(await screen.findByText("Abel, Kim")).toBeVisible();
    const sortBy = (label: string) => userEvent.click(screen.getByText(label));
    await sortBy("Klasse");
    expect(firstColumn()).toEqual(["2a", "1a"]);
    await sortBy("Stufe");
    expect(firstColumn()).toEqual(["1a", "2a"]);
    await sortBy("Klassenleitung");
    expect(firstColumn()).toEqual(["2a", "1a"]);
    await sortBy("Klassenleitung");
    expect(firstColumn()).toEqual(["1a", "2a"]);
    await sortBy("Freistunden");
    expect(firstColumn()).toEqual(["2a", "1a"]);
  });

  it("searches by name, grade level and teacher", async () => {
    await createClasses();
    renderPage(<ClassesPage />);
    expect(await screen.findByText("Abel, Kim")).toBeVisible();
    const search = screen.getByRole("searchbox", { name: "Suche nach Klasse" });
    await fill(search, "2A");
    expect(firstColumn()).toEqual(["2a"]);
    await fill(search, "Klasse 1");
    expect(firstColumn()).toEqual(["1a"]);
    await fill(search, "Kim Abel");
    expect(firstColumn()).toEqual(["1a"]);
    await fill(search, "5x");
    expect(firstColumn()).toEqual(["Keine Treffer für „5x“"]);
    await userEvent.clear(search);
    expect(firstColumn()).toEqual(["1a", "2a"]);
  });

  it("shows all class teachers of a class", async () => {
    await createClasses();
    const [{ id }] = await db.getClasses();
    const second = { last_name: "Berg", abbreviation: "Be", is_class_teacher: true };
    await db.createTeacher(teacherData({ ...second, own_class_id: id }));
    renderPage(<ClassesPage />);
    expect(await screen.findByText("Abel, Kim")).toBeVisible();
    expect(screen.getByText("Berg, Kim")).toBeVisible();
    await fill(screen.getByRole("searchbox"), "Berg");
    expect(firstColumn()).toEqual(["1a"]);
  });

  it("ends the search after creating a class", async () => {
    await createClasses();
    renderPage(<ClassesPage />);
    await fill(await screen.findByRole("searchbox"), "2a");
    await clickButton("Neue Klasse");
    await fill(nameInput(), "3b");
    await clickButton("Speichern");
    expect(await screen.findByText("Klasse erstellt")).toBeVisible();
    expect(firstColumn()).toEqual(["1a", "2a", "3b"]);
  });

  it("reports if loading fails", async () => {
    vi.spyOn(db, "getTeachers").mockRejectedValue("gesperrt");
    renderPage(<ClassesPage />);
    expect(await screen.findByText("Fehler beim Laden")).toBeVisible();
    expect(screen.getByText("gesperrt")).toBeVisible();
  });
});
