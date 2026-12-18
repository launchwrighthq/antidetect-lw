// Picks a country in a CountryPicker the way a user does: open the trigger, type
// the query in the search box and press Enter on the first match.

import { fireEvent, screen } from "@testing-library/react";

export function countryTrigger(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${label}: `) });
}

export function pickCountry(label: string, query: string): void {
  fireEvent.click(countryTrigger(label));
  const search = screen.getByRole("combobox", { name: `Search ${label.toLowerCase()}` });
  fireEvent.change(search, { target: { value: query } });
  fireEvent.keyDown(search, { key: "Enter" });
}
