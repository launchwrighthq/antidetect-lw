// The status bar of the machine checks (hardware-leaks spec 2.9, A4, R7): a
// check mark when every check passes, a yellow warning mark with the count of
// failed checks otherwise, a dialog with every check as a disclosure row, and
// visible loading and error states.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { StatusBar } from "../src/app/StatusBar.tsx";
import { CoreApiError } from "../src/api/client.ts";
import type { MachineCheckReport } from "../src/api/types.ts";
import { makeFakeClient, sampleMachineChecks } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function bar(): HTMLElement {
  return screen.getByRole("contentinfo", { name: "Status bar" });
}

function rowOf(dialog: HTMLElement, title: string): HTMLDetailsElement {
  return within(dialog).getByText(title, { selector: ".check-title" }).closest("details")!;
}

describe("the machine check status bar", () => {
  it("sits at the bottom of the app window", async () => {
    render(<App client={makeFakeClient()} />);
    expect(await screen.findByRole("button", { name: "Machine checks: all 6 pass" })).toBeInTheDocument();
    expect(bar().previousElementSibling?.tagName).toBe("MAIN");
  });

  it("shows a check mark and no count when every check passes", async () => {
    renderWithClient(<StatusBar />, makeFakeClient());
    const button = await screen.findByRole("button", { name: "Machine checks: all 6 pass" });
    expect(button).toHaveAttribute("data-state", "pass");
    expect(button.textContent).toBe("");
    expect(within(bar()).getByText("Engine Chrome/141.0.7390.54")).toBeInTheDocument();
  });

  it("shows a warning mark with the count of failed checks", async () => {
    const client = makeFakeClient({ getMachineChecks: vi.fn(async () => sampleMachineChecks(["webgpu", "fonts"])) });
    renderWithClient(<StatusBar />, client);
    const button = await screen.findByRole("button", { name: "Machine checks: 2 of 6 fail" });
    expect(button).toHaveAttribute("data-state", "fail");
    expect(button.textContent).toBe("2");
    expect(button.querySelector(".warning-mark")).not.toBeNull();
  });

  it("opens a dialog with every check, failed ones open and passed ones collapsed", async () => {
    const client = makeFakeClient({ getMachineChecks: vi.fn(async () => sampleMachineChecks(["webgpu", "fonts"])) });
    renderWithClient(<StatusBar />, client);
    fireEvent.click(await screen.findByRole("button", { name: "Machine checks: 2 of 6 fail" }));

    const dialog = screen.getByRole("dialog", { name: "Machine checks" });
    expect(within(dialog).getByText(/2 of 6 checks fail. Every profile still runs./)).toBeInTheDocument();
    const states = ["Engine", "WebGL limits", "WebGL extensions", "WebGPU", "Fonts", "Device data"].map((title) => [
      title,
      rowOf(dialog, title).open,
    ]);
    expect(states).toEqual([
      ["Engine", false],
      ["WebGL limits", false],
      ["WebGL extensions", false],
      ["WebGPU", true],
      ["Fonts", true],
      ["Device data", false],
    ]);
    const webgpu = rowOf(dialog, "WebGPU");
    expect(within(webgpu).getByText("WebGPU falls short on this machine.")).toBeInTheDocument();
    expect(within(webgpu).getByText("WebGPU shortfall")).toBeInTheDocument();
    expect(within(webgpu).getByText("41 devices")).toBeInTheDocument();
    expect(within(webgpu).getByText("Pages read the claimed WebGPU value.")).toBeInTheDocument();
    expect(within(rowOf(dialog, "Engine")).getByText("Pass")).toBeInTheDocument();
  });

  it("lists every check collapsed when all pass, and closes on Escape", async () => {
    renderWithClient(<StatusBar />, makeFakeClient());
    fireEvent.click(await screen.findByRole("button", { name: "Machine checks: all 6 pass" }));

    const dialog = screen.getByRole("dialog", { name: "Machine checks" });
    expect(within(dialog).getAllByRole("group").map((row) => (row as HTMLDetailsElement).open)).toEqual(
      Array(6).fill(false),
    );
    expect(within(dialog).getByText(/All 6 checks pass/)).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a small loading state while the checks run", () => {
    renderWithClient(<StatusBar />, makeFakeClient({ getMachineChecks: vi.fn(() => new Promise<MachineCheckReport>(() => {})) }));
    expect(within(bar()).getByRole("status")).toHaveTextContent("Checking this machine");
    expect(screen.queryByRole("button", { name: /Machine checks/ })).not.toBeInTheDocument();
  });

  it("shows an API error as an error, never as a pass", async () => {
    const getMachineChecks = vi.fn(async (): Promise<MachineCheckReport> => {
      throw new CoreApiError(500, "internal error");
    });
    renderWithClient(<StatusBar />, makeFakeClient({ getMachineChecks }));
    const button = await screen.findByRole("button", { name: "Machine checks did not load" });
    expect(button).toHaveAttribute("data-state", "error");
    expect(screen.queryByRole("button", { name: /pass/ })).not.toBeInTheDocument();

    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Machine checks" });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The machine checks did not load: internal error");

    getMachineChecks.mockImplementation(async () => sampleMachineChecks());
    fireEvent.click(within(dialog).getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("button", { name: "Machine checks: all 6 pass" })).toBeInTheDocument();
  });
});
