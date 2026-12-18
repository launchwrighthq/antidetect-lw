// The country picker and the proxy country field (programmable proxy spec A2, R7, R8):
// full names with flags, search by name or code, and only the countries the source serves.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import type { ProxyCountriesQuery } from "../src/api/types.ts";
import { ALL_COUNTRIES, searchCountries } from "../src/app/countries.ts";
import { ProxyCountryField } from "../src/components/ProxyCountryField.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { countryTrigger, pickCountry } from "./pickCountry.ts";
import { renderWithClient } from "./renderWithClient.tsx";

describe("country search", () => {
  it("puts the exact two-letter code first", () => {
    expect(searchCountries(ALL_COUNTRIES, "us")[0]).toBe("US");
    expect(searchCountries(ALL_COUNTRIES, "DE")[0]).toBe("DE");
  });

  it("matches a name by its start, then by a word, then by any part", () => {
    expect(searchCountries(ALL_COUNTRIES, "united").slice(0, 3)).toEqual(["AE", "GB", "US"]);
    expect(searchCountries(ALL_COUNTRIES, "kingdom")).toContain("GB");
    expect(searchCountries(["DE", "US", "GB"], "erman")).toEqual(["DE"]);
    expect(searchCountries(ALL_COUNTRIES, "zzz")).toEqual([]);
  });

  it("sorts by name when the query is empty", () => {
    expect(searchCountries(["US", "DE", "AM"], " ")).toEqual(["AM", "DE", "US"]);
  });

  it("offers every ISO country with a name and no region or union code", () => {
    expect(ALL_COUNTRIES.length).toBeGreaterThan(240);
    expect(ALL_COUNTRIES).toContain("US");
    expect(ALL_COUNTRIES).not.toContain("EU");
    expect(ALL_COUNTRIES).not.toContain("GB-ENG");
  });
});

function Harness({ query, allowAny, initial = "" }: { query: ProxyCountriesQuery | null; allowAny: boolean; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <ProxyCountryField label="Country" ariaLabel="Lease country" value={value} onChange={setValue} query={query} allowAny={allowAny} />
  );
}

function openList(): HTMLElement {
  fireEvent.click(countryTrigger("Lease country"));
  return screen.getByRole("listbox", { name: "Countries" });
}

describe("proxy country field", () => {
  it("offers only the countries of the source, with names and flags", async () => {
    const client = makeFakeClient();
    renderWithClient(<Harness query={{ provider: "iproyal" }} allowAny={false} />, client);

    expect(await screen.findByText("3 countries available from the source.")).toBeInTheDocument();
    expect(client.listProxyCountries).toHaveBeenCalledWith({ provider: "iproyal" });
    const options = within(openList()).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["GermanyDE", "United KingdomGB", "United StatesUS"]);
    expect(options[0]!.querySelector("svg.flag")).not.toBeNull();
  });

  it("picks a country by its code and shows its name on the trigger", async () => {
    renderWithClient(<Harness query={{ provider: "webshare" }} allowAny={false} />, makeFakeClient());
    await screen.findByText("3 countries available from the source.");

    pickCountry("Lease country", "gb");

    expect(countryTrigger("Lease country")).toHaveAccessibleName("Lease country: United Kingdom");
  });

  it("offers Any country first for a script and every country when the source cannot list them", async () => {
    const client = makeFakeClient({
      listProxyCountries: vi.fn(async () => ({ countries: null, note: "This script names no provider with a country list." })),
    });
    renderWithClient(<Harness query={{ script: "s-other" }} allowAny />, client);

    expect(
      await screen.findByText("This script names no provider with a country list. Every country is shown."),
    ).toBeInTheDocument();
    const options = within(openList()).getAllByRole("option");
    expect(options[0]).toHaveTextContent("Any country");
    expect(options.length).toBe(ALL_COUNTRIES.length + 1);
  });

  it("says why when the list fails and still offers every country", async () => {
    const client = makeFakeClient({
      listProxyCountries: vi.fn(async () => {
        throw new Error("IPRoyal country list: IPRoyal refused the API token with status 401");
      }),
    });
    renderWithClient(<Harness query={{ provider: "iproyal" }} allowAny={false} />, client);

    expect(await screen.findByText(/Could not list the countries: IPRoyal country list: .*401\. Every country is shown\./)).toBeInTheDocument();
    expect(within(openList()).getAllByRole("option").length).toBe(ALL_COUNTRIES.length);
  });

  it("flags a saved country the source no longer offers and keeps it visible", async () => {
    renderWithClient(<Harness query={{ provider: "iproyal" }} allowAny={false} initial="NL" />, makeFakeClient());

    expect(await screen.findByText("The source does not offer Netherlands (NL).")).toBeInTheDocument();
    expect(within(openList()).getByRole("option", { name: /Netherlands/ })).toHaveAttribute("aria-selected", "true");
  });

  it("asks nothing before a script is picked", () => {
    const client = makeFakeClient();
    renderWithClient(<Harness query={null} allowAny />, client);

    expect(client.listProxyCountries).not.toHaveBeenCalled();
    expect(countryTrigger("Lease country")).toHaveAccessibleName("Lease country: Any country");
  });
});
