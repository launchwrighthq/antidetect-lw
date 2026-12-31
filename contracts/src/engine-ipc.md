# Engine automation IPC

The core service drives one engine process over a private IPC. The page cannot
reach it. It is not the public CDP endpoint. This document defines the wire
format. The types live in `engineIpc.ts`. The reference implementation lives in
`engine/fake-engine/`.

## Transport

The transport is a local unix socket on Linux and macOS, and a named pipe on
Windows. The core service creates the socket and the engine connects to it, or
the engine creates it and the core service connects. Either side reads and
writes frames.

A frame is one JSON value on one line, followed by the line delimiter `\n`
(`IPC_LINE_DELIMITER`). A reader splits the byte stream on `\n` and parses each
line as one JSON value. A JSON value never contains a raw newline, so the split
is safe.

## Request and response

The client sends an `EngineRequest`:

```json
{ "id": 1, "method": "navigate", "params": { "url": "https://example.com" } }
```

- `id` is a number the client increments per request.
- `method` is one of `ENGINE_METHODS`.
- `params` matches `EngineRequestMap[method]["params"]`.

The server replies with an `EngineResponse` that carries the same `id`:

```json
{ "id": 1, "ok": true, "result": { "url": "https://example.com" } }
```

A failure carries `ok: false` and an `error`:

```json
{ "id": 1, "ok": false, "error": { "code": "not_launched", "message": "launch first" } }
```

The server answers each request with one response. The client matches a response
to a request by `id`.

## Methods

| Method | Params | Result |
|---|---|---|
| `launch` | `deviceConfig`, `proxy`, `userDataDir`, optional `formFill` | `sessionId`, `removedExtensionData` after an extension purge, and `cookieImport` after a startup cookie import |
| `navigate` | `url` | the loaded `url`, and `status` for an HTTP main document |
| `snapshot` | none | the a11y tree, elements with stable refs, and `focusedRef` when an element holds keyboard focus. A node and its element carry `checked`, `pressed`, `disabled`, `expanded` and `selected` where the state applies |
| `screenshot` | optional `ref`, `clip`, `frameId` | a PNG as base64 |
| `click`, `hover` | `ref`, `humanInput` | `ok` |
| `type` | `ref`, `text`, `humanInput` | `ok` |
| `press` | `ref`, `key`, `humanInput` | `ok` |
| `scroll` | optional `ref`, `deltaX`, `deltaY`, `humanInput` | `ok` |
| `readConsole` | none | the console messages |
| `readNetwork` | none | the network requests |
| `evaluate` | `script`, optional `world`, `frameId` | the script result, marked `kind: "script"`, with the `world` it ran in |
| `readFingerprint` | none | the presented surfaces |
| `close` | none | `ok` |
| `dispatchGesture` | `gesture` | `ok` after the last event of the gesture |
| `armFileChooser` | `paths` | `ok` |
| `fileChooserOutcome` | `waitMs` | `state`, and `files` or `code` |
| `dropFiles` | `ref`, `paths`, `path` | `ok` |
| `getCookies` | optional `urls` | `cookies` |
| `startNetworkCapture` | `NetworkCaptureParams`, every field optional | `startedAt` |
| `stopNetworkCapture` | none | `ok` |
| `readCapturedRequests` | optional `since`, `limit`, `urls` | `requests`, `cursor`, `truncated`, `capturing` |
| `readResponseBody` | `requestId`, optional `offset`, `length` | a `CapturedBody` chunk |
| `armResponseWait` | `url`, optional `method`, `status`, `maxBodyBytes`, `expireMs` | `waitId` |
| `responseWaitOutcome` | `waitId`, `waitMs` | `request` and `body` |
| `setDownloadPolicy` | `policy` (`memory`, `save` or `default`); with `save` also `folder` and optional `filename`, `overwrite`, `maxDownloadBytes`, `acceptDanger` | `policy` |
| `clearDownloadPolicy` | none | `ok` |
| `startDownload` | `url`, and the policy fields of `setDownloadPolicy` when none is armed | `downloadId` |
| `readDownloads` | optional `since`, `limit` | `downloads`, `cursor`, `truncated` |
| `readDownloadBody` | `downloadId`, optional `offset`, `length` | a `DownloadBodyChunk` |
| `waitForDownload` | `waitMs`, optional `since`, `url` | `download` |
| `cancelDownload` | `downloadId` | `ok` |
| `listFrames` | none | `frames` |
| `readFrameEvents` | optional `since`, `limit` | `events`, `cursor`, `truncated` |
| `readLoadState` | none | a `LoadState` |
| `waitForLoadState` | `state`, `timeoutMs`, optional `minNavigationCount` | a `LoadState` |
| `setCookies` | `cookies` | `results`, one per cookie |
| `clearCookies` | optional `domain`, `name` | `removed` |
| `setDialogPolicy` | `action`, optional `promptText`, `minDelayMs`, `maxDelayMs` | `ok` |
| `readDialogs` | optional `since`, `limit` | `dialogs`, `cursor`, `truncated` |
| `listTabs` | none | `tabs`: each tab's `id`, `url`, `title`, `windowId`, `active`, `default`, `kind`, `pinned`, `index` (not on a toolbar popup or a side panel), `extensionId` on an extension surface, `proxyRule` on a tab with a proxy rule and, on a CDP launch, `targetId` |
| `newTab` | optional `url`, optional `window` (default `true`), optional `foreground` (default `false`), optional `proxyRule` | `tab`, the new tab, with `targetId` on a CDP launch |
| `closeTab` | `tab` | `ok` |
| `pinTab` | `tab`, `pinned` | `tab`, as `listTabs` lists it after the change |
| `moveTab` | `tab`, optional `index`, optional `window` (a `windowId` or `"new"`), at least one of the two | `tab`, as `listTabs` lists it after the move |
| `startInputCapture` | none | `startedAt` |
| `readInputEvents` | optional `since`, `limit`, `waitMs` | `events`, `cursor`, `truncated`, `capturing` |
| `stopInputCapture` | none | `ok` |
| `goHistory` | `action` (`back`, `forward`, `reload`) | the committed `url` |
| `getWindowBounds` | optional `window` | `bounds`, `workArea`, `positioned`, `state`, `minimized`, `restoredBounds` |
| `setWindowBounds` | optional `window`, `bounds`, optional `state` (`normal`, `maximized`, `fullscreen`) | `bounds`, `positioned` |
| `setDesktopPresence` | `onDesktop` | `onDesktop` |
| `activateWindow` | optional `window`, `token` | `activated` |
| `setOneWindow` | `enabled`; with `enabled: true` also `barUrl`, `dock`, `appId` | `enabled`, `onDesktop` |
| `setProfileBarKeys` | `enabled` | `enabled` |
| `readProfileBarKeys` | optional `since`, `waitMs` | `events`, `cursor` |
| `loadExtensions` | `folders`: absolute version folders | `loaded`: one `{id, folder}` per extension that the engine enabled. `failed`: one `{folder, message}` per folder that it could not load. |
| `setExtensionAutomation` | `enabled` | `enabled` |
| `listExtensions` | none | `extensions`: one `EngineExtensionInfo` per extension that the engine holds |
| `runExtensionAction` | `extension`, optional `window` | `outcome: "popup"` and `tab`, or `outcome: "clicked"` |
| `openExtensionPage` | `extension`, optional `path`, optional `window` (default `true`) | `tab` |
| `openExtensionSidePanel` | `extension`, optional `window` | `tab` |
| `evaluateExtensionBackground` | `extension`, `script`, `context` (`worker`, `offscreen`) | the `evaluate` result |
| `readExtensionPrompts` | none | `prompts`: each `id`, `extensionId`, `kind`, `permissions`, `origins`, `since` |
| `answerExtensionPrompt` | `id`, `accept` | `accepted` |
| `setExtensionSiteAccess` | `extension`, `access`, `url` with `on_site` | `access` |
| `runExtensionCommand` | `extension`, `command` | `ran: true` |
| `listExtensionMenuItems` | `x`, `y`, optional `frameId` | `items`: each `extensionId`, `id`, `parentId`, `title`, `type`, `checked`, `enabled` |
| `runExtensionMenuItem` | `x`, `y`, `extension`, `item`, optional `frameId` | `ran: true` |
| `unloadExtensions` | `ids` | `unloaded`: the ids that the engine removed. `failed`: one `{id, reason}` per other id. |
| `setExtensionPolicy` | `policy`: extension id to its managed storage values | `ok` |
| `setProxyRoutes` | `routes`: one `{rule, port}` per proxy rule. `domains`: one `{domain, rule}` per domain | `ok` |
| `setTabProxy` | `tab`, `rule` (a rule id or `null`), optional `reload` (default `true`) | `tab`, as `listTabs` lists it after the change |
| `readTabProxyRequests` | optional `since`, `waitMs` | `events`, `cursor` |

Every method in the table above except `launch`, `readFingerprint`, `close`, `getCookies`,
`setCookies`, `clearCookies`, the five tab methods, the three input capture methods, the two
window bounds methods, `setDesktopPresence`, `setOneWindow`, `loadExtensions`, `setExtensionPolicy`, the three proxy route methods, and the extension methods but `runExtensionCommand`,
`listExtensionMenuItems` and `runExtensionMenuItem` also takes the optional `tab`. See
[Tabs](#tabs) and [Extension automation](#extension-automation).

A `navigate` that has not committed or failed after 60 seconds fails with `navigation_failed` and `ERR_TIMED_OUT`.
A failed `navigate` names the `net::ErrorToShortString` value in the message, such as `ERR_NAME_NOT_RESOLVED`.
A committed `navigate` carries `status`, the HTTP status of the main document. A `data:`, `file:` or
`about:` URL has no `status`.

### Tabs

The engine gives each tab an id (`TabId`). The id stays the same for the life of the tab, and the
engine never reuses it. These methods are tab-scoped and take the optional `tab`: `navigate`,
`snapshot`, `screenshot`, `click`, `hover`, `type`, `press`, `scroll`, `evaluate`,
`dispatchGesture`, `armFileChooser`, `fileChooserOutcome`, `dropFiles`, `readConsole`,
`readNetwork`, the six network capture and response wait methods, `listFrames`,
`readFrameEvents`, `readLoadState`, `waitForLoadState`, `setDialogPolicy`, `readDialogs` and
`goHistory`. With no `tab`, a method drives the default tab: the active tab of the last active window. A `tab`
that names no open tab fails with `no_such_tab`. `launch`, `close`, `readFingerprint`,
`getCookies`, `setCookies`, `clearCookies`, the input capture methods, the window bounds
methods and `loadExtensions` are profile-wide.

The MCP server sends a concrete `tab` on every tab-scoped call. A tool call with no `tab` reads
`listTabs` once at its start and takes the tab with `default: true`. Every engine call of that tool
then names that id, so a multi-call tool such as `set_input_files` stays on one tab when another
agent opens or closes a tab meanwhile.

`launch` opens one tab. `newTab` with `window: true` opens the tab in a new window, which becomes
the last active window, so the new tab is then the default tab. `window: false` adds the tab in
the background of the last active window, and the default tab does not change. `window: false`
with `foreground: true` adds the tab as the active tab of the last active window, so the new tab
is then the default tab. `foreground` counts only with `window: false`. A `foreground` that is not
a boolean fails with `invalid_params`. `listTabs` gives `active: true` to the active tab of each
window. It gives `default: true` to exactly one tab: the default tab, which a method with no `tab`
drives. With no normal window left, the default tab is the active tab of the last active popup
window. `newTab` returns the tab as `listTabs` lists it: with `window: true` or
`foreground: true` it is active and the default tab, with `window: false` alone it is neither. A
new tab with no `url` loads `about:blank`.

`targetId` is the DevTools target id of the tab's page. A tab carries it only on a launch with
`--remote-debugging-pipe`, the Playwright and Puppeteer switch of automation-port D2. The core
maps a CDP session to a `TabId` through it. On a launch without the pipe the field is absent, and
the engine makes no DevTools call to compute it. The fake engine never sets it
(automation-port D12).

`closeTab` closes one tab. When it was the active tab of its window, the next tab of that window
becomes active. The only open tab fails with `last_tab`, because closing it would end the session. A tab that a leave-page dialog keeps open fails with
`timeout` and keeps its state.

`listTabs` gives each tab `pinned` and `index`, the zero-based place of the tab in the tab strip
of its window. Every pinned tab of a window comes before every unpinned one. A toolbar popup and a
side panel carry `pinned: false` and no `index`. An engine before the tab pin spec
(`docs/specs/2026-12-16-tab-pin-and-move.md`) gives neither field.

`pinTab` with `pinned: true` puts the tab at the end of the pinned tabs of its window, as the tab
menu item Pin does. `pinned: false` puts it at the first place after the pinned tabs. A tab that
is already in the asked state stays where it is, and the call succeeds. The active tab of the
window stays active, and the page does not reload.

`moveTab` with `index` and no `window` puts the tab at that place in its own window. A `window`
that names the tab's own window does the same. The index clamps: past the end means the end, a
pinned tab stays among the pinned tabs and an unpinned tab after them. With no `index`, the tab
goes to the end of its zone. A `window` that names another normal window moves the tab there, in
the background, at the clamped `index` or at the end. `window: "new"` moves the tab alone into a
new normal window, where it is the active tab, and ignores `index`. A new window opens shown and
not active, as a `newTab` window does. The tab keeps its id, its page, its history and its pinned
state. When the moved tab was the active tab of its old window, the next tab there becomes active.
A window with no tab left closes. The only tab of a window with `window: "new"` stays where it is,
and the call succeeds.

`pinTab` and `moveTab` need a tab of a normal browser window. A toolbar popup, a side panel, a tab
of an extension window and a tab of a popup window fail with `not_normal_window`, and so does a
`window` that names a window that is not a normal window. A `window` that names no open window
fails with `no_such_window`. A move into another window ends the page focus hold of the tab. While
the tab holds a button or a key from a `down` gesture, that move fails with `button_held` or
`key_held` and changes nothing. A `moveTab` with neither `index` nor `window`, or with an `index`
that is not an integer of 0 or more, fails with `invalid_argument`.

With extension automation off, `listTabs` and every tab method leave out a tab whose URL starts
with `chrome-extension://` (profile-extensions spec 2.14). `listTabs` does not list it, and a `tab`
that names it fails with `extension_automation_off`. With it on, `listTabs` lists every extension
surface and each tab method drives it. An extension surface is never the default tab. See
[Extension automation](#extension-automation).

Input to a tab that is not the active tab of its window activates that tab first, as a person who
clicks the tab strip, and waits until its page reads visible. Input is `click`, `hover`, `type`,
`press`, `scroll`, `dispatchGesture` and `dropFiles`. A read, an `evaluate` and a `navigate` do
not activate a tab. A `screenshot` of a tab that is not the active tab of its window fails with
`tab_hidden`.

A `screenshot` answers in 5 s (agent-windows-without-frames spec 2.3). When the window draws no
frame in that time, the call fails with `no_frame`, and the engine drops a copy that arrives later.

The tabs of one window share one input lane, as a person uses one tab of a window at a time. Input
to a tab whose window already replays a gesture on another tab fails with `gesture_in_progress`,
and the other tab stays active. Parallel agents use separate windows. A replay whose tab stops
being the active tab of its window, as when the person switches tabs, stops at once and fails with
`tab_hidden`, so no hidden page gets input. File drops follow the same lane rule, and each drop
keeps its own drag state.

A request of a shared or service worker belongs to no tab. It appears in the network capture of
every tab that captures and whose filters take it, and a response wait of any tab can claim it.
When a tab closes, by `closeTab` or by the person, the engine drops its state at once: its armed
file selection, its capture, its response waits and its dialog history.

| State | Scope |
|---|---|
| Snapshot refs | One tab. A ref used on another tab fails with `no_such_ref`. |
| Console and network buffers | One tab each. |
| Network capture, its ring and its armed response waits | One tab each. A `requestId` or a `waitId` names an entry of its own tab only. |
| Frames, frame events and load state | One tab each. A `frameId` names a frame of its own tab only. |
| Dialog policy and dialog history | One tab each. |
| Armed file selection | One tab. A chooser that another tab opens shows the normal dialog. Closing the tab clears it. |
| Gesture replay and `gesture_in_progress` | One window. Two tabs in two windows replay at the same time; two tabs of one window take turns. |
| Pointer position and element boxes in the engine host | One tab each. A caller that sends no `tab` keeps its own state, which a named tab never reads. |
| Cookies | The profile. Every tab shares one cookie store, for reads and writes. |
| Input capture and its ring | The profile. One capture covers every tab, and each event names its `tab`. |
| Session history | One tab. `goHistory` moves in the history of its own tab only. |
| Window bounds | One window, named by its `windowId`. |

### focusedRef

`Snapshot.focusedRef` is the ref of the element that holds keyboard focus. It is absent when no
element in the tree holds focus. The engine host reads it before `type` and `press`. When it
differs from the target ref, the host clicks the target with a human gesture first.

### evaluate world

`world` is `"isolated"` or `"main"`, and the default is `"isolated"`. The isolated world is a
reserved world that shares the DOM and none of the page globals, so a page cannot observe the
call. `"main"` runs the script in the page world. It reads page globals, and a page can observe
it. The result carries `world`.

### dispatchGesture

`gesture` is one planned `Gesture`: `pointer`, `keys`, `scroll` or `touch`. Pointer and scroll samples are
in viewport CSS pixels, and `offsetMs` counts from the start of the gesture. The engine replays
each sample at its time into the event sink of the profile window, so no OS cursor moves.
`touch: true` turns a click into a tap at the last path point and a scroll into a touch drag. A
gesture that arrives while another one plays in the same window fails with `gesture_in_progress`
(see [Tabs](#tabs)).

A `KeyStroke` takes an optional `modifiers` list of `Control`, `Alt`, `Meta` and `Shift`. The
engine presses each modifier before the key and releases it after, in reverse order. The page
reads each modifier only while its key is down, so `{ key: "a", modifiers: ["Control"] }` selects
the text of the focused field. A stroke with no `modifiers` holds only the Shift that its
character needs.

A key never reaches the page before an earlier pointer event of its tab. The browser can hold a
press while it asks a renderer which frame is under it, as for a press in a cross-site frame, and
it sends a key to the focused frame at once. While the browser holds a pointer event, the next key
or text stroke waits, and the rest of the gesture moves as late. After 6 s of waiting the gesture
fails with `timeout`.

A `PointerGesture` of kind `click`, `doubleClick` or `drag` takes the same optional `modifiers`
list. The engine presses each modifier after the path and before the button press, and releases
it after the button release, in reverse order. The mouse events between carry the modifier flags,
so `{ kind: "click", modifiers: ["Control"] }` on a link opens it in a background tab. Modifiers on
another kind or with `touch: true` fail with `invalid_params`.

A pointer gesture of kind `drag` presses `button` at the first sample, moves through the other
samples with the button held, and releases it at the last sample. The page gets trusted
`pointerdown`, `pointermove`, `pointerup` and the mouse events, with `buttons` set during the
moves. `touch: true` makes it a touch drag. When the page starts its own drag from a `draggable`
element, the engine replays the rest of the path as drag enter, drag over and drop on the tab's
view, and the source gets `dragend` with the drop effect, with no OS drag loop (input-gaps spec
2.11). A zone that refuses the drop ends with drop effect `none`, and the gesture still succeeds.

### Held buttons and keys

A pointer gesture of kind `down` replays its path as moves, then presses `button` at the last
sample and keeps it held after the gesture ends. A pointer gesture of kind `up` replays its path
with the button held, then releases it at the last sample. Every later event of the window carries
the held buttons, so a `move` between the two reads as a drag. A `down` of a held button fails
with `button_held`, and an `up` of a button that is not held fails with `button_not_held`. With
`touch: true`, a `down` is a touch start and an `up` a touch end.

`KeyStroke.type` is `press` (the default), `down` or `up`. A `down` stroke presses the key and
keeps it held across gestures. An `up` stroke releases it. A held modifier key adds its flag to
every later pointer and key event of the window, as a person's held Shift does. A `down` of a held
key fails with `key_held`, and an `up` of a key that is not held fails with `key_not_held`. A
`down` or `up` stroke takes no `modifiers`, and a pointer gesture of kind `down` or `up` takes
none either: both fail with `invalid_params`.

The engine keeps the held buttons and keys per window. It releases them at the last pointer point
in each of these cases (`HELD_INPUT_RELEASE_MS` is 300000):

| Case | Release |
|---|---|
| A primary main-frame commit of the tab of the last held press | Each held button, then each held key in reverse order. |
| The tab of the last held press closes | The state drops with the tab. |
| The automation connection closes | Each held button and key. |
| `HELD_INPUT_RELEASE_MS` with no gesture of the window | Each held button and key. |

### Inserted text

`KeyStroke.text` holds text to commit to the focused element as one IME text. `key` is then the
empty string, and no key event fires. The page reads `beforeinput` and `input` with `inputType`
`insertText`, so a text such as `Tab` inserts the word. A stroke with both a `key` and a `text`
fails with `invalid_params`. The engine host checks for a focused editable element before it
sends the stroke, and fails with `text_input_unavailable` when there is none.

### Touch gesture

A gesture of type `touch` carries `{ fingers: MouseSample[][] }`: one or two fingers, each with two
samples or more. Each finger touches down at its first sample, moves through the others and lifts
at its last one. Another shape fails with `invalid_argument`. The `touch_pinch` and `touch_rotate`
tools send two fingers. The engine host refuses them on a profile with no touch screen with
`touch_unavailable`, and refuses a finger point outside the viewport with `out_of_viewport`.

### File chooser

`armFileChooser` fills a one-shot slot with real file paths. The next file chooser the page
opens takes the slot:

| Chooser | Armed slot | Result |
|---|---|---|
| Open one file | One path | The input gets the file. State `consumed`. |
| Open one file | Two or more paths | The chooser is cancelled and the input stays empty. State `refused`, code `multiple_not_allowed`. |
| Open several files, `showOpenFilePicker` | One or more paths | The page gets every file. State `consumed`. |
| Folder upload, save | Any | The slot stays armed and the normal dialog shows. |
| Any | Empty | The normal dialog shows. |

`fileChooserOutcome` waits up to `waitMs` for the slot to be consumed or refused, then returns
the state and clears the slot. A `consumed` outcome lists each file with its `name` and `size`.
At the deadline the slot clears and the state is `expired`, which the core reports as
`file_chooser_not_opened`. The slot also clears on `close` and when the client disconnects.

### dropFiles

`path` runs from a point on the window edge to the drop zone `ref`. The engine sends a drag
enter at the first sample, a drag over at each further sample and the drop at the last one. The
page gets trusted `dragenter`, `dragover` and `drop` events, and `dataTransfer.files` holds the
files. A target that does not cancel `dragover` fails the call with `drop_rejected`. A mobile
profile fails with `hover_not_supported_on_touch`.

### getCookies

`getCookies` reads the profile cookie store in the browser process. No script runs and no
request goes out. With no `urls` it returns every cookie. With `urls` it returns the cookies a
request to any of them carries. Each `Cookie` has `name`, `value`, `domain`, `path`, `expires`
(seconds since the Unix epoch, `-1` for a session cookie), `httpOnly`, `secure` and `sameSite`.
`httpOnly` cookies are included. A partitioned (CHIPS) cookie also has `partitionKey`:
`{ topLevelSite, hasCrossSiteAncestor }`. An unpartitioned cookie has no `partitionKey`.

The read with `urls` keeps one cookie per name, domain, path and partition key. One name in two
partitions comes back as two cookies.

### setCookies and clearCookies

`setCookies` writes each `CookieInput` through the browser-process cookie manager with
`include_httponly` and an inclusive same-site context. No script runs and no request goes out.
Each cookie needs `url` or `domain`. The `set_cookies` tool refuses a cookie with neither as
`invalid_argument` before the engine. The engine itself gives such a cookie `ok: false` with a
`reason` that starts `INVALID_INPUT`. With no `url`, the engine builds one from `domain` without
its leading dot, `path`, and `https` when `secure` is true, else `http`. A `domain` with a leading
dot sets a domain cookie, and one without sets a host cookie. `expires` is seconds since the
Unix epoch, and `-1` or no value sets a session cookie. A `Cookie` from `getCookies` is a valid
`CookieInput`, so a saved jar goes back in unchanged.

`partitionKey` on a `CookieInput` writes the cookie into that partition. A key that Chromium
refuses gives `ok: false` with reason `INVALID_INPUT: partitionKey`. A partitioned cookie that is
not `secure` is refused with the Chromium reason, such as `EXCLUDE_INVALID_PARTITIONED`. The
store keys a cookie on name, domain, path and partition key, so a write replaces only the cookie
with the same four.

The result holds one `SetCookieResult` per input, in input order: `name`, `domain`, `path`, `ok`
and, for a refused cookie, `reason` with the Chromium exclusion name such as
`EXCLUDE_INVALID_DOMAIN`. One refused cookie does not stop the others.

`clearCookies` deletes cookies and returns `removed`, the count. `domain` keeps the delete to
cookies of that domain and its subdomains, and `name` to cookies with that name. With no
argument it deletes every cookie of the profile.

### Frames

A `FrameId` is `f<FrameTreeNodeId>`, such as `f12`. It stays the same while the frame exists,
across its navigations and process swaps. A snapshot ref `f12n34` names a node of frame `f12`.

`listFrames` returns every frame of the driven tab: the main frame first, then each child in
document order, depth first. A `FrameInfo` has:

| Field | Meaning |
|---|---|
| `frameId`, `parentFrameId` | The frame and its parent. The main frame has no parent. |
| `url`, `origin`, `name` | The last committed URL and origin, and the frame name. |
| `isOOPIF` | The frame runs in another renderer process than its parent. |
| `box` | The frame content box in top-level viewport CSS pixels. Absent with no layout box. |
| `visible` | The box is non-empty and meets the viewport, and the parent frame is visible. No `display: none`, `visibility: hidden` or `opacity: 0` is on the owner element or an ancestor. |
| `loadState` | `commit`, `domcontentloaded` or `load` for the current document. |

The main frame box is the viewport. For an out-of-process frame, the engine maps the four corners
of its view to the root view and converts device pixels to CSS pixels. For a same-process frame,
it takes the box of the owner element plus its border and padding. Snapshot boxes of nodes in a
child frame use the same frame box.

`evaluate` with `frameId` runs the script in that frame, a cross-origin frame included, in the
`world` given. `screenshot` with `frameId` clips the viewport shot to the frame box. `clip` is a
`Box` in top-level viewport CSS pixels; with `frameId` too, the shot is the overlap of both. A
`ref` call takes neither, and the core refuses that mix with `invalid_argument`. A clip with no overlap with the viewport fails with `out_of_viewport`.
An unknown or detached `frameId` fails with `no_such_frame`.

### Frame events and load state

The engine records frame events from browser-side observers, so they cover cross-origin frames
and the page sees nothing. `readFrameEvents` returns the events with `seq` above `since`:

| Kind | When |
|---|---|
| `attached`, `detached` | A frame is created or removed. |
| `navigationStarted`, `redirected` | A navigation of the frame starts, or follows a redirect. |
| `committed` | The navigation commits. `httpStatus` holds the status. |
| `failed` | The navigation does not commit. `netError` holds the `ERR_*` name. |
| `domContentLoaded`, `load` | The document of the frame reaches the state. |

The ring holds the last 1,000 events (`FRAME_EVENT_RING_ENTRIES`).

`readLoadState` returns the main-frame `LoadState` at once. `navigationCount` counts committed
cross-document navigations of the primary main frame. An error page does not count, and it sets
`lastNetError`. `phase` is `commit`, `domcontentloaded` or `load` for the current document.
`idle` is true when no request of the `readNetwork` log has been in flight for 500 ms.

`waitForLoadState` waits until `navigationCount` reaches `minNavigationCount`, when given, then
until the state: `commit`, `domcontentloaded`, `load`, or `networkidle` (`load` and `idle`). A
reached state returns at once. A main-frame navigation that fails during the wait fails the call
with `navigation_failed`. A wait that runs out of `timeoutMs` fails with `timeout`.

### Cursor reads

`readCapturedRequests`, `readFrameEvents`, `readDialogs` and `readInputEvents` share one shape. Each entry has a
`seq` that grows within the session. A call returns the entries with `seq` above `since`, in `seq`
order, at most `limit` (default 500, at most 2,000). `cursor` is the highest `seq` returned, or
`since` when none came. `truncated` is true when entries after `since` left the ring.

### Input capture

`startInputCapture` arms an observer in the browser process on the widgets of every tab of the
profile, and on each tab and out-of-process frame that appears while it runs. The observer only
reads. The page sees no listener, no DevTools agent and no extra event. A start while a capture
runs restarts it and clears the ring. `stopInputCapture` stops it. A client disconnect stops the
capture too. With no capture armed, the profile runs stock.

`readInputEvents` is a cursor read (see [Cursor reads](#cursor-reads)) with one more field,
`waitMs`: 0 to 30,000 ms (`INPUT_WAIT_MAX_MS`), default 0. With `waitMs`, the call answers as soon
as one event above `since` exists, or at the deadline with no events. A stopped capture answers at
once. The wait blocks no other request of the connection. A `waitMs` outside the range fails with
`invalid_argument`. A read or a stop before any `startInputCapture` of the session fails with
`capture_not_started`. `capturing` is false after a stop. The ring holds 2,000 events
(`INPUT_EVENT_RING_ENTRIES`).

Each `InputEvent` has `seq`, `at` (milliseconds since the Unix epoch), `tab` and `kind`:

| `kind` | Fields |
|---|---|
| `pointer` | `type` (`down`, `up`, `move`), `x`, `y`, `button`, `buttons`, `clickCount`, `modifiers`, `pointerType` (`mouse`, `touch`), `frameId`, and `target` on `down` |
| `rest` | `x`, `y`, `frameId`, `target`. The pointer has not moved for 100 ms. |
| `wheel` | `x`, `y`, `deltaX`, `deltaY`, `frameId`, and `target` on the first wheel after a move |
| `key` | `type` (`down`, `up`), `key`, `code`, `modifiers`, `text` (`""` for a key with no character) |
| `text` | `text` of an IME commit |
| `redacted` | No field. A key or an IME commit in a password field. |
| `navigation` | `url`, `transition` (`typed`, `back`, `forward`, `reload`, `link`, `form`, `other`), `initiator` (`browser`, `page`) |
| `tab` | `type` (`opened`, `closed`, `activated`), `windowId`, `openerTab`, `cause` (`user`, `page`) |
| `fileChooser`, `drop` | No field. The page opened a file chooser, or took a file drop. |

`x` and `y` are top-level viewport CSS pixels. A `move` comes at most once per 50 ms, and only
while a button is down. `wheel` deltas are summed per 50 ms. `target` is a `TargetDescriptor` of
the element under the point: `frameId`, `frameUrl`, `frameName`, `role`, `name` (cut at 120
characters), `tag`, `id`, `testId`, `text` (cut at 80 characters), `cssPath`, `nth`, `box` and
`editable`. A probe that fails gives `target: null`. An event of a gesture that `dispatchGesture`
replays is never captured.

### History

`goHistory` runs `back`, `forward` or `reload` on the session history of the tab, as the toolbar
button does. It answers at the commit with the `url`. A blank new tab holds no entry. No entry to
go to fails with `no_history`, and a failed load fails with `navigation_failed`.

### Window bounds

`window` is a `TabInfo.windowId`. With none, the call takes the last active normal window of the
engine. A `window` that names no open window fails with `invalid_argument`. `getWindowBounds`
gives `bounds` and the `workArea` of the window's display, both in screen DIP. `positioned` is
false when the platform ignores a client position, as on Wayland: the size then changes and the
place does not.

`getWindowBounds` also gives the show state of the window (one-window-in-engine spec 2.4):

| Field | Value |
|---|---|
| `state` | `normal`, `maximized` or `fullscreen`. A minimized window gives the state it restores to. |
| `minimized` | `true` while the window is minimized. |
| `restoredBounds` | The bounds of the window in the normal state. They equal `bounds` for a normal window that is not minimized. |

`setWindowBounds` sets `bounds` (`x`, `y`, `width`, `height`, size above 0) as the normal-state
bounds, then applies `state`. No `state` gives the normal state. A `state` outside the three values
fails with `invalid_argument`. The answer gives the bounds after the change, so a maximized window
gives the maximized rectangle. A switch of the one-window mode copies `restoredBounds` and `state`
of the old member to the new one with one call.

`activateWindow` shows the window when it is minimized, raises it and asks for the focus, as a
click on its panel entry does. `activated` is true when the window is the active window within
500 ms. A Wayland compositor can refuse the request of a client, and then `activated` is false.
On Wayland, `token` is an `xdg_activation_v1` token of a recent person input of another client,
such as the desktop shell. The engine activates its window with that token, so GNOME brings the
window to the front. Without `token`, the engine asks with its own last input serial.

### Desktop presence

The engine process holds one state for all its windows: on or off the desktop (agent-display spec
2.3). `setDesktopPresence` sets the state and answers with the new `onDesktop`. A call with the
current state changes nothing and gives the same answer. An `onDesktop` that is not a boolean
fails with `invalid_params`. A window that opens while the state is off starts off the desktop.
The page stays visible, keeps its focus and its size, and gets no event from a move.

| Switch | Effect |
|---|---|
| `--antidetect-off-desktop` | The engine starts with the state off. No window reaches the desktop before a `setDesktopPresence` with `onDesktop: true`. |

An engine build before this method answers `unknown_method` and ignores the switch.

The fake engine records the state. The request `fakeDesktopPresence` answers `startedOn`,
`onDesktop` and `calls`, each `onDesktop` value in call order. It is not in `ENGINE_METHODS`, and
the `fakeDesktopPresence` helper of the fake engine package sends it. The switch
`--fake-engine-no-desktop-presence` makes the fake engine act as an engine build before the method.

### One window

The one-window mode of the core (one-window-in-engine spec 2.2) shows the profile bar inside each
normal browser window of a member engine. `setOneWindow` turns the mode on or off for the engine
and answers with `enabled` and the `onDesktop` state of [Desktop presence](#desktop-presence).
The core reads `onDesktop` to keep exactly one member on the desktop.

| Param | Value |
|---|---|
| `enabled` | `true` to show the bar, `false` to remove it. |
| `barUrl` | The page of the bar view: `http://127.0.0.1:<core port>/profile-bar?host=<profile id>`. |
| `dock` | `bottom`, `top`, `left` or `right` (`PROFILE_BAR_DOCKS`). |
| `appId` | The app id of every window. On Linux the core sends `antidetect-lw-profiles-<n>` for a group of n members (`-many` past 9), and the profile's own class for a group of one. On other systems it sends `antidetect-lw-profiles` (`ONE_WINDOW_APP_ID`). |

With `enabled: true`, `barUrl`, `dock` and `appId` are required, and a missing or empty one fails
with `invalid_params`. A later call replaces them, and a new `dock` moves the bar at once. The bar
is a view on the dock side of the page area: 40 px high at the bottom or the top
(`PROFILE_BAR_HEIGHT`), 200 px wide at the left or the right (`PROFILE_BAR_SIDE_WIDTH`). A popup
window, an app window and a DevTools window get no bar. On Linux every window takes `appId` as its
Wayland app id and X11 `WM_CLASS`, on Windows as its AppUserModelID, and on Linux it draws Chrome's
classic frame and buttons. An X11 window also names its desktop entry in `_KDE_NET_WM_DESKTOP_FILE`
with each class change, so KWin keeps no entry of an earlier class. `enabled: false` removes the
bar, the app id and the frame pin. A later call with another `appId` changes the app id at once.

The bar view runs in an off-the-record profile of its own. It has no extension and no proxy, and it
is no CDP or automation target, so `listTabs` does not list it. `outerWidth`, `outerHeight`,
`screenX` and `screenY` of a page leave the bar out.

The bar page and the pop page ask their engine for an action with `window.open(<path>)` on their
own origin. The engine opens no window for these paths and acts:

| Path | Action |
|---|---|
| `/__antidetect-engine/pop?kind=&host=&x=&y=&w=&h=[&tab=]` (`ENGINE_POP_PATH`) | Opens the bubble of the window, anchored to the rectangle `x`, `y`, `w`, `h` in CSS px of the bar view. `kind` is `launch`, `menu` or `card`. The bubble loads `/profile-bar/pop?kind=&host=[&tab=]` (`PROFILE_BAR_POP_PAGE`) on the bar origin, and takes the size of the page content up to 480 by 640 DIP. It opens away from the dock side, toward the larger part of the bar: a pop in the right half of a bottom or top bar opens leftward, and a pop in the lower half of a left or right bar opens upward. It closes on Escape, on a click outside it, and on `pop-close`. A card opens with no focus change. |
| `/__antidetect-engine/pop-close` (`ENGINE_POP_CLOSE_PATH`) | Closes the bubble of the window. |
| `/__antidetect-engine/show-main` (`ENGINE_SHOW_MAIN_PATH`) | Adds a `showMain` event with an activation token to the ring of [Profile bar keys](#profile-bar-keys). |

The person's close of a window (the close button, `Alt+F4`, `Ctrl+Shift+W`, or the close of the
last tab) keeps the window with one new tab page, and adds a `windowClose` event. Exit of the
browser menu adds an `exiting` event, then the engine quits.

An engine build before this method answers `unknown_method`. The core then keeps that profile a
separate window (spec D15).

The fake engine records the state. The request `fakeOneWindow` answers `enabled`, `barUrl`,
`dock`, `appId` (each `null` while off) and `calls`, the params of each accepted call in order.
The state belongs to the process, so a new session keeps it. The switch
`--fake-engine-no-one-window` makes the fake engine act as an engine build before the method. The
fake engine draws no bar and opens no bubble.

### Profile bar keys

The one-window mode of the core (one-window-in-engine spec 2.4 and 2.12) reserves keys for the
profile bar.
`setProfileBarKeys` with `enabled: true` makes the browser take them before the page, as it takes
its own shortcuts. The page gets no key event for a reserved key. With `enabled: false`, the
default, the page gets the keys as before. On macOS, Ctrl is Control and Alt is Option, matched by
key code, so the keyboard layout does not matter. A key that the agent input path sends never
triggers the bar.

| Keys | Event |
|---|---|
| `Ctrl+Alt+1` to `Ctrl+Alt+9` | `action: "index"`, `index` 1 to 9 |
| `Ctrl+Alt+PageDown` | `action: "next"` |
| `Ctrl+Alt+PageUp` | `action: "previous"` |

The same ring carries the window events of the one-window mode. They reach the ring with the keys
off too.

| Input | Event |
|---|---|
| A mouse press in the bar view or its bubble | `action: "barInput"` |
| The bar page opens `ENGINE_SHOW_MAIN_PATH` | `action: "showMain"` |
| The person closes the window, and the engine keeps it | `action: "windowClose"` |
| Exit of the browser menu | `action: "exiting"`, `restoredBounds` and `state` of the last active normal window, as `getWindowBounds` gives them |

Each event has `seq` and `at` (milliseconds since the Unix epoch). A repeat of a held key gives no
event. On Wayland a key, `barInput` or `showMain` event also has `activationToken`: an
`xdg_activation_v1` token that the engine took for the input, which the core passes to
`activateWindow` of the window it switches to, or to the desktop shell. `readProfileBarKeys` returns the events with `seq` above `since`, oldest first, and the
`cursor` of the last one. With `waitMs` (0 to 30000) it answers at the first event above `since`,
or at the deadline with no events. The wait blocks no other request of the connection. The ring
holds the last 64 events.

### Proxy routes

Each request of the browser takes one route: the rule of the longest domain that matches its host,
then the rule of its tab, then the proxy of the launch (tab-and-domain-proxy spec 2.4). A rule is
an id and the port of an HTTP proxy with no login on 127.0.0.1. The engine gets no host and no
credential of the real proxy.

The switch `--antidetect-proxy-routes=<file>` names a JSON file with the params of
`setProxyRoutes`. The engine reads it before it restores a tab. A file that does not parse stops
the launch. With no switch, the table is empty.

`setProxyRoutes` replaces the whole table. The engine then ends each open request, WebSocket and
WebRTC socket whose route changed, in every tab. It reloads no page. A `domains` entry or a tab can
name a rule that `routes` does not list. Requests of such a rule fail with
`ERR_PROXY_CONNECTION_FAILED`: they never take another route.

`setTabProxy` sets the rule of a tab, or clears it with `null`. It ends the open requests of the
tab and reloads the tab, with GET also after a form post. `reload: false` skips the reload.
A tab that already has the rule stays as it is. The page that an opener writes into
`window.open('')` has no URL, so it does not load again. Its next requests take the new rule.

The engine keeps the rule id in the session data of the tab, under `antidetect.proxy_rule`, so a
restored tab has its rule before its first request. A tab that a page opens takes the rule of that
page's tab. `newTab` with `proxyRule` sets the rule before the first request. A toolbar popup, a
side panel and a tab of an extension window fail with `not_normal_window`. A tab of a popup window
takes a rule.

| Traffic | Route |
|---|---|
| Documents, frames, subresources, WebSocket, dedicated workers, downloads, prerender, payment manifests | The host's domain, then the tab. |
| The resume and the retry of a download | The host's domain, then the rule that the tab had when the download started. With that rule gone, the request fails. |
| An issuer certificate that a server names but does not send | Not fetched for a connection with a route. The page then fails with a certificate error. No signed exchange gets this fetch while a domain or an open tab has a rule. |
| WebRTC | The domain of the page's own site, then the tab. A page with a route uses the policy `disable_non_proxied_udp`. |
| Preconnect and prefetch | The route of the request. The engine skips a preconnect whose tab it does not know while a tab has a rule. |
| Service and shared workers | A tab with a rule bypasses service workers for its own requests. A worker's own requests take the rule that all its client tabs share, else the domain, then the launch proxy. A background fetch counts as a request of its service worker. |
| Network error and reporting uploads of a page in a tab with a rule | Not sent. |
| Extension background and browser requests | The domain, then the launch proxy. |

`readTabProxyRequests` returns the clicks on the tab menu item `Proxy for this tab`, oldest first:
`seq`, `at`, `tab` and, on Wayland, `activationToken`. `since`, `waitMs` and the ring of 64 events
work as in `readProfileBarKeys`.

### Network capture

A loader proxy in the browser process records requests, with no DevTools agent. With nothing
armed it passes each request through unchanged. `startNetworkCapture` starts a capture, or
replaces the running one: the log and the bodies clear. A capture records each request whose
start URL, a redirect URL or final URL matches one of `urls`, of a type in `resourceTypes` and from
a source in `sources`. An absent filter matches everything. Wire headers come only for a request
whose start URL matches.

A URL glob matches the whole URL. `*` matches any run of characters, `/` included. Every other
character is literal, `?` too. `*/api/graphql*` matches each GraphQL call of any host.

| Source | Requests |
|---|---|
| `navigation` | A navigation of the main frame or a child frame. `navigationId` is set. |
| `document` | A subresource of a frame document: script, fetch, XHR, image, keepalive. |
| `dedicatedWorker` | A dedicated worker script and its requests. `frameId` is the owner frame. |
| `sharedWorker`, `serviceWorker` | Worker scripts and their requests. No `frameId`. They belong to no tab and appear in the capture of every capturing tab whose filters take them. |
| `prefetch` | A speculation-rules prefetch. |

A `CapturedRequest` holds `requestId`, `seq`, `state`, `method`, the final `url`, `redirects`
(each hop with `url`, `status` and `responseHeaders`), `resourceType`, `source`, `frameId`,
`navigationId`, `requestHeaders`, `requestBody`, `status`, `statusText`, `mimeType`,
`responseHeaders`, `fromCache`, `bodyState`, `bodySize`, `netError`, and the times `startedAt`,
`respondedAt`, `endedAt` in milliseconds since the Unix epoch. `state` goes from `pending` to
`responded` to `complete`, or to `failed` with `netError`.

An entry gets a new `seq` at each change: start, response, completion. A later read returns it
again, so a reader merges entries by `requestId`. `readCapturedRequests` also takes `urls` to
filter the read. `capturing` is false after `stopNetworkCapture`. A `HeaderList` keeps wire order
and repeated names, so two `Set-Cookie` lines stay two entries.

`requestHeaders` hold the headers the page or the browser set on the loader request, client
hints and `x-*` headers included. With `rawHeaders` (default true), the engine marks each
recorded request with a `devtools_request_id` that starts `adx-`. The network service observer
then gives `rawRequestHeaders` and `rawResponseHeaders` as sent and received: `Cookie`,
`Set-Cookie`, `Sec-Fetch-*`, `Origin` and `Accept-Encoding` included. No DevTools agent attaches.

`requestBody` is a list of parts:

| Part | Content |
|---|---|
| `bytes` | Inline bytes of the request body, in `dataBase64`, cut at the request cap. |
| `blob` | Bytes read from a blob part, cut at the request cap. |
| `file` | A file part: `path`, `offset` and `size`. The bytes are not read. |
| `stream` | A chunked upload stream. `skipped: true`. |

The response body passes through a tee. The tee copies each chunk into the capture buffer and
writes it on to the page at once, and it reads upstream only when the page has room, so the page
keeps its backpressure. Bodies are decoded: the network service removes gzip and br.

| `bodyState` | Meaning |
|---|---|
| `none` | No body, or response bodies are off. |
| `capturing` | The tee still runs. |
| `complete` | The whole body is held. |
| `truncated` | The cap cut the body. The page got all of it. |
| `evicted` | The session budget dropped the body. The entry stays. |
| `skipped` | Not teed, such as a download. |

`readResponseBody` returns one chunk of the held body: `offset`, `size`, `totalSize`,
`dataBase64` and `eof`. A chunk holds 4 MiB at most. A reader goes on from `offset + size` until
`eof`. A body in `capturing` state returns the bytes held so far with `eof` false.

### Capture limits

| Limit | Default | Maximum | Field |
|---|---|---|---|
| Response body per request | 1 MiB | 16 MiB | `maxResponseBodyBytes` |
| Request body per request | 64 KiB | 1 MiB | `maxRequestBodyBytes` |
| All bodies of the session | 64 MiB | 256 MiB | `maxTotalBodyBytes` |
| Entries in the ring | 2,000 | 2,000 | none |
| Bytes per `readResponseBody` chunk | 4 MiB | 4 MiB | `length` |

`CAPTURE_LIMITS` in `engineCapture.ts` holds the numbers. Over the session budget, the oldest
body goes first, and its entry keeps `bodyState: "evicted"`. A value over a maximum is clamped
to the maximum.

Not captured: answers from the Blink memory cache, service worker CacheStorage answers, `data:`
and `blob:` URLs, and WebSocket and WebTransport frames. Request routing (block, change,
fulfil) does not exist.

### Response waits

`armResponseWait` arms a wait before the action that causes the response, and returns `waitId`.
The wait works with or without a capture. It matches the first request that starts after the
call, whose final URL matches `url`, with `method` and `status` when given. Without `status`, a
failed request matches too, with its `netError`. Several waits can be armed at once.

`responseWaitOutcome` waits up to `waitMs` until the matched request completes or fails. It
returns `request`, a `CapturedRequest`, and `body` with `dataBase64`, `size` and `truncated`,
cut at `maxBodyBytes` (default 1 MiB, at most 16 MiB). With no match in time it fails with
`timeout`. Any outcome clears the wait, and so do `close` and a client disconnect. A second
outcome call on a finished wait, and a call with an unknown `waitId`, fail with `no_such_wait`.
`waitMs: 0` reads at once and clears the wait.

A wait with no outcome call `expireMs` after the arm expires. The engine drops it with its
record and body, and a later outcome call fails with `no_such_wait`. `expireMs` is 1 to 600,000
ms, default 120,000 (`RESPONSE_WAIT_EXPIRE_MS`). A value outside that range fails with
`invalid_argument`. An outcome call that has started stops the expiry clock.

### Dialogs

`setDialogPolicy` sets the answer for `alert`, `confirm`, `prompt` and `beforeunload` dialogs of
the driven tab:

| `action` | Behavior |
|---|---|
| `accept` | The browser answers OK after a random delay in `minDelayMs` to `maxDelayMs`. A prompt returns `promptText`, or its own default value. A `beforeunload` leaves the page. |
| `dismiss` | The browser answers Cancel after the same delay. A `beforeunload` is accepted: the page leaves, so a leave-page warning never cancels a navigation. |
| `show` | The stock dialog manager shows the dialog. It blocks the page until a person answers. |

The delay defaults to 800 to 2,500 ms, and each bound is at most 60,000 ms (`DIALOG_DELAY_MS`).
The engine starts with `show`. The Python client sets `dismiss` when it opens a session
(browser-client spec 2.7).

`readDialogs` returns each dialog with `seq`, `type`, `message`, `defaultPrompt`, `frameId`, the
frame `url`, the `action` taken, `promptText`, `outcome` (`accepted`, `dismissed` or `pending`
while a shown dialog waits), `openedAt` and `closedAt`. The engine keeps the last 200 dialogs
(`DIALOG_HISTORY_ENTRIES`).

### Downloads

The browser routes a download to its download manager, not to a renderer, so the network capture
skips it. The engine installs a download manager delegate for a launch. With nothing armed the
delegate keeps the stock behavior: the file saves to the profile's default folder and the client
sees nothing. This is the `default` policy, and `readDownloads` tracks no such download. Each
download method takes the optional `tab`.

`setDownloadPolicy` arms the subsystem for the session, or for one tab with the optional `tab`. A
later call replaces the policy.

| `policy` | Where the bytes go | Disk | Reads |
|---|---|---|---|
| `memory` | Process memory, up to `maxDownloadBytes`. | None. | `readDownloadBody` streams from memory. |
| `save` | A file under `folder`. | The named folder. | `readDownloadBody` streams from the file while it writes; `savedPath` holds the final path. |
| `default` | The profile's default folder, stock shelf and prompts. | The profile folder. | None. The record is absent. |

Under `save` the policy also takes `folder`, an absolute path, optional `filename` and optional
`overwrite`. The default `filename` is the server's suggested name, cleaned of path separators.
`overwrite` false keeps an existing file and adds a numeric suffix, `name (1).txt`; true replaces
it. The engine checks `folder` with the path guard of the file tools (`pathCheck.ts`). A folder
that fails the check interrupts the download with `path_refused` before any byte is written. A
write error, such as a full disk, interrupts with `save_failed`. `clearDownloadPolicy` returns the
session to `default` and drops each held body.

`startDownload` takes `url`, the optional `tab` (default the active tab), and the policy fields of
`setDownloadPolicy` when the session armed none yet. It issues a download for the URL and returns
the `downloadId`. A `url` that is not `http:` or `https:` fails with `invalid_argument`. A `tab`
that names no open tab fails with `no_such_tab`. This is the method for a file behind a login that
no page link points at: navigate the tab to the authenticated area first, then call
`startDownload` with the file URL.

A download keeps the tab's identity. It takes the tab's proxy route, which the engine sets on the
download request and `AntidetectDownloadRule` reads, then the host's domain rule, then the launch
proxy. It carries the tab's cookies for the URL's host. The resume and the retry keep the route the
download started with; with that rule gone, the resume fails rather than take another exit IP.

A `DownloadRecord` holds `downloadId`, `seq`, the final `url`, `suggestedFilename`, `mimeType`,
`totalBytes` (the announced size or null), `receivedBytes`, `state`, `proxyRule` (the rule the
download took, or null for the launch proxy), `savedPath` (the file under `save`, else null),
`danger` (the flag reason, else null), and the times `startedAt` and `endedAt` in milliseconds
since the Unix epoch. `endedAt` is null until the download ends. `state` goes from `started` to
`receiving` to `complete`, or to `interrupted` or `canceled`. A record gets a new `seq` at each
state change, so a reader merges records by `downloadId`.

`readDownloads` takes optional `since` and `limit` and returns `downloads`, `cursor` and
`truncated`, the shape of `readCapturedRequests`. `readDownloadBody` returns one chunk of the
bytes: `offset`, `size`, `totalSize`, `dataBase64` and `eof`. A chunk holds 4 MiB at most. A reader
goes on from `offset + size` until `eof`. While the download is `receiving`, the read returns the
bytes held so far with `eof` false, and `totalSize` grows with each read. When the state reaches
`complete`, the last chunk sets `eof` true. A reader that catches up to the live edge gets `size`
zero and `eof` false, and reads again. Under `save` the read streams from the file on disk; under
`memory` it streams from memory.

`waitForDownload` arms before the action that starts the download. It takes `waitMs`, optional
`since`, optional `url` (a glob the final URL must match) and the optional `tab`. It matches the
first download that starts after the call and returns the record when the download reaches
`complete`, or at `waitMs` with the record as it stands. A `startDownload` returns its `downloadId`
at once, so it needs no arm.

`cancelDownload` takes `downloadId` and stops the download. The record goes to `canceled` and the
held body or the partial file is dropped. An unknown `downloadId` fails with `no_such_download`.

The browser flags some downloads as dangerous, such as an executable. No person is at the
automation path, so the delegate accepts a flagged download under `memory` and `save` and records
the reason on `danger`. `acceptDanger: false` on the policy reverses this: a flagged download
interrupts with `download_dangerous`, and nothing is held or written.

### Download limits

| Limit | Value | Field |
|---|---|---|
| Bytes per `memory` download | 64 MiB default, 256 MiB maximum | `maxDownloadBytes` |
| Bytes per `readDownloadBody` chunk | 4 MiB | `length` |
| Records in the ring | 200 | none |

`DOWNLOAD_LIMITS` in `engineDownloads.ts` holds the numbers. A `memory` download over
`maxDownloadBytes` interrupts with `download_too_large`, and the record names the cap and the
`save` option.

### The fake engine page

`engine/fake-engine/` builds the same four elements `e1` to `e4` on every page. The tab that
`launch` opens uses these refs as they are. A tab that `newTab` opens prefixes each ref with its
id and a colon, such as `tab-2:e1`, so a ref of one tab never resolves on another tab. The fake
tab ids are `tab-1`, `tab-2` and so on, and the window ids are `window-1`, `window-2` and so on.
A URL whose path starts with `/upload` adds the upload fixtures:

| Ref | Element |
|---|---|
| `e5` | Button "Add photos". It opens the hidden multiple input `e6`. |
| `e6` | Multiple file input "Photos", with a zero-size box. |
| `e7` | Button "Add avatar". It opens the single file input `e8`. |
| `e8` | Single file input "Avatar". |
| `e9` | Button "Pick files". It calls `showOpenFilePicker` with `multiple: true`. |
| `e10` | Drop zone "Drop files here". It accepts a drop. |
| `e11` | Drop zone "Read-only area". It refuses a drop. |

A `click` call, or a pointer gesture of kind `click` whose last sample falls inside the box, opens
the chooser. The file names appear as the node `value` in a later snapshot. Every navigation to
an http or https URL stores an `httpOnly` cookie `sid` and a script-readable cookie `prefs`.

A URL whose path starts with `/challenge` adds `e5`, a widget "Verify you are human" titled
`Cloudflare's challenge` at `{ x: 16, y: 216, width: 300, height: 65 }`. It holds the hidden input
`cf-turnstile-response`, empty until a click lands on the widget. The click fills it with
`fake-challenge-token`. The iframe `e6` below it holds a visible frame on
`https://challenges.cloudflare.com` (`TURNSTILE_FRAME_URL`). That frame holds one checkbox over
its whole box, and a click on it also fills the input of `e5`.

A URL whose path starts with `/bare` keeps only the heading `e1`, so a lookup of the field `e2` or
the button `e3` finds nothing.

A URL whose path starts with `/download` adds a link and a button that each start a download of a
fixture file, so a test exercises the download subsystem with no Chrome.

The fake engine starts each window normal at the work area `{ x: 0, y: 0, width: 1920, height: 1040 }`
and always gives `positioned: true` and `minimized: false`. A maximized window gives the work area
as `bounds`, a fullscreen one the screen `{ x: 0, y: 0, width: 1920, height: 1080 }`. With no
`window`, a window call takes the window of the default tab, which is the last active window. `activateWindow` always gives `activated: true`,
records a `token` for the tests and refuses a `token` that is not a string with `invalid_argument`. A key event
of `fakePersonInput` that matches a reserved key while `setProfileBarKeys` is on goes to the
profile bar ring and not to the input ring. It also takes the request `fakePersonInput` with `events`,
each an `InputEvent` with no `seq`. The request appends them to the input ring, needs a running
capture and answers `cursor`. It is not in `ENGINE_METHODS`. The core never sends it, and a real
engine answers `unknown_method`. The `fakePersonInput` helper of the fake engine package sends it
on a connection of its own.

Four more test-only requests put the window events of [Profile bar keys](#profile-bar-keys) in the
ring, as a person would. Each needs a launch and answers `ok`. None is in `ENGINE_METHODS`, and the
helper of the same name in the fake engine package sends each on a connection of its own.

| Request | Params | Event |
|---|---|---|
| `fakeWindowClose` | none | `windowClose` |
| `fakeBarInput` | optional `activationToken` | `barInput`, with the token when given |
| `fakeShowMain` | optional `activationToken` | `showMain`, with the token when given |
| `fakeExiting` | `restoredBounds`, `state` | `exiting` with the two fields. The fake engine process then ends with exit code 0 after 200 ms (`EXIT_DELAY_MS`), as after Exit of the browser menu. |

A token that is not a string, bounds with no size, or a `state` outside `normal`, `maximized` and
`fullscreen` fails with `invalid_argument` and adds no event.

`evaluate` renders the page into a jsdom document for each call and runs the script there, in
both worlds. A DOM change does not persist to the next call. `innerText` reads `textContent`,
and `innerWidth` and `innerHeight` are the `availWidth` and `availHeight` of the device screen.

## Error codes

`error.code` is stable, so an agent can read it and correct its next call.

| Code | Meaning |
|---|---|
| `not_launched` | A method came before `launch`. |
| `busy` | A second client connected while one is attached. |
| `config_mismatch` | `launch` sent a config that differs from the loaded one. |
| `no_such_ref` | The ref does not resolve in the driven tab. |
| `navigation_failed` | The navigation did not commit. The message names the net error. |
| `gesture_in_progress` | A gesture came while another one plays in the same window. |
| `text_input_unavailable` | The focused element accepted no text within 500 ms, or `keyboard_insert_text` found no focused editable element. |
| `hover_not_supported_on_touch` | `hover`, `dropFiles` or the `mouse_move` tool on a mobile profile. |
| `multiple_not_allowed` | The page's input takes one file and the call named more. |
| `file_chooser_not_opened` | The page opened no chooser within `timeoutMs`. |
| `invalid_paths`, `not_a_file` | The core refused a path. The fake engine also gives `not_a_file` for a path it cannot open. |
| `no_such_profile` | The `profile` argument names no launched profile. |
| `invalid_profile` | The `profile` name matches two or more profiles. |
| `drop_rejected` | The drop target did not accept the drop. |
| `out_of_viewport` | A point of `mouse_move`, `click_at`, `double_click_at`, `mouse_drag` (its `via` waypoints included), `mouse_press`, `locator_hold`, `mouse_down` or `mouse_up`, a finger point of `touch_pinch` or `touch_rotate`, or a screenshot `clip`, lies outside the viewport. No gesture is sent. |
| `no_such_tab` | The `tab` argument names no open tab of the profile. |
| `no_tab` | The call names no tab and there is no default tab, because the active tab of each window shows an extension page. For `newTab`, the cookie methods and the window bounds methods: no browser window is open. The HTTP tool route answers 422. |
| `tab_hidden` | The tab is not the active tab of its window: a `screenshot` of it, or a replay whose tab the person hid mid-way. |
| `no_frame` | A `screenshot` got no drawn frame in 5 s. The message is `the window drew no frame in 5 s; is it minimized or on a sleeping display?`. The next call on the tab gets an answer. |
| `last_tab` | `closeTab` named the only open tab. Closing it would end the session. |
| `not_normal_window` | `pinTab` or `moveTab` named a toolbar popup, a side panel or a tab of an extension or popup window, or `moveTab` named such a `window`, or `setTabProxy` named an extension surface. The HTTP tool route answers 422. |
| `no_such_window` | The `window` of `moveTab` names no open window of the profile. The HTTP tool route answers 422. |
| `capture_not_started` | `stopNetworkCapture`, `readCapturedRequests` or `readResponseBody` came before any `startNetworkCapture` of the session, or `stopInputCapture` or `readInputEvents` came before any `startInputCapture`. |
| `no_such_request` | The `requestId` names no entry in the capture ring. |
| `no_such_wait` | The `waitId` names no armed response wait: unknown, finished, cleared or expired. The HTTP tool route answers 422. |
| `body_evicted` | The session body budget dropped the body of this request. The entry stays. |
| `download_too_large` | A `memory` download passed `maxDownloadBytes`. The record names the cap and the `save` option. |
| `path_refused` | The `save` `folder` failed the path guard. No byte is written. |
| `save_failed` | The engine could not write the `save` file, such as a full disk. |
| `download_dangerous` | The browser flagged the download and the policy set `acceptDanger: false`. Nothing is held or written. |
| `no_such_download` | The `downloadId` names no download of the launch. |
| `no_such_frame` | The `frameId` names no frame of the driven tab, or the frame is gone. |
| `no_history` | `goHistory` has no history entry to go to. The HTTP tool route answers 422. |
| `button_held` | A pointer gesture of kind `down` named a button that the window holds already, or `moveTab` moved a tab that holds a button into another window. The HTTP tool route answers 422. |
| `button_not_held` | A pointer gesture of kind `up` named a button that the window does not hold. The HTTP tool route answers 422. |
| `key_held` | A `down` stroke named a key that the window holds already, or `moveTab` moved a tab that holds a key into another window. The HTTP tool route answers 422. |
| `key_not_held` | An `up` stroke named a key that the window does not hold. The HTTP tool route answers 422. |
| `touch_unavailable` | `touch_pinch` or `touch_rotate` on a profile with no touch screen, or a `touch` gesture on the fake engine with a desktop config. The HTTP tool route answers 422. |
| `invalid_argument` | A wrong tool argument. The engine host also gives it for a non-empty `modifiers` list on a touch profile, and the engine for a `touch` gesture of the wrong shape. The HTTP tool route answers 400. |
| `unknown_method` | The engine build does not hold the method (`UNKNOWN_METHOD_CODE`). An engine build before `loadExtensions` answers it for that method, and the core then loads the extension at the next launch. |
| `extension_automation_off` | The extension switch of the profile is off: a method of [Extension automation](#extension-automation), or a `tab` that names an extension surface. The message names the switch and the Automation group. |
| `engine_without_extension_automation` | The running engine answers `unknown_method` to `setExtensionAutomation`. The core gives it for every extension tool. |
| `extension_not_loaded`, `extension_not_in_library` | The extension id is not loaded in the running profile, or not in the library. |
| `no_action`, `action_disabled`, `no_toolbar_window`, `popup_failed` | `runExtensionAction` (extension-automation spec 2.4). |
| `no_options_page`, `invalid_extension_path`, `no_side_panel` | `openExtensionPage` and `openExtensionSidePanel` (spec 2.4). |
| `no_worker`, `worker_start_timeout`, `no_offscreen_document` | `evaluateExtensionBackground` (spec 2.5). |
| `no_prompt`, `no_host_permissions`, `invalid_url` | `answerExtensionPrompt` and `setExtensionSiteAccess` (spec 2.6). |
| `unknown_command`, `no_menu`, `unknown_menu_item`, `item_disabled` | `runExtensionCommand` and the menu methods (spec 2.7). |
| `live_load_failed`, `unload_failed` | The core could not load or unload an extension of a `set_extension_enabled` call (spec 2.8). |
| `proxy_unreachable` | The check or the lease of a new tab or domain proxy failed. The core changed nothing. The HTTP tool route answers 422. |
| `invalid_proxy`, `invalid_domain` | A proxy or a domain does not parse. The message repeats no proxy line. The HTTP tool route answers 422. |
| `domain_taken`, `too_many_rules` | Another rule of the profile holds the domain, or the profile holds 50 rules of that kind. The HTTP tool route answers 422. |
| `engine_lacks_proxy_rules` | The engine of the profile has no proxy route methods. The HTTP tool route answers 422. |
| `timeout` | A wait ran out: `responseWaitOutcome`, `waitForLoadState`, or a wait of the core or the engine host. The message names the wait. The engine host gives it for a `loadExtensions` call with no answer after 30 seconds. The HTTP tool route answers 408. |

`invalid_paths`, `not_a_file`, `no_such_profile` and `invalid_profile` come from the core. The core
also gives the six proxy rule codes, `engine_without_extension_automation`, `extension_not_in_library`,
`invalid_extension_path`, `live_load_failed`, `unload_failed` and the extension codes of a stopped
profile.
`out_of_viewport` and `touch_unavailable` come from the engine host, and the fake engine also
gives `touch_unavailable`. `timeout` comes from the engine, the engine host and the core. The
others come from an engine.

## The humanInput flag

`click`, `hover`, `type`, `press` and `scroll` carry `humanInput`. A `true` value
means that the engine host planned a human mouse path and key timing and sent it
in a `dispatchGesture` call before this call. The engine replayed that gesture
into its own window, so the call only records that the gesture ran. A `false`
value means that the engine dispatches the same events at the element centre,
with no path and no delay. The engine records the flag per event, so a session
recording separates human-shaped input from direct action (agent-control spec
section 2.5). No OS-level input layer takes part.

`evaluate` is the one method that runs page script. Its result carries
`kind: "script"`, so a recording separates script from input.

## Startup cookie import

The core passes `--antidetect-cookie-import=<path>` only for a launch with a pending cookie
import. The file holds one `CookieImportHandoff` as JSON:

```json
{ "mode": "merge", "cookies": [{ "name": "sid", "value": "...", "domain": ".example.com" }] }
```

`mode` is `merge` or `replace`, and `cookies` is a `CookieInput` list. The core writes the file
with mode 0600. The engine reads it and deletes it at once. With `replace` it deletes every
cookie of the profile first. It then writes each cookie as `setCookies` does, before the first
tab of the session sends a request.

The first `launch` answers `cookieImport`, one `SetCookieResult` per input in input order. A later
`launch` in the same engine process has no `cookieImport`. The core deletes the file again in a
`finally` step, so a failed start leaves no copy.

## launch first

`launch` sets the session. Every other method needs a prior `launch` in the same
connection. A method before `launch` returns `error.code` `not_launched`.
`readFingerprint` returns the surfaces the launched config presents.

## The formFill launch field

`launch` takes the optional boolean `formFill`, the `formFill` option of the profile
(agent-windows-without-frames spec 2.5). An absent field means `true`.

| Value | Effect |
|---|---|
| `true` or absent | Stock behavior: the browser offers to save a password and fills passwords, addresses and cards. |
| `false` | No offer to save a password. No password, address or card fill, also not from a click in the field. Saved data stays on disk. |

The engine restores the tabs of the last session before the `launch` message arrives. The host
therefore also starts the engine with `--antidetect-form-fill-off` when the value is `false`, and
the engine fills no password while the switch or the stored value says off. A change of the
option on a running profile applies at the next launch.

## Extension switches

The engine host passes the launch set of a profile on the command line. An extension that enters
the set of a running profile travels over the socket, in `loadExtensions`
(profile-extensions spec 2.2 and 2.10, extensions-marketplace spec 2.7).

| Switch | Value | Effect |
|---|---|---|
| `--load-extension` | Absolute version folders, joined by commas | Chromium loads each folder as a `kCommandLine` extension. The profile records the version of each id. `runtime.onInstalled` gives `install` at the first load, nothing at a load of the recorded version, and `update` with `previousVersion` at a load of another version. |
| `--antidetect-remove-extension-data` | Extension ids, joined by commas | The engine clears the data and the recorded version of each id before it loads any extension. The next load of the id gives `install`. |

The engine answers `launch` only after the clear finishes. The result then carries
`removedExtensionData`, the list of cleared ids. A launch without the switch has no
`removedExtensionData` field. The fake engine accepts both switches and echoes the ids.

### loadExtensions

The engine loads each folder as the `--load-extension` path does: location `kCommandLine`, the id
from the manifest `key`. The extension keeps its id and its data across a restart. The install
event follows the recorded version, as at `--load-extension`, and `runtime.onExtensionLoaded`
follows the same rule for its `install` and `update` reasons. The engine
answers after every load finishes or fails. Each folder of the call is in `loaded` or in `failed`,
in call order. A folder that the engine holds already, from the launch or an earlier call, is in
`loaded`. One failed folder does not stop the others. `--antidetect-hide-extensions` covers a
later extension as it covers a launch extension.

An engine build before this method answers `unknown_method`. The engine host function
`loadExtensions` waits 30 seconds (`LOAD_EXTENSIONS_TIMEOUT_MS`) and then fails with `timeout`.
`isUnknownMethod` of the engine host tells the first case from every other failure.

The fake engine reads `manifest.json` of each folder and derives the id from `key`, or from the
folder path when the manifest has no `key`, as Chromium does. A folder with no readable manifest
is in `failed`. The request `fakeLoadedExtensions` answers `extensions`, each `{id, folder}` that
the fake engine holds. It is not in `ENGINE_METHODS`, and the `fakeLoadedExtensions` helper of the
fake engine package sends it on a connection of its own. Two switches change the method for a
test:

| Switch | Effect |
|---|---|
| `--fake-engine-no-load-extensions` | The fake engine answers `unknown_method` to `loadExtensions`, as an engine build before the method. |
| `--fake-engine-fail-extension-load` | Every folder of a `loadExtensions` call is in `failed`. |

The engine host passes each of its `engineArgs` that starts with `--fake-engine-` to the fake
engine.

### Extension policy

The managed storage values of the extensions (extension-settings spec 2.2, 2.3). The engine
puts each id in the policy namespace `POLICY_DOMAIN_EXTENSIONS/<id>`, and the extension reads it
from `chrome.storage.managed`.

| Switch | Value | Effect |
|---|---|---|
| `--antidetect-extension-policy` | The absolute path of a JSON file `{ "<id>": { "<key>": <value> } }` | The engine reads the file once, before the first extension loads. |

The core writes `extension-policy.json` in the profile folder and passes the switch only when an
extension of the launch set has settings. `setExtensionPolicy` replaces the whole bundle in a
running engine and answers after the policy service holds it. It works with extension automation
off. The core sends it before a `loadExtensions` of an extension with settings, and after a
settings write. An engine build before the method answers `unknown_method`, and the core then
applies the settings at the next launch.

The fake engine reads the file of the switch and records each `setExtensionPolicy` call. The
request `fakeExtensionPolicy` answers `switchPath`, `launchPolicy`, `calls` and `policy`. It is
not in `ENGINE_METHODS`. The switch `--fake-engine-no-extension-policy` makes the fake engine
answer `unknown_method` to `setExtensionPolicy`.

## Extension automation

The methods of this section serve the extension tools of the extension-automation spec. Every
method but `setExtensionAutomation` and `unloadExtensions` fails with `extension_automation_off`
while the switch is off.
The engine starts each launch with the switch off. The core sends `setExtensionAutomation` after
`launch` and again when a save changes the `automation.extensions` option of a running profile.

| Switch | Effect |
|---|---|
| Off | `listTabs`, the default tab and the tab methods behave as before this spec. A `tab` that names an extension surface fails with `extension_automation_off`. |
| On | `listTabs` lists the extension surfaces, and every tab method drives them. |
| Turned off while a popup shows | The popup stays open for the person. The next call on its id fails with `extension_automation_off`. |

An engine build before these methods answers `unknown_method`. The core then answers every
extension tool with `engine_without_extension_automation`.

### Extension surfaces

`TabInfo` carries `kind` and, on an extension surface, `extensionId`, the 32-letter extension id.
An engine build before this spec sends no `kind`, which means `tab`.

| `kind` | Surface | Id | `closeTab` |
|---|---|---|---|
| `tab` | A web page in a tab of a normal or popup window | `tab-<n>` | Closes the tab |
| `extension_page` | A `chrome-extension://` page in a tab of a normal window | `tab-<n>` | Closes the tab |
| `extension_window` | The tab of a `TYPE_APP_POPUP` window that an extension opened | `tab-<n>` | Closes the window |
| `extension_popup` | The toolbar popup | `popup-<n>` | Closes the popup |
| `side_panel` | An extension page in the side panel of a window | `panel-<n>` | Closes the panel |

The engine counts `<n>` of a popup and a panel in one counter and never reuses a number in one
launch. `active` is true for a shown popup and a shown panel. `default` is false on every extension
surface. `windowId` of a popup is the window of its toolbar. The window bounds methods act on the
window of the surface. `closeTab` never counts an extension surface as the last tab. `listTabs`
orders the surfaces by window activation, then the tab strip, the popup and the panel of each
window.

### Open and close

`runExtensionAction` runs the toolbar action on the active tab of the named window, else of the
last active normal window that shows a toolbar. It grants tab permissions as a toolbar click does.
With a popup it answers when the popup page commits, at most 10 s, and names the popup id. Without
a popup Chromium fires `action.onClicked`, and the answer is `clicked`. A popup that this method
opened stays open when it loses focus.

`openExtensionPage` with no `path` opens the options page of the manifest. Otherwise it opens
`chrome-extension://<id>/<path>`. `window: true` opens a new normal window, and `window: false` a
background tab in the last active normal window. `openExtensionSidePanel` opens the panel of the
extension in one window.

### Scripts

`evaluateExtensionBackground` with `context: "worker"` runs the script in the service worker of the
extension. A stopped worker starts first, with a deadline of 10 s (`worker_start_timeout`). With
`context: "offscreen"` the script runs in the main world of the offscreen document. The answer has
the shape and the size limits of the `evaluate` answer. `evaluate` with `world: "main"` on an
extension surface runs in the extension page and reaches its `chrome.*` APIs.

### Prompts, site access, commands and menus

`readExtensionPrompts` lists each open `chrome.permissions.request` prompt. `since` is an ISO 8601
time. The first answer, of the person or of `answerExtensionPrompt`, closes the prompt.
`setExtensionSiteAccess` applies `on_click`, `on_site` or `on_all_sites` as the puzzle menu does.
`on_site` needs `url`.

`runExtensionCommand` fires `chrome.commands.onCommand` with the tab. The command `_execute_action`
runs `runExtensionAction`. `listExtensionMenuItems` and `runExtensionMenuItem` replay a right click
at the point in top-level viewport CSS pixels. The engine builds the menu, reads or runs the
extension items, then closes it. An item has `type` `normal`, `checkbox`, `radio` or `separator`,
and `parentId` null for a top item.

### Lifecycle

`listExtensions` answers one `EngineExtensionInfo` per extension that the engine holds:
`id`, `name`, `version`, `manifestVersion`, `action` (`{title, popup}` or null), `sidePanel`,
`worker`, `optionsPage`, `commands` (`{name, description, shortcut}`, `shortcut` `""` when none is
set) and `siteAccess` (null with no host permissions). The core adds `loaded`, `inLaunchSet` and
`source` to build the `ExtensionEntry` of the `list_extensions` tool.

`unloadExtensions` removes each id from the running profile and closes its surfaces. The data of
the extension stays. The engine leaves no disable reason in the profile preferences, so the next
launch loads exactly the launch set. Each id of the call is in `unloaded` or in `failed`.
