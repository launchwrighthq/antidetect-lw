// The body of a batch toast (home-layout spec 2.7, N7, and the "Batch toast" check of 3.3).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { BatchDto, BatchItemDto, BatchItemState } from "../src/api/types.ts";
import { BatchToast } from "../src/screens/BatchToast.tsx";
import { resultText } from "../src/screens/batchToastText.ts";
import { makeFakeClient, sampleBatch } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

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

const failedItem = item(2, "failed", { code: "already_running", message: "profile is already running" });

const liveLaunch = sampleBatch({ id: "b-run", items: [item(1, "done"), item(2, "running"), item(3, "queued")] });

const endedLaunch = sampleBatch({
  id: "b-end",
  state: "finished",
  finishedAt: "2026-12-14T10:05:00Z",
  items: [item(1, "done"), failedItem, item(3, "done")],
});

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderToast(batch: BatchDto, overrides: Parameters<typeof makeFakeClient>[0] = {}) {
  const props = { onBatch: vi.fn(), onStarted: vi.fn() };
  const client = makeFakeClient({ getBatch: vi.fn(async () => batch), ...overrides });
  renderWithClient(
    <BatchToast batchId={batch.id} initial={null} resultText={(shown) => resultText(shown, { groupName: () => undefined })} {...props} />,
    client,
  );
  return { client, props };
}

function itemLines(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".batch-toast-item")];
}

describe("BatchToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a spinner, the title, 1 of 3, the bar and three item lines while a launch runs (N7)", async () => {
    const { props } = renderToast(liveLaunch);
    await flush();

    const head = document.querySelector(".batch-toast-head")!;
    expect(head.querySelector(".spinner")).not.toBeNull();
    expect(screen.getByText("Launching 3 profiles")).toBeInTheDocument();
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(itemLines().map((line) => line.dataset.state)).toEqual(["done", "running", "queued"]);
    expect(itemLines()[1]!.querySelector(".spinner")).not.toBeNull();
    expect(within(itemLines()[0]!).getByTitle("Shopper-US-01")).toBeInTheDocument();
    expect(props.onBatch).toHaveBeenCalledWith(expect.objectContaining({ id: "b-run" }));
  });

  it("cancels a running batch and shows the cancelling line (N7)", async () => {
    const cancelling = sampleBatch({ id: "b-run", state: "cancelling", items: [item(1, "done"), item(2, "running"), item(3, "cancelled")] });
    const { client } = renderToast(liveLaunch, { cancelBatch: vi.fn(async () => cancelling) });
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flush();

    expect(client.cancelBatch).toHaveBeenCalledWith("b-run");
    expect(screen.getByText("Cancelling, 1 launch finishes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("lists only the failed item with its error at the end and offers Retry failed and Stop launched (N7)", async () => {
    renderToast(endedLaunch);
    await flush();

    expect(screen.getByText("Launched 2 of 3 profiles")).toBeInTheDocument();
    expect(document.querySelector(".batch-toast-head .spinner")).toBeNull();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(itemLines()).toHaveLength(1);
    expect(itemLines()[0]).toHaveTextContent("Shopper-US-02");
    expect(screen.getByText("already_running: profile is already running")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry failed" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop launched" })).toBeInTheDocument();
  });

  it("retries the failed profiles with the same action and params", async () => {
    const { client, props } = renderToast(endedLaunch);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await flush();

    expect(client.startBatch).toHaveBeenCalledWith({ action: "launch", profileIds: ["p-2"], params: { display: "hidden" } });
    expect(props.onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: "b-new" }));
  });

  it("stops the launched profiles with a stop batch", async () => {
    const { client, props } = renderToast(endedLaunch);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Stop launched" }));
    await flush();

    expect(client.startBatch).toHaveBeenCalledWith({ action: "stop", profileIds: ["p-1", "p-3"] });
    expect(props.onStarted).toHaveBeenCalledTimes(1);
  });

  it("shows a failed retry start as an error line in the toast", async () => {
    renderToast(endedLaunch, { startBatch: vi.fn(async () => Promise.reject(new Error("core is busy"))) });
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await flush();

    expect(screen.getByText("core is busy")).toBeInTheDocument();
  });

  it("offers Retry failed for interrupted items and shows the interrupted line", async () => {
    const interrupted = sampleBatch({ id: "b-int", state: "interrupted", items: [item(1, "done"), item(2, "interrupted")] });
    renderToast(interrupted);
    await flush();

    expect(screen.getByText("The core stopped while this batch ran.")).toBeInTheDocument();
    expect(itemLines().map((line) => line.dataset.state)).toEqual(["interrupted"]);
    expect(screen.getByRole("button", { name: "Retry failed" })).toBeInTheDocument();
  });

  it("shows the host stop line of a low-memory launch", async () => {
    const lowMemory = sampleBatch({
      id: "b-mem",
      state: "finished",
      items: [item(1, "done"), item(2, "failed", { code: "low_memory", message: "1.2 GB free" })],
    });
    renderToast(lowMemory);
    await flush();

    expect(screen.getByText("Launch stopped: 1.2 GB free")).toBeInTheDocument();
  });

  it("gives a CSV import the no-retry note in place of Retry failed", async () => {
    const csv = sampleBatch({
      id: "b-csv",
      action: "createFromCsv",
      state: "finished",
      params: {},
      items: [item(1, "done", { row: 2 }), item(2, "failed", { row: 7, profileId: null, message: "The proxy refused the credentials." })],
    });
    renderToast(csv);
    await flush();

    expect(screen.getByText("Created 1 of 2 profiles")).toBeInTheDocument();
    expect(screen.getByText("Fix these rows in the file, then import them again.")).toBeInTheDocument();
    expect(itemLines()[0]).toHaveTextContent("Row 7");
    expect(screen.queryByRole("button", { name: "Retry failed" })).not.toBeInTheDocument();
  });
});

describe("BatchToast of a restore batch (stop-all-restore 2.4 and 2.5)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const restoreParams = { profiles: [{ id: "p-1", display: "visible" }, { id: "p-2", display: "hidden" }] };

  it("titles a running restore batch Restoring N profiles", async () => {
    renderToast(sampleBatch({ id: "b-r", action: "restore", params: restoreParams, items: [item(1, "running"), item(2, "queued")] }));
    await flush();

    expect(screen.getByText("Restoring 2 profiles")).toBeInTheDocument();
  });

  it("offers Retry failed with the batch params and Stop launched after the end", async () => {
    const ended = sampleBatch({
      id: "b-r",
      action: "restore",
      state: "finished",
      params: restoreParams,
      items: [item(1, "done"), item(2, "failed", { code: "folder_held", message: "pid 4242 holds the folder" })],
    });
    const { client } = renderToast(ended);
    await flush();

    expect(screen.getByText("Restored 1 of 2 profiles")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await flush();
    expect(client.startBatch).toHaveBeenCalledWith({ action: "restore", profileIds: ["p-2"], params: restoreParams });

    fireEvent.click(screen.getByRole("button", { name: "Stop launched" }));
    await flush();
    expect(client.startBatch).toHaveBeenCalledWith({ action: "stop", profileIds: ["p-1"] });
  });

  it("reads Restored N profiles for a clean restore and Stopped N profiles for a clean stop", () => {
    const names = { groupName: () => undefined };
    const clean = (action: BatchDto["action"]) =>
      sampleBatch({ action, state: "finished", items: [item(1, "done"), item(2, "done"), item(3, "done")] });
    expect(resultText(clean("restore"), names)).toBe("Restored 3 profiles");
    expect(resultText(clean("stop"), names)).toBe("Stopped 3 profiles");
  });
});
