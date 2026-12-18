import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import type { BatchDto, BatchItemDto } from "../src/api/types.ts";
import { CoreApiError } from "../src/api/client.ts";
import { BATCH_POLL_MS, useActiveBatch, useBatch } from "../src/screens/useBatch.ts";
import { makeFakeClient, sampleBatch } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function items(states: BatchItemDto["state"][]): BatchItemDto[] {
  return states.map((state, index) => ({
    seq: index + 1,
    profileId: `p-${index + 1}`,
    row: null,
    label: `Profile ${index + 1}`,
    state,
    code: null,
    message: null,
    resultProfileId: null,
    proxy: null,
  }));
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function BatchState({ batchId }: { batchId: string }) {
  const { batch, error } = useBatch(batchId);
  return <p data-testid="state">{error ?? batch?.state ?? "none"}</p>;
}

// The home wiring of U1b in small: the hook picks the id that the batch toast shows.
function Home({ token, openId }: { token: number; openId: string | null }) {
  const shown = useActiveBatch(token, openId);
  return <p>{shown ? `Batch ${shown}` : "No batch"}</p>;
}

describe("useBatch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls every second while the batch runs and stops once it finishes", async () => {
    const replies: BatchDto[] = [
      sampleBatch({ items: items(["running", "queued"]) }),
      sampleBatch({ state: "cancelling", items: items(["running", "cancelled"]) }),
      sampleBatch({ state: "cancelled", items: items(["done", "cancelled"]) }),
    ];
    const getBatch = vi.fn(async () => replies[Math.min(getBatch.mock.calls.length - 1, replies.length - 1)]!);
    renderWithClient(<BatchState batchId="b-1" />, makeFakeClient({ getBatch }));

    await flush();
    expect(screen.getByTestId("state")).toHaveTextContent("running");
    await flush(BATCH_POLL_MS);
    expect(screen.getByTestId("state")).toHaveTextContent("cancelling");
    await flush(BATCH_POLL_MS);
    expect(screen.getByTestId("state")).toHaveTextContent("cancelled");
    expect(getBatch).toHaveBeenCalledTimes(3);

    await flush(BATCH_POLL_MS * 5);
    expect(getBatch).toHaveBeenCalledTimes(3);
  });

  it("stops polling when the batch is gone", async () => {
    const getBatch = vi.fn(async (): Promise<BatchDto> => {
      throw new CoreApiError(404, "no such batch", "no_such_batch");
    });
    renderWithClient(<BatchState batchId="b-x" />, makeFakeClient({ getBatch }));

    await flush(BATCH_POLL_MS * 3);
    expect(screen.getByTestId("state")).toHaveTextContent("no such batch");
    expect(getBatch).toHaveBeenCalledTimes(1);
  });
});

describe("Batch reattach (D14, home-layout N5)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("adopts the active batch again after a remount", async () => {
    const active = sampleBatch({ id: "b-live", items: items(["done", "done", "running", "queued", "queued"]) });
    const client = makeFakeClient({
      listBatches: vi.fn(async () => [{ ...active, items: [] }]),
      getBatch: vi.fn(async () => active),
    });

    const first = renderWithClient(<Home token={0} openId={null} />, client);
    await flush();
    expect(screen.getByText("Batch b-live")).toBeInTheDocument();
    first.unmount();

    renderWithClient(<Home token={0} openId={null} />, client);
    expect(screen.getByText("No batch")).toBeInTheDocument();
    await flush();
    expect(client.listBatches).toHaveBeenLastCalledWith("active");
    expect(screen.getByText("Batch b-live")).toBeInTheDocument();
  });

  it("keeps a closed batch closed until the next listing", async () => {
    const active = sampleBatch({ id: "b-live" });
    const client = makeFakeClient({ listBatches: vi.fn(async () => [active]), getBatch: vi.fn(async () => active) });

    const view = renderWithClient(<Home token={0} openId="b-live" />, client);
    await flush();
    expect(screen.getByText("Batch b-live")).toBeInTheDocument();

    view.rerender(<Home token={0} openId={null} />);
    await flush();
    expect(screen.getByText("No batch")).toBeInTheDocument();

    view.rerender(<Home token={1} openId={null} />);
    await flush();
    expect(screen.getByText("Batch b-live")).toBeInTheDocument();
  });
});
