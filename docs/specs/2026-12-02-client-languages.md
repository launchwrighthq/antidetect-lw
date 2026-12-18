# Client packages per language: the Node client and the Python rename

Date: 2026-12-02
Status: approved

A Node project can reach the core daemon today only through raw HTTP or MCP. It gets no sessions,
no tabs, no locators and no waits, which the Python client gives. The Python package is named
`antidetect-client`, a name that says no language, so a second client needs a naming scheme. Each
new client also copies the daemon's tool list by hand, and nothing catches a client that falls
behind. This spec delivers:

1. **One naming scheme.** Every client is `antidetect-client-<language>`: folder, distribution
   name and release tag.
2. **The Python rename.** `antidetect-client` becomes `antidetect-client-python` 0.6.0, and the
   import `antidetect_client` becomes `antidetect_client_python`.
3. **A Node client `antidetect-client-node`.** An async TypeScript client with the surface of the
   Python client 0.5.0. It ships as an `npm pack` tarball on a GitHub release.
4. **A client API document.** An OpenAPI 3.1 file that the build generates from the tool
   definitions in `contracts`. Every client checks its tool coverage against it.
5. **A shared conformance list.** One list of scenario IDs. Every client passes every scenario on a
   daemon with the fake engine.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked how a Node project uses the browser as an API, and whether the clients can cover
more languages: Node now, others later, each as its own client. The owner asked for a spec, and
for the names `antidetect-client-python` and `antidetect-client-node`.

### 1.2 Acting accounts

No account action. The consumers are:

| Consumer | Uses | Effect of this spec |
|---|---|---|
| A client project | A vendored wheel of `antidetect-client` | Vendors the 0.6.0 wheel, and renames the dependency and every import (2.2). |
| `tools/leak-test` in this repository | A uv path dependency on `packages/antidetect-client` | Points at the new folder and name, and renames its imports. |
| A Node project | Nothing yet | Gets `antidetect-client-node`. No consumer is named yet (A3). |

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Daemon | `app/core` is Node and TypeScript. `httpApi.ts` serves Fastify routes on `127.0.0.1:4765`. `POST /api/profiles/:id/tools/:name` runs every tool through the dispatcher that MCP uses. | Nothing for this spec. |
| Tool definitions | `contracts/src/mcp*Tools.ts` define each tool as `McpToolDefinition` with a JSON Schema `inputSchema`. `contracts/src/toolResults.ts` and `engineIpc.ts` hold the result types as TypeScript interfaces. | No machine-readable document of the HTTP surface. No result schemas. |
| Python client | `packages/antidetect-client`, distribution `antidetect-client` 0.5.0, import `antidetect_client`, 3,945 lines (counted 2026-12-02). Sync, `httpx` only. `FakeSession` in `antidetect_client.testing`. | The name says no language. |
| Python contract suite | `tests/contract/`, 75 tests (counted 2026-12-02). They run on `FakeSession` and on a daemon with the fake engine (`daemon_process.py`). | The suite is Python only. No other client can prove it does the same. |
| Release | `tools/build-antidetect-client-wheel.sh` refuses a dirty tree and a HEAD without the tag `antidetect-client-v<version>`. It writes the wheel and `SHA256SUMS` into `dist/antidetect-client/<version>/`. | No Node release path. |
| Gate | `tools/verify.sh` runs ruff, pytest, the wheel install and the daemon contract suite for `packages/antidetect-client`. | No Node client step. |
| Node | The repository is a pnpm workspace with `packages/*`, root `engines.node` `>=22`. | No Node client. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Python client](2026-11-20-python-client.md) D1 | Kept. The daemon stays Node. Every language gets a client package. |
| [Python client](2026-11-20-python-client.md) D5 | The distribution name becomes `antidetect-client-python` (D2). The import name, Python version and dependency stay. |
| [Python client](2026-11-20-python-client.md) D7 | Extended. The contract suite becomes a list of scenario IDs that every client passes (D8). |
| [Python client](2026-11-20-python-client.md) D8 | The build script and the release tag take the new name (D2). Old releases stay. |
| [Browser client API](2026-11-20-browser-client-api.md), [Client tabs](2026-11-21-client-tabs.md) | The Python surface they define is the parity target of the Node client (D4). |

### 1.5 Exclusions

- No change to a daemon route, a tool or a tool result.
- No auth token on the HTTP API. A caller on another host uses an SSH tunnel.
- No public registry. No PyPI and no public npm.
- No sync Node API.
- No browser bundle. The Node client runs in Node only.
- No third language now. `docs/clients.md` gives the steps for one.
- No compatibility alias for the old import `antidetect_client` (D2).
- No Playwright or Puppeteer compatibility layer.
- No edit of a settled spec. Settled specs keep the old name as history.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Every client is `antidetect-client-<language>`: folder `packages/antidetect-client-<language>`, distribution name, and release tag `antidetect-client-<language>-v<version>`. See 2.2. | The user asked for it. One pattern serves every later language. | Keep `antidetect-client` for Python and add only `-node`: two patterns. |
| D2 | The Python distribution becomes `antidetect-client-python`, version 0.6.0, with the import `antidetect_client_python`. The wheel has no `antidetect_client` alias. Old releases and tags stay. See 2.2 and 3.1. | The user asked for the full rename (A2). | Keep `antidetect_client`: the import then disagrees with the package name. An alias module: two names to keep forever. |
| D3 | `antidetect-client-node` is TypeScript, ESM only, Node 22 or later, async, with no runtime dependency. It ships compiled JavaScript and `.d.ts` files. See 2.3. | Node HTTP is async. The built-in `fetch` covers the transport. Node 22.12 and later load ESM through `require`, so a CommonJS consumer works too. | A sync API: it blocks the event loop. A dual CommonJS build: a second output for no consumer. |
| D4 | The Node client has the public surface of Python 0.5.0: the same classes, methods in camelCase, the same error codes and error classes, and a `FakeSession`. See 2.3. | One mental model and one README structure for both. A parity test catches a missing name. | A thin generated client only: consumers rebuild sessions, waits and locators each time. |
| D5 | `contracts/openapi/client-api.json` is an OpenAPI 3.1 document of the client routes. `pnpm --filter @antidetect/contracts gen:client-api` generates it from the tool definitions and from route schemas in `contracts/src/clientRoutes.ts`. The file is checked in. The gate fails when it is stale. See 2.4. | A later language reads one file to learn the surface. It never drifts from the tool definitions. | `@fastify/swagger`: the routes declare no schemas, and it would publish the whole UI API. A hand-written document: it drifts. |
| D6 | Each client has a tool coverage test. Every tool in the document maps to a client method, or sits in the client's excluded list with a reason. See 2.4. | A new daemon tool fails each client's test until the client covers it or excludes it. | A review checklist: nobody runs it. |
| D7 | The Node client holds its own copy of the result types. A compile-time test checks that each copy and its `@antidetect/contracts` type accept each other. See 2.5. | The tarball cannot depend on the private `@antidetect/contracts`. The test catches drift at the gate. | A declaration bundler that inlines the types: not checked against TypeScript 7.0.2 of this repository. JSON Schema to TypeScript generation: a second type source for types that exist in TypeScript. |
| D8 | `contracts/conformance/scenarios.json` lists every contract scenario by ID. Each client tags each contract test with its ID. A check fails when a client misses an ID or names an unknown one. See 2.6. | Every client proves the same behavior on the same fake engine. | A language-neutral step runner in YAML: popups, waits and callbacks turn it into a language of its own. |
| D9 | `tools/build-antidetect-client-node-tarball.sh` builds the tarball and `SHA256SUMS` with the checks of the wheel script. A consumer vendors it under `vendor/antidetect-client-node/<version>/`. See 2.7. | The same release path as the wheel. It follows the vendor rule. | GitHub Packages: every consumer needs a registry token. |
| D10 | Each client has its own version. Python continues at 0.6.0. Node starts at 0.1.0. See 2.7. | A fix in one client does not force a release of the other. | Lockstep versions: empty releases. |
| D11 | `docs/clients.md` lists the steps to add a language. See 3.2. | The next language follows the same checks. | Knowledge in specs only. |

### 2.2 Names and the Python rename (D1, D2)

| Item | Before | After |
|---|---|---|
| Python folder | `packages/antidetect-client` | `packages/antidetect-client-python` |
| Python distribution | `antidetect-client` | `antidetect-client-python` |
| Python import | `antidetect_client` | `antidetect_client_python` |
| Python wheel file | `antidetect_client-<v>-py3-none-any.whl` | `antidetect_client_python-<v>-py3-none-any.whl` |
| Python build script | `tools/build-antidetect-client-wheel.sh` | `tools/build-antidetect-client-python-wheel.sh` |
| Python release tag | `antidetect-client-v<v>` | `antidetect-client-python-v<v>` |
| Python dist folder | `dist/antidetect-client/<v>/` | `dist/antidetect-client-python/<v>/` |
| Node folder | none | `packages/antidetect-client-node` |
| Node package name | none | `antidetect-client-node` |
| Node tarball | none | `antidetect-client-node-<v>.tgz` |
| Node release tag | none | `antidetect-client-node-v<v>` |

A consumer of the wheel changes its dependency from `antidetect-client` to
`antidetect-client-python`, and its vendor folder to `vendor/antidetect-client-python/0.6.0/`. It
changes each `antidetect_client` import, `antidetect_client.testing` included, to
`antidetect_client_python`.

### 2.3 The Node client (D3, D4)

`packages/antidetect-client-node`, source in `src/`, compiled output in `build/`. The package
`exports` map gives two entry points: `antidetect-client-node` and
`antidetect-client-node/testing`.

```ts
import { Client, NoSuchRef } from "antidetect-client-node";

const client = new Client({ baseUrl: "http://127.0.0.1:4765", timeoutMs: 60_000 });
await using session = await client.openEphemeral({ deviceId: "custom-desktop-13400-rtx4060-ubuntu2404" });
await session.navigate("https://example.com/login");
await session.locator('role=textbox[name="Search"]').fill("shoes");
const popup = await session.expectPopup(() => session.locator("text=Docs").click());
const response = await session.expectResponse("**/api/search", () => session.keyboard.press("Enter"));
```

| Python | Node |
|---|---|
| `snake_case` methods and keyword arguments | `camelCase` methods and one options object for optional arguments |
| `with session:` closes on exit | `await using session` closes on exit, and `close()` stays |
| `with page.expect_popup() as wait: action()` then `wait.value` | `await page.expectPopup(async () => action())` returns the value |
| `bytes` from `screenshot` | `Buffer` |
| `AntidetectError(code, message, status)` and its subclasses | `AntidetectError` with `code`, `message`, `status`, and a subclass of the same name per code |
| `antidetect_client.testing.FakeSession` | `FakeSession` from `antidetect-client-node/testing` |

The parity test reads the Python `__all__` and the Node export names. Each Python name has a Node
export of the same name. Each public Python method has a Node method with the camelCase name, or a
row in the parity exclusions file with a reason.

### 2.4 The client API document (D5, D6)

The generator writes one path per client route:

| Route group | Source of the schema |
|---|---|
| `POST /api/profiles/{id}/tools/{tool}`, one path per tool | The tool's `inputSchema`, without `profile` |
| `GET /api/health`, `GET /api/profiles`, `POST /api/profiles`, `POST /api/profiles/{id}/launch`, `POST /api/profiles/{id}/stop`, `DELETE /api/profiles/{id}`, the cookie import and export routes | `contracts/src/clientRoutes.ts` |
| Every error answer | One `Error` schema: `code`, `message` |

A route the clients do not call stays out of the document. Result bodies are not in version 1 of
the document: D7 checks the Node result types, and the conformance suite checks the values.

The coverage test of each client loads `contracts/openapi/client-api.json` and lists its tool
paths. Each tool name maps to a client method, or appears in the client's
`excluded-tools.json` with a reason.

### 2.5 Result types in the Node client (D7)

`src/types/results.ts` holds the result types that the Node client returns. The test file
`tests/types/results.test-d.ts` imports each one and the type of the same name from
`@antidetect/contracts`, and asserts that each is assignable to the other. `tsc --noEmit` runs it
in the gate. `@antidetect/contracts` is a dev dependency of the workspace only, so the tarball
never names it.

### 2.6 Conformance scenarios (D8)

`contracts/conformance/scenarios.json` holds one entry per scenario:

```json
{ "id": "tab.popup_returns_new_tab", "title": "expect_popup returns the tab that the click opened" }
```

The first list holds the 75 Python contract tests. Each ID is the test file group and the test
name without `test_`. Python tags a test with `@pytest.mark.scenario("<id>")`. Node puts
`[<id>]` at the start of the test name. `tools/check-client-conformance.mjs` reads both suites
and fails on a missing ID, an unknown ID or an ID that one client uses twice.

The Node suite runs the same way the Python suite runs. It runs once on `FakeSession` and once on
a daemon with the fake engine in a temporary data folder. The fake engine builds the same pages for
both clients (`contracts/src/engine-ipc.md`).

A new scenario enters the list first. Then each client adds its test, in the same change or as a
failing gate row that blocks the landing.

### 2.7 Builds and releases (D9, D10)

`tools/build-antidetect-client-node-tarball.sh`:

1. Refuses a dirty tree.
2. Reads the version from `packages/antidetect-client-node/package.json`.
3. Refuses a HEAD without the tag `antidetect-client-node-v<version>`.
4. Compiles with `tsc` and runs `pnpm pack`.
5. Writes `antidetect-client-node-<version>.tgz` and `SHA256SUMS` into
   `packages/antidetect-client-node/dist/antidetect-client-node/<version>/`.
6. Prints the tarball path and its sha256. It never creates or pushes a tag.

The tarball holds `build/`, `package.json`, `README.md` and no source maps of private paths.
`dependencies` is empty.

A consumer vendors it under `vendor/antidetect-client-node/<version>/` with `SHA256SUMS` beside
it, and adds `"antidetect-client-node": "file:vendor/antidetect-client-node/<version>/antidetect-client-node-<version>.tgz"`.

A release is a push to origin, so each release needs the user's go.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. One commit moves `packages/antidetect-client` to `packages/antidetect-client-python` with
   `git mv` and changes no file content, so git keeps the history.
2. The next commit changes `pyproject.toml` (name, version 0.6.0), the build script name, its tag
   and dist folder, `tools/verify.sh`, `tools/leak-test/pyproject.toml`, and both `uv.lock` files.
3. `packages/antidetect-client-node` joins the pnpm workspace through `packages/*`. No root
   `package.json` change is needed for the workspace.
4. `tools/verify.sh` gains the Node steps: typecheck, unit tests, the coverage test, the type test,
   the tarball install, the daemon contract suite, the API document freshness check and the
   conformance check.
5. No env variable. No database change.
6. The release tag `antidetect-client-python-v0.6.0` is created locally on the landed commit, and
   the build script makes the wheel. The tag is not pushed (A5).
7. A client project vendors the wheel under `vendor/antidetect-client-python/0.6.0/` with
   `SHA256SUMS`, removes the old vendor folder, and renames its dependency and every import (2.2).

A migration never deletes, moves or edits an existing GitHub release or tag. It pushes no
repository.

### 3.2 Documentation

- `docs/clients.md` (new): the client list, the naming scheme, the API document, the conformance
  list, and the steps to add a language.
- `packages/antidetect-client-python/README.md`: the new name and the install line.
- `packages/antidetect-client-node/README.md` (new): install from the release, the API, the error
  codes, the testing entry point and the Python to Node table of 2.3.
- `README.md`: the tree table rows of both packages.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Python wheel | A clean venv installs `antidetect_client_python-0.6.0-py3-none-any.whl`. `import antidetect_client_python` gives every 0.5.0 public name, and `import antidetect_client` fails. |
| Python build script | It refuses a dirty tree and a HEAD without `antidetect-client-python-v0.6.0`. |
| leak-test | Its tests pass against the renamed package. |
| Old name | No file outside settled specs names `packages/antidetect-client/` or the old build script. |
| Node tarball install | A temporary project with no other dependency installs the tarball. `import` and `require` both load it, and `tsc` resolves its types. |
| Node build script | It refuses a dirty tree and a HEAD without `antidetect-client-node-v0.1.0`. |
| Parity | Every Python public name and method has a Node counterpart or an exclusion row. |
| API document | `gen:client-api` reproduces the checked-in file byte for byte. A changed tool definition makes the gate fail until the file is regenerated. |
| Coverage | A test-only tool added to a copy of the document fails the coverage test of both clients. |
| Result types | Changing a field of a Node result type makes the type test fail. |
| Conformance | Each scenario ID has exactly one test in each client. Both suites pass on `FakeSession` and on the fake-engine daemon. |
| Errors | A `no_such_ref` answer throws `NoSuchRef` in Node. A stopped daemon throws `DaemonUnreachable` with the base URL. |

The gate is `bash tools/verify.sh`. The spec renders with `ah spec render`.

### 3.4 Live qualification

- **L1. Node client on the real engine.** On a Linux machine, under `xvfb-run`, with no window on the
  user's desktop. The Node client opens an ephemeral profile with no proxy. It navigates a local
  test page, clicks a button in a cross-origin iframe with `clickAt`, opens a popup with
  `expectPopup`, and reads one response with `expectResponse`. After `close()`, `GET
  /api/profiles` does not list the profile. Record the engine path and the results.

  Result: pass. The engine is a local `out/linux-x64` build of Chromium
  141.0.7390.54. It runs under `xvfb-run -a -s "-screen 0 1920x1080x24"`
  with `--no-sandbox --password-store=basic --ozone-platform=x11`. The daemon runs from main
  with `ANTIDETECT_PORT=0` and a scratch data folder. The tarball
  `antidetect-client-node-0.1.0.tgz` installs into an empty ESM project with
  `npm install --offline`, and the driver runs on Node 22. `openEphemeral` opens device
  `custom-desktop-13400-rtx4060-ubuntu2404` with no proxy. The cross-origin frame from
  `localhost` has box x 220, y 180, 360 by 240. `clickAt(340, 240)` gives the frame state
  `{"count":1,"isTrusted":true,"clientX":120,"clientY":60}`, and the top document counts 0
  clicks. `expectPopup` returns a second tab, and `waitForUrl` reads `/popup.html` on it.
  `expectResponse("**/api/data*")` returns status 200 and the body `{"l1":"ok","value":42}`.
  After `close()`, `GET /api/profiles` returns `[]`, and the `user-data` folder is empty.
  A popup's URL reads `""` until its first navigation commits, in both clients, so a caller
  waits with `waitForUrl` before it reads it.
- **L2. Renamed wheel on the real engine.** A Python script on the 0.6.0 wheel drives a real
  daemon under `xvfb-run` on a local test page. It uses no outside site and no real account.

  Result: pass. `find_spec("antidetect_client")` returns None, and the old module does not load.
  The script opens device `custom-desktop-13400-rtx4060-ubuntu2404` with no proxy, fills a field
  and clicks a button. The click reads `isTrusted` true. After the block ends, `GET /api/profiles`
  returns `[]`, and the `user-data` folder is empty.

### 3.5 Risks

- **Open branches edit the old folder.** Open branches change `packages/antidetect-client`, for example
  the captcha solvers work. The rename lands when `/lw-branch-audit` shows no open branch that
  touches the folder, or it merges those branches first. Git rename detection carries most edits
  across.
- **Two fakes to keep in step.** Each client has a `FakeSession`. The conformance list runs every
  scenario on both fakes, so a fake that differs from the daemon fails.
- **Two surfaces to keep in step.** A new Python method with no Node method fails the parity test.
  An exclusion row with a reason is the only way past it.
- **Node consumer on another host.** The daemon binds loopback. A consumer on another host needs
  an SSH tunnel until a spec adds auth.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Keep the Python import `antidetect_client`, or rename it to `antidetect_client_python` too? | Answered by A2: rename it. |
| Q2 | Which Node project is the first consumer? | Answered by A3: none. Build and test it. |
| Q3 | Should `GET /api/health` report the version of the client API document, so a client can warn on a mismatch? | Answered by A4: no. |
| Q4 | Publish both releases on GitHub when the build is done, or keep them local? | Answered by A5: build locally, and publish on the user's go. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the clients are `antidetect-client-python` and `antidetect-client-node`. This sets D1 and D2. |
| A2 | The owner decided: the import name changes to `antidetect_client_python`. |
| A3 | The owner decided: the Node client is built and tested with no named consumer. |
| A4 | The owner decided: the Q3 default holds. The health route does not report an API version. |
| A5 | The owner decided: the Q4 default holds. Both releases are built locally. The GitHub releases and every push wait for the owner, so R3 is deferred. |
| A6 | The owner decided: agents build the spec end to end. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Each client's folder, distribution name and release tag follow `antidetect-client-<language>`. | The package metadata and both build scripts name the scheme. | merged |
| D2 | The wheel `antidetect-client-python` 0.6.0 installs in a clean venv, `import antidetect_client_python` gives every 0.5.0 public name, and `import antidetect_client` fails. | The gate's wheel test. | merged |
| R1 | No file outside settled specs names the old Python folder or the old build script, and leak-test passes against the renamed package. | A grep in the gate, and the leak-test tests. | merged |
| D3 | The Node tarball installs into an empty project with no runtime dependency, loads through `import` and `require` on Node 22, and its types resolve. | The gate's tarball install test. | merged |
| D4 | Every Python public name and method has a Node counterpart or an exclusion row with a reason, and the error codes map to the same error classes. | The parity test and the error tests. | merged |
| D5 | `contracts/openapi/client-api.json` is a valid OpenAPI 3.1 document of the client routes, and the gate fails when it is stale. | The freshness check and an OpenAPI validator in the gate. | merged |
| D6 | Both clients fail their coverage test when the document has a tool that they neither cover nor exclude. | The coverage test with a test-only tool. | merged |
| D7 | Each Node result type and its `@antidetect/contracts` type accept each other. | The type test under `tsc --noEmit`. | merged |
| D8 | Every scenario ID has one test in each client, and both suites pass on `FakeSession` and on the fake-engine daemon. | The conformance check and both suites in the gate. | merged |
| D9 | The Node build script writes the tarball and `SHA256SUMS`, and refuses a dirty tree and an untagged HEAD. | Script tests in the gate. | merged |
| D10 | The Python client is at 0.6.0 and the Node client at 0.1.0, each with its own version field. | The package metadata. | merged |
| D11 | `docs/clients.md` gives the steps to add a language, and both READMEs give the install line from the release. | Read the documents. | merged |
| R2 | The Node client drives the real engine through a cross-origin click, a popup and a response wait, and the ephemeral profile is gone after close. | L1. | proven |
| R3 | The releases `antidetect-client-python-v0.6.0` and `antidetect-client-node-v0.1.0` hold their file and `SHA256SUMS`. Deferred by the user (A5). | `gh release view` for each tag. | pushed |
| R6 | A Python script drives a real daemon through the 0.6.0 wheel on a local page. | L2. | proven |
