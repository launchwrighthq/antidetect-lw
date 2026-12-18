import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { makeFakeClient, sampleBatch } from "./fakeClient.ts";
import { ownerStatus } from "./team/teamFixtures.ts";
import { findToast } from "./toastQueries.ts";

describe("App", () => {
  // A test that picks a group saves the home query, and the next test must not read it.
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("opens on the profile list", async () => {
    render(<App client={makeFakeClient()} />);
    expect(await screen.findByText("Shopper-US-01")).toBeInTheDocument();
  });

  it("opens the editor from New profile and returns on cancel", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "New profile" }));
    expect(await screen.findByRole("heading", { name: "New profile" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Shopper-US-01")).toBeInTheDocument();
  });

  it("starts a new profile in the group that the home shows", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    const filters = screen.getByRole("group", { name: "Profile filters" });
    fireEvent.click(await within(filters).findByRole("button", { name: /^Social/ }));
    fireEvent.click(await screen.findByRole("button", { name: "New profile" }));
    expect(await screen.findByLabelText("Profile group")).toHaveValue("g-social");
  });

  it("starts a new profile with no group from All", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "New profile" }));
    expect(await screen.findByLabelText("Profile group")).toHaveValue("");
  });

  it("navigates to the device and settings tabs", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Devices" }));
    expect(await screen.findByRole("cell", { name: "Windows laptop" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
  });

  it("navigates to the Proxy screen, which opens on Config (proxy screen spec D1)", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    expect(await screen.findByRole("heading", { name: "Proxy", level: 1 })).toBeInTheDocument();
    const tabs = within(screen.getByRole("tablist", { name: "Proxy" })).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Config", "Scripts"]);
    expect(screen.getByRole("tab", { name: "Config" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("group", { name: "Webshare Default" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Scripts" }));
    expect(await screen.findByLabelText("Script source")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Secrets" })).toBeNull();
  });

  it("keeps the picked Proxy tab while the app runs and opens Config after a restart", async () => {
    const first = render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Scripts" }));
    fireEvent.click(screen.getByRole("button", { name: "Devices" }));
    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    expect(await screen.findByRole("tab", { name: "Scripts" })).toHaveAttribute("aria-selected", "true");
    first.unmount();

    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");
    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    expect(await screen.findByRole("tab", { name: "Config" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows the lease, not the endpoint form, in the proxy dialog of a source profile", async () => {
    const base = makeFakeClient();
    const client = makeFakeClient({
      getProfile: async (id: string) => {
        const detail = await base.getProfile(id);
        return {
          ...detail,
          proxy: {
            ...detail.proxy!,
            source: "provider" as const,
            sourceConfig: { provider: "iproyal" as const, country: "US", policy: { onLaunch: "reuse" as const, leadSeconds: 60, maxAttempts: 3 } },
          },
        };
      },
    });
    render(<App client={client} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Check proxy" }));

    const dialog = await screen.findByRole("dialog", { name: "Proxy" });
    expect(await within(dialog).findByRole("button", { name: "Renew now" })).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Proxy host")).not.toBeInTheDocument();
  });

  it("opens the warm-up dialog from the tile menu and the panel after Start", async () => {
    const client = makeFakeClient();
    render(<App client={client} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Warm up" }));
    const dialog = await screen.findByRole("dialog", { name: "Warm up 1 profile" });
    const start = within(dialog).getByRole("button", { name: "Start warm-up" });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);

    await waitFor(() => expect(client.createWarmupPlan).toHaveBeenCalledOnce());
    expect(await screen.findByRole("dialog", { name: /warm-up/i })).toBeInTheDocument();
    await waitFor(() => expect(client.getWarmupPlan).toHaveBeenCalledWith("plan-new"));
  });

  it("opens the warm-up panel from the tile chip", async () => {
    const client = makeFakeClient();
    render(<App client={client} />);
    const pixel = await screen.findByLabelText("Pixel-7-UK-03");

    fireEvent.click(within(pixel).getByRole("button", { name: "Warm-up 2/5" }));
    await waitFor(() => expect(client.getWarmupPlan).toHaveBeenCalledWith("plan-1"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("opens the self-test modal for a profile", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Self-test" }));

    expect(await screen.findByRole("dialog", { name: "Self-test" })).toBeInTheDocument();
    expect(await screen.findByText("CreepJS")).toBeInTheDocument();
  });

  it("opens the export dialog from the tile menu and closes it", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Pixel-7-UK-03");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Pixel-7-UK-03" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Export" }));

    const dialog = await screen.findByRole("dialog", { name: "Export Pixel-7-UK-03" });
    expect(within(dialog).getByLabelText(/^Passphrase/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reloads the profile list once the export dialog starts a job, before the 2.5 s poll", async () => {
    const client = makeFakeClient();
    render(<App client={client} />);
    await screen.findByText("Pixel-7-UK-03");
    fireEvent.click(screen.getByRole("button", { name: "Actions for Pixel-7-UK-03" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Export" }));
    const dialog = await screen.findByRole("dialog", { name: "Export Pixel-7-UK-03" });
    fireEvent.change(within(dialog).getByLabelText(/^Passphrase/), { target: { value: "correct horse battery" } });
    fireEvent.change(within(dialog).getByLabelText(/^Repeat the passphrase/), { target: { value: "correct horse battery" } });
    const listsBefore = vi.mocked(client.listProfiles).mock.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Export" }));

    expect(await within(dialog).findByRole("progressbar", { name: "Exporting" })).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(client.listProfiles).mock.calls.length).toBeGreaterThan(listsBefore), {
      timeout: 500,
    });
  });

  it("opens the backups dialog of a profile from the tile menu", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Backups" }));

    const dialog = await screen.findByRole("dialog", { name: "Backups of Shopper-US-01" });
    expect(await within(dialog).findByRole("list", { name: "Backups" })).toBeInTheDocument();
  });

  it("puts the Sync place between Proxy and Settings and opens the Sync screen", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    const nav = screen.getByRole("navigation", { name: "Main" });
    const filters = within(nav).getByRole("group", { name: "Profile filters" });
    const places = within(nav)
      .getAllByRole("button")
      .filter((button) => !filters.contains(button));
    expect(places.map((place) => place.textContent)).toEqual(["Profiles", "Devices", "Proxy", "Extensions", "Solvers", "Sync", "Settings"]);

    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    expect(await screen.findByRole("button", { name: "Start sync" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sync windows", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sync" })).toHaveAttribute("aria-current", "page");
  });

  it("opens the CSV dialog from the Import menu, and the backup import from its second entry", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Profiles from CSV" }));
    expect(await screen.findByRole("dialog", { name: "Profiles from CSV" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy header" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Profile backup" }));
    expect(await screen.findByRole("dialog", { name: "Import profile" })).toBeInTheDocument();
  });

  it("closes Create several and shows the batch toast when the batch starts (home-layout N5)", async () => {
    const started = sampleBatch({ id: "b-started", action: "createMany", state: "running" });
    const client = makeFakeClient({
      startBatch: vi.fn(async () => started),
      getBatch: vi.fn(async () => started),
    });
    render(<App client={client} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "More ways to create" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create several" }));
    const dialog = await screen.findByRole("dialog", { name: "Create several" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Create 10 profiles" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Create several" })).not.toBeInTheDocument());
    expect(await findToast("Creating 2 profiles")).toBeInTheDocument();
    await waitFor(() => expect(client.getBatch).toHaveBeenCalledWith("b-started"));
    expect(document.querySelector(".batch-panel")).toBeNull();
  });

  it("does not show the toast of an App batch again when the home mounts again (N5)", async () => {
    const started = sampleBatch({ id: "b-started", action: "createMany", state: "running" });
    const failed = sampleBatch({
      id: "b-started",
      action: "createMany",
      state: "finished",
      items: started.items.map((entry) => ({ ...entry, state: "failed", message: "disk full" })),
    });
    const client = makeFakeClient({
      startBatch: vi.fn(async () => started),
      getBatch: vi.fn(async () => failed),
    });
    render(<App client={client} />);
    await screen.findByText("Shopper-US-01");
    fireEvent.click(screen.getByRole("button", { name: "More ways to create" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create several" }));
    const dialog = await screen.findByRole("dialog", { name: "Create several" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Create 10 profiles" }));

    const toast = await findToast("Created 0 of 2 profiles");
    await waitFor(() => expect(toast).toHaveAttribute("data-tone", "danger"));
    fireEvent.click(within(toast).getByRole("button", { name: "Close message" }));
    await waitFor(() => expect(screen.queryByText("Created 0 of 2 profiles")).not.toBeInTheDocument());

    window.dispatchEvent(new CustomEvent("antidetect-shell-open-profile", { detail: { id: "p-shop" } }));
    await screen.findByRole("heading", { name: "Shopper-US-01" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("heading", { name: "All profiles", level: 1 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Created 0 of 2 profiles")).not.toBeInTheDocument();
  });

  it("opens the editor of the profile that the shell tray names (app spec 2.4, R22)", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("heading", { name: "Settings" });

    window.dispatchEvent(new CustomEvent("antidetect-shell-open-profile", { detail: { id: "p-shop" } }));
    expect(await screen.findByRole("heading", { name: "Shopper-US-01" })).toBeInTheDocument();
  });

  it("N6: says Created after a new profile and keeps the toast on another screen (N1)", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");
    fireEvent.click(screen.getByRole("button", { name: "New profile" }));
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "Acme-US-11" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await findToast("Created Shopper-US-01")).toHaveAttribute("data-tone", "ok");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("heading", { name: "Settings" });
    expect(await findToast("Created Shopper-US-01")).toBeInTheDocument();
  });

  it("N6: says Saved after an edit of a profile", async () => {
    const client = makeFakeClient();
    render(<App client={client} />);
    await screen.findByText("Shopper-US-01");
    window.dispatchEvent(new CustomEvent("antidetect-shell-open-profile", { detail: { id: "p-shop" } }));
    await screen.findByRole("heading", { name: "Shopper-US-01" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(client.updateProfile).toHaveBeenCalled());
    expect(await findToast("Saved Shopper-US-01")).toHaveAttribute("data-tone", "ok");
  });

  it("has no help control", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    expect(screen.queryByRole("button", { name: "Help" })).not.toBeInTheDocument();
  });

  it("shows the Activity place only in a team (team-sharing R304)", async () => {
    const { unmount } = render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");
    expect(screen.queryByRole("button", { name: "Activity" })).not.toBeInTheDocument();
    unmount();

    render(<App client={makeFakeClient({ getTeamStatus: vi.fn(async () => ownerStatus()) })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Activity" }));
    expect(await screen.findByRole("heading", { name: "Activity", level: 1 })).toBeInTheDocument();
  });
});
