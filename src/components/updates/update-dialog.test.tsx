import { act, screen } from "@testing-library/react";
import { getBundleType, BundleType } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "@/components/layout/sidebar";
import { useUpdateStore } from "@/stores/update-store";
import { clickButton, clickCheckbox, renderPage } from "@/test/render-page";
import { UpdateDialog } from "./update-dialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({
  BundleType: { Nsis: "nsis", App: "app", Deb: "deb" },
  getBundleType: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));

/** What happens during an update, in this order. */
let steps: string[];

const release = (update: Partial<Update> = {}) =>
  ({
    version: "9.1.0",
    download: async () => void steps.push("download"),
    install: async () => void steps.push("install"),
    ...update,
  }) as Update;

const renderDialog = () =>
  renderPage(
    <UpdateDialog>
      <button>Nach Updates suchen</button>
    </UpdateDialog>,
  );

const DOWNLOAD_PAGE = "https://github.com/svierk/stundenplaner/releases/latest";

describe("UpdateDialog", () => {
  beforeEach(() => {
    steps = [];
    localStorage.clear();
    vi.mocked(check).mockReset().mockResolvedValue(null);
    vi.mocked(openUrl).mockReset();
    vi.mocked(getBundleType).mockReset().mockResolvedValue(BundleType.Nsis);
    vi.mocked(invoke)
      .mockReset()
      .mockImplementation(async (command) => void steps.push(command));
    useUpdateStore.setState({ status: "unknown", version: "", automatic: true });
  });

  it("searches when it opens and reports that the app is up to date", async () => {
    renderDialog();
    expect(check).not.toHaveBeenCalled();
    await clickButton("Nach Updates suchen");
    expect(await screen.findByText("Die App ist auf dem neuesten Stand.")).toBeVisible();
  });

  it("offers another search if there is no connection", async () => {
    vi.mocked(check).mockRejectedValueOnce("offline");
    renderDialog();
    await clickButton("Nach Updates suchen");
    expect(await screen.findByText(/Die Suche ist fehlgeschlagen/)).toBeVisible();
    await clickButton("Erneut suchen");
    expect(await screen.findByText("Die App ist auf dem neuesten Stand.")).toBeVisible();
  });

  it("downloads an update, backs up the database, installs it and restarts", async () => {
    let report: (event: DownloadEvent) => void = () => {};
    let finish = () => {};
    const download: Update["download"] = (onEvent) => {
      report = onEvent!;
      return new Promise((resolve) => (finish = resolve));
    };
    vi.mocked(check).mockResolvedValue(release({ download }));
    renderDialog();
    await clickButton("Nach Updates suchen");
    expect(await screen.findByText("Version 9.1.0 ist verfügbar.")).toBeVisible();

    await clickButton("Herunterladen");
    act(() => {
      report({ event: "Started", data: { contentLength: 200 } });
      report({ event: "Progress", data: { chunkLength: 50 } });
    });
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    expect(steps).toEqual([]);

    await act(async () => finish());
    await clickButton("Installieren und neu starten");
    expect(steps).toEqual(["back_up_database", "install", "restart_app"]);
  });

  it("does not install without a backup and leads to the download page instead", async () => {
    vi.mocked(check).mockResolvedValue(release());
    vi.mocked(invoke).mockRejectedValue("voll");
    renderDialog();
    await clickButton("Nach Updates suchen");
    await clickButton("Herunterladen");
    await clickButton("Installieren und neu starten");
    expect(await screen.findByText(/konnte nicht installiert werden/)).toBeVisible();
    expect(steps).toEqual(["download"]);

    await clickButton("Zur Download-Seite");
    expect(openUrl).toHaveBeenCalledWith(DOWNLOAD_PAGE);
  });

  it("leads to the download page if the download fails", async () => {
    vi.mocked(check).mockResolvedValue(release({ download: () => Promise.reject("404") }));
    renderDialog();
    await clickButton("Nach Updates suchen");
    await clickButton("Herunterladen");
    expect(await screen.findByText(/konnte nicht installiert werden/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Zur Download-Seite" })).toBeVisible();
  });

  it("leaves the installation to the user on Linux", async () => {
    vi.mocked(getBundleType).mockResolvedValue(BundleType.Deb);
    vi.mocked(check).mockResolvedValue(release());
    vi.mocked(openUrl).mockRejectedValueOnce("kein Browser");
    renderDialog();
    await clickButton("Nach Updates suchen");
    expect(await screen.findByText(/installieren Sie sie über die alte/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Herunterladen" })).not.toBeInTheDocument();
    await clickButton("Zur Download-Seite");
    expect(await screen.findByText(/konnte nicht geöffnet werden/)).toBeVisible();
  });

  it("searches on start unless that is turned off", async () => {
    renderDialog();
    await clickButton("Nach Updates suchen");
    await clickCheckbox("Beim Start automatisch nach Updates suchen");
    expect(localStorage.getItem("checkForUpdates")).toBe("false");
    vi.mocked(check).mockClear();
    useUpdateStore.setState({ status: "unknown" });
    await useUpdateStore.getState().start();
    expect(check).not.toHaveBeenCalled();

    await clickCheckbox("Beim Start automatisch nach Updates suchen");
    await useUpdateStore.getState().start();
    expect(check).toHaveBeenCalledOnce();
  });

  it("is offered in the sidebar as soon as there is an update", async () => {
    vi.mocked(check).mockResolvedValue(release());
    renderPage(<Sidebar />);
    expect(screen.queryByText("Update verfügbar")).not.toBeInTheDocument();
    await act(() => useUpdateStore.getState().start());
    await clickButton("Update verfügbar");
    expect(await screen.findByText("Version 9.1.0 ist verfügbar.")).toBeVisible();
    // The update that is already known is kept
    expect(check).toHaveBeenCalledOnce();
  });
});
