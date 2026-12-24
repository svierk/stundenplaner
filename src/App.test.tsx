import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/services/database";
import { subjectData, teacherData } from "@/test/form-data";
import { clearDatabase } from "@/test/memory-database";
import { version } from "../package.json";
import App from "./App";

vi.mock("@tauri-apps/plugin-sql", () => import("@/test/memory-database"));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readTextFile: vi.fn() }));

const openPage = (name: string) => userEvent.click(screen.getByRole("link", { name }));

describe("App", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearDatabase();
  });

  it("opens every page from the navigation", async () => {
    render(<App />);
    for (const name of [
      "Fächer",
      "Lehrkräfte",
      "Klassen",
      "Stundenplan",
      "Einstellungen",
      "Dashboard",
    ]) {
      await openPage(name);
      expect(await screen.findByRole("heading", { level: 1, name })).toBeVisible();
    }
  });

  it("shows the version of the app", async () => {
    render(<App />);
    await openPage("Einstellungen");
    expect(await screen.findByText(`Version: ${version}`)).toBeVisible();
    expect(screen.getByText(`v${version}`)).toBeVisible();
  });

  it("counts the data on the dashboard", async () => {
    await db.createSubject(subjectData());
    await db.createSubject(subjectData({ name: "Mathematik" }));
    await db.createTeacher(teacherData());
    render(<App />);
    await openPage("Dashboard");
    expect(await screen.findByText("2")).toBeVisible();
    expect(screen.getByText("1")).toBeVisible();
    expect(screen.getAllByText("0")).toHaveLength(2);
  });

  it("reports only once if loading fails", async () => {
    vi.spyOn(db, "getSubjects").mockRejectedValue("gesperrt");
    vi.spyOn(db, "getClasses").mockRejectedValue("gesperrt");
    render(<App />);
    await openPage("Dashboard");
    expect(await screen.findAllByText("Fehler beim Laden")).toHaveLength(1);
  });
});
