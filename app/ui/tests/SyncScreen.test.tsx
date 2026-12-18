import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError, type CoreClient } from "../src/api/client.ts";
import type { ProfileSummary, SyncState } from "../src/api/types.ts";
import { SyncScreen } from "../src/screens/SyncScreen.tsx";
import { fakeSyncCore, idleSync, makeFakeClient, runningSync, sampleProfiles } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function profile(part: Partial<ProfileSummary> & { id: string; name: string }): ProfileSummary {
  return { ...sampleProfiles()[0]!, ...part };
}

// A visible desktop leader, a hidden desktop follower, a stopped desktop profile and a
// running phone profile.
function syncProfiles(): ProfileSummary[] {
  const desktop = sampleProfiles()[0]!.device;
  const phone = sampleProfiles()[1]!.device;
  return [
    profile({ id: "p-shop", name: "Shopper-US-01" }),
    profile({ id: "p-second", name: "Shopper-US-02", display: "hidden", device: desktop }),
    profile({ id: "p-seller", name: "Seller-DE-01", tileStatus: "idle", display: null }),
    profile({ id: "p-pixel", name: "Pixel-7-UK-03", device: phone }),
  ];
}

function clientWith(sync: SyncState, overrides: Partial<CoreClient> = {}): CoreClient {
  return makeFakeClient({
    ...fakeSyncCore(sync),
    listProfiles: vi.fn(async () => syncProfiles()),
    ...overrides,
  });
}

function row(name: string) {
  return screen.getByRole("listitem", { name });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SyncScreen setup", () => {
  const setupSync = idleSync({
    setup: { leaderId: "p-shop", followerIds: ["p-second", "p-seller"], jitter: { minMs: 400, maxMs: 2500 }, launchDisplay: "hidden" },
  });

  it("opens with the last setup and starts the sync with it", async () => {
    const client = clientWith(setupSync);
    renderWithClient(<SyncScreen />, client);

    expect(await screen.findByRole("heading", { name: "Sync windows", level: 1 })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Leader" })).toHaveTextContent("Shopper-US-01, Windows 11, Chrome 141");
    expect(await screen.findByRole("checkbox", { name: /Shopper-US-02/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Seller-DE-01/ })).toBeChecked();
    expect(screen.getByText("Launches hidden")).toBeInTheDocument();
    expect(screen.getByText("2 of 20 selected")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Launch stopped followers/ })).toHaveValue("hidden");

    fireEvent.click(screen.getByRole("button", { name: "Start sync" }));
    expect(client.startSync).toHaveBeenCalledExactlyOnceWith({
      leaderId: "p-shop",
      followerIds: ["p-second", "p-seller"],
      jitter: { minMs: 400, maxMs: 2500 },
      launchDisplay: "hidden",
    });
    expect(await screen.findByRole("heading", { name: "Sync", level: 1 })).toBeInTheDocument();
  });

  it("disables a phone profile beside a desktop leader with the reason", async () => {
    renderWithClient(<SyncScreen />, clientWith(setupSync));

    const phone = await screen.findByRole("checkbox", { name: /Pixel-7-UK-03/ });
    expect(phone).toBeDisabled();
    expect(screen.getByText("Phone profile: the leader is a desktop")).toBeInTheDocument();
  });

  it("lists only running visible profiles as leaders", async () => {
    renderWithClient(<SyncScreen />, clientWith(setupSync));
    fireEvent.click(await screen.findByRole("button", { name: "Leader" }));
    await screen.findByRole("checkbox", { name: /Shopper-US-02/ });

    const options = within(screen.getByRole("listbox", { name: "Running visible profiles" })).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Shopper-US-01, Windows 11, Chrome 141",
      "Pixel-7-UK-03, Android 15, Chrome 141",
    ]);
  });

  it("shows the Lockstep warning for a maximum delay of 150 ms", async () => {
    renderWithClient(<SyncScreen />, clientWith(setupSync));
    const max = await screen.findByLabelText("Maximum delay");
    expect(screen.queryByText("Lockstep")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Minimum delay"), { target: { value: "0" } });
    fireEvent.change(max, { target: { value: "150" } });
    expect(screen.getByText("Lockstep")).toHaveAttribute("data-tone", "warn");
    expect(screen.getByText("Followers act at nearly the same time. Sites can link the accounts.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start sync" })).toBeEnabled();
  });

  it("refuses a maximum under the minimum", async () => {
    renderWithClient(<SyncScreen />, clientWith(setupSync));
    fireEvent.change(await screen.findByLabelText("Maximum delay"), { target: { value: "300" } });

    expect(screen.getByText("The maximum is the minimum to 30,000 ms.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start sync" })).toBeDisabled();
  });

  it("shows a refused start as a danger banner with the core message", async () => {
    const message = "Pixel-7-UK-03 is a phone profile and the leader is a desktop profile.";
    const client = clientWith(setupSync, {
      startSync: vi.fn(async () => {
        throw new CoreApiError(422, message, "form_factor_mismatch");
      }),
    });
    renderWithClient(<SyncScreen />, client);
    await screen.findByRole("checkbox", { name: /Shopper-US-02/ });

    fireEvent.click(screen.getByRole("button", { name: "Start sync" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("heading", { name: "Sync windows" })).toBeInTheDocument();
  });

  it("names the help entry for the sync", async () => {
    renderWithClient(<SyncScreen />, clientWith(setupSync));
    expect(await screen.findByRole("heading", { name: "Sync", level: 3 })).toBeInTheDocument();
    expect(screen.getByText(/Password typing is not mirrored. Type each/)).toBeInTheDocument();
    expect(screen.getByText(/a site still sees each account walk the same pages/)).toBeInTheDocument();
  });
});

describe("SyncScreen running", () => {
  it("shows each follower with its status chip, reason and buttons", async () => {
    const client = clientWith(runningSync());
    renderWithClient(<SyncScreen />, client);

    expect(await screen.findByText("running")).toHaveAttribute("data-tone", "ok");
    expect(screen.getByText("Leader: Shopper-US-01, delay 400 to 2,500 ms per action")).toBeInTheDocument();
    expect(screen.getByText("4 followers, 2 need you")).toBeInTheDocument();

    const inSync = row("Shopper-US-02");
    expect(within(inSync).getByText("In sync")).toHaveAttribute("data-tone", "ok");
    expect(within(inSync).getByText("Hidden")).toHaveAttribute("data-tone", "neutral");
    expect(within(inSync).getByText('Clicked button "Add to cart"')).toBeInTheDocument();
    expect(within(inSync).getByRole("button", { name: "Show" })).toBeInTheDocument();

    const lagging = row("Shopper-US-04");
    expect(within(lagging).getByText("Lagging")).toHaveAttribute("data-tone", "warn");
    expect(within(lagging).getByText("6.2 s behind, 3 actions waiting")).toBeInTheDocument();
    fireEvent.click(within(lagging).getByRole("button", { name: "Focus" }));
    expect(client.focusProfile).toHaveBeenCalledWith("p-fourth");

    const diverged = row("Seller-DE-01");
    expect(within(diverged).getByText("Diverged")).toHaveAttribute("data-tone", "danger");
    expect(within(diverged).getByText("Captcha on this page")).toBeInTheDocument();
    expect(within(diverged).getByText("Solve it, then Resume.")).toBeInTheDocument();
    fireEvent.click(within(diverged).getByRole("button", { name: "Resume" }));
    expect(client.resumeSyncFollower).toHaveBeenCalledWith("p-seller");
    await waitFor(() => expect(within(row("Seller-DE-01")).getByRole("button", { name: "Resync" })).toBeEnabled());

    const failed = row("Shopper-US-05");
    expect(within(failed).getByText("Retry launches it again.")).toBeInTheDocument();
    expect(within(failed).getByText("Error")).toHaveAttribute("data-tone", "danger");
    expect(within(failed).getByText("The profile stopped")).toBeInTheDocument();
    expect(within(failed).getByText("No picture")).toBeInTheDocument();
    expect(within(failed).queryByRole("button", { name: "Focus" })).not.toBeInTheDocument();
    expect(within(failed).getByRole("button", { name: "Drop" })).toBeInTheDocument();
    fireEvent.click(within(failed).getByRole("button", { name: "Retry" }));
    expect(client.resyncSyncFollower).toHaveBeenCalledWith("p-fifth");
  });

  it("shows the password notice and the Lockstep warning of the running setup", async () => {
    const sync = runningSync({ passwordNoticeAt: "2026-11-23T10:00:00Z" });
    sync.setup.jitter = { minMs: 0, maxMs: 150 };
    renderWithClient(<SyncScreen />, clientWith(sync));

    expect(await screen.findByText(/Password typing is not mirrored. Type each follower/, { selector: ".banner-body" })).toBeInTheDocument();
    expect(screen.getByText("Lockstep")).toHaveAttribute("data-tone", "warn");
  });

  it("arranges the windows and says when the desktop only resizes", async () => {
    const client = clientWith(runningSync(), {
      arrangeSync: vi.fn(async () => ({ positioned: 0, sized: 3, notice: "placement_unsupported" as const })),
    });
    renderWithClient(<SyncScreen />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Arrange" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Leader left/ }));
    expect(client.arrangeSync).toHaveBeenCalledWith("leader-left");
    expect(await screen.findByText("This desktop does not let apps place windows. Windows were resized.")).toBeInTheDocument();
  });

  it("says when a window stays larger than its place", async () => {
    const client = clientWith(runningSync(), {
      arrangeSync: vi.fn(async () => ({ positioned: 3, sized: 1, notice: null })),
    });
    renderWithClient(<SyncScreen />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Arrange" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Leader left/ }));
    expect(await screen.findByText(/Some windows cannot shrink to their place and overlap/)).toBeInTheDocument();
  });

  it("shows a refused control as a danger banner", async () => {
    const client = clientWith(runningSync(), {
      pauseSync: vi.fn(async () => {
        throw new CoreApiError(409, "No sync runs.", "no_sync");
      }),
    });
    renderWithClient(<SyncScreen />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No sync runs.");
  });

  it("adds a follower from the profiles outside the sync", async () => {
    const client = clientWith(runningSync({ followers: runningSync().followers.slice(0, 1) }));
    renderWithClient(<SyncScreen />, client);
    await screen.findByText("Shopper-US-02");

    fireEvent.click(await screen.findByRole("button", { name: "Add follower" }));
    const list = screen.getByRole("listbox", { name: "Profiles to add" });
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Seller-DE-01, Windows 11, Chrome 141",
    ]);
    fireEvent.click(within(list).getByRole("option"));
    expect(client.addSyncFollower).toHaveBeenCalledWith("p-seller");
  });
});

describe("SyncScreen paused and ended", () => {
  it("shows the paused banner and resumes", async () => {
    const client = clientWith(runningSync({ state: "paused" }));
    renderWithClient(<SyncScreen />, client);

    expect(await screen.findByText("Sync paused. What you do in the leader is not mirrored.")).toBeInTheDocument();
    expect(screen.getByText("paused")).toHaveAttribute("data-tone", "warn");
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "Sync controls" })).getByRole("button", { name: "Resume" }));
    expect(client.resumeSync).toHaveBeenCalledOnce();
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
  });

  it("shows the ended banner after the leader stopped, then the setup", async () => {
    const sync = idleSync({
      ended: { reason: "leader_stopped", at: "2026-11-23T10:00:00Z" },
      setup: { leaderId: "p-shop", followerIds: ["p-second"], jitter: { minMs: 400, maxMs: 2500 }, launchDisplay: "hidden" },
    });
    renderWithClient(<SyncScreen />, clientWith(sync));

    expect(await screen.findByRole("alert")).toHaveTextContent("The sync ended: the leader stopped. Followers keep running.");
    fireEvent.click(screen.getByRole("button", { name: "New sync" }));
    expect(await screen.findByRole("heading", { name: "Sync windows" })).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: /Shopper-US-02/ })).toBeChecked();
  });

  it("stops the sync and returns to the setup", async () => {
    const client = clientWith(runningSync());
    renderWithClient(<SyncScreen />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(client.stopSync).toHaveBeenCalledOnce();
    expect(await screen.findByText("The sync stopped. Every profile keeps running.")).toBeInTheDocument();
  });
});

describe("SyncScreen timers", () => {
  it("polls GET /api/sync once per second", async () => {
    vi.useFakeTimers();
    const client = clientWith(runningSync());
    renderWithClient(<SyncScreen />, client);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(client.getSync).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(client.getSync).toHaveBeenCalledTimes(4);
  });

  it("loads a new follower picture every 2 s", async () => {
    vi.useFakeTimers();
    const client = clientWith(runningSync());
    renderWithClient(<SyncScreen />, client);
    await act(() => vi.advanceTimersByTimeAsync(0));

    const picture = screen.getByRole("img", { name: "Picture of Shopper-US-02" });
    const first = picture.getAttribute("src");
    expect(first).toMatch(/^\/api\/sync\/followers\/p-second\/picture\?t=\d+$/);

    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("img", { name: "Picture of Shopper-US-02" }).getAttribute("src")).toBe(first);

    await act(() => vi.advanceTimersByTimeAsync(1000));
    const second = screen.getByRole("img", { name: "Picture of Shopper-US-02" }).getAttribute("src");
    expect(second).not.toBe(first);
    expect(Number(second!.split("t=")[1]) - Number(first!.split("t=")[1])).toBe(2000);
  });
});
