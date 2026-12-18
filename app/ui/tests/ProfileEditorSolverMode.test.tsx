import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { SolverMode } from "../src/api/types.ts";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { fakeSolverCore, fakeSolverState, makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

async function openCaptchas(client: ReturnType<typeof makeFakeClient>) {
  renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, client);
  expect(await screen.findByDisplayValue("Shopper-US-01")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Automation" }));
  return screen.getByRole("heading", { name: "Captchas", level: 2 }).closest("section")!;
}

describe("ProfileEditor captcha solving (captcha-solvers 2.2, R2)", () => {
  it("follows the app setting by default and shows its value in brackets (D1)", async () => {
    const section = await openCaptchas(makeFakeClient());
    const group = within(section).getByRole("radiogroup", { name: "Captcha solving" });
    expect(await within(group).findByRole("radio", { name: "Use app setting (On)" })).toHaveAttribute("aria-checked", "true");
    expect(within(section).getByText("Solves with the order of the Solvers tab.")).toBeInTheDocument();
  });

  it("shows Off in brackets while the master switch is off", async () => {
    const state = fakeSolverState();
    state.settings.enabled = false;
    const section = await openCaptchas(makeFakeClient(fakeSolverCore(state)));
    expect(await within(section).findByRole("radio", { name: "Use app setting (Off)" })).toBeInTheDocument();
  });

  it.each<[string, SolverMode]>([
    ["On", "on"],
    ["Off", "off"],
  ])("saves %s as solver_mode %s", async (label, mode) => {
    const client = makeFakeClient();
    const section = await openCaptchas(client);
    fireEvent.click(within(section).getByRole("radio", { name: label }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(client.updateProfile).toHaveBeenCalledWith(
        "p-shop",
        expect.objectContaining({ options: expect.objectContaining({ solverMode: mode }) }),
      ),
    );
  });

  it("saves Use app setting as inherit after another value", async () => {
    const client = makeFakeClient();
    const base = await client.getProfile("p-shop");
    client.getProfile = vi.fn(async () => ({ ...base, options: { ...base.options, solverMode: "off" as const } }));
    const section = await openCaptchas(client);
    fireEvent.click(await within(section).findByRole("radio", { name: "Use app setting (On)" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(client.updateProfile).toHaveBeenCalledWith(
        "p-shop",
        expect.objectContaining({ options: expect.objectContaining({ solverMode: "inherit" }) }),
      ),
    );
  });

  it.each<[SolverMode, string]>([
    ["inherit", "Use app setting (On)"],
    ["on", "On"],
    ["off", "Off"],
  ])("reads back a stored %s", async (mode, label) => {
    const client = makeFakeClient();
    const base = await client.getProfile("p-shop");
    client.getProfile = vi.fn(async () => ({ ...base, options: { ...base.options, solverMode: mode } }));
    const section = await openCaptchas(client);
    expect(await within(section).findByRole("radio", { name: label })).toHaveAttribute("aria-checked", "true");
  });
});
