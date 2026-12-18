import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import type { ProfileDetail } from "../src/api/types.ts";
import { makeFakeClient, sampleCheck, sampleIntel } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

type FakeClient = ReturnType<typeof makeFakeClient>;

function clientWith(change: (profile: ProfileDetail) => ProfileDetail, overrides = {}): FakeClient {
  const base = makeFakeClient();
  return makeFakeClient({
    getProfile: vi.fn(async (id: string) => change(await base.getProfile(id))),
    ...overrides,
  });
}

async function openEditor(profileId: string | null, client: FakeClient = makeFakeClient()) {
  const onSaved = vi.fn();
  renderWithClient(<ProfileEditor profileId={profileId} onSaved={onSaved} onCancel={vi.fn()} />, client);
  await screen.findByRole("button", { name: /^Locale:/ });
  return { client, onSaved };
}

async function save(client: FakeClient, onSaved: ReturnType<typeof vi.fn>, isEdit = true) {
  const button = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  return isEdit
    ? vi.mocked(client.updateProfile).mock.calls.at(-1)![1]
    : vi.mocked(client.createProfile).mock.calls.at(-1)![0];
}

function openAdvanced() {
  fireEvent.click(screen.getByText("Advanced: time zone and location"));
}

function effective() {
  return within(screen.getByLabelText("Values the browser gets"));
}

describe("ProfileEditor locale picker", () => {
  it("defaults a new profile to English (United Kingdom) and saves it", async () => {
    const { client, onSaved } = await openEditor(null);

    expect(screen.getByRole("button", { name: "Locale: English (United Kingdom)" })).toBeInTheDocument();
    const facts = within(screen.getByLabelText("What the locale sets"));
    expect(facts.getByText("en-GB, en")).toBeInTheDocument();
    expect(facts.getByText("Europe/London")).toBeInTheDocument();
    expect(facts.getByText("Monday")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Acme-UK-01" } });
    const request = await save(client, onSaved, false);
    expect(request.options).toEqual(expect.objectContaining({ locale: "en-GB", regionSource: "locale" }));
    expect(request.timezoneOverride).toBeNull();
    expect(request.geoOverride).toBeNull();
  });

  it("searches the catalog, picks a locale and sends it in the PATCH body", async () => {
    const { client, onSaved } = await openEditor("p-shop");

    fireEvent.click(screen.getByRole("button", { name: "Locale: English (United States)" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Search locales" }), { target: { value: "germ" } });
    const options = within(screen.getByRole("listbox", { name: "Locales" })).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "German (Germany)de-DE",
      "German (Austria)de-AT",
      "German (Switzerland)de-CH",
    ]);
    fireEvent.click(screen.getByRole("option", { name: /German \(Germany\)/ }));

    expect(screen.getByRole("button", { name: "Locale: German (Germany)" })).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    const request = await save(client, onSaved);
    expect(request.options).toEqual(expect.objectContaining({ locale: "de-DE" }));
  });

  it("finds a locale by country name and picks it with the keyboard", async () => {
    await openEditor(null);

    fireEvent.click(screen.getByRole("button", { name: /^Locale:/ }));
    const search = screen.getByRole("combobox", { name: "Search locales" });
    fireEvent.change(search, { target: { value: "japan" } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(screen.getByRole("button", { name: "Locale: Japanese (Japan)" })).toBeInTheDocument();
  });

  it("says when no locale matches the search", async () => {
    await openEditor(null);

    fireEvent.click(screen.getByRole("button", { name: /^Locale:/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Search locales" }), { target: { value: "klingon" } });

    expect(within(screen.getByRole("listbox", { name: "Locales" })).queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No locale matches this search.")).toBeInTheDocument();
  });

  it("shows the effective locale of a profile that keeps the device locale", async () => {
    const client = clientWith((profile) => ({
      ...profile,
      options: { ...profile.options, locale: null },
      locale: "fr-FR",
    }));
    const { onSaved } = await openEditor("p-shop", client);

    expect(screen.getByRole("button", { name: "Locale: French (France)" })).toBeInTheDocument();
    const request = await save(client, onSaved);
    expect(request.options?.locale).toBeNull();
  });

  it("shows no locale and no badge when the bound device is gone", async () => {
    const client = clientWith((profile) => ({
      ...profile,
      options: { ...profile.options, locale: null },
      locale: null,
    }));
    await openEditor("p-shop", client);

    expect(screen.getByRole("button", { name: "Locale: Not set" })).toBeInTheDocument();
    expect(screen.queryByLabelText("What the locale sets")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});

describe("ProfileEditor time zone and location", () => {
  it("takes both from the locale by default", async () => {
    await openEditor("p-shop");
    openAdvanced();

    expect(screen.getByRole("radio", { name: "From locale" })).toHaveAttribute("aria-checked", "true");
    expect(effective().getByText("America/New_York")).toBeInTheDocument();
    expect(effective().getByText("40.7128, -74.006")).toBeInTheDocument();
    expect(effective().getAllByText("From the locale")).toHaveLength(2);
  });

  it("switches to the proxy exit and saves regionSource proxy with no override", async () => {
    const { client, onSaved } = await openEditor("p-shop");
    openAdvanced();

    fireEvent.click(screen.getByRole("radio", { name: "From proxy exit" }));
    expect(effective().getAllByText("From the proxy exit")).toHaveLength(2);

    const request = await save(client, onSaved);
    expect(request.options?.regionSource).toBe("proxy");
    expect(request.timezoneOverride).toBeNull();
    expect(request.geoOverride).toBeNull();
  });

  async function newProfileWithProxy() {
    const opened = await openEditor(null);
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Acme-US-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.click(screen.getByRole("radio", { name: "Proxy" }));
    fireEvent.change(screen.getByLabelText("Proxy host"), { target: { value: "proxy.example.com" } });
    fireEvent.change(screen.getByLabelText("Proxy port"), { target: { value: "8080" } });
    fireEvent.click(screen.getByRole("button", { name: "Identity" }));
    return opened;
  }

  it("takes both from the proxy exit for a new profile with a proxy", async () => {
    const { client, onSaved } = await newProfileWithProxy();
    openAdvanced();

    expect(screen.getByRole("radio", { name: "From proxy exit" })).toHaveAttribute("aria-checked", "true");
    const request = await save(client, onSaved, false);
    expect(request.options?.regionSource).toBe("proxy");
    expect(request.timezoneOverride).toBeNull();
  });

  it("keeps the locale source that the user picks for a new profile with a proxy", async () => {
    const { client, onSaved } = await newProfileWithProxy();
    openAdvanced();

    fireEvent.click(screen.getByRole("radio", { name: "From locale" }));
    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.change(screen.getByLabelText("Proxy port"), { target: { value: "8081" } });
    const request = await save(client, onSaved, false);
    expect(request.options?.regionSource).toBe("locale");
  });

  it("shows the exit time zone and place after a proxy check", async () => {
    await openEditor("p-pixel");

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));
    await screen.findByText("Reachable");
    fireEvent.click(screen.getByRole("button", { name: "Identity" }));
    openAdvanced();
    fireEvent.click(screen.getByRole("radio", { name: "From proxy exit" }));

    expect(effective().getByText("America/New_York")).toBeInTheDocument();
    expect(effective().getByText("Brooklyn, New York, US (40.6501, -73.9496)")).toBeInTheDocument();
  });

  it("fills Manual with the values in effect and validates the location", async () => {
    const { client, onSaved } = await openEditor("p-shop");
    openAdvanced();

    fireEvent.click(screen.getByRole("radio", { name: "Manual" }));
    expect(screen.getByLabelText("Time zone")).toHaveValue("America/New_York");
    expect(screen.getByLabelText("Latitude")).toHaveValue("40.7128");
    expect(screen.getByLabelText("Longitude")).toHaveValue("-74.006");

    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "95" } });
    expect(screen.getByText("Use a latitude from -90 to 90.")).toBeInTheDocument();
    expect(screen.getByText(/The manual location is not valid/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "48.8566" } });
    expect(screen.getByText(/needs a latitude and a longitude/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "abc" } });
    expect(screen.getByText("Use a longitude from -180 to 180.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "2.3522" } });
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "europe/paris" } });
    const request = await save(client, onSaved);
    expect(request.timezoneOverride).toBe("Europe/Paris");
    expect(request.geoOverride).toEqual({ lat: 48.8566, lon: 2.3522 });
  });

  it("blocks Save on an unknown manual time zone", async () => {
    await openEditor("p-shop");
    openAdvanced();

    fireEvent.click(screen.getByRole("radio", { name: "Manual" }));
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "Mars/Olympus" } });

    expect(screen.getByText(/Unknown time zone/)).toBeInTheDocument();
    expect(screen.getByText(/The manual time zone is not a known IANA name/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("fills the location from the locale with one click", async () => {
    const client = clientWith((profile) => ({ ...profile, timezoneOverride: "Asia/Tokyo" }));
    await openEditor("p-shop", client);

    expect(screen.getByRole("radio", { name: "Manual" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Time zone")).toHaveValue("Asia/Tokyo");
    expect(screen.getByLabelText("Latitude")).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Use the locale location" }));
    expect(screen.getByLabelText("Latitude")).toHaveValue("40.7128");
    expect(screen.getByLabelText("Longitude")).toHaveValue("-74.006");
  });
});

describe("ProfileEditor locale badge", () => {
  it("shows the padlock when the saved exit country matches the locale", async () => {
    await openEditor("p-shop");

    expect(screen.getByRole("img", { name: /Proxy matches locale/ })).toHaveAttribute("data-state", "match");
    expect(screen.getByText("Proxy matches locale")).toBeInTheDocument();
  });

  it("warns on a mismatch after a check and switches to a locale of the exit", async () => {
    const { client, onSaved } = await openEditor("p-pixel");
    expect(screen.getByRole("img", { name: /Proxy matches locale/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));
    await screen.findByText("Reachable");

    expect(screen.getByRole("img", { name: /Proxy in US, locale GB/ })).toHaveAttribute("data-state", "mismatch");
    fireEvent.click(screen.getByRole("button", { name: "Use English (United States)" }));
    expect(screen.getByRole("img", { name: /Proxy matches locale/ })).toBeInTheDocument();

    const request = await save(client, onSaved);
    expect(request.options?.locale).toBe("en-US");
  });

  it("offers no switch when the catalog has no locale of the exit country", async () => {
    const client = clientWith((profile) => profile, {
      checkProfileProxy: vi.fn(async () => ({ ...sampleCheck(), country: "NZ" })),
    });
    await openEditor("p-pixel", client);

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));
    await screen.findByText("Reachable");

    expect(screen.getByText("Proxy in NZ, locale GB")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Use / })).not.toBeInTheDocument();
  });

  it("shows no padlock without a proxy or without a check", async () => {
    await openEditor(null);
    expect(screen.getByRole("img", { name: /No proxy, so there is no exit country/ })).toHaveAttribute(
      "data-state",
      "no-proxy",
    );

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.click(screen.getByRole("radio", { name: "Proxy" }));
    expect(screen.getByRole("img", { name: /no passed check yet/ })).toHaveAttribute("data-state", "unchecked");
  });
});

describe("ProfileEditor proxy intel", () => {
  it("shows the stored intel of the last check when the editor opens", async () => {
    const client = clientWith((profile) => ({
      ...profile,
      proxy: profile.proxy && { ...profile.proxy, lastIntel: sampleIntel() },
    }));
    await openEditor("p-shop", client);
    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));

    expect(screen.getByText("Last check")).toBeInTheDocument();
    const details = within(screen.getByLabelText("Exit IP details"));
    expect(details.getByText("203.0.113.7")).toBeInTheDocument();
    expect(details.getByText("Example Cable LLC")).toBeInTheDocument();
    expect(details.getByText("Residential")).toHaveAttribute("data-tone", "ok");
  });
});
