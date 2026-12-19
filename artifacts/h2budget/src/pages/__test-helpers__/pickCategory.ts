import { expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

/** The category chooser's closed control: the id it holds ("" for none) and the words on it. */
export const pickerValue = (el: HTMLElement): string => el.getAttribute("data-value") ?? "";
export const pickerText = (el: HTMLElement): string => el.textContent ?? "";

/** Open a chooser and return its list. */
export async function openPicker(trigger: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(trigger);
  return await screen.findByRole("listbox");
}

/** The names of the options in the open list, in order. */
export const optionNames = (list: HTMLElement): string[] => within(list).queryAllByRole("option").map((o) => o.textContent ?? "");

/** Open a chooser and click the option with this name (a string matches the whole name). */
export async function pickCategory(trigger: HTMLElement, name: string | RegExp): Promise<void> {
  const list = await openPicker(trigger);
  const hit = within(list)
    .getAllByRole("option")
    .find((o) => (typeof name === "string" ? o.textContent === name : name.test(o.textContent ?? "")));
  if (!hit) throw new Error(`No option ${String(name)}; have ${optionNames(list).join(", ")}`);
  fireEvent.click(hit);
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

/** Open a chooser and click the option that carries this value (a category id). */
export async function pickCategoryValue(trigger: HTMLElement, value: string): Promise<void> {
  const list = await openPicker(trigger);
  const hit = within(list).getAllByRole("option").find((o) => o.getAttribute("data-value") === value);
  if (!hit) throw new Error(`No option with value ${value}; have ${optionNames(list).join(", ")}`);
  fireEvent.click(hit);
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}
