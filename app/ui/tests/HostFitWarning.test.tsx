// The note for a device with claims this machine does not back (hardware-leaks
// spec D9, A4) or with no measured GPU or OS data (D12). The device list marks
// only the missing data. The detail and a preset pick in the profile editor
// name each shortfall as information: the device still runs.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { DeviceSummary } from "../src/api/types.ts";
import { DevicePicker } from "../src/screens/DevicePicker.tsx";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { makeFakeClient, sampleDevices } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const SHORTFALLS = [
  "WebGL MAX_TEXTURE_SIZE 16384 exceeds the host 8192",
  "the font store has no windows-11 fonts",
];

function devicesWithFit(): DeviceSummary[] {
  const [windows, pixel] = sampleDevices();
  return [
    { ...windows!, shortfalls: SHORTFALLS, complete: true },
    { ...pixel!, shortfalls: [], complete: true },
    { ...windows!, id: "preset-xps", shortfalls: SHORTFALLS, complete: true },
    { ...pixel!, id: "dev-unmeasured", deviceClass: "Unmeasured phone", shortfalls: [], complete: false },
  ];
}

function clientWithFit() {
  const devices = devicesWithFit();
  return makeFakeClient({
    listDevices: vi.fn(async () => devices),
    getDevice: vi.fn(async (id: string) => {
      const base = await makeFakeClient().getDevice(id);
      return { ...base, ...devices.find((device) => device.id === id) };
    }),
  });
}

describe("the host fit warning", () => {
  it("marks no device as not runnable in the device list", async () => {
    renderWithClient(<DevicePicker />, clientWithFit());
    await screen.findByRole("cell", { name: "Pixel phone" });

    expect(screen.queryByText(/not runnable/)).not.toBeInTheDocument();
  });

  it("names each shortfall in the device detail", async () => {
    renderWithClient(<DevicePicker />, clientWithFit());
    await screen.findByRole("cell", { name: "Pixel phone" });

    fireEvent.click(screen.getAllByRole("button", { name: "View" })[0]!);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/This machine does not back every claim of this device\. Pages still read/)).toBeInTheDocument();
    const details = within(dialog).getByText("Show 2 details").closest("details")!;
    expect(details.open).toBe(false);
    for (const shortfall of SHORTFALLS) expect(within(details).getByText(shortfall)).toBeInTheDocument();
  });

  it("marks a device with no measured GPU/OS data in the list and its detail", async () => {
    renderWithClient(<DevicePicker />, clientWithFit());
    const cell = await screen.findByRole("cell", { name: "Unmeasured phone" });

    const row = cell.closest("tr")!;
    expect(screen.getAllByText("no measured GPU/OS data")).toHaveLength(1);
    expect(within(row).getByText("no measured GPU/OS data")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "View" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/No measured GPU\/OS data for this device/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/does not back every claim/)).not.toBeInTheDocument();
  });

  it("shows no note for a device with no shortfalls", async () => {
    renderWithClient(<DevicePicker />, clientWithFit());
    await screen.findByRole("cell", { name: "Pixel phone" });

    fireEvent.click(screen.getAllByRole("button", { name: "View" })[1]!);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/does not back every claim/)).not.toBeInTheDocument();
  });

  it("informs when the user picks a preset with shortfalls", async () => {
    renderWithClient(<ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />, clientWithFit());
    await screen.findByRole("heading", { name: "New profile" });
    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
    expect(screen.queryByText(/does not back every claim/)).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Dell XPS 15" }));

    expect(screen.getByText(/This machine does not back every claim of this device/)).toBeInTheDocument();
    expect(screen.getByText(SHORTFALLS[0]!)).toBeInTheDocument();
  });
});
