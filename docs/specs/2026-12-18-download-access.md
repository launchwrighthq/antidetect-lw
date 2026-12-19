# Download access on the automation endpoint

Date: 2026-12-18
Status: approved

A script that drives a profile through the private endpoint cannot read a file the site hands over
as a download. The browser routes a download to its download manager, not to a renderer, and the
network capture that tees responses to the client skips it on purpose. So a tool that needs a
delivered file has two bad choices: a navigation to the file aborts and leaves the page where it
was, and a request from outside the browser loses the profile's session and proxy identity, which
is what a protected file host blocks. A common case: a host serves a delivered file as `text/plain`
with an attachment header, so the browser turns the navigation into a download the client cannot
read, and a plain request from outside the browser is refused.

This spec delivers:

1. **A download subsystem on the private endpoint.** The client arms it, and the engine records
   each download and holds its bytes instead of saving to the profile's default folder.
2. **A read that streams.** The client reads the bytes in chunks while the file still arrives, the
   same shape as a captured response body.
3. **A start-by-URL that keeps the identity.** `startDownload` fetches a URL as a download on a
   named tab, so it carries the tab's cookies and takes the tab's proxy route.
4. **A save to a folder the client names,** with the server filename or one the client gives, for a
   file too large to hold in memory.

## 1. Scope and current behavior

### 1.1 What the user asked

> our browser gives easy way to read downloads? interface for it?

> Yes spec a proper download path with all possible features: streaming, custom folder, reusing
> same identity of course etc

Asked on 2026-12-18, after a review of why a protected-download read kept returning the site's own
page instead of the file.

### 1.2 Acting accounts

The consumer is a script on the same host as the core: the Python client, the Node client, a tool
built on them, or the MCP tools. The synthetic checks use the fake engine and a local probe page,
with no account. The live case (3.4) reads a public file over a profile proxy, with no account and
no login. A live case is not permission to use any account.

### 1.3 Current implementation (local `main` `98620b0`)

| Area | Implemented | Gap |
|---|---|---|
| Download routing | `AntidetectDownloadRule` (`engine/overrides/content/browser/antidetect/download_rule.cc`) reads `antidetect_proxy_rule` from the download params, so a download already takes the tab's proxy route (engine-ipc proxy table). | No way for a client to see or read the download. |
| Network capture | `SourceOf` in `capture_hub.cc` returns null for `kDownload`; `BodyState` in `engineCapture.ts` has `skipped`, "not teed, such as a download". | A download's bytes never reach the client. |
| Download target | No `DownloadManagerDelegate` override. Stock Chromium saves to the profile's default folder and runs the stock shelf and prompts. | No client control of the folder, the filename, or the accept of a flagged download. |
| Private endpoint | `contracts/src/engine-ipc.md` has the network capture, response waits, `armFileChooser` and `dropFiles`. | No download method. |
| Clients | `Capture` (`packages/antidetect-client-node/src/capture.ts`) reads captured requests and bodies; `uploads.ts` and `set_input_files` send files in. | No download read, no download start. |
| MCP tools | `read_network`, `set_input_files`, the cookie tools (`contracts/src/mcpTools.ts`). | No download tool. |
| CDP bridge | The automation port resets `Browser.setDownloadBehavior` to `default` on disconnect (automation-port 2.7). | The private endpoint has no download control at all. |

### 1.4 Related specs

This spec continues [the agent control spec](2026-11-20-agent-control-real-engine.md) and
[the browser spec](2026-11-17-antidetect-browser.md), and sits beside
[the automation port spec](2026-11-22-automation-port.md).

| Earlier row | Change in this spec |
|---|---|
| Browser spec 2.2, 2.3: the network capture tees response bodies | Unchanged. A download has no renderer loader, so it is a separate subsystem with its own records and its own body read (D1). |
| Automation port 2.7: the CDP bridge resets `Browser.setDownloadBehavior` | Unchanged. A script on the CDP path keeps raw CDP for downloads. This spec is the private-endpoint counterpart (1.5). |
| Tab-and-domain-proxy 2.4, and engine-ipc proxy table: a download routes by the host domain then the tab | The source of the identity reuse. `startDownload` sets the same tab rule on the download it issues (D5). |
| Agent input gaps: `set_input_files` sends files into a page | The symmetric read. Files go in through `set_input_files`; files come out through this subsystem. |

### 1.5 Exclusions

- The CDP path. A Playwright or Puppeteer script keeps raw CDP for downloads:
  `Browser.setDownloadBehavior` and the `Browser.downloadWillBegin` and `downloadProgress` events.
  Q1 asks whether the bridge should expose the same control the private endpoint gets.
- Upload. Files go into a page through `set_input_files` and `dropFiles` today.
- The profile's own default download folder and the stock download shelf, when the client arms
  nothing. An unarmed session keeps today's behavior (D11).
- A second identity for a download: a new network context, a different proxy than the tab's. A
  download reuses the tab's identity only (D5).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A download subsystem on the private endpoint, off until the client arms it. Armed, the engine records each download and holds its bytes for the client. See 2.2. | The agent path has no download concept, and a download never reaches a renderer, so the network capture cannot carry it. | Teeing a download through the network capture: it has no renderer loader proxy, and a large file would blow the 256 MiB session body budget. |
| D2 | Three policies: `memory` (hold the bytes, no disk), `save` (write to a folder the client names), `default` (the stock save, as today). See 2.3. | A small sensitive delivery stays off disk; a large artifact goes to disk; an unarmed session is unchanged. | One policy: always to disk puts a sensitive file on disk, always in memory runs out of memory on a large file. |
| D3 | A chunked body read, `readDownloadBody`, the same shape as `readResponseBody`: `offset`, `size`, `totalSize`, `eof`, and `receiving` while the file still arrives. See 2.4. | One streaming read for a file that is still coming down, so the client starts reading before the end. | A single read of the whole body at the end: it blocks on a slow file and caps the usable size at memory. |
| D4 | `startDownload` with `tab` and `url` issues a download for a URL that no page link points at. See 2.5. | The protected-file case: hand the file URL and read the bytes, with no navigation that aborts. | A client-side fetch from outside the browser: it loses the browser identity and the proxy, which is what the file host blocks. |
| D5 | A download keeps the tab's identity: the tab's proxy route and its cookies. A `startDownload` uses the named tab's route and cookies; the resume and retry keep the route the download started with. See 2.6. | "Reusing same identity." The engine already routes a download by the tab (engine-ipc proxy table). | A fresh request on the launch proxy: a different exit IP and no session cookies, so the host sees a stranger. |
| D6 | `save` names an absolute folder. The engine writes `<folder>/<filename>` with the server filename or a client `filename`, checks the path, and reports the final path and byte count. A name clash gets a numeric suffix unless `overwrite` is set. See 2.7. | The custom folder the user asked for, with the path guard the MCP file tools already use. | Only the profile's default folder: the client cannot choose it, and it pollutes the user's Downloads. |
| D7 | A download record carries `downloadId`, `url`, `suggestedFilename`, `mimeType`, `totalBytes` or null, `receivedBytes`, `state`, `proxyRule`, `savedPath`, `startedAt`, `endedAt`. `readDownloads` reads the records, and `waitForDownload` blocks for the next match. `cancelDownload` stops one. See 2.8. | A client needs to know a download began, follow its progress, wait for it, and abort it. | Poll a single list only: a race drops a short download that starts and ends between two reads. |
| D8 | A download the browser flags as dangerous is accepted and recorded with a `danger` reason, unless the policy sets `acceptDanger: false`, which interrupts it. See 2.9. | No person is at the automation path to click keep or discard, so a flagged binary must resolve without a prompt. | Block every flagged download: a legitimate binary delivery never completes. |
| D9 | The Python and Node clients get a `Downloads` surface, and the MCP tools get `read_downloads`, `start_download`, `save_download`, `wait_for_download`, `read_download_body` and `cancel_download`. See 2.10. | Every automation surface reads downloads, not only one client. A client call reaches the engine through a tool, so each client method is a tool. | One client only: the other clients and the MCP tools keep the gap. |
| D10 | The fake engine emulates a download: its page triggers one, and `startDownload` returns recorded fixture bytes. See 2.11. | The gate runs on the fake engine, with no Chrome and no display. | Real-engine tests only: slow, and they need a built engine and a private display. |

### 2.2 The download subsystem (D1)

The engine installs a download manager delegate for a launch. With nothing armed, the delegate
keeps the stock behavior of 1.3: the file saves to the profile's default folder, and a client sees
nothing. This is the `default` policy.

`setDownloadPolicy` arms the subsystem for the session, or for one tab when the optional `tab` is
set. It takes `policy` (`memory`, `save` or `default`), and `save` also takes `folder` and the
options of 2.7. A later call replaces the policy. `clearDownloadPolicy` returns the session to
`default` and drops each held body.

A download starts when a page navigates to a response the browser cannot render inline, when a link
or script asks to save a file, or when `startDownload` runs (2.5). The delegate assigns a
`downloadId`, records the metadata of 2.8, and applies the armed policy. Under `memory` the engine
holds the bytes in process memory. Under `save` the engine streams the bytes to the folder.

The subsystem lives in the engine process and the core, in process memory, for one launch. The
instance rule of the automation port holds: one core owns the engine, so no state is shared between
replicas. A held body and a saved file belong to that launch, and a stop clears the held bodies.

### 2.3 Policies (D2)

| Policy | Where the bytes go | Disk | Reads |
|---|---|---|---|
| `memory` | Process memory, up to `maxDownloadBytes`. | None. | `readDownloadBody` streams from memory. |
| `save` | A file under `folder`. | The named folder. | `readDownloadBody` streams from the file while it writes; `savedPath` holds the final path. |
| `default` | The profile's default folder, stock shelf and prompts. | The profile folder. | None. The record is absent; the subsystem does not track it. |

`memory` is the path for a small delivery of a few kilobytes. It
keeps the bytes off disk. A download over `maxDownloadBytes` (default 64 MiB, maximum 256 MiB) in
`memory` interrupts with `download_too_large`, and the record names the cap and the `save` option.

`save` is the path for a file too large to hold or one the operator wants on disk. The engine writes
it as it arrives, so an arbitrary size works.

### 2.4 The streaming read (D3)

`readDownloadBody` takes `downloadId`, optional `offset` and `length`, and returns a chunk:
`offset`, `size`, `totalSize`, `dataBase64` and `eof`. A chunk holds 4 MiB at most, as
`readResponseBody` does. A reader goes on from `offset + size` until `eof`.

`totalBytes` on the record is the size the server announced in `Content-Length`, or null when the
server sent none. While the file arrives the record is `receiving`, `readDownloadBody` returns the
bytes held so far with `eof` false, and `totalSize` grows with each read. When the state reaches
`complete`, the last chunk sets `eof` true. A reader that catches up to the live edge gets `size`
zero and `eof` false, and reads again.

Under `save`, `readDownloadBody` streams from the file on disk, so the client can follow progress
and still get the file in the folder. Under `memory`, it streams from memory.

### 2.5 Start a download for a URL (D4)

`startDownload` takes `url`, optional `tab` (default the active tab), and the policy fields of 2.2
when the session has armed nothing yet. It issues a download for the URL and returns the
`downloadId`. The client then reads it with `readDownloadBody`, or waits for it with
`waitForDownload`, or reads the record with `readDownloads`.

This is the method for a file behind a login that no page link points at. The client navigates the
tab to the authenticated area first, so the tab holds the session cookies, then calls
`startDownload` with the file URL.

A `url` that is not `http:` or `https:` fails with `invalid_argument`. A `tab` that does not exist
fails with `no_such_tab`.

### 2.6 Identity reuse (D5)

The engine issues the download on the named tab's network context. The request carries:

| Part | Source |
|---|---|
| Proxy route | The tab's rule, then the host's domain rule, then the launch proxy, as every tab request resolves (engine-ipc proxy table). The engine sets the tab rule on `DownloadUrlParameters.antidetect_proxy_rule`, which `AntidetectDownloadRule` already reads. |
| Cookies | The tab's cookie jar for the URL's host. A `startDownload` reads them as the tab would send them. |
| TLS and header identity | The engine's own network stack, the same the tab uses. No client-side request stands in for it. |

A download the page starts keeps the tab it started in. The resume and the retry keep the route the
download had at start, as the engine already does. With that rule gone, the resume fails rather than
take another exit IP.

### 2.7 Save to a folder (D6)

Under `save`, the client names `folder`, an absolute path. The engine writes the file there with:

| Field | Default | Behavior |
|---|---|---|
| `filename` | The server's suggested name, cleaned of path separators. | The file name under `folder`. |
| `overwrite` | false | false keeps an existing file and adds a numeric suffix, `name (1).txt`. true replaces it. |

The engine checks `folder` with the path guard the MCP file tools use (`pathCheck.ts`): an absolute
path, no traversal out of an allowed root. A folder that fails the check interrupts the download
with `path_refused` before any byte is written. A write error, such as a full disk, interrupts with
`save_failed` and the reason.

The final path and the byte count go on the record as `savedPath` and `receivedBytes`.

### 2.8 Records, progress, waits and cancel (D7)

A download record:

| Field | Meaning |
|---|---|
| `downloadId` | The id of this download for the launch. |
| `url` | The final URL after redirects. |
| `suggestedFilename` | The server filename, from `Content-Disposition` or the URL. |
| `mimeType` | The server content type. |
| `totalBytes` | The announced size, or null. |
| `receivedBytes` | The bytes received so far. |
| `state` | `started`, `receiving`, `complete`, `interrupted` or `canceled`. |
| `proxyRule` | The rule the download took, or null for the launch proxy. |
| `savedPath` | The file path under `save`, else null. |
| `danger` | The flag reason when the browser flagged it, else null (2.9). |
| `startedAt`, `endedAt` | Milliseconds since the Unix epoch. `endedAt` is null until the download ends. |

`readDownloads` takes optional `since` and `limit` and returns `downloads`, `cursor` and
`truncated`, the shape of `readCapturedRequests`. A record gets a new `seq` at each state change, so
a reader merges by `downloadId`. The engine keeps the last 200 records.

`waitForDownload` arms before the action that starts the download and takes optional `url` (a glob),
optional `tab` and `waitMs`. It matches the first download that starts after the call. It returns
the record when the download reaches `complete`, or at `waitMs` with the record as it stands. A
`startDownload` returns its `downloadId` at once, so it needs no arm. `waitForDownload` is for a
download a click or a navigation triggers, where the id is not known in advance.

`cancelDownload` takes `downloadId` and stops the download. The record goes to `canceled` and the
held body or the partial file is dropped.

### 2.9 Dangerous downloads (D8)

The browser flags some downloads as dangerous: an executable, a file whose type does not match its
extension, a download from a page the safe-browsing list names. The stock browser shows a keep or
discard bar. No person is at the automation path, so the delegate accepts a flagged download under
`memory` and `save`, and records the reason on `danger`.

`acceptDanger: false` on the policy reverses this: a flagged download interrupts with
`download_dangerous` and the reason, and nothing is held or written. The default is true, because
the automation path asked for the file.

### 2.10 The client and MCP surface (D9)

| Surface | Shape |
|---|---|
| Engine IPC | `setDownloadPolicy`, `clearDownloadPolicy`, `startDownload`, `readDownloads`, `readDownloadBody`, `waitForDownload`, `cancelDownload`. Each takes the optional `tab` where a tab scopes it. |
| Node client | A `Downloads` class beside `Capture`: `policy()`, `start()`, `list()`, `body()` returning a `Buffer`, `waitFor()` and `cancel()`. A `read()` helper reads a full body for a small file. |
| Python client | The same methods on a `downloads` accessor of the session. |
| MCP tools | `read_downloads`, `start_download`, `save_download`, `wait_for_download`, `read_download_body` and `cancel_download`. `save_download` sets the `save` policy and returns the path. `read_downloads` returns the records and, for a small download, the text. `read_download_body` streams a chunk for a large file, and `cancel_download` stops one. |

The MCP `start_download` and `save_download` take a `tab` and a `url`, and `save_download` takes a
`folder`. The tool description says the file keeps the tab's session and proxy, and that a large
file goes to a folder rather than the tool reply.

### 2.11 The fake engine (D10)

The fake engine page (engine-ipc "The fake engine page") gains a link and a button that start a
download of a fixture file. `startDownload` on the fake engine returns the fixture bytes for a
known URL, and `download_too_large` for a URL the fixture marks oversize. `readDownloadBody`
streams the fixture in more than one chunk, so a test exercises the streaming read with no Chrome.
The fake engine writes a `save` file to the named folder, so the path and the clash rule get a test.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/src/engineCapture.ts` or a new `engineDownloads.ts`: the record type, the policy type,
   the body chunk type and the limits (`maxDownloadBytes` default 64 MiB, maximum 256 MiB).
2. `contracts/src/engine-ipc.md`: a Downloads section with the seven methods, the record fields, the
   policies and the error codes. The Methods table gains the rows.
3. `engine/overrides`: a download manager delegate that applies the policy, holds or writes the
   bytes, routes a `startDownload` through the tab rule, and reports progress on the IPC socket. The
   proxy rule path reuses `AntidetectDownloadRule`.
4. `app/core` and the clients: the method handlers, the `Downloads` class on the Node and Python
   clients, and the fake-engine answers.
5. `app/mcp`: the six tools and their handlers, with the path guard of `pathCheck.ts` on `folder`.
6. No environment variable, no database column. The subsystem is per launch and in memory.

### 3.2 Documentation

- `docs/architecture.md`: the download path, from the delegate through the policy to the client
  read, beside the network capture path.
- `contracts/src/engine-ipc.md`: the Downloads section (3.1 step 2).
- The client READMEs: the `Downloads` class, the `memory` and `save` policies, and a short example
  that reads a file behind a login.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Unarmed default | With no policy set, a page download saves to the profile folder and `readDownloads` returns nothing. The behavior matches a run before this change. |
| Memory read | Under `memory`, a page download of a known file reads back byte for byte through `readDownloadBody`, with nothing written to disk. |
| Streaming | A download served slowly reports `receiving` with a growing `totalSize`, and the concatenated chunks equal the file, with the last chunk `eof` true. |
| Start by URL | `startDownload` on the fake engine returns a `downloadId`, and the body equals the fixture. |
| Identity | A real-engine `startDownload` on a tab with a proxy rule leaves the proxy with the download request; the rule on the record equals the tab's rule. |
| Save folder | Under `save`, the file lands at `<folder>/<name>`, a second download of the same name becomes `name (1)`, and `overwrite: true` replaces it. `savedPath` names the file. |
| Path guard | A `folder` outside the allowed root interrupts with `path_refused` and writes nothing. |
| Too large | A `memory` download over the cap interrupts with `download_too_large`, and the record names the cap. |
| Wait | `waitForDownload` armed before a link click returns the record of that download, matched by the `url` glob. |
| Cancel | `cancelDownload` on a `receiving` download sets `canceled` and drops the partial file. |
| Dangerous | A flagged fixture completes with a `danger` reason under the default, and interrupts with `download_dangerous` under `acceptDanger: false`. |
| Clients and MCP | The Node and Python `Downloads` classes and the six MCP tools read the same records as the raw methods. |

Gate: `bash tools/verify.sh`. This document: `ah spec render docs/specs/2026-12-18-download-access.md`.

The spec names the code. The code names no row of this spec.

### 3.4 Live qualification

- **L1. A file behind a proxy and a login, on the real engine.** One throwaway profile with a
  proxy, in a private Xvfb with the compiled engine. The run navigates a tab to a host that serves a
  file only to a logged-in session, calls `startDownload` for the file URL, and reads the bytes.
  Record that the bytes match the file, that the request left by the profile proxy, and that nothing
  was written to disk under `memory`. A live case is not permission to use any real account; the run
  uses a test host or a public file that a proxy and a cookie gate.

### 3.5 Risks

- **Memory on a large `memory` download.** A client that picks `memory` for a large file hits the
  cap. The cap and the `download_too_large` code bound it, and the message names `save`.
- **A credential on disk under `save`.** The `save` policy writes the file where the client asks.
  The client owns that choice. `memory` keeps a credential off disk, and the docs say which to pick.
- **A page that starts many downloads.** A script or a hostile page can start a flood. The record
  ring holds 200, and the session body budget bounds the memory. `cancelDownload` and
  `clearDownloadPolicy` stop and drop them.
- **The delegate changes stock behavior.** The delegate must keep the unarmed `default` path exactly
  as today, or an unrelated download breaks. The "Unarmed default" check guards it.
- **Dangerous auto-accept.** The default accepts a flagged binary. A caller that does not want that
  sets `acceptDanger: false`. The warning in the tool description says the default accepts.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Expose the same download control on the CDP bridge, so a Playwright script reads a download without raw CDP? | Not in this spec. The CDP path keeps raw CDP. |
| Q2 | Support a `blob:` or `data:` download, which has no network request and no proxy identity? | Record it under `memory` and `save`, with `proxyRule` null. Confirm the delegate sees it. |
| Q3 | Add an editor switch and a tile chip for an armed download policy, as the CDP switch has? | No UI. The subsystem is a client-arm only, with no stored profile option. |
| Q4 | Raise `maxDownloadBytes` above 256 MiB, or add a session budget across downloads? | 64 MiB default, 256 MiB maximum per download, the 200-record ring, no cross-download budget. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | The user accepted the four open-question defaults and asked to build the full layer (user, 2026-12-18). The contract, the core, the clients, the MCP tools and the fake-engine behavior build and land at `merged`. The real-engine C++ delegate is written, and its Ubicloud build, the engine release and the two live rows (R5, R12) wait for the user's separate word. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | With no policy armed, a download saves as today and the subsystem tracks nothing. | The "Unarmed default" check passes. | merged |
| R2 | Under `memory`, a download reads back byte for byte and nothing is written to disk. | The "Memory read" check passes. | merged |
| R3 | A download that still arrives reads in chunks, with `receiving`, a growing `totalSize`, and `eof` on the last chunk. | The "Streaming" check passes. | merged |
| R4 | `startDownload` fetches a URL that no page link points at and returns its bytes. | The "Start by URL" check passes. | merged |
| R5 | A download keeps the tab's proxy route and cookies, and the resume keeps the start route. | The "Identity" check passes, and the L1 request leaves by the profile proxy. | proven |
| R6 | Under `save`, the file lands in the named folder, a clash gets a suffix, `overwrite` replaces, and a bad folder is refused with no write. | The "Save folder" and "Path guard" checks pass. | merged |
| R7 | A `memory` download over the cap interrupts with `download_too_large` naming the cap. | The "Too large" check passes. | merged |
| R8 | `readDownloads` gives the records, `waitForDownload` returns the match, and `cancelDownload` stops a download. | The "Wait" and "Cancel" checks pass. | merged |
| R9 | A flagged download completes with a `danger` reason by default, and interrupts under `acceptDanger: false`. | The "Dangerous" check passes. | merged |
| R10 | The Node and Python clients and the six MCP tools read the same downloads as the raw methods. | The "Clients and MCP" check passes. | merged |
| R11 | The fake engine triggers and serves a download, so the subsystem has gate coverage with no Chrome. | The fake-engine cases run in the gate. | merged |
| R12 | A real engine reads a file behind a proxy and a login, with the bytes matching and nothing on disk under `memory`. | L1 records the run with its date. | proven |
