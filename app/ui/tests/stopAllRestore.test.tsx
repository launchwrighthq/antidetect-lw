// Stop all and Restore in the home head (stop-all-restore spec 2.5): the "Head states", "Toast
// Restore" and "Core-stop toast" checks of 3.3, D1, D9 and the UI side of D11.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { RestoreSet } from "@antidetect/contracts";
import type { BatchDto, BatchItemDto, BatchItemState, LaunchAck } from "../src/api/types.ts";
import { CoreApiError, type CoreClient } from "../src/api/client.ts";
import { RESTORE_HELP, STOP_ALL_HELP, restoreTooltip } from "../src/screens/RunningActions.tsx";
import { CORE_STOP_SHOWN_KEY } from "../src/screens/useRunningControls.ts";
import { fakeFacets, makeFakeClient, sampleBatch, sampleProfiles } from "./fakeClient.ts";
import { HomeHarness } from "./HomeHarness.tsx";
import { renderWithClient } from "./renderWithClient.tsx";
import { toastTexts } from "./toastQueries.ts";

const noop = () => undefined;

function renderHome(client: CoreClient) {
  return renderWithClient(
    <HomeHarness
      onNewProfile={noop}
      onImport={noop}
      onImportCsv={noop}
      onCreateSeveral={noop}
      onEditProfile={noop}
      onCheckProxy={noop}
      onSelfTest={noop}
      onTabProxies={noop}
      onExport={noop}
      onBackups={noop}
      onWarmUp={noop}
      onWarmUpSelection={noop}
      onOpenWarmup={noop}
    />,
    client,
  );
}

function restoreSetOf(count: number, cause: RestoreSet["cause"] = "stop_all", savedAt = "2026-12-15T09:00:00Z"): RestoreSet {
  return {
    savedAt,
    cause,
    profiles: Array.from({ length: count }, (_, at) => ({
      id: `p-r${at + 1}`,
      name: `Restore-${at + 1}`,
      display: at === 0 ? ("hidden" as const) : ("visible" as const),
    })),
  };
}

function item(seq: number, state: BatchItemState): BatchItemDto {
  return { seq, profileId: `p-${seq}`, row: null, label: `P-${seq}`, state, code: null, message: null, resultProfileId: null, proxy: null };
}

function batchOf(
  id: string,
  action: BatchDto["action"],
  states: BatchItemState[],
  state: BatchDto["state"] = "running",
  params: BatchDto["params"] = {},
): BatchDto {
  return sampleBatch({ id, action, state, params, items: states.map((entry, at) => item(at + 1, entry)) });
}

// A core where `running` profiles run in every view and the restore set and the batches answer
// from values that the test changes. `active` lists the batch ids that a reload adopts.
function coreWith(state: { running: number; set: RestoreSet | null; batches?: Record<string, BatchDto>; active?: string[] }) {
  return makeFakeClient({
    profileFacets: vi.fn(async () => ({ ...fakeFacets(sampleProfiles(), 1), running: state.running })),
    restoreSet: vi.fn(async () => state.set),
    getBatch: vi.fn(async (id: string) => state.batches?.[id] ?? sampleBatch({ id })),
    listBatches: vi.fn(async () => (state.active ?? []).flatMap((id) => (state.batches?.[id] ? [state.batches[id]] : []))),
  });
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// findToast waits on real timers, so these tests read the toast after a flush.
function toastWith(text: string): HTMLElement {
  const frame = screen.getByText(text, { selector: ".toast *" }).closest<HTMLElement>(".toast");
  if (!frame) throw new Error(`The text ${text} is not inside a toast.`);
  return frame;
}

function head(): HTMLElement {
  const element = document.querySelector<HTMLElement>(".list-head");
  if (!element) throw new Error("The home head is not shown.");
  return element;
}

function headButtons(): string[] {
  return within(head())
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent ?? "");
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Head states (stop-all-restore 2.5, D1 and D9)", () => {
  it.each([
    { running: 0, set: 0, expected: ["Import", "New profile", "More ways to create"] },
    { running: 3, set: 0, expected: ["Stop all 3", "Import", "New profile", "More ways to create"] },
    { running: 0, set: 5, expected: ["Restore 5", "Restore set actions", "Import", "New profile", "More ways to create"] },
    { running: 2, set: 5, expected: ["Stop all 2", "Restore 5", "Restore set actions", "Import", "New profile", "More ways to create"] },
  ])("shows $expected with $running running and a set of $set", async ({ running, set, expected }) => {
    renderHome(coreWith({ running, set: set > 0 ? restoreSetOf(set) : null }));
    await flush();

    expect(headButtons()).toEqual(expected);
  });

  it("opens the Restore tooltip with its help, then lists at most 10 names and N more (3.2)", async () => {
    renderHome(coreWith({ running: 0, set: restoreSetOf(12) }));
    await flush();

    const title = screen.getByRole("button", { name: "Restore 12" }).getAttribute("title");
    expect(title).toBe(
      `${RESTORE_HELP}\nRestore-1, Restore-2, Restore-3, Restore-4, Restore-5, Restore-6, Restore-7, Restore-8, Restore-9, Restore-10 and 2 more`,
    );
    expect(RESTORE_HELP).toMatch(/^Restore shows after Stop all or after the app stopped with profiles running\./);
    expect(restoreTooltip(restoreSetOf(2))).toBe(`${RESTORE_HELP}\nRestore-1, Restore-2`);
  });

  it("says what Stop all does in its tooltip (3.2)", async () => {
    renderHome(coreWith({ running: 2, set: null }));
    await flush();

    expect(screen.getByRole("button", { name: "Stop all 2" })).toHaveAttribute("title", STOP_ALL_HELP);
    expect(STOP_ALL_HELP).toMatch(/stops every running profile, in every group and filter/);
  });

  it("disables Stop all with a spinner while its stop batch runs", async () => {
    const state = { running: 3, set: null, batches: { "b-stop-all": batchOf("b-stop-all", "stop", ["running", "queued", "queued"]) } };
    const client = coreWith(state);
    renderHome(client);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Stop all 3" }));
    await flush();

    expect(client.stopAll).toHaveBeenCalledWith();
    const stop = screen.getByRole("button", { name: "Stop all 3" });
    expect(stop).toBeDisabled();
    expect(stop.querySelector(".spinner")).not.toBeNull();

    state.batches["b-stop-all"] = batchOf("b-stop-all", "stop", ["done", "done", "done"], "finished");
    await flush(1000);
    expect(screen.getByRole("button", { name: "Stop all 3" })).toBeEnabled();
  });

  it("hides Stop all once no profile runs", async () => {
    const state = { running: 1, set: null };
    renderHome(coreWith(state));
    await flush();
    expect(screen.getByRole("button", { name: "Stop all 1" })).toBeInTheDocument();

    state.running = 0;
    await flush(2500);
    expect(screen.queryByRole("button", { name: /^Stop all/ })).not.toBeInTheDocument();
  });

  it("acts on every profile from a group view (D11)", async () => {
    const client = coreWith({ running: 3, set: null });
    renderHome(client);
    await flush();

    fireEvent.click(within(screen.getByRole("group", { name: "Profile filters" })).getByRole("button", { name: /^Social/ }));
    await flush();
    expect(head()).toHaveTextContent("Social");

    fireEvent.click(screen.getByRole("button", { name: "Stop all 3" }));
    await flush();
    expect(client.stopAll).toHaveBeenCalledWith();
  });

  it("counts a launch of this window that the group view hides, and stops every profile (D11)", async () => {
    let release: () => void = noop;
    const client = coreWith({ running: 0, set: null });
    vi.mocked(client.launchProfile).mockImplementation(
      () =>
        new Promise<LaunchAck>((resolve) => {
          release = () => resolve({ sessionId: "s", display: "visible", warnings: [], cdp: null });
        }),
    );
    renderHome(client);
    await flush();
    expect(screen.queryByRole("button", { name: /^Stop all/ })).not.toBeInTheDocument();

    fireEvent.click(within(screen.getByLabelText("Pixel-7-UK-03")).getByRole("button", { name: "Launch" }));
    await flush();
    expect(screen.getByRole("button", { name: "Stop all 1" })).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole("group", { name: "Profile filters" })).getByRole("button", { name: /^Shopping/ }));
    await flush();
    expect(head()).toHaveTextContent("Shopping");
    expect(screen.queryByLabelText("Pixel-7-UK-03")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Stop all 1" }));
    await flush();
    expect(client.stopAll).toHaveBeenCalledWith();

    await act(async () => {
      release();
    });
  });

  it("discards the set from the menu of Restore with no confirm", async () => {
    const state: { running: number; set: RestoreSet | null } = { running: 0, set: restoreSetOf(5) };
    const client = coreWith(state);
    renderHome(client);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Restore set actions" }));
    state.set = null;
    fireEvent.click(screen.getByRole("menuitem", { name: "Discard" }));
    await flush();

    expect(client.discardRestoreSet).toHaveBeenCalledTimes(1);
    expect(toastWith("Discarded the restore set")).toHaveAttribute("data-tone", "ok");
    expect(screen.queryByRole("button", { name: "Restore 5" })).not.toBeInTheDocument();
  });

  it("moves Stop all and Restore into More when the head has no room (home-layout M2)", async () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 32));
    const client = coreWith({ running: 2, set: restoreSetOf(5) });
    renderHome(client);
    await flush();

    expect(screen.queryByRole("button", { name: "Stop all 2" })).not.toBeInTheDocument();
    expect(within(head()).getByRole("button", { name: "Import" })).toBeInTheDocument();
    fireEvent.click(within(head()).getByRole("button", { name: "More" }));
    const items = screen.getAllByRole("menuitem").map((entry) => entry.textContent);
    expect(items).toEqual(["Stop all 2", "Restore 5", "Discard the restore set"]);

    fireEvent.click(screen.getByRole("menuitem", { name: "Stop all 2" }));
    await flush();
    expect(client.stopAll).toHaveBeenCalledTimes(1);
  });
});

describe("Toast Restore (stop-all-restore D9)", () => {
  it("ends the Stop all toast with Restore, and a click starts a restore batch", async () => {
    const state: { running: number; set: RestoreSet | null; batches: Record<string, BatchDto> } = {
      running: 3,
      set: null,
      batches: {
        "b-stop-all": batchOf("b-stop-all", "stop", ["done", "done", "done"], "finished"),
        "b-restore": batchOf("b-restore", "restore", ["running", "queued", "queued"]),
      },
    };
    const client = coreWith(state);
    vi.mocked(client.stopAll).mockImplementation(async () => {
      state.set = restoreSetOf(3);
      return { batchId: "b-stop-all", saved: 3 };
    });
    renderHome(client);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Stop all 3" }));
    await flush();

    const toast = toastWith("Stopped 3 profiles");
    fireEvent.click(within(toast).getByRole("button", { name: "Restore" }));
    await flush();

    expect(client.launchRestoreSet).toHaveBeenCalledTimes(1);
    expect(toastWith("Restoring 3 profiles")).toBeInTheDocument();
    expect(toastTexts().some((text) => text.includes("Stopped 3 profiles"))).toBe(false);
  });

  it("offers no Restore when Stop all saved no profile", async () => {
    const client = coreWith({ running: 1, set: null, batches: { "b-stop-all": batchOf("b-stop-all", "stop", ["done"], "finished") } });
    vi.mocked(client.stopAll).mockResolvedValue({ batchId: "b-stop-all", saved: 0 });
    renderHome(client);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Stop all 1" }));
    await flush();

    const toast = toastWith("Stopped P-1");
    expect(within(toast).queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });
});

describe("Toast Restore after a reload of the window (stop-all-restore D9)", () => {
  function adoptedStop(params: BatchDto["params"]) {
    const state: { running: number; set: RestoreSet | null; batches: Record<string, BatchDto>; active: string[] } = {
      running: 2,
      set: restoreSetOf(2),
      batches: { "b-stop-all": batchOf("b-stop-all", "stop", ["running", "queued"], "running", params) },
      active: ["b-stop-all"],
    };
    return state;
  }

  it("ends an adopted Stop all batch with Restore while a restore set exists", async () => {
    const state = adoptedStop({ stopAll: true });
    const client = coreWith(state);
    renderHome(client);
    await flush();
    await flush();
    expect(toastWith("Stopping 2 profiles")).toBeInTheDocument();

    state.batches["b-stop-all"] = batchOf("b-stop-all", "stop", ["done", "done"], "finished", { stopAll: true });
    await flush(1000);

    const toast = toastWith("Stopped 2 profiles");
    fireEvent.click(within(toast).getByRole("button", { name: "Restore" }));
    await flush();
    expect(client.launchRestoreSet).toHaveBeenCalledTimes(1);
  });

  it("offers no Restore for an adopted stop batch without the stopAll flag", async () => {
    const state = adoptedStop({});
    renderHome(coreWith(state));
    await flush();
    await flush();

    state.batches["b-stop-all"] = batchOf("b-stop-all", "stop", ["done", "done"], "finished");
    await flush(1000);

    expect(within(toastWith("Stopped 2 profiles")).queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });

  it("offers no Restore for an adopted Stop all batch when no restore set exists", async () => {
    const state = { ...adoptedStop({ stopAll: true }), set: null };
    renderHome(coreWith(state));
    await flush();
    await flush();

    state.batches["b-stop-all"] = batchOf("b-stop-all", "stop", ["done", "done"], "finished", { stopAll: true });
    await flush(1000);

    expect(within(toastWith("Stopped 2 profiles")).queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });
});

describe("Restore set read errors (stop-all-restore 2.5)", () => {
  it("keeps the shown set with no new toast when the core does not answer", async () => {
    const client = coreWith({ running: 0, set: restoreSetOf(3) });
    renderHome(client);
    await flush();
    expect(screen.getByRole("button", { name: "Restore 3" })).toBeInTheDocument();

    vi.mocked(client.restoreSet).mockRejectedValue(new TypeError("Failed to fetch"));
    await flush(2500);

    expect(screen.getByRole("button", { name: "Restore 3" })).toBeInTheDocument();
    expect(document.querySelector('.toast[data-tone="danger"]')).toBeNull();
  });

  it("shows an error answer of the core once as a danger toast, until a read succeeds", async () => {
    const client = coreWith({ running: 0, set: null });
    vi.mocked(client.restoreSet).mockRejectedValue(new CoreApiError(500, "restore set table is missing"));
    renderHome(client);
    await flush();

    const toast = toastWith("restore set table is missing");
    expect(toast).toHaveAttribute("data-tone", "danger");
    fireEvent.click(within(toast).getByRole("button", { name: "Close message" }));
    await flush(2500);
    expect(toastTexts().some((text) => text.includes("restore set table is missing"))).toBe(false);

    vi.mocked(client.restoreSet).mockResolvedValueOnce(null);
    await flush(2500);
    await flush(2500);
    expect(toastWith("restore set table is missing")).toBeInTheDocument();
  });
});

describe("Core-stop toast (stop-all-restore D9)", () => {
  it("shows the toast and names the failure in the console when storage throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(noop);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage is off");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage is full");
    });
    renderHome(coreWith({ running: 0, set: restoreSetOf(2, "core_stop") }));
    await flush();

    expect(toastWith("2 profiles ran before the app stopped.")).toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith(`Could not read ${CORE_STOP_SHOWN_KEY} from localStorage: storage is off`);
    expect(warn).toHaveBeenCalledWith(`Could not write ${CORE_STOP_SHOWN_KEY} to localStorage: storage is full`);
  });

  it("shows once per savedAt, also after a reload, and restores from the toast", async () => {
    const set = restoreSetOf(5, "core_stop", "2026-12-15T08:00:00Z");
    const first = coreWith({ running: 0, set });
    const view = renderHome(first);
    await flush();

    const toast = toastWith("5 profiles ran before the app stopped.");
    expect(toast).toHaveAttribute("data-tone", "info");
    expect(window.localStorage.getItem(CORE_STOP_SHOWN_KEY)).toBe("2026-12-15T08:00:00Z");
    fireEvent.click(within(toast).getByRole("button", { name: "Restore" }));
    await flush();
    expect(first.launchRestoreSet).toHaveBeenCalledTimes(1);
    view.unmount();

    renderHome(coreWith({ running: 0, set }));
    await flush(2500);
    expect(toastTexts().some((text) => text.includes("ran before the app stopped"))).toBe(false);

    renderHome(coreWith({ running: 0, set: restoreSetOf(2, "core_stop", "2026-12-15T11:00:00Z") }));
    await flush();
    expect(toastWith("2 profiles ran before the app stopped.")).toBeInTheDocument();
  });

  it("shows no core-stop toast for a Stop all set", async () => {
    renderHome(coreWith({ running: 0, set: restoreSetOf(5) }));
    await flush();

    expect(toastTexts().some((text) => text.includes("ran before the app stopped"))).toBe(false);
  });
});
