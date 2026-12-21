import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { CoreClient } from "../src/api/client.ts";
import { CreateSeveralDialog } from "../src/screens/CreateSeveralDialog.tsx";
import { makeFakeClient, sampleDevices, sampleProfiles, sampleSettings } from "./fakeClient.ts";
import { countryTrigger } from "./pickCountry.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function setup(client: CoreClient = makeFakeClient(), groupId: string | null = null) {
  const onStarted = vi.fn();
  renderWithClient(
    <CreateSeveralDialog groupId={groupId} onStarted={onStarted} onCancel={() => undefined} />,
    client,
  );
  return { client, onStarted };
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function pickLocale(query: string) {
  fireEvent.click(screen.getByRole("button", { name: /^Locale:/ }));
  const search = screen.getByRole("combobox", { name: "Search locales" });
  fireEvent.change(search, { target: { value: query } });
  fireEvent.keyDown(search, { key: "Enter" });
}

describe("CreateSeveralDialog", () => {
  it("sends the createMany params of the form and shows the first and last name", async () => {
    const { client, onStarted } = setup();
    await screen.findByLabelText("Count");

    change("Count", "12");
    change("Name pattern", "Shopper-US-{n}");
    change("Start number", "7");
    change("Group", "Shopping");
    pickLocale("germany");

    expect(screen.getByText("Shopper-US-07 to Shopper-US-18")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create 12 profiles" }));

    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(client.startBatch).toHaveBeenCalledWith({
      action: "createMany",
      params: {
        count: 12,
        namePattern: "Shopper-US-{n}",
        startNumber: 7,
        group: "Shopping",
        device: "",
        spread: true,
        locale: "de-DE",
        proxy: { mode: "none" },
        notes: null,
      },
    });
  });

  it("starts at the next free number of the pattern", async () => {
    const names = ["Profile 1", "Profile 2", "Profile 3"];
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => names.map((name, index) => ({ ...sampleProfiles()[0]!, id: `p-${index}`, name }))),
    });
    setup(client);

    expect(await screen.findByLabelText("Start number")).toHaveValue(4);
    expect(screen.getByText("Profile 04 to Profile 13")).toBeInTheDocument();
  });

  it("takes the rail group as the default group", async () => {
    setup(makeFakeClient(), "g-social");

    expect(await screen.findByLabelText("Group")).toHaveValue("Social");
  });

  it("refuses a pattern without {n}", async () => {
    setup();
    await screen.findByLabelText("Count");

    change("Name pattern", "Shopper");

    expect(screen.getByText("The pattern must hold {n}.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create 10 profiles" })).toBeDisabled();
  });

  it("sends a device filter and a round robin proxy list", async () => {
    const catalog = sampleDevices().map((device) => ({ ...device, os: "Windows", deviceClass: "windows-desktop" }));
    const { client } = setup(makeFakeClient({ listDevices: vi.fn(async () => catalog) }));
    await screen.findByLabelText("Count");

    change("Count", "3");
    fireEvent.click(screen.getByRole("radio", { name: "Filter" }));
    change("Device OS", "Windows");
    change("Device Class", "windows-desktop");
    fireEvent.click(screen.getByRole("radio", { name: "Pasted list" }));
    change("Proxy list", "socks5://u7:pw7@203.0.113.7:1080\n203.0.113.8:8000:u8:pw8\n");

    expect(screen.getByText("2 lines for 3 profiles. Add lines or pick Round robin.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create 3 profiles" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Round robin" }));
    fireEvent.click(screen.getByRole("button", { name: "Create 3 profiles" }));

    await waitFor(() => expect(client.startBatch).toHaveBeenCalled());
    expect(vi.mocked(client.startBatch).mock.calls[0]![0].params).toEqual(
      expect.objectContaining({
        device: "os=Windows class=windows-desktop",
        proxy: { mode: "roundRobin", lines: ["socks5://u7:pw7@203.0.113.7:1080", "203.0.113.8:8000:u8:pw8"] },
      }),
    );
  });

  it("offers only the lease countries of the provider and flags one it does not offer (programmable proxy R8, A2)", async () => {
    const client = makeFakeClient({ listProxyCountries: vi.fn(async () => ({ countries: ["DE", "GB"], note: null })) });
    setup(client);
    await screen.findByLabelText("Count");
    fireEvent.click(screen.getByRole("radio", { name: "Provider lease" }));

    expect(await screen.findByText("The source does not offer United States (US).")).toBeInTheDocument();
    expect(client.listProxyCountries).toHaveBeenCalledWith({ provider: "iproyal" });
    fireEvent.click(countryTrigger("Lease country"));
    const options = within(screen.getByRole("listbox", { name: "Countries" })).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["GermanyDE", "United KingdomGB", "United StatesUS"]);
  });

  it("names the line number of a bad proxy line, never the line", async () => {
    setup();
    await screen.findByLabelText("Count");

    fireEvent.click(screen.getByRole("radio", { name: "Pasted list" }));
    change("Proxy list", "203.0.113.8:8000\nhost:abc");

    expect(screen.getByText("Line 2 is not a proxy line.")).toBeInTheDocument();
  });

  it.each([
    ["random", "Random"],
    ["random-desktop", "Random (desktop)"],
    ["random-mobile", "Random (mobile)"],
  ] as const)("labels the random rule by the new profile device setting %s", async (newProfileDevice, label) => {
    const client = makeFakeClient({
      getSettings: vi.fn(async () => ({ ...sampleSettings(), newProfileDevice })),
    });
    const { onStarted } = setup(client);
    const rule = await screen.findByRole("radiogroup", { name: "Device rule" });
    expect(within(rule).getByRole("radio", { name: label })).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("button", { name: "Create 10 profiles" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(vi.mocked(client.startBatch).mock.calls[0]![0].params).toMatchObject({ device: "" });
  });
});
