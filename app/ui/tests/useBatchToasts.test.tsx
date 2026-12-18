// The batch toasts of the home (home-layout spec 2.7): N4 for batches, N5 one toast per batch id
// and the adoption after a reload, G4 Undo, and the "Move feedback" and "Batch toast" checks of 3.3.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import type { BatchDto, BatchItemDto, BatchItemState, StartBatchRequest } from "../src/api/types.ts";
import type { MoveUndo } from "../src/screens/GroupMoveList.tsx";
import { UNDO_MS, useBatchToasts, type BatchToasts } from "../src/screens/useBatchToasts.ts";
import { TOAST_MS } from "../src/ui/Toasts.tsx";
import { makeFakeClient, sampleBatch } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { toastTexts } from "./toastQueries.ts";

const GROUPS: Record<string, string> = { "g-shop": "Shop", "g-team-b": "Team B" };

function item(seq: number, state: BatchItemState, extra: Partial<BatchItemDto> = {}): BatchItemDto {
  return {
    seq,
    profileId: `p-${seq}`,
    row: null,
    label: `Shopper-US-${String(seq).padStart(2, "0")}`,
    state,
    code: null,
    message: null,
    resultProfileId: null,
    proxy: null,
    ...extra,
  };
}

// The same batch with new item states; sampleBatch counts the items again.
function next(batch: BatchDto, states: BatchItemState[], state: BatchDto["state"] = batch.state): BatchDto {
  const { counts: _counts, ...rest } = batch;
  return sampleBatch({ ...rest, state, items: batch.items.map((entry, at) => ({ ...entry, state: states[at]! })) });
}

function ended(batch: BatchDto, states: BatchItemState[]): BatchDto {
  return next(batch, states, "finished");
}

let hook: BatchToasts;

function Harness({ onChanged, openBatchId = null }: { onChanged(batch: BatchDto): void; openBatchId?: string | null }) {
  hook = useBatchToasts({ reloadToken: 0, openBatchId, onChanged, groupName: (id) => GROUPS[id] });
  return <span data-testid="running">{hook.running}</span>;
}

// A core whose batches answer from a table that the test changes.
function renderHome(batches: Record<string, BatchDto>, overrides: Parameters<typeof makeFakeClient>[0] = {}, openBatchId?: string) {
  const onChanged = vi.fn();
  let started = 0;
  const client = makeFakeClient({
    getBatch: vi.fn(async (id: string) => batches[id] ?? sampleBatch({ id })),
    startBatch: vi.fn(async (request: StartBatchRequest) => {
      const batch = sampleBatch({
        id: `b-start-${++started}`,
        action: request.action,
        params: request.params ?? {},
        items: (request.profileIds ?? []).map((id, at) => item(at + 1, "queued", { profileId: id })),
      });
      batches[batch.id] = batch;
      return batch;
    }),
    ...overrides,
  });
  renderWithClient(<Harness onChanged={onChanged} openBatchId={openBatchId ?? null} />, client);
  return { client, onChanged };
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function track(batch: BatchDto, undo?: MoveUndo) {
  act(() => hook.track(batch, undo));
}

function toastFrames(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".toast")];
}

function frameOf(text: string): HTMLElement {
  const frame = screen.getByText(text).closest<HTMLElement>(".toast");
  if (!frame) throw new Error(`${text} is not in a toast`);
  return frame;
}

const moveTwo = sampleBatch({ id: "b-move", action: "move", params: { groupId: "g-shop" }, items: [item(1, "running"), item(2, "queued")] });

describe("useBatchToasts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("Move feedback: one toast turns from Moving to Moved, with Undo (N5, G4)", async () => {
    const batches = { "b-move": moveTwo };
    renderHome(batches);
    track(moveTwo, [{ groupId: "g-team-b", profileIds: ["p-1", "p-2"] }]);
    await flush();

    expect(frameOf("Moving 2 profiles")).toHaveAttribute("data-tone", "info");
    batches["b-move"] = ended(moveTwo, ["done", "done"]);
    await flush(1000);

    expect(toastFrames()).toHaveLength(1);
    expect(frameOf("Moved 2 profiles to Shop")).toHaveAttribute("data-tone", "ok");
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("Undo after a move of two profiles from two groups starts two batches with the two earlier ids (G4)", async () => {
    const done = ended(moveTwo, ["done", "done"]);
    const { client } = renderHome({ "b-move": done });
    track(moveTwo, [
      { groupId: "g-team-b", profileIds: ["p-1"] },
      { groupId: null, profileIds: ["p-2"] },
    ]);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await flush();

    expect(client.startBatch).toHaveBeenCalledTimes(2);
    expect(client.startBatch).toHaveBeenCalledWith({ action: "move", profileIds: ["p-1"], params: { groupId: "g-team-b" } });
    expect(client.startBatch).toHaveBeenCalledWith({ action: "move", profileIds: ["p-2"], params: { groupId: null } });
    expect(screen.queryByText("Moved 2 profiles to Shop")).not.toBeInTheDocument();
    expect(toastTexts().filter((text) => text.includes("Moving 1 profile"))).toHaveLength(2);
  });

  it("keeps Undo for 10 s, then closes the clean move toast 4 s later (G4, N4)", async () => {
    renderHome({ "b-move": ended(moveTwo, ["done", "done"]) });
    track(moveTwo, [{ groupId: "g-team-b", profileIds: ["p-1", "p-2"] }]);
    await flush();

    await flush(UNDO_MS - 100);
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    await flush(100);
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    expect(screen.getByText("Moved 2 profiles to Shop")).toBeInTheDocument();
    await flush(TOAST_MS);
    expect(toastFrames()).toHaveLength(0);
  });

  it("drops the Undo of a move when a later move takes the same profiles (G4)", async () => {
    const first = ended(moveTwo, ["done", "done"]);
    const second = sampleBatch({ id: "b-move-2", action: "move", params: { groupId: "g-team-b" }, items: [item(1, "running")] });
    renderHome({ "b-move": first, "b-move-2": second });
    track(moveTwo, [{ groupId: null, profileIds: ["p-1", "p-2"] }]);
    await flush();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();

    track(second, [{ groupId: "g-shop", profileIds: ["p-1"] }]);
    await flush();

    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("names the earlier group of a profile moved out of it", async () => {
    const out = sampleBatch({ id: "b-out", action: "move", state: "finished", params: { groupId: null }, items: [item(1, "done", { label: "shopper-pl-02" })] });
    renderHome({ "b-out": out });
    track(out, [{ groupId: "g-team-b", profileIds: ["p-1"] }]);
    await flush();

    expect(screen.getByText("Moved shopper-pl-02 out of Team B")).toBeInTheDocument();
  });

  it("reports a tag batch with the tag name", async () => {
    const tags = sampleBatch({
      id: "b-tags",
      action: "tags",
      state: "finished",
      params: { add: ["vip"], remove: [] },
      items: [item(1, "done"), item(2, "done"), item(3, "done")],
    });
    renderHome({ "b-tags": tags });
    track(tags);
    await flush();

    expect(screen.getByText("Added vip to 3 profiles")).toBeInTheDocument();
  });

  it("Batch toast: a launch of three runs as info, stays while live, and ends danger with Retry failed and Stop launched (N4, N7)", async () => {
    const live = sampleBatch({ id: "b-launch", items: [item(1, "done"), item(2, "running"), item(3, "queued")] });
    const batches = { "b-launch": live };
    const { onChanged } = renderHome(batches);
    track(live);
    await flush();

    expect(frameOf("Launching 3 profiles")).toHaveAttribute("data-tone", "info");
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    await flush(TOAST_MS * 3);
    expect(toastFrames()).toHaveLength(1);

    batches["b-launch"] = ended(live, ["done", "failed", "done"]);
    await flush(1000);
    expect(frameOf("Launched 2 of 3 profiles")).toHaveAttribute("data-tone", "danger");
    expect(screen.getByRole("button", { name: "Retry failed" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop launched" })).toBeInTheDocument();
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ state: "finished" }));
    await flush(TOAST_MS * 3);
    expect(toastFrames()).toHaveLength(1);
  });

  it("ends a clean create batch as an ok toast that closes after 4 s (N4)", async () => {
    const create = sampleBatch({ id: "b-create", action: "createMany", params: {}, items: [item(1, "running"), item(2, "queued")] });
    const batches = { "b-create": create };
    renderHome(batches);
    track(create);
    await flush();
    expect(screen.getByText("Creating 2 profiles")).toBeInTheDocument();

    batches["b-create"] = ended(create, ["done", "done"]);
    await flush(1000);
    expect(frameOf("Created 2 profiles")).toHaveAttribute("data-tone", "ok");
    await flush(TOAST_MS);
    expect(toastFrames()).toHaveLength(0);
  });

  it("fires onChanged each time an item ends", async () => {
    const live = sampleBatch({ id: "b-launch", items: [item(1, "running"), item(2, "queued")] });
    const batches: Record<string, BatchDto> = { "b-launch": live };
    const { onChanged } = renderHome(batches);
    track(live);
    await flush();
    expect(onChanged).toHaveBeenCalledTimes(1);

    batches["b-launch"] = next(live, ["done", "running"]);
    await flush(1000);
    expect(onChanged).toHaveBeenCalledTimes(2);
    await flush(1000);
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("tracks the batch that Retry failed starts in its own toast and closes the old one", async () => {
    const failed = ended(sampleBatch({ id: "b-launch", items: [item(1, "running"), item(2, "running")] }), ["done", "failed"]);
    const { client } = renderHome({ "b-launch": failed });
    track(failed);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await flush();

    expect(client.startBatch).toHaveBeenCalledWith({ action: "launch", profileIds: ["p-2"], params: { display: "hidden" } });
    expect(toastFrames()).toHaveLength(1);
    expect(screen.getByText("Launching 1 profile")).toBeInTheDocument();
  });

  it("adopts the newest active batch after a reload of the window (N5)", async () => {
    const live = sampleBatch({ id: "b-active", items: [item(1, "running"), item(2, "queued")] });
    renderHome({ "b-active": live }, { listBatches: vi.fn(async () => [live]) });
    await flush();
    await flush();

    expect(frameOf("Launching 2 profiles")).toHaveAttribute("data-tone", "info");
    expect(screen.getByTestId("running")).toHaveTextContent("0");
  });

  it("shows the toast of a batch that App starts", async () => {
    const csv = sampleBatch({ id: "b-csv", action: "createFromCsv", params: {}, items: [item(1, "running", { row: 2 })] });
    renderHome({ "b-csv": csv }, {}, "b-csv");
    await flush();

    expect(screen.getByText("Creating 1 profile")).toBeInTheDocument();
  });

  it("counts a live batch whose toast the user closed, and reopens it", async () => {
    const live = sampleBatch({ id: "b-launch", items: [item(1, "running"), item(2, "queued")] });
    renderHome({ "b-launch": live }, { listBatches: vi.fn(async () => [live]) });
    await flush();
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Close message" }));
    await flush();
    expect(toastFrames()).toHaveLength(0);
    expect(screen.getByTestId("running")).toHaveTextContent("1");

    act(() => hook.reopen());
    await flush();
    expect(screen.getByText("Launching 2 profiles")).toBeInTheDocument();
    expect(screen.getByTestId("running")).toHaveTextContent("0");
  });
});
