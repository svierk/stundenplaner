import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { confirm } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/services/database";
import { useClassStore } from "@/stores/class-store";
import { useSubjectStore } from "@/stores/subject-store";
import { useTeacherStore } from "@/stores/teacher-store";
import { subjectData, teacherData, trainingData } from "@/test/form-data";
import { clearDatabase } from "@/test/memory-database";
import {
  choose,
  clickButton,
  clickCheckbox,
  fill,
  firstColumn,
  renderPage,
} from "@/test/render-page";
import { TeachersPage } from "./teachers";

vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => import("@/test/memory-database"));

/** The part of the form below a heading. */
const section = (label: string) => within(screen.getByText(label).parentElement!);

const fillName = async (firstName: string, lastName: string, abbreviation: string) => {
  await fill(screen.getByPlaceholderText("Max"), firstName);
  await fill(screen.getByPlaceholderText("Mustermann"), lastName);
  await fill(screen.getByPlaceholderText("MUS"), abbreviation);
};

const findTeacher = async (abbreviation: string) =>
  (await db.getTeachers()).find((t) => t.abbreviation === abbreviation);

describe("TeachersPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(confirm).mockReset();
    clearDatabase();
    useTeacherStore.setState({ teachers: [] });
    useSubjectStore.setState({ subjects: [] });
    useClassStore.setState({ classes: [] });
  });

  const createConfig = async () => ({
    classId: await db.createClass({ name: "1a", grade_level: 1, allow_free_periods: false }),
    german: await db.createSubject(subjectData()),
    maths: await db.createSubject(subjectData({ name: "Mathematik" })),
  });

  it("creates a teacher with the default settings", async () => {
    renderPage(<TeachersPage />);
    await clickButton("Erste Lehrkraft anlegen");
    expect(screen.getByRole("button", { name: "Speichern" })).toBeDisabled();
    expect(screen.getAllByText("Keine Fächer vorhanden")).toHaveLength(2);
    await fillName(" Kim ", " Abel ", " Ab ");
    await clickButton("Speichern");
    expect(await screen.findByText("Lehrkraft erstellt")).toBeVisible();
    expect(firstColumn()).toEqual(["Abel, Kim"]);
    expect(await findTeacher("Ab")).toMatchObject(teacherData());
  });

  it("creates a teacher with all settings", async () => {
    const { classId, german, maths } = await createConfig();
    renderPage(<TeachersPage />);
    await clickButton("Neue Lehrkraft");
    await fillName("Kim", "Abel", "Ab");
    await fill(section("Stunden pro Woche").getByRole("spinbutton"), "20");

    await clickCheckbox("Kann Klassenleitung sein");
    await choose(section("Eigene Klasse (optional)").getByRole("combobox"), "1a");
    await clickCheckbox("Hat Ermäßigungsstunden");
    await fill(screen.getByPlaceholderText("z.B. Schulleitung, Beratung"), "Beratung");
    await fill(section("Ermäßigungsstunden/Woche").getByRole("spinbutton"), "2");
    await clickCheckbox("Hat freien Tag");
    for (const day of ["Freitag", "Dienstag", "Montag", "Montag"]) await clickCheckbox(day);
    await clickCheckbox("Hat freie Stunden");
    for (const slot of [6, 1, 2, 2]) await clickCheckbox(`${slot}. Std`);

    const allowed = section("Erlaubte Fächer");
    await userEvent.click(allowed.getByRole("checkbox", { name: "Mathematik" }));
    await userEvent.click(allowed.getByRole("checkbox", { name: /Mathematik/ }));
    await userEvent.click(allowed.getByRole("checkbox", { name: "Deutsch" }));
    expect(allowed.getByText("Alle Klassen")).toBeVisible();
    await userEvent.click(allowed.getByRole("checkbox", { name: "1a" }));
    expect(allowed.getByText("1 Klasse(n)")).toBeVisible();
    const forbidden = section("Nicht erlaubte Fächer");
    for (const name of ["Mathematik", "Deutsch", "Deutsch"]) {
      await userEvent.click(forbidden.getByRole("checkbox", { name }));
    }
    await clickButton("Speichern");

    expect(await screen.findByText("Lehrkraft erstellt")).toBeVisible();
    expect(await findTeacher("Ab")).toMatchObject({
      hours_per_week: 20,
      is_class_teacher: true,
      own_class_id: classId,
      additional_duty_name: "Beratung",
      additional_duty_hours: 2,
      has_free_day: true,
      free_days: [2, 5],
      has_free_slots: true,
      free_slots: [1, 6],
      allowed_subjects: [{ subject_id: german, class_ids: [classId] }],
      forbidden_subject_ids: [maths],
    });
    expect(screen.getByText("Beratung (2h)")).toBeVisible();
    expect(screen.getByText("Di, Fr")).toBeVisible();
  });

  it("forgets the details of settings that are switched off", async () => {
    const { classId, german } = await createConfig();
    await db.createTeacher(
      teacherData({
        is_class_teacher: true,
        own_class_id: classId,
        additional_duty_name: "Beratung",
        additional_duty_hours: 2,
        has_free_day: true,
        free_days: [2],
        has_free_slots: true,
        free_slots: [1],
        allowed_subjects: [{ subject_id: german, class_ids: [classId] }],
      }),
    );
    renderPage(<TeachersPage />);
    await clickButton("Ab bearbeiten");
    await userEvent.click(section("Erlaubte Fächer").getByRole("checkbox", { name: "1a" }));
    await clickCheckbox("Kann Klassenleitung sein");
    await clickCheckbox("Hat Ermäßigungsstunden");
    await clickCheckbox("Hat freien Tag");
    await clickCheckbox("Hat freie Stunden");
    await clickButton("Speichern");
    expect(await screen.findByText("Lehrkraft aktualisiert")).toBeVisible();
    expect(await findTeacher("Ab")).toMatchObject(
      teacherData({ allowed_subjects: [{ subject_id: german, class_ids: [] }] }),
    );
  });

  it("keeps a reduction of the hours without a reason", async () => {
    await db.createTeacher(teacherData({ additional_duty_hours: 3 }));
    renderPage(<TeachersPage />);
    expect(await screen.findByText("3h")).toBeVisible();
    await clickButton("Ab bearbeiten");
    await clickButton("Speichern");
    expect(await screen.findByText("Lehrkraft aktualisiert")).toBeVisible();
    expect(await findTeacher("Ab")).toMatchObject({
      additional_duty_name: null,
      additional_duty_hours: 3,
    });
  });

  it("offers teachers for the observation who may teach the subject", async () => {
    const { german } = await createConfig();
    const mentorId = await db.createTeacher(teacherData());
    await db.createTeacher(teacherData({ abbreviation: "Cd", forbidden_subject_ids: [german] }));
    const config = trainingData({
      mentor_teacher_id: mentorId,
      independent_class_ids: [1],
      observation_hours: 1,
    });
    await db.createTeacher(
      teacherData({
        abbreviation: "Be",
        is_trainee: true,
        training_subjects: [
          { ...config, subject_id: german },
          { ...config, subject_id: german + 1, observation_hours: 0 },
        ],
      }),
    );
    renderPage(<TeachersPage />);
    await clickButton("Be bearbeiten");
    // Without hours for the observation there is nothing to choose
    const observed = within(screen.getByRole("group", { name: "Hospitation bei" }));
    expect(observed.getAllByRole("checkbox")).toHaveLength(1);
    const mentor = observed.getByRole("checkbox", { name: "Ab – Kim Abel" });
    for (let i = 0; i < 3; i++) await userEvent.click(mentor);
    await clickButton("Speichern");
    expect(await screen.findByText("Lehrkraft aktualisiert")).toBeVisible();
    expect((await findTeacher("Be"))?.training_subjects).toMatchObject([
      { observation_teacher_ids: [mentorId] },
      { observation_teacher_ids: [] },
    ]);
  });

  it("creates a trainee only with complete training subjects", async () => {
    const { classId, german, maths } = await createConfig();
    const mentorId = await db.createTeacher(teacherData());
    renderPage(<TeachersPage />);
    await clickButton("Neue Lehrkraft");
    await fillName("Toni", "Berg", "Be");
    await clickCheckbox("Lehrkraft im Vorbereitungsdienst (LiV)");
    const save = screen.getByRole("button", { name: "Speichern" });
    expect(save).toBeDisabled();
    expect(screen.getByText("Beide Ausbildungsfächer müssen gewählt sein.")).toBeVisible();
    expect(
      screen.getByText("Für beide Fächer muss eine Ausbildungslehrkraft gewählt sein."),
    ).toBeVisible();

    const mentor = "Ab – Kim Abel";
    for (const [i, name] of ["Deutsch", "Mathematik"].entries()) {
      const training = section(`Ausbildungsfach ${i + 1}`);
      const [subject, mentorSelect, substitute] = training.getAllByRole("combobox");
      await choose(subject, name);
      await choose(mentorSelect, mentor);
      if (i === 0) await choose(substitute, mentor);
      expect(
        screen.getByText("Je Fach muss mindestens eine EU-Klasse gewählt sein."),
      ).toBeVisible();
      await userEvent.click(training.getByRole("checkbox", { name: "1a" }));
    }
    expect(save).toBeEnabled();

    const [independent, observation, guided] =
      section("Ausbildungsfach 1").getAllByRole("spinbutton");
    await fill(independent, "0");
    expect(screen.getByText(/mindestens 1 Stunde eigenverantwortlicher/)).toBeVisible();
    await fill(independent, "5");
    await fill(guided, "3");
    await fill(observation, "30");
    expect(
      screen.getByText(
        "Summe der LiV-Stundenbudgets (39) übersteigt die verfügbaren Stunden (28).",
      ),
    ).toBeVisible();
    expect(save).toBeDisabled();
    await fill(observation, "2");
    await clickButton("Speichern");

    expect(await screen.findByText("Lehrkraft erstellt")).toBeVisible();
    expect(screen.getByText("LiV")).toBeVisible();
    const common = { mentor_teacher_id: mentorId, independent_class_ids: [classId] };
    expect(await findTeacher("Be")).toMatchObject({
      is_trainee: true,
      training_subjects: [
        trainingData({
          ...common,
          subject_id: german,
          substitute_teacher_id: mentorId,
          independent_hours: 5,
          observation_hours: 2,
          guided_hours: 3,
        }),
        trainingData({ ...common, subject_id: maths }),
      ],
    });
  });

  it("closes the form with Escape", async () => {
    renderPage(<TeachersPage />);
    await clickButton("Neue Lehrkraft");
    expect(screen.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the form open if saving fails", async () => {
    await db.createTeacher(teacherData());
    await db.createTeacher(teacherData({ abbreviation: "Be" }));
    renderPage(<TeachersPage />);
    await clickButton("Neue Lehrkraft");
    await fillName("Kim", "Abel", "Ab");
    await clickButton("Speichern");
    expect(await screen.findByText("Fehler beim Erstellen")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("MUS")).toHaveValue("Ab");

    await clickButton("Abbrechen");
    await clickButton("Be bearbeiten");
    await fill(screen.getByPlaceholderText("MUS"), "Ab");
    await clickButton("Speichern");
    expect(await screen.findByText("Fehler beim Speichern")).toBeInTheDocument();
  });

  it("deletes a teacher only after a confirmation", async () => {
    await db.createTeacher(teacherData());
    vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValue(true);
    const remove = vi.spyOn(db, "deleteTeacher").mockRejectedValueOnce("gesperrt");
    renderPage(<TeachersPage />);
    await clickButton("Ab löschen");
    expect(remove).not.toHaveBeenCalled();
    await clickButton("Ab löschen");
    expect(await screen.findByText("Fehler beim Löschen")).toBeVisible();
    await clickButton("Ab löschen");
    expect(await screen.findByText("Lehrkraft gelöscht")).toBeVisible();
    expect(screen.getByText("Noch keine Lehrkräfte angelegt")).toBeVisible();
  });

  it("sorts by every column", async () => {
    const { classId } = await createConfig();
    await db.createTeacher(
      teacherData({
        abbreviation: "Z",
        hours_per_week: 10,
        is_class_teacher: true,
        own_class_id: classId,
        additional_duty_name: "Beratung",
        additional_duty_hours: 2,
        has_free_day: true,
      }),
    );
    await db.createTeacher(teacherData({ last_name: "Berg", abbreviation: "B" }));
    renderPage(<TeachersPage />);
    await screen.findByText("KL");
    const abel = "Abel, KimKL";
    const berg = "Berg, Kim";
    expect(firstColumn()).toEqual([abel, berg]);
    const sortBy = (label: string) =>
      userEvent.click(screen.getByRole("columnheader", { name: label }));
    await sortBy("Kürzel");
    expect(firstColumn()).toEqual([berg, abel]);
    await sortBy("Std/Wo");
    expect(firstColumn()).toEqual([abel, berg]);
    for (const label of ["Klasse", "Ermäßigungsstunden", "Freier Tag"]) {
      await sortBy(label);
      expect(firstColumn()).toEqual([berg, abel]);
      await sortBy(label);
      expect(firstColumn()).toEqual([abel, berg]);
    }
    await sortBy("Name");
    expect(firstColumn()).toEqual([abel, berg]);
  });

  it("searches by name, abbreviation, class and duty", async () => {
    const { classId } = await createConfig();
    await db.createTeacher(
      teacherData({
        is_class_teacher: true,
        own_class_id: classId,
        additional_duty_name: "Beratung",
        additional_duty_hours: 2,
      }),
    );
    await db.createTeacher(
      teacherData({
        first_name: "Toni",
        last_name: "Lindner",
        abbreviation: "Li",
        is_trainee: true,
      }),
    );
    renderPage(<TeachersPage />);
    const search = await screen.findByRole("searchbox", { name: "Suche nach Lehrkraft" });
    for (const text of ["Abel, Kim", "kim abel", "ab", "1a", "beratung"]) {
      await fill(search, text);
      expect(firstColumn()).toEqual(["Abel, KimKL"]);
    }
    await fill(search, "LiV");
    expect(firstColumn()).toEqual(["Lindner, ToniLiV"]);
    await fill(search, "Kim Lindner");
    expect(firstColumn()).toEqual(["Keine Treffer für „Kim Lindner“"]);
  });

  it("reports if loading fails", async () => {
    vi.spyOn(db, "getTeachers").mockRejectedValue("gesperrt");
    renderPage(<TeachersPage />);
    expect(await screen.findByText("Fehler beim Laden")).toBeVisible();
  });
});
