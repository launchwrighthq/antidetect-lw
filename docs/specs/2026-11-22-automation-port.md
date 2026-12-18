# Playwright and Puppeteer access per profile

Date: 2026-11-22
Status: approved

A user who owns Playwright or Puppeteer scripts cannot point them at a profile today. The product
removed the DevTools port on purpose, because a page can detect it. The only automation path is
the private engine endpoint behind the MCP tools and the HTTP tool route. The user approved an
opt-in path, turned on per profile.

This spec delivers:

1. **A per-profile switch, off by default.** With the switch off, a launch is the same as today:
   no DevTools switch on the engine command line, no listening port and no CDP in the browser.
2. **A CDP endpoint for each launch of a profile with the switch on.** The core bridges the
   engine's DevTools pipe to a WebSocket on its own loopback listener, behind a secret per launch.
   `playwright.chromium.connectOverCDP(...)` and `puppeteer.connect({browserWSEndpoint})` accept it.
3. **The endpoint in every reply that lists the profile.** The launch reply, the profile summary
   and the MCP `list_profiles` result carry it while it is open.
4. **Guard rails.** A warning in the editor, a chip on the tile while the endpoint is open, a
   filter that refuses fingerprint overrides, and human input for script clicks and typing.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row of the feature table:

| # | Feature | What it is |
|---|---|---|
| 10 | Playwright or Puppeteer compatibility | Let existing scripts drive a profile, turned on per profile |

### 1.2 Acting accounts

The consumer is a script on the same host as the core: Playwright, Puppeteer, or a tool built on
them. The synthetic checks use a local probe page and no account. The live case (3.4) reads public
detection sites with no account and no login. A live case is not permission to use any account.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Engine command | `buildRealEngineCommand` (`app/engine-host/src/engineCommand.ts`) passes `--antidetect-ipc-socket` and no `--remote-debugging-*` switch. | No way to open a DevTools channel for one profile. |
| Process spawn | `childProcessSpawner` (`app/engine-host/src/processSpawner.ts`) gives the engine stdio `["ignore", log, log]`. | No file descriptors 3 and 4 for a DevTools pipe. |
| Private endpoint | The engine serves `contracts/src/engine-ipc.md` on the unix socket, one client at a time (agent-control D1, D2). `dispatchGesture` replays planned input into the view handler (agent-control D6). | `listTabs` gives no DevTools target id, so a CDP target cannot map to a `TabId`. |
| Profile options | `ProfileOptions.automation` (`contracts/src/profileOptions.ts`) holds `allowAgents` and three `connectors` booleans, stored in `profile_options` (`contracts/db/app-schema.sql`). The core stores these values and no runtime path reads them. | No CDP option. |
| Editor | `AutomationGroup.tsx` shows Agent control (the MCP endpoint and Allow agents) and Connectors. "Playwright MCP" there means the MCP tools, not CDP. | No CDP section, no warning. |
| Launch reply | `LaunchAck` (`app/core/src/dto.ts`) is `{ sessionId, display }`. | No endpoint. |
| Profile summary | `ProfileSummary` (`app/core/src/profileReadModel.ts`) carries `display` and the tile fields. | No endpoint, no tile chip. |
| MCP list | `list_profiles` returns `id`, `name`, `focused`, `engine` (`app/core/src/mcpTarget.ts`). | No endpoint. |
| HTTP listener | Fastify on `127.0.0.1:4765` (`DEFAULT_HTTP_PORT`, `app/core/src/config.ts`). No Host or Origin check, no auth. | No WebSocket route. |
| `navigator.webdriver` | `Navigator::webdriver` returns the device profile value when the config carries `navigator.webdriver` (`engine/build/integrate.py`). No core config sets that key. Patch 0016 keeps its other rules as an `IMPLEMENT` comment. | With `--remote-debugging-pipe`, stock Chromium 141 sets the `AutomationControlled` runtime feature (`content/child/runtime_features.cc`), and `navigator.webdriver` reads true. |
| `Runtime.enable` side effects | Not hidden. Patch 0016 names the rule and compiles nothing for it. | A script that calls `Runtime.enable` is detectable. |

### 1.4 Related specs

This spec continues [the browser spec](2026-11-17-antidetect-browser.md) and
[the agent control spec](2026-11-20-agent-control-real-engine.md).

| Earlier row | Change in this spec |
|---|---|
| Browser spec D7: "never the public CDP endpoint" | Stays the rule for every profile with the switch off. A profile with the switch on opens CDP on the user's explicit choice (D1 here). The MCP tools and the private endpoint keep D7 in both cases. |
| App spec D26: "Re-exposing raw CDP" rejected | Narrowed: raw CDP stays off by default and per profile. D26's one MCP endpoint is unchanged. |
| Agent-control D1, rejected option "a CDP bridge on `--remote-debugging-port` or `--remote-debugging-pipe`" | Still rejected for the agent path. This spec adds the pipe bridge as a separate, opt-in path for user scripts (D2). |
| Agent-control 3.1 step 5: the DevTools port came out of the engine command | Unchanged. A profile with the switch off adds no DevTools switch. |

Sibling specs of 2026-11-22 that touch this one:

- [Team features](2026-11-22-team-sharing.md) owns users, roles and any non-loopback API. This
  spec keeps the endpoint on loopback.
- [Profile backup and transfer](2026-11-22-profile-backup-transfer.md) owns the archive. The CDP
  switch travels as one boolean of `ProfileOptions`. No secret exists to export.
- [Window synchronizer](2026-11-22-window-synchronizer.md) and
  [profile warm-up](2026-11-22-profile-warmup.md) drive input through the private endpoint. They
  do not use CDP.
- While a sync runs, the CDP bridge refuses the input and navigation methods of a script on each
  sync profile with `sync_active` (window-synchronizer 2.11).

### 1.5 Exclusions

- Selenium through chromedriver attach (D11).
- A CDP facade in the core with no real CDP in the engine (D2, rejected option c).
- Hiding the `Runtime.enable` side effects in the engine (Q2).
- More than one CDP client at a time on one profile (D4, Q4).
- An endpoint reachable from another machine (Q6, team-sharing owns any remote API).
- A CDP endpoint on the fake engine (D12).
- `browser.newContext()` and other second identities inside one profile (D8).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | `ProfileOptions.automation.cdp` holds `enabled` (default false) and `humanInput` (default true). Off, the launch is unchanged. See 2.2. | The owner decided on a switch per profile. Off keeps every profile as clean as today. | A global setting (one script opens every profile). On by default (adds a signal to profiles that never run a script). |
| D2 | The engine runs with `--remote-debugging-pipe`, and the core owns file descriptors 3 and 4. See 2.3. | No listener in the browser process, and only the core holds the channel. | (a) `--remote-debugging-port` on 127.0.0.1 with a token proxy: Chrome's server has no auth, so any local process skips the token, and a page can probe the port. (c) A CDP facade over the private endpoint: Playwright needs `Runtime` remote objects and execution contexts, a second V8 inspector. |
| D3 | The core serves the endpoint on its own HTTP listener: `ws://127.0.0.1:<port>/cdp/<profileId>/<token>`, and `/json/version` under the same path. The token is 32 random bytes per launch, in memory only. See 2.4. | No new listening port on the machine. Both clients take a URL with the token in its path. | A dedicated port per profile (one more listener to probe). A token in a header only (`puppeteer.connect` with `browserWSEndpoint` takes a URL). |
| D4 | The upgrade needs a loopback peer, a loopback `Host`, no `Origin` header and the token (constant-time compare). One client at a time; a second gets 409. See 2.4. | A web page's WebSocket always sends `Origin`, and DNS rebinding sends a foreign `Host`. One client keeps the session reset simple. | Trust the token alone. Several clients through id rewriting (Q4). |
| D5 | Every launch config carries `navigator.webdriver: false`. See 2.5. | The engine already reads this key before the `AutomationControlled` feature that the pipe switch turns on. | An engine patch that drops the pipe from `runtime_features.cc`: one more patch to rebase on each release. |
| D6 | With `humanInput` on, the core maps CDP `Input.*` calls to planned gestures through the private endpoint. See 2.6. | A Playwright click becomes a human path, dwell and timing, through the view handler. | Pass-through only: one straight `mousemove`, zero dwell, a different event path (agent-control D6). |
| D7 | When the client disconnects, the core detaches every session it attached and turns off auto-attach and discovery. `cdp.connected` drives a tile chip. See 2.7. | No DevTools session stays on a page after the script ends. The user sees when a script holds the profile. | Leave sessions to Chrome (Playwright's auto-attach state lives on the browser session, which the core keeps). |
| D8 | The core refuses CDP methods that override a fingerprint surface or open a second identity. The error names the client option to use. See 2.8. | A script's override contradicts the device config, and a new context has other cookies. | Pass every method (one `newContext()` gives the profile a 1280 x 720 viewport and no cookies). |
| D9 | The editor gets a "Playwright and Puppeteer" section under Connectors, with the switch, a warning, the human input switch and the endpoint. It does not depend on Allow agents. See 2.10. | CDP is a separate path from the MCP tools. Allow agents is stored and enforced nowhere today. | A fourth connector under Allow agents (ties a working switch to one that does nothing). |
| D10 | `LaunchAck`, `ProfileSummary` and `list_profiles` carry `cdp`: `{ wsEndpoint, httpEndpoint, connected }`, or null. See 2.9. | A script finds the endpoint from the call it already makes. | A separate endpoint route (one more call, and the summary still needs the chip state). |
| D11 | Selenium through chromedriver attach is not built. See 2.11. | `debuggerAddress` takes `host:port` only, so it needs a dedicated port with no secret. | A per-profile port with no token (Q1). |
| D12 | On the fake engine, `cdp` is null and the editor says so. | The fake engine speaks the private contract, not CDP. | A CDP stub in the fake engine (tests a fake, not Chrome). |
| D13 | The `Runtime.enable` side effects stay visible in this spec. The editor warns about them. | Playwright 1.65.1 calls `Runtime.enable` on every frame session. Hiding it changes console events for every client. | An engine patch now (Q2). A CDP rewrite that drops `Runtime.enable` (breaks Playwright's execution contexts). |

### 2.2 The per-profile switch (D1)

`AutomationConfig` gains `cdp: { enabled: boolean; humanInput: boolean }`. The defaults are
`enabled: false` and `humanInput: true`. `profile_options` gains two columns:
`automation_cdp INTEGER NOT NULL DEFAULT 0` and `automation_cdp_human_input INTEGER NOT NULL
DEFAULT 1`. `app/profiles/src/db.ts` adds missing columns with `ALTER TABLE` when it opens the
database, so an existing profile reads the switch off.

A change of the switch applies at the next launch. A running profile keeps the endpoint state it
launched with. The editor says so under the switch while the profile runs.

| Switch | Engine command line | Core route | Page sees |
|---|---|---|---|
| Off | As today: no `--remote-debugging-pipe`, no `--remote-debugging-port` | `/cdp/<id>/...` answers 404 `cdp_off` | As today |
| On, no client | `--remote-debugging-pipe` | Open, with the token | As today: `navigator.webdriver` false (D5), no DevTools agent in any renderer |
| On, client connected | `--remote-debugging-pipe` | Busy for other clients | What the script does: `Runtime.enable` effects (D13), its own script injections |

### 2.3 Transport options and their detection signals (D2)

The three options of the brief, with the signals a page or a local process can read:

| Signal | (a) `--remote-debugging-port` on 127.0.0.1, token proxy in the core | (b) `--remote-debugging-pipe`, core bridge (chosen) | (c) CDP facade in the core over the private endpoint |
|---|---|---|---|
| Listening port in the browser process | Yes. A page can time requests to it; a fixed port such as 9222 is cheap to probe. | None. | None. |
| Who can connect | Any local process, around the token: Chrome's DevTools HTTP server has no auth. | Only the core, which holds fds 3 and 4. | Only the core. |
| `navigator.webdriver` | False for a fixed port. True for port 0 (`runtime_features.cc`). | True in stock 141 (`AutomationControlled`). D5 sets it false through the device config. | False. |
| Side effects with no client | None in a page: no session attaches until a client asks. Not measured in this repo. | None in a page, for the same reason. The "On, no client" check measures it. | None. |
| Side effects with a client | The client's CDP calls: `Runtime.enable` console previews, injected scripts, emulation. | The same, minus the methods D8 refuses. | Only what the facade implements. |
| Browser lifetime | Independent of the core. | Chrome closes when the pipe closes (`CloseBrowserSoon` in `remote_debugging_server.cc`). | Independent of the core. |
| Playwright and Puppeteer support | Full. | Full. Playwright itself launches Chromium with `--remote-debugging-pipe` (`defaultArgs` in playwright-core 1.65.1). | Partial and fragile. `connectOverCDP` needs `Target.setAutoAttach` with flat sessions, `Runtime` execution contexts, `Runtime.callFunctionOn` with object handles and `Page.createIsolatedWorld`. Each release changes the set. |

Option (b) is the only one with no browser-side listener and no unauthenticated door. Its one
extra signal, `navigator.webdriver`, has a fix in the existing device config path (2.5).

The engine host adds `--remote-debugging-pipe` only when `RealEngineParams.cdp` is true. The
spawner then passes stdio `["ignore", log, log, "pipe", "pipe"]`: the engine reads commands on
fd 3 and writes replies on fd 4, one JSON message per NUL byte. Node creates these pipes on
Linux, macOS and Windows, as Playwright does.

### 2.4 The endpoint and its guards (D3, D4)

The core registers two routes on its existing Fastify listener:

| Route | Answer |
|---|---|
| `GET /cdp/:profileId/:token/json/version` | `{ "Browser", "Protocol-Version", "User-Agent", "webSocketDebuggerUrl" }`. `Browser` and `User-Agent` come from the profile's device config, so a script reads the spoofed values. |
| `GET /cdp/:profileId/:token` with `Upgrade: websocket` | The CDP session. Each text frame is one CDP message to the pipe, and each pipe message is one text frame back. |

Every request to these routes passes these checks, in this order:

| Check | Refusal |
|---|---|
| The peer address is loopback (127.0.0.1 or ::1). | 403 `cdp_not_loopback` |
| `Host` is `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`. | 403 `cdp_bad_host` |
| No `Origin` header. Node clients (`ws`) send none; a browser page always sends one. | 403 `cdp_origin_refused` |
| The profile runs with the switch on. | 404 `cdp_off` |
| The token matches, compared with `safeEqual`. | 404 `cdp_off`, the same answer, so a guess learns nothing |
| No other client holds the endpoint. | 409 `cdp_busy` |

The token is 32 bytes from `crypto.randomBytes`, base64url. It lives in the session object of the
session manager and dies with the launch. A stop, a crash or a Show (hidden-display D6) ends it,
and the next launch gets a new one. The core never writes the token to a file or a log line. A
log line names the endpoint as `/cdp/<profileId>/<redacted>`.

The core HTTP API has no auth today, so a local process that can call `GET /api/profiles` can read
the token. The token keeps web pages and guessing out. It adds no barrier against a local process
that the API already trusts. Team-sharing owns API auth.

Instance rule: the endpoint belongs to one engine process, a child of the one core on that
machine. The session manager already holds sessions in process memory for this reason. A second
core cannot hold the pipe, so no state needs a shared store.

### 2.5 `navigator.webdriver` (D5)

`--remote-debugging-pipe` maps to `EnableAutomationControlled` in `content/child/runtime_features.cc`
of Chromium 141.0.7390.54. `Navigator::webdriver` reads the device profile first, so a config with
`navigator.webdriver: false` returns false for every launch.

The core adds `navigator.webdriver: false` to the device config of every launch, also with the
switch off. One config shape for both cases keeps the "off is unchanged" check simple. The same key
also wins over a CDP `Emulation.setAutomationOverride`, which D8 refuses anyway.

`DeviceConfig.navigator` gains the optional `webdriver: boolean`. The fake engine's
`readFingerprint` echoes it.

### 2.6 Human input for script clicks and typing (D6)

#### How the two inputs compare

| Aspect | Playwright and Puppeteer default input (CDP `Input.*`) | In-engine human input (`dispatchGesture`) |
|---|---|---|
| Pointer path | `mouse.move` defaults to `steps: 1`: one `mousemove` straight to the target. | A curved path with variable speed and an overshoot (`humanMousePath.ts`). |
| Click target | The element box center, computed by the client. | The element box center (`centerOf` in `automationClient.ts`). |
| Press dwell | `click` defaults to `delay: 0`: press and release back to back. | A human dwell. |
| Typing | `type` and `pressSequentially` default to `delay: 0`. `fill` sends `Input.insertText`: text with no key events. | Per-key dwell and flight times (`humanKeyTiming.ts`). |
| Scroll | `DOM.scrollIntoViewIfNeeded` before a click: a scroll with no wheel events. `mouse.wheel` sends one wheel event. | Wheel steps with phases (`humanScroll.ts`). |
| Event path in Chrome | `RenderWidgetHostImpl::Forward*Event`, which skips the view handler (agent-control D6). | Replayed into the view handler, as OS input arrives. |
| `isTrusted` | true | true |
| Focus | Playwright turns on focus emulation unless `noDefaults: true`. | The driven tab keeps real focus for 30 s after a gesture (agent-control D7). |

#### What the core routes

The core sits between the client and the pipe, so it can route input. With `humanInput` on, the
core answers these methods itself and sends no `Input.*` call to the engine:

| CDP call | Gesture through the private endpoint |
|---|---|
| `Input.dispatchMouseEvent` `mouseMoved` | `pointer` `move` along a planned path from the last pointer position of that tab. The reply comes after the last sample. |
| `mousePressed`, then `mouseReleased` with no move between | `click` (or `doubleClick` for `clickCount: 2`) at the press point. The press gets its reply at once; the release replies after the gesture. |
| `mousePressed`, moves, `mouseReleased` | `drag` along the buffered moves. The page sees nothing until the release. |
| `mouseWheel` | `scroll` with the planner's steps for the same total delta. |
| `Input.dispatchKeyEvent` `keyDown`, then `keyUp` of one key | One `keys` stroke with planned dwell and flight. |
| `Input.insertText` | A `keys` gesture of each character, with planned timing. A character with no key goes in as inserted text, as the MCP `type` tool does. |
| `Input.dispatchTouchEvent` `touchStart`, then `touchEnd`, on a touch device config | A tap (agent-control D8). |

The core maps a CDP session to a tab through the target id. `listTabs` gains `targetId`, the
DevTools target id of each tab, only on a launch with the switch on. On a launch with the switch
off, the engine makes no DevTools call to compute it.

Each gesture runs on the tab's lane of the tool dispatcher (python-client D2). A CDP click and an
MCP click on one tab therefore queue, and no call fails with `gesture_in_progress`.

These calls pass to the engine unchanged, also with `humanInput` on: a key with a modifier other
than Shift, `Input.dispatchDragEvent`, `Input.synthesizeTapGesture` and the other `Input.*`
methods. `DOM.scrollIntoViewIfNeeded` also passes: it is a programmatic scroll, and the warning
names it.

With `humanInput` off, every `Input.*` call passes to the engine unchanged.

### 2.7 Session hygiene and the connection state (D7)

The core keeps one browser session on the pipe for the life of the launch. A client's settings
on that session, such as `Target.setAutoAttach`, stay after the client leaves. When the WebSocket
closes, the core therefore sends, in this order:

1. `Target.detachFromTarget` for each `sessionId` that the client attached.
2. `Target.setAutoAttach` with `autoAttach: false`.
3. `Target.setDiscoverTargets` with `discover: false`.
4. `Browser.setDownloadBehavior` with `behavior: "default"`.

The core uses message ids from 2^30 + 1 to 2^31 - 1 for its own calls, and refuses a client id
above 2^30, so the two never collide. Chrome refuses an id at or above 2^31 with "Message must
have integer 'id' property" (measured on the stock Chromium of playwright-core 1.65.1).
After step 1, no renderer of the profile has a DevTools agent attached.

`cdp.connected` is true from the upgrade to the close. The tile shows a warn chip: "CDP open" while
the endpoint is open, and "CDP in use" while a client is connected (2.10).

### 2.8 The fingerprint guard (D8)

The core answers these methods with a CDP error and does not forward them. The error message names
the client option that avoids the call.

| Method | Why | Message names |
|---|---|---|
| `Target.createBrowserContext` | A second context has other cookies and gets Playwright's default 1280 x 720 viewport. | `browser.contexts()[0]` (Playwright), `browser.defaultBrowserContext()` (Puppeteer) |
| `Emulation.setDeviceMetricsOverride` | Contradicts `screen` and `window` of the device config. | `defaultViewport: null` (Puppeteer), `noDefaults: true` (Playwright) |
| `Emulation.setUserAgentOverride`, `Network.setUserAgentOverride` | Contradicts the spoofed User-Agent and client hints. | No `userAgent` option |
| `Emulation.setTimezoneOverride`, `Emulation.setLocaleOverride`, `Emulation.setGeolocationOverride` | The engine already holds these overrides from the config. | The profile's own settings |
| `Emulation.setHardwareConcurrencyOverride`, `Emulation.setTouchEmulationEnabled`, `Emulation.setEmitTouchEventsForMouse` | Contradict the device config. | The profile's own settings |
| `Emulation.setFocusEmulationEnabled` | A page reads focus that a person does not have. | `noDefaults: true` (Playwright) |
| `Emulation.setAutomationOverride` | Sets `navigator.webdriver`. | None |

Playwright 1.65.1 sends `Emulation.setFocusEmulationEnabled` on each main frame unless
`connectOverCDP` gets `noDefaults: true` (`FrameSession._initialize` in playwright-core). The
editor's warning and the docs give both connect calls:

```js
const browser = await playwright.chromium.connectOverCDP(wsEndpoint, { noDefaults: true });
const page = browser.contexts()[0].pages()[0];
```

```js
const browser = await puppeteer.connect({ browserWSEndpoint: wsEndpoint, defaultViewport: null });
```

### 2.9 The API (D10)

`cdp` is `{ wsEndpoint: string; httpEndpoint: string; connected: boolean }`, or null.

| Surface | Field |
|---|---|
| `POST /api/profiles/:id/launch` reply (`LaunchAck`) | `cdp` |
| `POST /api/profiles/:id/show` reply | `cdp`, with the new token of the new launch |
| `GET /api/profiles`, `GET /api/profiles/:id` (`ProfileSummary`, `ProfileDetail`) | `cdp` |
| MCP `list_profiles` (`ProfileInfo`) | `cdp` |

`httpEndpoint` is `http://127.0.0.1:<port>/cdp/<profileId>/<token>`. A client that takes an HTTP
endpoint, such as `connectOverCDP("http://...")`, reads `/json/version` under it. `cdp` is null for
a profile with the switch off, a profile that does not run, and every profile on the fake engine.

The `list_profiles` description gains one sentence: "cdp is the DevTools endpoint of a profile
with Playwright and Puppeteer access on, or null."

### 2.10 Editor and tile (D9)

| Today | Target |
|---|---|
| The capture of the shipped Automation group is not kept in the repository. | ![The board: the Automation group with the switch off, on while stopped, and on while running](assets/2026-11-22-automation-port/editor-automation.svg) |
| ![A running tile: running, no proxy, trust n/a](assets/2026-11-22-automation-port/today-tile-running.png) | ![The board: a running tile with CDP open and with CDP in use](assets/2026-11-22-automation-port/tile-cdp.svg) |

The Today picture is a headless capture of 2026-11-22: core on the fake engine with a temporary
data folder on port 4990, vite on port 4995, Chrome headless. The board script is
`2026-11-22-automation-port-boards.py`.

| Built tile |
|---|
| ![Two built running tiles: CDP open and CDP in use](assets/2026-11-22-automation-port/built-tile-cdp.png) |

The built picture is a headless capture of 2026-11-23 on vite port 5415 with a stubbed core
client. The fake engine never opens an endpoint, so a stub gives the running states.

| Element | Component | Note |
|---|---|---|
| Section "Playwright and Puppeteer" | `Section` (`ui/layout.tsx`) | Under Connectors. |
| "Open a CDP endpoint at launch" | `SettingRow` and `Switch` | Help text changes with the state. |
| Detection warning | `Banner` tone `warn` | Shown while the switch is on. |
| "Human input for script clicks and typing" | `SettingRow` and `Switch` | Shown while the switch is on. |
| Endpoint row | `SettingRow`, a `.mono` value, `Button` "Copy", `Chip` tone `warn` | "Launch the profile to open its endpoint." while stopped. "The fake engine has no CDP endpoint." on the fake engine. |
| Tile chip "CDP open", "CDP in use" | `Chip` tone `warn` (`ProfileTile.tsx`) | After the trust chip, only while `cdp` is not null. |

The warning text: "Pages can detect a connected script. Playwright and Puppeteer call
Runtime.enable on every page, and their own clicks and typing have no human timing. Keep human
input on. Connect with noDefaults: true (Playwright) or defaultViewport: null (Puppeteer)."

### 2.11 Selenium (D11)

chromedriver attaches to a running Chrome through `goog:chromeOptions.debuggerAddress`, a
`host:port` with no path. It then reads `/json/version` and `/json/list` at the root of that port.
The token of D3 has no place in that address. A Selenium attach therefore needs one more listener
per profile with no secret, which breaks D4. Selenium users can drive the profile through the
Python client or through Playwright. Q1 asks whether to build the port anyway.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains the two columns of 2.2. `db.ts` adds them on open. No data
   moves, and no existing profile changes.
2. `contracts/src/profileOptions.ts`, `app/ui/src/api/types.ts`: `AutomationConfig.cdp` with the
   defaults of D1.
3. `contracts/src/deviceConfig.ts`: optional `navigator.webdriver`. The core sets it false on every
   launch (D5).
4. `contracts/src/engine-ipc.md`, `engineIpc.ts`: `listTabs` gains `targetId` on a CDP launch.
   The engine override fills it from the tab's DevTools target id. The fake engine omits it.
5. `app/engine-host`: `RealEngineParams.cdp`, the pipe switch and the two extra stdio pipes. The
   `EngineProcessHandle` exposes the pipe streams.
6. `app/core`: the routes and guards of 2.4, the input routing of 2.6, the reset of 2.7 and the
   guard of 2.8, each in its own file. The WebSocket server comes from `@fastify/websocket`, a new
   pinned dependency.
7. No environment variable. The endpoint uses the core's own host and port.

### 3.2 Documentation

- `docs/architecture.md`: the CDP path, from client through the core bridge to the pipe, beside the
  private endpoint path.
- `contracts/src/engine-ipc.md`: `targetId` in `listTabs`.
- The operator help of the editor section: both connect snippets of 2.8, and the warning.
- `engine/channel.md`: the engine runs with `--remote-debugging-pipe` only for a profile with the
  switch on.

### 3.3 Synthetic checks

Every check with a real engine runs headless or in a private Xvfb, never on the user's desktop.
The probe page `engine/build/cdp-probe.html` reports `navigator.webdriver`, whether a stack getter
on an `Error` passed to `console.debug` ran, the `cdc_` and `__playwright` globals, and every
`mousemove`, `mousedown`, `mouseup`, `keydown` and `keyup` with its time. `engine/build/verify-cdp-port.sh`
runs the real-engine cases.

| Case | Required observation |
|---|---|
| Off launch | The engine command line has no `--remote-debugging-pipe` and no `--remote-debugging-port`. `ss -ltnp` lists no socket of the engine pid. `GET /cdp/<id>/x/json/version` answers 404 `cdp_off`. |
| Off probe | The probe reads `webdriver` false, the stack getter not called, no automation globals. The result matches a run on `main` before this change. |
| On, no client | The probe reads the same as the off probe. `/json/version` answers 200 with the device User-Agent. |
| Playwright connect | Stock playwright-core 1.65.1, `connectOverCDP(wsEndpoint, { noDefaults: true })`: `goto`, `click` and `fill` on the probe page succeed. The probe reports the stack getter called, which proves the probe detects `Runtime.enable` (D13). |
| Puppeteer connect | `puppeteer.connect({ browserWSEndpoint, defaultViewport: null })`: `goto`, `click` and `type` succeed. |
| HTTP endpoint | `connectOverCDP(httpEndpoint, { noDefaults: true })` connects through `/json/version`. |
| Guards | A wrong token gets 404, a request with `Origin: https://example.com` gets 403 `cdp_origin_refused`, `Host: evil.test:4765` gets 403 `cdp_bad_host`, and a second client gets 409 `cdp_busy`. |
| Human input on | A Playwright `click` gives the probe more than five `mousemove` events before `mousedown`, and `mouseup` 30 ms or more after `mousedown`. `fill("abc")` gives three `keydown` and `keyup` pairs. |
| Human input off | The same `click` gives one `mousemove`, and `fill("abc")` gives no key events. |
| Lane order | A CDP click and an MCP `click` sent at once on one tab both succeed, one after the other. |
| Disconnect reset | After the client closes, `Target.getTargets` through the core's own session reads `attached: false` for every page target. |
| Fingerprint guard | `browser.newContext()` fails with a message that names `browser.contexts()[0]`. Puppeteer's default `connect` (800 x 600 viewport) fails with a message that names `defaultViewport: null`. |
| Token lifetime | After a stop and a new launch, the old URL gets 404 and the new reply carries a new token. No file under the data folder and no log line holds either token. |
| Hidden display | A hidden launch with the switch on opens the endpoint, and the Playwright connect case passes. |
| API surfaces | The launch reply, `GET /api/profiles` and MCP `list_profiles` carry the same `cdp`. Each is null with the switch off and on the fake engine. |
| Editor and tile | UI tests: the section, the warning and the endpoint row follow the states of the board. The tile chip shows only while `cdp` is not null. |

Gate: `bash tools/verify.sh`. This document: `ah spec render docs/specs/2026-11-22-automation-port.md`.

### 3.4 Live qualification

- **L1. Detection sites with the switch off and on.** One throwaway profile, no proxy, no account,
  on a Linux host in a private Xvfb with the compiled engine. Three runs of CreepJS,
  bot.sannysoft.com, BrowserScan bot detection and Pixelscan: switch off; switch on with no
  client; switch on with Playwright connected, `noDefaults: true` and human input on. Record each
  result with its date beside the 2026-11-20 paired run of the agent control spec. The off run and
  the no-client run must match that baseline.

### 3.5 Risks

- **`Runtime.enable` is visible.** Any script that connects is detectable by the stack getter
  trick. The warning says so, and the L1 third run measures what the sites read. Q2 holds the fix.
- **Human input is slow for long text.** Typing 500 characters with human timing takes longer than
  Playwright's default 30 s action timeout. The docs tell the user to raise `timeout` or turn human
  input off for that call.
- **A core exit closes the browser.** Chrome closes when the pipe closes. A profile with the switch
  on does not outlive its core. The editor help says so.
- **Client releases change.** A new Playwright or Puppeteer release can call a method that D8
  refuses at connect. The connect checks pin playwright-core 1.65.1 and a Puppeteer version, and a
  bump reruns them.
- **The hidden display wrapper.** A hidden launch must keep fds 3 and 4 open through its wrapper.
  The hidden display check covers it.
- **The token is readable by local processes.** The core API has no auth (2.4). A local process
  that the API trusts can drive the profile with or without CDP.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Build a Selenium attach, with a per-profile port that has no secret? | Not built. |
| Q2 | Patch the engine so that `Runtime.enable` gives no console previews of page objects? Playwright's `console` events would lose argument previews. | Not in this spec. The warning stands. |
| Q3 | Keep human input on by default? | On. |
| Q4 | Allow several CDP clients at once on one profile? | One client. A second gets 409 `cdp_busy`. |
| Q5 | Refuse `Emulation.setFocusEmulationEnabled`, so Playwright needs `noDefaults: true`? | Refuse, with the message naming `noDefaults: true`. |
| Q6 | Allow the endpoint on a non-loopback address for another machine? | Loopback only. Team-sharing decides remote access. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, built on a Linux host. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

| Row | Case of `verify-cdp-port.sh` | Result |
|---|---|---|
| R1 | Off launch: no DevTools switch, no listening socket, 404 `cdp_off` | PASS |
| R2, R7 | Off probe, On with no client: `{"webdriver":false,"stackGetterCalled":false,"automationGlobals":[]}` | PASS. No probe report of a run before this change exists, so the case compared with the fixed values. |
| R4 | Playwright connect (playwright-core 1.65.1), Puppeteer connect (puppeteer-core 25.16.0), HTTP endpoint | PASS |
| R9 | Human input on: 29 moves before mousedown, 74 ms dwell; Human input off: 1 move | PASS |
| R10 | Lane order: the CDP press, then the MCP press, no interleave | PASS |
| R15 | Hidden display: endpoint served, goto, click and fill | PASS |

Two runs in a row gave 15 passed, 0 failed, including Guards, Disconnect reset, Fingerprint guard,
Token lifetime and API surfaces.

R18, live case L1, 2026-11-23, on a Linux host, with the go of A2. The engine was a relink of
main plus unmerged `integrate.py` hooks: a canvas noise trigger and fingerprint consistency hooks.
The file did not change during the run. One throwaway profile `l1-detection-check`, device
`dell-xps-15-9530-win11`, no proxy and no account, ran in a private Xvfb with
`--no-sandbox --ozone-platform=x11 --password-store=basic`. The core and the profile were deleted
after the run.

The switch-off run and the no-client run opened each site with the `navigate` tool. The third run
connected playwright-core 1.65.1 with `connectOverCDP(wsEndpoint, { noDefaults: true })`, human
input on, and opened each site with `page.goto`. Every run took the result with an isolated-world
text read and a browser-side screenshot, as the 2026-11-20 paired run did.

| Site | 2026-11-20 paired run of the agent control spec, no agent | Switch off | On, no client | On, Playwright connected |
|---|---|---|---|---|
| CreepJS | 0% headless, 0% stealth, 38% like headless | One FP ID, 0% headless, 0% stealth, 31% like headless | The same FP ID and scores | The same FP ID and scores |
| bot.sannysoft.com | 4 passed, 0 failed | Top table 11 of 11 passed, WebDriver "missing (passed)". Fingerprint Scanner table 20 of 20 passed. | The same | The same |
| BrowserScan bot detection | Normal | Normal: Webdriver, User-Agent, CDP and Navigator | Normal | Normal |
| Pixelscan fingerprint check | No automated behavior detected; inconsistent: time zone, proxy, masking | No automated behavior detected; inconsistent: "Timezone spoofed" and "Proxy detected". The masking card still read "Collecting Data…" after 30 s. | The same | The same |

The switch-off run and the no-client run read the same on every verdict above. Two CreepJS lines
changed between launches. The WebRTC hash holds the random mDNS host name of each launch. The
`stack` line (the maximum call stack depth) read 10422 with the switch off and 17866 in both later
runs. A local probe page read 17865, 17866 and 20843 within one launch, both with the switch off
and on, so that value changes per page load and not with the switch.

Against the 2026-11-20 baseline, the bot verdicts of all four sites match. CreepJS reads 31% like
headless, against 38% on 2026-11-20. The host, the engine build and the device time zone
differ. The value is the
same in all three runs of today, so the switch does not cause it. With Playwright connected, the
`Runtime.enable` effect of D13 changed no verdict on these four sites.

![BrowserScan bot detection with Playwright connected](assets/2026-11-22-automation-port/l1-playwright-browserscan.png)

![Pixelscan fingerprint check with Playwright connected](assets/2026-11-22-automation-port/l1-playwright-pixelscan.png)

The CreepJS and bot.sannysoft.com screenshots show the host network and locale, so they stay out of the
repository.

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | The owner decided: live case L1 runs with the compiled engine on a private display. The scope does not change. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | A profile with the switch off launches with no DevTools switch, no listening port of the engine and a 404 on its CDP route. | The "Off launch" check passes. | merged |
| R2 | With the switch off, and with it on and no client, the probe page reads the same as on `main` before this change: `webdriver` false, no stack getter call, no automation globals. | The "Off probe" and "On, no client" checks pass. | merged |
| R3 | The switch is per profile, off for new and existing profiles, and applies at the next launch. | A store test reads an old row as off; an editor test saves it on; a launch adds the pipe switch. | merged |
| R4 | A launch with the switch on returns a ws and an http endpoint that stock Playwright 1.65.1 `connectOverCDP` and Puppeteer `connect` accept. | The "Playwright connect", "Puppeteer connect" and "HTTP endpoint" checks pass. | merged |
| R5 | The endpoint refuses a non-loopback peer or host, any `Origin`, a wrong token and a second client, with the codes of 2.4. | The "Guards" check passes. | merged |
| R6 | Each launch gets a new token, a stop ends it, and no file or log line holds it. | The "Token lifetime" check passes. | merged |
| R7 | `navigator.webdriver` reads false on every launch, with the switch off or on. | The "Off probe" and "On, no client" checks read false. | merged |
| R8 | The launch reply, the profile summary, the profile detail and MCP `list_profiles` carry the same `cdp`, null when no endpoint is open. | The "API surfaces" check passes. | merged |
| R9 | With human input on, script clicks, wheel and typing reach the page as planned human gestures. With it off, they pass unchanged. | The "Human input on" and "Human input off" checks pass. | merged |
| R10 | A CDP gesture and an MCP gesture on one tab queue and both succeed. | The "Lane order" check passes. | merged |
| R11 | After the client disconnects, no page of the profile has a DevTools session attached. | The "Disconnect reset" check passes. | merged |
| R12 | The editor shows the section of the board, with the warning whenever the switch is on. | The "Editor and tile" check passes. | merged |
| R13 | The tile shows "CDP open" while the endpoint is open and "CDP in use" while a client holds it, and no chip otherwise. | The "Editor and tile" check passes, and a capture of the built tile sits beside the board. | merged |
| R14 | The core refuses the methods of 2.8 with a message that names the client option. | The "Fingerprint guard" check passes. | merged |
| R15 | A hidden launch with the switch on serves the endpoint. | The "Hidden display" check passes. | merged |
| R16 | On the fake engine, `cdp` is null and the editor says the fake engine has no endpoint. | An API test and a UI test on the fake engine. | merged |
| R17 | The docs of 3.2 describe the CDP path, `targetId` and both connect snippets. | A reviewer finds each item of 3.2. | merged |
| R18 | Detection sites read the same with the switch off and on with no client as the 2026-11-20 baseline. The run with Playwright connected is recorded. | L1 records the three runs with their date. | proven |
