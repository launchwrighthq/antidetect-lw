import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { Settings } from "../src/screens/Settings.tsx";
import { makeFakeClient, sampleEngines, sampleSettings } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

describe("Settings", () => {
  it("saves the editable fields without an update channel", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);

    expect(await screen.findByText("Chrome 158.0.8127.36")).toBeInTheDocument();

    const address = screen.getByLabelText("MCP listen address") as HTMLInputElement;
    expect(address).toBeDisabled();

    fireEvent.click(screen.getByRole("switch", { name: "Enable MCP server" }));
    expect(address).toBeEnabled();
    fireEvent.change(address, { target: { value: "127.0.0.1:4800" } });
    fireEvent.change(screen.getByLabelText("Freshness window days"), { target: { value: "45" } });

    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(client.updateSettings).toHaveBeenCalledWith({
      freshnessWindowDays: 45,
      mcpEnabled: true,
      mcpListenAddress: "127.0.0.1:4800",
      agentDisplay: "hidden",
      torSocksEndpoint: "",
      autostart: false,
      trashRetentionDays: 30,
      backupsEnabled: true,
      backupIntervalHours: 24,
      backupKeep: 7,
      backupFolder: "/home/user/.local/share/antidetect-lw/backups",
      exportFolder: "/home/user/Downloads",
      warmupConcurrency: 2,
      leaseRecovery: true,
      leaseRecoverySeconds: 30,
      leaseRecoveryMaxSeconds: 300,
      leaseLaunchRecovery: true,
    });
    expect(await findToast("Settings saved")).toHaveAttribute("data-tone", "ok");
  });

  it("shows a refused save as a danger toast", async () => {
    const client = makeFakeClient({
      updateSettings: vi.fn(async () => {
        throw new CoreApiError(500, "The settings file is read-only.");
      }),
    });
    renderWithClient(<Settings />, client);
    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
    expect(await findToast("The settings file is read-only.")).toHaveAttribute("data-tone", "danger");
  });

  it("saves the TOR SOCKS endpoint that a TOR profile routes over", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);

    const tor = (await screen.findByLabelText("TOR SOCKS endpoint")) as HTMLInputElement;
    expect(tor).toHaveValue("");
    fireEvent.change(tor, { target: { value: "127.0.0.1:9050" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(client.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ torSocksEndpoint: "127.0.0.1:9050" }));
    await waitFor(() => expect(screen.getByText("Settings saved")).toBeInTheDocument());
  });

  it("shows the agent browser window below the MCP rows, Hidden by default (agent-display R2)", async () => {
    renderWithClient(<Settings />, makeFakeClient());
    const select = (await screen.findByRole("combobox", { name: "Agent browser window" })) as HTMLSelectElement;
    expect(select).toHaveValue("hidden");
    expect([...select.options].map((option) => [option.value, option.text])).toEqual([
      ["hidden", "Hidden"],
      ["auto", "Auto"],
      ["visible", "Visible"],
    ]);
    const labels = [...document.querySelectorAll(".setting-label")].map((label) => label.textContent);
    expect(labels.indexOf("Agent browser window")).toBe(labels.indexOf("Listen address") + 1);
    const row = select.closest(".setting-row") as HTMLElement;
    expect(within(row).getByText("Agents work off screen. Press Show to see a profile.")).toBeInTheDocument();
    expect(row.querySelector(".setting-reason")).toBeNull();
  });

  it("changes the hint with the value and saves it with Save settings", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);
    const select = await screen.findByRole("combobox", { name: "Agent browser window" });
    const row = select.closest(".setting-row") as HTMLElement;

    fireEvent.change(select, { target: { value: "auto" } });
    expect(within(row).getByText("Agents work off screen and show the window when they need you.")).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "visible" } });
    expect(within(row).getByText("Agents open a window on your desktop.")).toBeInTheDocument();
    expect(client.updateSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(client.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ agentDisplay: "visible" }));
    expect(await findToast("Settings saved")).toHaveAttribute("data-tone", "ok");
  });

  it("shows the reason on a host with no hidden display", async () => {
    const gap = "a hidden display is not available: no kwin_wayland on PATH";
    const client = makeFakeClient({ getSettings: vi.fn(async () => ({ ...sampleSettings(), hiddenDisplayGap: gap })) });
    renderWithClient(<Settings />, client);
    const select = await screen.findByRole("combobox", { name: "Agent browser window" });
    const row = select.closest(".setting-row") as HTMLElement;
    expect(row.querySelector(".setting-reason")).toHaveTextContent(`Agent windows open on your desktop, because ${gap}.`);
    expect(select).toBeEnabled();
  });

  it("shows the 422 of a refused agent display in the banner", async () => {
    const client = makeFakeClient({
      updateSettings: vi.fn(async () => {
        throw new CoreApiError(422, "agentDisplay \"always\" is not hidden, auto or visible", "invalid_setting");
      }),
    });
    renderWithClient(<Settings />, client);
    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
    expect(await screen.findByText('agentDisplay "always" is not hidden, auto or visible')).toBeInTheDocument();
  });

  it("groups the settings into seven sections with Team above Engines", async () => {
    renderWithClient(<Settings />, makeFakeClient());
    await screen.findByRole("heading", { name: "Backups" });
    const titles = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(titles).toEqual(["General", "Profiles", "Lease recovery", "Warm-up", "Backups", "Team", "Engines"]);
  });

  it("folds the data locations into the General section", async () => {
    renderWithClient(<Settings />, makeFakeClient());
    const show = await screen.findByRole("button", { name: "Show data locations" });
    expect(screen.getByText(sampleSettings().dataDir)).not.toBeVisible();
    fireEvent.click(show);
    expect(screen.getByText(sampleSettings().dataDir)).toBeVisible();
    expect(screen.getByText(sampleSettings().deviceDbPath)).toBeVisible();
  });

  it("shows the Warm-up section and saves the sessions at once", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);

    expect(await screen.findByRole("heading", { name: "Warm-up" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Show site lists" }));
    expect(await screen.findByRole("button", { name: "View Germany" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New list" })).toBeInTheDocument();

    const concurrency = screen.getByLabelText("Warm-up sessions at once");
    expect(concurrency).toHaveValue("2");
    fireEvent.change(concurrency, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(client.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ warmupConcurrency: 4 }));
    await waitFor(() => expect(screen.getByText("Settings saved")).toBeInTheDocument());
  });

  it("turns on start at login and saves the autostart flag", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);

    const autostart = await screen.findByRole("switch", { name: "Start at login" });
    expect(autostart).toHaveAttribute("aria-checked", "false");
    fireEvent.click(autostart);
    expect(autostart).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(client.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ autostart: true }),
    );
    await waitFor(() => expect(screen.getByText("Settings saved")).toBeInTheDocument());
  });

  it("shows launches at once and saves it on its own (bulk-actions D4)", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);

    const field = (await screen.findByLabelText("Launches at once")) as HTMLInputElement;
    expect(field.value).toBe("2");
    fireEvent.change(field, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limit" }));

    expect(client.updateSettings).toHaveBeenCalledWith({ bulkLaunchConcurrency: 3 });
    expect(await findToast("Limit saved")).toHaveAttribute("data-tone", "ok");
  });

  it("shows the 422 message of the core and blocks a value outside 1 to 6", async () => {
    const client = makeFakeClient({
      updateSettings: vi.fn(async () => {
        throw new CoreApiError(422, "bulkLaunchConcurrency must be from 1 to 6");
      }),
    });
    renderWithClient(<Settings />, client);

    const field = await screen.findByLabelText("Launches at once");
    fireEvent.change(field, { target: { value: "7" } });
    expect(screen.getByText("Use a number from 1 to 6.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save limit" })).toBeDisabled();

    fireEvent.change(field, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("bulkLaunchConcurrency must be from 1 to 6");
  });
});

describe("Settings window mode (one-window D1, A2)", () => {
  it("shows Separate windows as the default and saves One window at once", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);

    const group = await screen.findByRole("radiogroup", { name: "Window mode" });
    const separate = within(group).getByRole("radio", { name: /Separate windows/ });
    const oneWindow = within(group).getByRole("radio", { name: /One window/ });
    expect(separate).toBeChecked();
    expect(oneWindow).not.toBeChecked();
    expect(within(group).getByText("Each profile opens its own window, as before.")).toBeInTheDocument();
    expect(within(group).getByText("Profiles open as tabs of a bar inside the profile window.")).toBeInTheDocument();

    fireEvent.click(oneWindow);
    expect(client.updateSettings).toHaveBeenCalledWith({ windowMode: "one-window" });
    expect(await findToast("Window mode saved")).toHaveAttribute("data-tone", "ok");
    expect(oneWindow).toBeChecked();

    fireEvent.click(separate);
    expect(client.updateSettings).toHaveBeenLastCalledWith({ windowMode: "separate" });
    await waitFor(() => expect(separate).toBeChecked());
  });

  it("sits in the Profiles section", async () => {
    renderWithClient(<Settings />, makeFakeClient());
    const group = await screen.findByRole("radiogroup", { name: "Window mode" });
    expect(group.closest("section")?.querySelector("h2")).toHaveTextContent("Profiles");
  });

  it("keeps the old mode and shows the error when the core refuses the change", async () => {
    const client = makeFakeClient({
      updateSettings: vi.fn(async () => {
        throw new CoreApiError(422, "windowMode must be separate or one-window");
      }),
    });
    renderWithClient(<Settings />, client);
    const oneWindow = await screen.findByRole("radio", { name: /One window/ });
    fireEvent.click(oneWindow);
    expect(await screen.findByRole("alert")).toHaveTextContent("windowMode must be separate or one-window");
    expect(oneWindow).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /Separate windows/ })).toBeChecked();
  });
});

describe("Settings new profile device", () => {
  it("shows Random as the default and saves each value at once", async () => {
    const client = makeFakeClient();
    renderWithClient(<Settings />, client);

    const group = await screen.findByRole("radiogroup", { name: "New profile device" });
    expect(group.closest("section")?.querySelector("h2")).toHaveTextContent("Profiles");
    expect(within(group).getByText("The device a new profile gets when no device is picked.")).toBeInTheDocument();
    const random = within(group).getByRole("radio", { name: /^Random\s*Any complete/ });
    const desktop = within(group).getByRole("radio", { name: /^Random desktop/ });
    const mobile = within(group).getByRole("radio", { name: /^Random mobile/ });
    expect(random).toBeChecked();
    expect(within(group).getByText("Any complete device, desktop or mobile, as before.")).toBeInTheDocument();
    expect(within(group).getByText("A device with a desktop browser.")).toBeInTheDocument();
    expect(within(group).getByText("A device with a mobile browser.")).toBeInTheDocument();

    fireEvent.click(mobile);
    expect(client.updateSettings).toHaveBeenCalledWith({ newProfileDevice: "random-mobile" });
    expect(await findToast("New profile device saved")).toHaveAttribute("data-tone", "ok");
    await waitFor(() => expect(mobile).toBeChecked());

    fireEvent.click(desktop);
    expect(client.updateSettings).toHaveBeenLastCalledWith({ newProfileDevice: "random-desktop" });
    await waitFor(() => expect(desktop).toBeChecked());

    fireEvent.click(random);
    expect(client.updateSettings).toHaveBeenLastCalledWith({ newProfileDevice: "random" });
    await waitFor(() => expect(random).toBeChecked());
  });

  it("keeps the old value and shows the error when the core refuses the change", async () => {
    const client = makeFakeClient({
      updateSettings: vi.fn(async () => {
        throw new CoreApiError(422, "newProfileDevice must be random, random-desktop or random-mobile");
      }),
    });
    renderWithClient(<Settings />, client);
    const group = await screen.findByRole("radiogroup", { name: "New profile device" });
    const mobile = within(group).getByRole("radio", { name: /^Random mobile/ });
    fireEvent.click(mobile);
    expect(await within(group).findByRole("alert")).toHaveTextContent("newProfileDevice must be random");
    expect(mobile).not.toBeChecked();
    expect(within(group).getByRole("radio", { name: /^Random\s*Any complete/ })).toBeChecked();
  });
});

// The row of one engine: the setting row that holds its version label.
function engineRow(version: string): HTMLElement {
  return screen.getByText(`Chrome ${version}`).closest(".setting-row") as HTMLElement;
}

describe("Settings engine list (engine-version-updates D17)", () => {
  it("lists the installed engines with their states and has no update channel", async () => {
    renderWithClient(<Settings />, makeFakeClient());

    await screen.findByText("Chrome 158.0.8127.36");
    expect(screen.queryByLabelText("Update channel")).not.toBeInTheDocument();
    expect(screen.queryByText("Chromium base")).not.toBeInTheDocument();
    expect(screen.queryByText("Engine version")).not.toBeInTheDocument();

    const latest = within(engineRow("158.0.8127.36"));
    expect(latest.getByText("latest")).toHaveAttribute("data-tone", "ok");
    expect(latest.getByText("linux-x64. Installed 2026-11-24. 14 profiles on Latest.")).toBeInTheDocument();
    expect(latest.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();

    const pinned = within(engineRow("156.0.8078.79"));
    expect(pinned.getByText("pinned")).toHaveAttribute("data-tone", "neutral");
    expect(pinned.getByText(/2 profiles pin it\./)).toBeInTheDocument();
    expect(pinned.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();

    const old = within(engineRow("141.0.7390.54"));
    expect(old.getByText("behind stable")).toHaveAttribute("data-tone", "warn");
    expect(old.getByText(/No profile uses it\./)).toBeInTheDocument();
    expect(old.getByRole("button", { name: "Remove" })).toBeInTheDocument();

    const noData = within(engineRow("150.0.7800.10"));
    expect(noData.getByText(/No device data for Chrome 150\./)).toBeInTheDocument();
    expect(noData.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("offers Remove for a replaced engine and removes it after the confirm", async () => {
    const engines = sampleEngines().map((engine) =>
      engine.major === 156 ? { ...engine, state: "replaced" as const } : engine,
    );
    const client = makeFakeClient({ listEngines: vi.fn(async () => engines) });
    renderWithClient(<Settings />, client);

    await screen.findByText("Chrome 156.0.8078.79");
    fireEvent.click(within(engineRow("156.0.8078.79")).getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Chrome 156.0.8078.79" }));

    await waitFor(() => expect(client.removeEngine).toHaveBeenCalledWith("156.0.8078.79"));
    expect(await findToast("Removed Chrome 156.0.8078.79")).toHaveAttribute("data-tone", "ok");
    expect(client.listEngines).toHaveBeenCalledTimes(2);
  });

  it("shows a refused remove in the danger toast", async () => {
    const message = "Chrome 141.0.7390.54 is in use: a profile pins major 141";
    const client = makeFakeClient({
      removeEngine: vi.fn(async () => {
        throw new CoreApiError(409, message, "engine_in_use");
      }),
    });
    renderWithClient(<Settings />, client);

    await screen.findByText("Chrome 141.0.7390.54");
    fireEvent.click(within(engineRow("141.0.7390.54")).getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Chrome 141.0.7390.54" }));

    expect(await findToast(message)).toHaveAttribute("data-tone", "danger");
  });
});
