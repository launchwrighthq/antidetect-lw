import { describe, expect, it, vi } from "vitest";
import { CoreApiError, HttpCoreClient } from "../src/api/client.ts";

type FetchArgs = [input: string, init?: RequestInit];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fetchMock(response: () => Response) {
  return vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () => response());
}

function clientWith(fetchImpl: ReturnType<typeof fetchMock>, baseUrl?: string): HttpCoreClient {
  return new HttpCoreClient({ baseUrl, fetchImpl: fetchImpl as unknown as typeof fetch });
}

describe("HttpCoreClient", () => {
  it("reads the profile list from GET /api/profiles", async () => {
    const fetchImpl = fetchMock(() => jsonResponse([{ id: "p1" }]));
    const profiles = await clientWith(fetchImpl).listProfiles();

    expect(profiles).toEqual([{ id: "p1" }]);
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles");
    expect(init?.method).toBe("GET");
  });

  it("sends a create as a JSON POST body", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ id: "p9" }));
    await clientWith(fetchImpl).createProfile({ name: "New", deviceProfileId: "dev-win" });

    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ name: "New", deviceProfileId: "dev-win" });
  });

  it("sends a name-only create without a device id", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ id: "p10" }));
    await clientWith(fetchImpl).createProfile({ name: "New" });

    const [, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(JSON.parse(init?.body as string)).toEqual({ name: "New" });
  });

  it("checks the stored proxy of a profile with an empty POST", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ reachable: true }));
    await clientWith(fetchImpl).checkProfileProxy("p 1");

    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p%201/proxy/check");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  it("shows a profile with an empty POST to the show route", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ sessionId: "s2", display: "visible" }));
    const ack = await clientWith(fetchImpl).showProfile("p 1");

    expect(ack).toEqual({ sessionId: "s2", display: "visible" });
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p%201/show");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  it("hides a profile with an empty POST to the hide route", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ id: "p 1", display: "hidden" }));
    const ack = await clientWith(fetchImpl).hideProfile("p 1");

    expect(ack).toEqual({ id: "p 1", display: "hidden" });
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p%201/hide");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  it("builds the device query string from the filter", async () => {
    const fetchImpl = fetchMock(() => jsonResponse([]));
    await clientWith(fetchImpl).listDevices({
      os: "Windows 11",
      deviceClass: null,
      chromeVersion: "141",
      freshness: "fresh",
      search: "pixel",
    });

    const [url] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toContain("os=Windows+11");
    expect(url).toContain("chromeVersion=141");
    expect(url).toContain("freshness=fresh");
    expect(url).toContain("search=pixel");
  });

  it("honors a custom base URL", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ sessionId: "s1" }));
    await clientWith(fetchImpl, "http://127.0.0.1:4765/api/").launchProfile("p1");

    const [url] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("http://127.0.0.1:4765/api/profiles/p1/launch");
  });

  it("throws CoreApiError with the server message on a failure", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ message: "proxy unreachable" }, 502));

    await expect(clientWith(fetchImpl).listProfiles()).rejects.toMatchObject({
      name: "CoreApiError",
      status: 502,
      message: "proxy unreachable",
    });
  });

  it("falls back to the status text and empty fields for a non-JSON error", async () => {
    const fetchImpl = fetchMock(() => new Response("upstream down", { status: 503, statusText: "Service Unavailable" }));

    await expect(clientWith(fetchImpl).listProfiles()).rejects.toMatchObject({
      status: 503,
      message: "Service Unavailable",
      code: null,
      fields: {},
    });
  });

  it("posts an import as multipart with the passphrase before the file", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ restoredId: "p1" }, 201));
    const file = new File(["archive"], "shopper.adprofile");
    await clientWith(fetchImpl).importProfile(file, { passphrase: "correct horse battery" }, "replace");

    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/import");
    const form = init?.body as FormData;
    expect([...form.keys()]).toEqual(["passphrase", "onClash", "file"]);
    expect((form.get("file") as File).name).toBe("shopper.adprofile");
  });

  it("treats a 204 as an empty result", async () => {
    const fetchImpl = fetchMock(() => new Response(null, { status: 204 }));
    await expect(clientWith(fetchImpl).deleteProfile("p1")).resolves.toBeUndefined();
  });

  it("calls the default global fetch with the global as this, not the client", async () => {
    // A browser throws "Illegal invocation" when native fetch runs with the wrong
    // this. This stub rejects a client this the way the browser does, so the
    // default-fetch path is covered, which the injected fetchImpl tests miss.
    const original = globalThis.fetch;
    function nativeLikeFetch(this: unknown): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      return Promise.resolve(jsonResponse([]));
    }
    globalThis.fetch = nativeLikeFetch as unknown as typeof fetch;
    try {
      await expect(new HttpCoreClient().listProfiles()).resolves.toEqual([]);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("exposes CoreApiError as an Error subclass", () => {
    expect(new CoreApiError(500, "boom")).toBeInstanceOf(Error);
  });

  it("calls the engine routes (engine-version-updates 2.13)", async () => {
    const fetchImpl = fetchMock(() => jsonResponse([]));
    const client = clientWith(fetchImpl);
    await client.listEngines();
    await client.rescanEngines();
    await client.restoreEngineSnapshot("p 1");

    const calls = fetchImpl.mock.calls.map(([url, init]) => `${init?.method} ${url}`);
    expect(calls).toEqual([
      "GET /api/engines",
      "POST /api/engines/rescan",
      "POST /api/profiles/p%201/engine-snapshot/restore",
    ]);
  });

  it("removes an engine with DELETE on its version", async () => {
    const fetchImpl = fetchMock(() => new Response(null, { status: 204 }));
    await clientWith(fetchImpl).removeEngine("141.0.7390.54");

    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/engines/141.0.7390.54");
    expect(init?.method).toBe("DELETE");
  });

  it("sends engineMajor at the top level of a profile update", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ id: "p1" }));
    await clientWith(fetchImpl).updateProfile("p1", { engineMajor: null });

    const [, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(JSON.parse(init?.body as string)).toEqual({ engineMajor: null });
  });

  it("carries the code and the message of an engine refusal", async () => {
    const fetchImpl = fetchMock(() =>
      jsonResponse({ message: "Chrome 141 cannot open this profile", code: "engine_downgrade" }, 409),
    );
    const error = await clientWith(fetchImpl).launchProfile("p1").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CoreApiError);
    expect(error).toMatchObject({ status: 409, code: "engine_downgrade", message: "Chrome 141 cannot open this profile" });
  });
});

describe("HttpCoreClient extension routes", () => {
  const ID = "nkbihfbeogaeaoehlefnkodbefgpgknn";

  async function call(run: (client: HttpCoreClient) => Promise<unknown>, status = 200) {
    const fetchImpl = fetchMock(() => (status === 204 ? new Response(null, { status }) : jsonResponse({}, status)));
    await run(clientWith(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    return { url, method: init?.method, body: init?.body };
  }

  function json(body: unknown) {
    return JSON.parse(body as string) as unknown;
  }

  it("maps each library method to its route and JSON body", async () => {
    expect(await call((c) => c.listExtensions())).toMatchObject({ url: "/api/extensions", method: "GET" });

    const store = await call((c) => c.stageExtensionFromStore("https://chromewebstore.google.com/detail/x/" + ID));
    expect(store).toMatchObject({ url: "/api/extensions/stage", method: "POST" });
    expect(json(store.body)).toEqual({ source: "store", ref: "https://chromewebstore.google.com/detail/x/" + ID });

    const folder = await call((c) => c.stageExtensionFromFolder("/srv/ext"));
    expect(json(folder.body)).toEqual({ source: "folder", path: "/srv/ext" });

    expect(await call((c) => c.commitStagedExtension("s 1"))).toMatchObject({
      url: "/api/extensions/stage/s%201/commit",
      method: "POST",
    });
    const commit = await call((c) => c.commitStagedExtension("s1", { groupIds: [], allProfiles: true }));
    expect(json(commit.body)).toEqual({ groupIds: [], allProfiles: true });
    expect(await call((c) => c.cancelStagedExtension("s1"), 204)).toMatchObject({
      url: "/api/extensions/stage/s1",
      method: "DELETE",
    });

    const stale = await call((c) => c.checkExtensionUpdates(true));
    expect(stale).toMatchObject({ url: "/api/extensions/check-updates", method: "POST" });
    expect(json(stale.body)).toEqual({ staleOnly: true });
    expect(json((await call((c) => c.checkExtensionUpdates())).body)).toEqual({ staleOnly: false });

    expect(await call((c) => c.checkExtensionUpdate(ID))).toMatchObject({
      url: `/api/extensions/${ID}/check-update`,
      method: "POST",
    });
    const apply = await call((c) => c.applyExtensionUpdate(ID, true));
    expect(apply).toMatchObject({ url: `/api/extensions/${ID}/update`, method: "POST" });
    expect(json(apply.body)).toEqual({ acceptPermissions: true });
    expect(await call((c) => c.rollbackExtension(ID))).toMatchObject({
      url: `/api/extensions/${ID}/rollback`,
      method: "POST",
    });

    const groups = await call((c) => c.setExtensionGroups(ID, ["g1", "g2"]));
    expect(groups).toMatchObject({ url: `/api/extensions/${ID}/groups`, method: "PUT" });
    expect(json(groups.body)).toEqual({ groupIds: ["g1", "g2"] });
    const everyProfile = await call((c) => c.setExtensionGroups(ID, [], true));
    expect(json(everyProfile.body)).toEqual({ groupIds: [], allProfiles: true });

    expect(await call((c) => c.removeExtension(ID, true), 204)).toMatchObject({
      url: `/api/extensions/${ID}?removeData=true`,
      method: "DELETE",
    });
    expect((await call((c) => c.removeExtension(ID, false), 204)).url).toBe(`/api/extensions/${ID}`);
  });

  it("sends a .crx stage and a .crx replace as one multipart field named file", async () => {
    const file = new File([new Uint8Array([0x43, 0x72, 0x32, 0x34])], "wallet.crx");

    const stage = await call((c) => c.stageExtensionFromCrx(file));
    expect(stage).toMatchObject({ url: "/api/extensions/stage", method: "POST" });
    expect(stage.body).toBeInstanceOf(FormData);
    expect((stage.body as FormData).get("file")).toBeInstanceOf(File);
    expect(((stage.body as FormData).get("file") as File).name).toBe("wallet.crx");

    const replace = await call((c) => c.replaceExtension(ID, { file }));
    expect(replace.url).toBe(`/api/extensions/${ID}/replace`);
    expect((replace.body as FormData).get("file")).toBeInstanceOf(File);

    const folder = await call((c) => c.replaceExtension(ID, { path: "/srv/ext" }));
    expect(json(folder.body)).toEqual({ source: "folder", path: "/srv/ext" });
  });

  it("maps the per-profile routes", async () => {
    expect(await call((c) => c.getProfileExtensions("p 1"))).toMatchObject({
      url: "/api/profiles/p%201/extensions",
      method: "GET",
    });
    const state = await call((c) => c.setProfileExtensionState("p1", ID, "inherit"));
    expect(state).toMatchObject({ url: `/api/profiles/p1/extensions/${ID}`, method: "PUT" });
    expect(json(state.body)).toEqual({ state: "inherit" });
    expect(await call((c) => c.removeProfileExtensionData("p1", ID))).toMatchObject({
      url: `/api/profiles/p1/extensions/${ID}/remove-data`,
      method: "POST",
    });
  });

  it("builds the icon URL on the base URL", () => {
    const client = clientWith(fetchMock(() => jsonResponse({})), "http://127.0.0.1:4960/api/");
    expect(client.extensionIconUrl(ID)).toBe(`http://127.0.0.1:4960/api/extensions/${ID}/icon`);
  });

  it("sends the display of a launch when one is given", async () => {
    const launch = await call((c) => c.launchProfile("p1", "hidden"));
    expect(launch).toMatchObject({ url: "/api/profiles/p1/launch", method: "POST" });
    expect(json(launch.body)).toEqual({ display: "hidden" });
    expect((await call((c) => c.launchProfile("p1"))).body).toBeUndefined();
  });
});

describe("HttpCoreClient organisation routes", () => {
  async function call(run: (client: HttpCoreClient) => Promise<unknown>, body: unknown = {}) {
    const fetchImpl = fetchMock(() => jsonResponse(body));
    await run(clientWith(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    return { url, method: init?.method, body: init?.body ? JSON.parse(init.body as string) : undefined };
  }

  it("sends the profile query with repeated keys for the OR values", async () => {
    const { url } = await call(
      (client) =>
        client.listProfiles({
          search: " shop us ",
          group: "g1",
          tag: ["t1", "t2"],
          status: ["new"],
          running: true,
          display: "hidden",
          formFactor: "mobile",
          country: ["US", "none"],
          sort: "trust",
        }),
      [],
    );
    expect(url).toBe(
      "/api/profiles?search=shop+us&group=g1&tag=t1&tag=t2&status=new&running=true&display=hidden&formFactor=mobile&country=US&country=none&sort=trust",
    );
    expect((await call((client) => client.listProfiles({ sort: "recent" }), [])).url).toBe("/api/profiles");
  });

  it("reads the facets, the tags and the statuses", async () => {
    expect(await call((client) => client.profileFacets())).toMatchObject({ url: "/api/profiles/facets", method: "GET" });
    expect(await call((client) => client.listTags(), [])).toMatchObject({ url: "/api/tags", method: "GET" });
    expect(await call((client) => client.listStatuses(), [])).toMatchObject({ url: "/api/statuses", method: "GET" });
  });

  it("writes tags", async () => {
    expect(await call((client) => client.createTag({ name: "ads" }))).toEqual({ url: "/api/tags", method: "POST", body: { name: "ads" } });
    expect(await call((client) => client.updateTag("t 1", { color: "#2563EB" }))).toEqual({
      url: "/api/tags/t%201",
      method: "PATCH",
      body: { color: "#2563EB" },
    });
    expect(await call((client) => client.deleteTag("t1"))).toMatchObject({ url: "/api/tags/t1", method: "DELETE" });
  });

  it("writes statuses, the order and a delete with a replacement", async () => {
    expect(await call((client) => client.createStatus({ name: "Banned", color: "#DC2626" }))).toEqual({
      url: "/api/statuses",
      method: "POST",
      body: { name: "Banned", color: "#DC2626" },
    });
    expect(await call((client) => client.updateStatus("new", { name: "Fresh" }))).toMatchObject({
      url: "/api/statuses/new",
      method: "PATCH",
    });
    expect(await call((client) => client.reorderStatuses(["b", "a"]), [])).toEqual({
      url: "/api/statuses/order",
      method: "PUT",
      body: { ids: ["b", "a"] },
    });
    expect(await call((client) => client.deleteStatus("s1", "active"))).toMatchObject({
      url: "/api/statuses/s1?replaceWith=active",
      method: "DELETE",
    });
    expect(await call((client) => client.deleteStatus("s1"))).toMatchObject({ url: "/api/statuses/s1" });
  });

  it("moves to the trash, deletes at once, restores, lists and empties the trash", async () => {
    expect(await call((client) => client.deleteProfile("p1"))).toMatchObject({ url: "/api/profiles/p1", method: "DELETE" });
    expect(await call((client) => client.deleteProfile("p1", { permanent: true }))).toMatchObject({
      url: "/api/profiles/p1?permanent=true",
      method: "DELETE",
    });
    expect(await call((client) => client.restoreProfile("p1"))).toMatchObject({ url: "/api/profiles/p1/restore", method: "POST" });
    expect(await call((client) => client.listTrash(), [])).toMatchObject({ url: "/api/trash", method: "GET" });
    expect(await call((client) => client.emptyTrash(), { purged: 0, failed: [] })).toMatchObject({
      url: "/api/trash",
      method: "DELETE",
    });
  });

  it("sends tagIds and the status with a create", async () => {
    const sent = await call((client) => client.createProfile({ name: "A", status: "warming", tagIds: ["t1"] }));
    expect(sent.body).toEqual({ name: "A", status: "warming", tagIds: ["t1"] });
  });

  it.each([
    ["tag_exists", {}, "A tag with this name already exists."],
    ["status_exists", {}, "A status with this name already exists."],
    ["status_in_use", { count: 3 }, "This status is set on 3 profiles. Pick the status they move to."],
    ["last_status", {}, "The list needs at least one status."],
    ["notes_too_long", {}, "Notes can hold 10,000 characters at most."],
    ["invalid_start_page", { message: "file:///etc/passwd" }, "Start page refused: file:///etc/passwd"],
    ["unknown_tag", {}, "A tag of this profile no longer exists. Reload and try again."],
    ["too_many_tags", {}, "A profile holds 100 tags at most."],
    ["invalid_automation_extensions", {}, "The extension automation switch must be on or off."],
    [
      "extension_automation_off",
      {},
      "Extension automation is off for this profile. Turn on Let agents drive extensions in the Automation group.",
    ],
  ])("shows the text of the %s error with its code", async (code, fields, text) => {
    const fetchImpl = fetchMock(() => jsonResponse({ code, message: "raw", ...fields }, 409));
    await expect(clientWith(fetchImpl).listTags()).rejects.toMatchObject({ status: 409, code, message: text });
  });

  it("keeps the server message for a code the UI does not name", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ code: "profile_in_trash", message: "profile p1 is in the trash" }, 409));
    await expect(clientWith(fetchImpl).launchProfile("p1")).rejects.toMatchObject({
      code: "profile_in_trash",
      message: "profile p1 is in the trash",
    });
  });
});

describe("HttpCoreClient batch routes", () => {
  it("starts a batch with a JSON POST to /api/batches", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ id: "b1" }, 201));
    const batch = await clientWith(fetchImpl).startBatch({
      action: "launch",
      profileIds: ["p1", "p2"],
      params: { display: "hidden" },
    });

    expect(batch).toEqual({ id: "b1" });
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/batches");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({
      action: "launch",
      profileIds: ["p1", "p2"],
      params: { display: "hidden" },
    });
  });

  it("reads one batch from GET /api/batches/:id", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ id: "b 1" }));
    await clientWith(fetchImpl).getBatch("b 1");

    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/batches/b%201");
    expect(init?.method).toBe("GET");
  });

  it("lists the active batches with state=active, and every batch without it", async () => {
    const fetchImpl = fetchMock(() => jsonResponse([]));
    const client = clientWith(fetchImpl);
    await client.listBatches("active");
    await client.listBatches();

    expect((fetchImpl.mock.calls[0] as FetchArgs)[0]).toBe("/api/batches?state=active");
    expect((fetchImpl.mock.calls[1] as FetchArgs)[0]).toBe("/api/batches");
  });

  it("cancels a batch with an empty POST to the cancel route", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ id: "b1", state: "cancelling" }));
    await clientWith(fetchImpl).cancelBatch("b1");

    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/batches/b1/cancel");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  it("posts the CSV text to the preview route", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ rows: [] }));
    const preview = await clientWith(fetchImpl).previewCsv("name\nA\n");

    expect(preview).toEqual({ rows: [] });
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/csv/preview");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ csv: "name\nA\n" });
  });

  it("carries the code and the other fields of an error body to the caller", async () => {
    const fetchImpl = fetchMock(() =>
      jsonResponse({ message: "5 profiles, 4 lines", code: "not_enough_proxies", profiles: 5, lines: 4 }, 422),
    );

    await expect(clientWith(fetchImpl).startBatch({ action: "assignProxy", profileIds: ["p1"] })).rejects.toMatchObject({
      name: "CoreApiError",
      status: 422,
      message: "5 profiles, 4 lines",
      code: "not_enough_proxies",
      fields: { profiles: 5, lines: 4 },
    });
  });

  it("gives a null code when the error body is not JSON", async () => {
    const fetchImpl = fetchMock(() => new Response("bad gateway", { status: 502, statusText: "Bad Gateway" }));

    await expect(clientWith(fetchImpl).getBatch("b1")).rejects.toMatchObject({
      status: 502,
      message: "Bad Gateway",
      code: null,
    });
  });
});
