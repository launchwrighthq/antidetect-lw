// The Stop all and restore set routes of the HTTP client (stop-all-restore spec 2.2).

import { describe, expect, it, vi } from "vitest";
import { VIA_HEADER_NAME } from "@antidetect/contracts";
import { CoreApiError, HttpCoreClient } from "../src/api/client.ts";

type FetchArgs = [input: string, init?: RequestInit];

function reply(body: unknown, status = 200): Response {
  return body === undefined ? new Response(null, { status }) : new Response(JSON.stringify(body), { status });
}

function clientWith(response: () => Response) {
  const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () => response());
  return { fetchImpl, client: new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch }) };
}

function sent(fetchImpl: ReturnType<typeof clientWith>["fetchImpl"]): { url: string; init: RequestInit } {
  const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
  return { url, init: init ?? {} };
}

describe("HttpCoreClient Stop all and restore set routes", () => {
  it("posts Stop all with no body and the UI origin header", async () => {
    const { fetchImpl, client } = clientWith(() => reply({ batchId: "b-1", saved: 3 }, 202));
    expect(await client.stopAll()).toEqual({ batchId: "b-1", saved: 3 });

    const { url, init } = sent(fetchImpl);
    expect(url).toBe("/api/running/stop");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    expect(init.headers).toMatchObject({ [VIA_HEADER_NAME]: "ui" });
  });

  it("gives the nothing_running code of a 409", async () => {
    const { client } = clientWith(() => reply({ code: "nothing_running", message: "no profile runs" }, 409));
    const error = await client.stopAll().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CoreApiError);
    expect((error as CoreApiError).code).toBe("nothing_running");
  });

  it("reads the restore set, and null when none exists", async () => {
    const set = { savedAt: "2026-12-15T10:00:00Z", cause: "stop_all", profiles: [{ id: "p-1", name: "A", display: "hidden" }] };
    const first = clientWith(() => reply(set));
    expect(await first.client.restoreSet()).toEqual(set);
    expect(sent(first.fetchImpl).url).toBe("/api/restore-set");

    const empty = clientWith(() => reply(null));
    expect(await empty.client.restoreSet()).toBeNull();
  });

  it("launches and deletes the restore set", async () => {
    const launch = clientWith(() => reply({ batchId: "b-r" }, 202));
    expect(await launch.client.launchRestoreSet()).toEqual({ batchId: "b-r" });
    expect(sent(launch.fetchImpl)).toMatchObject({ url: "/api/restore-set/launch", init: { method: "POST" } });

    const discard = clientWith(() => reply(undefined, 204));
    await expect(discard.client.discardRestoreSet()).resolves.toBeUndefined();
    expect(sent(discard.fetchImpl)).toMatchObject({ url: "/api/restore-set", init: { method: "DELETE" } });
  });
});
