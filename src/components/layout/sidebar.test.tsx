import { screen } from "@testing-library/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clickButton, renderPage } from "@/test/render-page";
import { Sidebar } from "./sidebar";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

describe("Sidebar", () => {
  beforeEach(() => {
    vi.mocked(openUrl).mockReset();
  });

  it("opens the documentation in the browser", async () => {
    renderPage(<Sidebar />);
    await clickButton("Dokumentation");
    expect(openUrl).toHaveBeenCalledWith("https://svierk.github.io/stundenplaner");
  });

  it("names the address if there is no browser", async () => {
    vi.mocked(openUrl).mockRejectedValue("kein Browser");
    renderPage(<Sidebar />);
    await clickButton("Dokumentation");
    expect(await screen.findByText("Die Dokumentation konnte nicht geöffnet werden")).toBeVisible();
    expect(screen.getByText("svierk.github.io/stundenplaner")).toBeVisible();
  });
});
