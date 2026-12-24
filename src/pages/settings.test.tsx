import { screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { confirm, open, save } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/services/database";
import { useGradeLevelStore } from "@/stores/grade-level-store";
import { clickButton, fill, renderPage } from "@/test/render-page";
import { SettingsPage } from "./settings";

vi.mock("@tauri-apps/plugin-sql", () => import("@/test/memory-database"));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn(), open: vi.fn(), save: vi.fn() }));

describe("SettingsPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(confirm).mockReset();
    vi.mocked(invoke).mockReset();
    useGradeLevelStore.setState({ configs: [] });
  });

  it("saves the hours of the grade levels", async () => {
    renderPage(<SettingsPage />);
    const row = within(await screen.findByRole("row", { name: "Klasse 2" }));
    const [min, max] = row.getAllByRole("spinbutton");
    await vi.waitFor(() => expect(min).toHaveValue(4));
    await fill(min, "3");
    await fill(max, "6");
    await clickButton("Speichern");
    expect(await screen.findByText("Klassenstufen gespeichert")).toBeVisible();
    expect((await db.getGradeLevelConfigs())[1]).toEqual({
      grade_level: 2,
      min_hours_per_day: 3,
      max_hours_per_day: 6,
    });

    vi.spyOn(db, "upsertGradeLevelConfig").mockRejectedValue("gesperrt");
    await clickButton("Speichern");
    expect(await screen.findByText("Fehler beim Speichern")).toBeVisible();
  });

  it("exports the database", async () => {
    vi.mocked(save).mockResolvedValueOnce(null).mockResolvedValue("/tmp/backup.db");
    renderPage(<SettingsPage />);
    await clickButton("Datenbank exportieren");
    expect(invoke).not.toHaveBeenCalled();
    await clickButton("Datenbank exportieren");
    expect(invoke).toHaveBeenCalledWith("export_database", { destPath: "/tmp/backup.db" });
    expect(await screen.findByText("Export erfolgreich")).toBeVisible();

    vi.mocked(invoke).mockRejectedValue("voll");
    await clickButton("Datenbank exportieren");
    expect(await screen.findByText("Export fehlgeschlagen")).toBeVisible();
  });

  it("imports a database only after a confirmation", async () => {
    vi.mocked(open).mockResolvedValueOnce(null).mockResolvedValue("/tmp/backup.db");
    vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValue(true);
    renderPage(<SettingsPage />);
    await clickButton("Datenbank importieren");
    expect(confirm).not.toHaveBeenCalled();
    await clickButton("Datenbank importieren");
    expect(invoke).not.toHaveBeenCalled();
    await clickButton("Datenbank importieren");
    expect(invoke).toHaveBeenCalledWith("import_database", { srcPath: "/tmp/backup.db" });
    expect(await screen.findByText("Import erfolgreich")).toBeVisible();

    vi.mocked(invoke).mockRejectedValue("defekt");
    await clickButton("Datenbank importieren");
    expect(await screen.findByText("Import fehlgeschlagen")).toBeVisible();
  });

  it("reports if loading fails", async () => {
    vi.spyOn(db, "getGradeLevelConfigs").mockRejectedValue("gesperrt");
    renderPage(<SettingsPage />);
    expect(await screen.findByText("Fehler beim Laden")).toBeVisible();
    expect(screen.getByRole("button", { name: "Speichern" })).toBeDisabled();
  });
});
