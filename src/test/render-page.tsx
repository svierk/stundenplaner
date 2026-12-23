import type { ReactElement } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "@/components/ui/toaster";
import { toast } from "@/hooks/use-toast";

// jsdom has no layout and lacks this function, which select fields call when they open
Element.prototype.scrollIntoView ??= () => {};

/** Shows a page together with its messages. */
export const renderPage = (page: ReactElement) => {
  // Replaces the message of the previous test, because only one is shown at a time
  toast({ title: "Test" });
  return render(
    <MemoryRouter>
      {page}
      <Toaster />
    </MemoryRouter>,
  );
};

export const clickButton = async (name: string) =>
  userEvent.click(await screen.findByRole("button", { name }));

export const clickCheckbox = (name: string | RegExp) =>
  userEvent.click(screen.getByRole("checkbox", { name }));

/** Replaces the text of an input field. */
export const fill = async (input: HTMLElement, text: string) => {
  await userEvent.clear(input);
  await userEvent.type(input, text);
};

/** Picks an option of a select field. */
export const choose = async (select: HTMLElement, option: string) => {
  await userEvent.click(select);
  await userEvent.click(await screen.findByRole("option", { name: option }));
};

/** The first column of a table, from top to bottom. */
export const firstColumn = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].textContent);
