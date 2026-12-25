import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClassForm } from "@/components/classes/class-form";
import { clickButton } from "@/test/render-page";
import { HelpButton } from "./help-button";
import { SETTING_HELP, STRICTNESS_LABEL } from "./setting-help";

const readFiles = (files: Record<string, unknown>) => Object.values(files).join("\n");

const forms = readFiles(
  import.meta.glob(["/src/components/*/*-form.tsx", "/src/pages/settings.tsx"], {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const documentation = readFiles(
  import.meta.glob("/docs/configuration/*.md", { query: "?raw", import: "default", eager: true }),
);

describe("HelpButton", () => {
  it("explains the effect of a setting", async () => {
    render(<HelpButton setting="teacherFreeDay" />);
    expect(screen.queryByText(SETTING_HELP.teacherFreeDay.text)).not.toBeInTheDocument();

    await clickButton("Hilfe zu: Hat freien Tag");

    const help = screen.getByRole("dialog", { name: "Hat freien Tag" });
    expect(help).toHaveTextContent(SETTING_HELP.teacherFreeDay.text);
    expect(help).toHaveTextContent(STRICTNESS_LABEL.always);
  });

  it("does not change the setting, and Escape closes only the help", async () => {
    const onClose = vi.fn();
    render(<ClassForm onClose={onClose} onSubmit={vi.fn()} />);

    await clickButton("Hilfe zu: Freistunden erlauben");
    expect(screen.getByText(SETTING_HELP.classFreePeriods.text)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByText(SETTING_HELP.classFreePeriods.text)).not.toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "Freistunden erlauben" })).not.toBeChecked();
  });
});

describe("SETTING_HELP", () => {
  it.each(Object.entries(SETTING_HELP))("%s is shown in a form and documented", (id, { title }) => {
    expect(forms).toContain(`setting="${id}"`);
    expect(documentation).toContain(`# ${title}\n`);
  });
});
