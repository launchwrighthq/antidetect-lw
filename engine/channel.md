# Engine channel

The fork adds two things to Chromium: a way to inject one device config per
launch, and a private automation endpoint. Both match the reference fake engine
in `engine/fake-engine/`. The wire contract is `contracts/src/engineIpc.ts` and
`contracts/src/engine-ipc.md`. This document describes how the real engine
carries that contract.

## Device-config injection

The engine host starts the engine with the device config as JSON in the
`--antidetect-device-config` switch (`app/engine-host/src/engineCommand.ts`).
The browser forwards the switch to every renderer, and each renderer reads it
once, before the first navigation (`engine/overrides/blink/platform/antidetect/`).

Every surface hook reads its field from that one config, so the surfaces cannot
disagree at runtime (spec 2.2). The fake engine does the same in memory: `launch`
validates and clones the config, and each handler reads it back.

`launch` on the endpoint confirms the session. It compares the `deviceConfig`
it receives with the config of the switch. A different config fails with
`config_mismatch`, because a running engine cannot change its surfaces. An
equal config returns a `sessionId`.

## readFingerprint

`readFingerprint` returns the presented surfaces. The real engine returns the
config without the `noiseSeeds`. The seeds drive the canvas, audio, WebGL and
rects readback noise, and are never themselves presented. The fake engine echoes
the whole config for deterministic tests, which is the documented difference in
`engineIpc.ts`.

## The private automation endpoint

The endpoint is a browser-process object (agent-control spec 2.2, D1). Its code
is in `engine/overrides/chrome/browser/antidetect/automation/`, and
`engine/build/integrate.py` copies it into the tree
(`integrate_automation_endpoint`). The browser starts it in
`ChromeBrowserMainParts::PostBrowserStart` when `--antidetect-ipc-socket` is
set. Patch 0001 keeps a skeleton whose `IMPLEMENT` comment names these files.

| Item | Real-engine behavior |
|---|---|
| Transport, Linux and macOS | A unix socket at the switch path, mode 0600. The core puts it in a per-user folder with mode 0700: `$XDG_RUNTIME_DIR/antidetect-lw`, else `<tmpdir>/antidetect-lw-<uid>`. The endpoint creates a missing folder with mode 0700. It refuses to listen when the folder is not a directory owned by the engine's user, or has any group or other permission bit, and logs `refusing to listen` with the owner and mode. It removes a stale socket file first and refuses a peer of another user. |
| Transport, Windows | A named pipe at the switch path. Its DACL admits only the current user's SID, and it rejects remote clients. |
| Framing | One JSON value per line, split on `\n` (`IPC_LINE_DELIMITER`). `EngineRequest` in, `EngineResponse` out, matched by `id`. |
| Clients | One at a time. A second client gets one frame with `error.code` `busy` and is closed. A readiness probe that connects and closes at once does not block the next client. |
| Session | A connection is one agent session. `launch` first, else `not_launched`. A disconnect ends the session, and the next client starts a new one. |
| Threads | The socket runs on the browser IO thread. Every handler runs on the UI thread and answers from a callback, so no handler blocks the UI. |
| No DevTools | No method attaches a DevTools agent or opens a CDP session (D4). The page sees what it sees with no agent. |

Each method is one handler function. `automation_methods.cc` maps the method
names of `ENGINE_METHODS` to the handlers.

## Methods

A tab-scoped method targets the tab that its `tab` param names. With no `tab`,
it targets the default tab: the active tab of the last active normal window
(D3). See "Tabs" for the ids, the three tab methods and the state each tab
keeps.

| Method | Source in the browser process |
|---|---|
| `launch` | Compares the received config with the loaded one (see above). After a startup cookie import, the first `launch` also answers `cookieImport` (see "Startup cookie import"). The optional boolean `formFill` (absent means on) goes to `ApplyFormFill` in `form_fill.cc`. False sets four stock prefs to false on the profile: `credentials_enable_service`, `credentials_enable_autosignin`, `autofill.profile_enabled` and `autofill.credit_card_enabled`. It also sets the profile pref `antidetect.form_fill_off`, which `ChromePasswordManagerClient::IsFillingEnabled` reads, because no stock pref stops the password fill. Saved data stays on disk. True after false clears the four stock prefs and sets `antidetect.form_fill_off` to false. True with no false before it changes no pref. A value that is no boolean fails with `invalid_params`. The core also starts the engine with `--antidetect-form-fill-off` when the value is false. `FormFillOff` reads the switch or the pref, so a tab that the engine restores before the `launch` message fills no password. |
| `navigate` | `NavigationController::LoadURLWithParams` with a typed transition. It answers when the navigation commits, or with `navigation_failed` and the net error name, such as `ERR_CONNECTION_REFUSED`. A navigation that has not finished after 60 s, such as one to a server that accepts the connection and never responds, is stopped (`WebContents::Stop`) and fails with `navigation_failed` and `ERR_TIMED_OUT`. The test-only switch `--antidetect-test-navigate-deadline-ms=<ms>` replaces the 60 s, so `verify-automation.sh` checks the deadline in 3 s. The core never passes it. |
| `snapshot` | A one-shot accessibility snapshot of each frame of the page. The renderer turns accessibility on for the request only. A ref is `f<frame tree node id>n<accessibility node id>`. A node that a DOM node backs keeps its id, so its ref is stable while the page keeps the node. Boxes are in viewport CSS pixels, and `focusedRef` names the focused element. |
| `screenshot` | `RenderWidgetHostView::CopyFromSurface` of the viewport as PNG. With `ref`, the image is cut to the element box, or the call fails with `no_such_ref`. The copy has 5 s. With no copy in that time the call fails with `no_frame`, and a copy that arrives later is dropped (see "Page focus"). The test-only switch `--antidetect-test-drop-screenshot-copies=<n>` starts no copy for the first n screenshots of the process, so `verify-automation.sh` checks the limit. The core never passes it. |
| `readConsole` | `WebContentsObserver::OnDidAddMessageToConsole`, the newest 1,000 messages of the tab. |
| `readNetwork` | The navigation observers and `WebContentsObserver::ResourceLoadComplete`, the newest 2,000 requests of the tab. A navigation in flight has no `endedAt`. A subresource is listed when it ends. |
| `evaluate` | Runs the script in the main frame and awaits a promise result. The default world is a reserved isolated world (`ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION`), which shares the DOM and none of the page globals. `world: "main"` runs it in the page world. The result carries `kind: "script"` and the `world`. |
| `getCookies` | The profile's cookie manager in the browser process, `httpOnly` cookies included. With `urls`, each URL gets the cookies a request to it sends: `GetCookieList` with all-inclusive options, so the scheme decides on `Secure` cookies and every `SameSite` value and `httpOnly` cookie stays in. A cookie that two URLs share is listed once: the read keeps one cookie per name, domain, path and partition key, so one name in two partitions comes back as two cookies. With no `urls`, every cookie of the profile. A partitioned (CHIPS) cookie carries `partitionKey` `{ topLevelSite, hasCrossSiteAncestor }` from `CookiePartitionKey::Serialize`, and an unpartitioned cookie has none. No script runs and no request goes out. |
| `setCookies` | `CanonicalCookie::CreateSanitizedCookie`, then `SetCanonicalCookie` through the same cookie manager with `httpOnly` and an inclusive same-site context (browser-client spec D7). A `partitionKey` goes through `CookiePartitionKey::FromUntrustedInput`. A key it refuses gives `ok: false` with reason `INVALID_INPUT: partitionKey`. A partitioned cookie without `secure` is refused with `EXCLUDE_INVALID_PARTITIONED`. |
| `readFingerprint` | The loaded config without `noiseSeeds`. |
| `close` | Closes every browser window, as a person closes the last window, so session restore keeps the tabs. |
| `dispatchGesture` | Replays one planned gesture into the tab (see "Input replay"). It answers after the last event. |
| `click`, `hover`, `type`, `press`, `scroll` | With `humanInput: true`, records the action that the preceding `dispatchGesture` played and answers ok. With `humanInput: false`, sends the same events at the element centre with no path and no delay. |
| `dropFiles` | Replays the path as an OS file drag (see "File drop"). |
| `armFileChooser`, `fileChooserOutcome` | Arm the one-shot file slot of the tab and wait for the page's chooser to take it (see "File chooser hooks"). |
| `listTabs`, `newTab`, `closeTab` | List, open and close the tabs of the profile (see "Tabs"). |
| `setProxyRoutes`, `setTabProxy`, `readTabProxyRequests` | Replace the proxy route table, set the rule of a tab, and read the clicks on the tab menu item (see "Proxy routes"). |
| `startInputCapture`, `readInputEvents`, `stopInputCapture` | Arm, read and stop the profile-wide capture of the person's input (see "Leader capture"). |
| `goHistory` | Params `action` (`back`, `forward`, `reload`) and the optional `tab`. `NavigationController::GoBack`, `GoForward` or `Reload`, browser-initiated as the toolbar button. It answers at commit with `url`. No entry to go to fails with `no_history`. Code: `history_method.cc`. |
| `getWindowBounds` | Optional `window`, default the window of the default tab. Gives `bounds` and `workArea` in screen DIP, and `positioned`. Code: `window_methods.cc`. |
| `setWindowBounds` | Optional `window` and `bounds` (`x`, `y`, `width`, `height`). `BrowserWindow::SetBounds`. Gives the bounds after the change, and `positioned`: false when the platform ignores a client position, as on Wayland. Code: `window_methods.cc`. |
| `setDesktopPresence` | Param `onDesktop` (boolean). Takes every window of the browser off the desktop or puts it back, in place (see "Desktop presence"). Gives the new `onDesktop`. Another value fails with `invalid_params`. Code: `window_methods.cc`. |

## Startup cookie import

The core passes `--antidetect-cookie-import=<path>` only for a launch with a pending cookie import
(cookie-import-export spec 2.5). The file holds one `CookieImportHandoff` of
`contracts/src/engineIpc.ts`: `{ "mode": "merge" | "replace", "cookies": CookieInput[] }`. The
code is `cookie_startup_import.cc`, and `integrate_automation_cookies` in `integrate.py` adds the
call to `chrome_browser_main.cc`.

| Item | Real-engine behavior |
|---|---|
| Hook | `antidetect::RunStartupCookieImport(profile)` in `ChromeBrowserMainParts::PreMainMessageLoopRunImpl`, right after `PreBrowserStart()` and before `browser_creator_->Start`. That call runs session restore and opens the first tab. |
| Wait | The hook spins a `base::RunLoop` until the cookie store answers the last write. No tab exists before it returns, so the first request of a restored tab carries the imported jar. |
| File lifetime | A pool thread reads the file (32 MiB at most) and deletes it at once, read or not. The core deletes it again in a `finally` step. |
| Replace | `DeleteCookies` with an empty filter deletes every cookie of every partition, then the writes start. |
| Writes | `WriteCookieInputs` of `cookie_write_methods.cc`, the same builder and options as `setCookies`. One `SetCookieResult` per input, in input order. |
| Answer | The first `launch` of the engine process answers the list in `cookieImport`. A later `launch` has none. |
| Unreadable file | A missing, unreadable or malformed file gives `cookieImport: []` and an `antidetect: cookie import:` line in the engine log, with no cookie value. A length that differs from the input tells the core that the import failed. |
| Deadline | A store that has not answered after 30 s lets the browser start. A `launch` before the writes finish has no `cookieImport`, and the core keeps the import as failed. |

The hook runs where Chromium already spins a run loop for the first-run dialog. A navigation
throttle that holds the first navigation was rejected: it holds tab navigations only, and a
restored tab can start a request from a path that the throttle does not see. Tasks posted during
profile setup can run inside the wait, before the browser window opens. They are not tabs, so the
timing guarantee covers the first tab only.

`verify-automation.sh` proves it in the check `cookie_startup_import`. A first engine opens a
probe page with `no-store`, sets a cookie and closes. A second engine starts with
`--restore-last-session` and a `replace` handoff. The probe server reads the imported cookie, and
no old cookie, in the first request of the restored tab.

## Tabs

The tab methods and the tab param follow agent-control spec 2.13 (D15 to D17).
The code is `tab_target.cc`, `tab_driver.h` and `tab_methods.cc`
(`integrate_automation_tabs`).

A tab id is `tab-<n>`, with `n` the `SessionID` of the tab
(`sessions::SessionTabHelper::IdForTab`). The id stays the same for the life of
the tab, also when the tab moves to another window, and the browser process
never gives it to another tab. A window id is `window-<n>`, with `n` the
`SessionID` of the browser window.

One resolver, `ResolveTab`, reads the `tab` param of every tab-scoped method.
With no `tab`, it returns the default tab, as before tabs existed. A `tab` that
names no tab of an open normal or popup window fails with `no_such_tab`. A
`tab` that is not a string fails with `invalid_params`. `launch`, `close`,
`readFingerprint`, `getCookies`, `setCookies` and `clearCookies` take no `tab`:
they act on the profile.

| Method | Behavior |
|---|---|
| `listTabs` | Every tab of every open normal and popup window, window by window in the order the windows opened, each in tab strip order. Each tab gives `id`, `url` (the visible URL), `title`, `windowId`, `active` (the active tab of its window) and `default`. Exactly one tab has `default: true`. |
| `newTab` | With `window: true`, the default, `Browser::Create` opens a new normal window of the profile with the tab. The window shows with `ShowInactive`, so it takes no OS focus from the person, and `BrowserList::SetLastActive` makes it the last active window. Its tab is then the default tab. With `window: false`, the tab opens in the background of the last active window, and the default tab stays. `url` is loaded, else `about:blank`. It answers at once with the `TabInfo`; a caller waits for the load with `waitForLoadState`. |
| `closeTab` | Closes the tab as a person clicks its close button (`CLOSE_USER_GESTURE`). It answers when the tab leaves its window, or fails with `timeout` after 10 s when a leave-page dialog holds it; the tab then keeps its state. The only open tab fails with `last_tab`. When it was the last tab of its window, the window closes. |

With no normal window left, the default tab is the active tab of the last
active popup window, so `listTabs` gives exactly one default tab while any tab
is open.

No tab method sees an extension page (profile-extensions spec 2.14, D13).
`ForEachTab` leaves out every tab whose last committed URL or visible URL has
the scheme `chrome-extension`, so `listTabs` does not list it and its id fails
with `no_such_tab`. When the default tab shows an extension page, a call with
no `tab` fails with `no_tab`. `newTab`, the cookie methods and the window bounds
methods drive no page, so they take the last active normal window even when
its active tab shows an extension page (`LastActiveWebWindow`). `newTab`
refuses a `chrome-extension:` URL with `invalid_params`. An agent therefore
cannot drive a wallet popup or an options page.

Input to a tab that is not the active tab of its window first makes it the
active tab of its tab strip (`TabStripModel::ActivateTabAt`), as a person
clicks the tab strip. No OS window takes activation. The replay then waits
until `WebContents::GetVisibility` reads `VISIBLE` and the main frame has
presented a frame (`InsertVisualStateCallback`), so no event comes before the
page's `visibilitychange`. It fails with `timeout` after 2 s. Input is
`click`, `hover`, `type`, `press`, `scroll`, `dispatchGesture` and
`dropFiles`. A read, `evaluate` and `navigate` leave the tab strip as it is.
A `screenshot` of a tab that is not the active tab of its window fails with
`tab_hidden`.

The tabs of one window share one input lane. Input to a tab of a window where
another tab's replay plays fails with `gesture_in_progress`, before any
activation, so the playing tab stays active. Tabs in two windows replay at the
same time. A replay observes the tab strip of its tab: when the tab stops being
the active tab of its window, as when the person switches tabs, the replay
stops at once and fails with `tab_hidden`. Each step checks the same before it
sends an event, so no hidden page gets input. File drops follow the lane rule,
and the content half keeps one drag mark per tab, so two drops in two windows
each keep their own `screenX - clientX`.

When a tab goes, by `closeTab` or by the person, `TabLifetime`
(`tab_lifetime.cc`, a tab helper) drops its state from
`WebContentsObserver::WebContentsDestroyed`: a replay on it fails with
`no_tab`, its file slot expires, its driver goes, and its capture ring,
response waits and dialog history go. With no agent session attached, the
dialog manager hands every dialog to the stock manager and records none.

| State | Scope |
|---|---|
| Snapshot refs | One tab. A ref holds the frame tree node id, which the browser process never gives to a frame of another tab, so a ref of another tab fails with `no_such_ref`. |
| Console and network ring buffers | One tab each: `PageRecorder` is a tab helper. |
| Frame events and load state | One tab each: `FrameRecorder` is a tab helper. |
| Network capture, its ring and its response waits | One tab each, by tab key in `NetworkCapture`. A request of a frame belongs to the tab of the frame. A request of a shared or service worker belongs to no tab: it appears in the capture of every capturing tab whose filters take it, and a response wait of any tab can claim it. A `requestId` or a `waitId` of another tab fails with `no_such_request` or `no_such_wait`. |
| Dialog policy and dialog history | One tab each, by tab key in the dialog manager. |
| Armed file selection | One tab: each `TabDriver` owns a `FileChooserSlot`. A chooser of another tab shows the normal dialog. |
| Gesture replay and `gesture_in_progress` | One window: each `TabDriver` holds its replay, and the tabs of a window share one lane. Two tabs in two windows replay at the same time. |
| Page focus hold and the last pointer position | One tab: each `TabDriver` holds its own. Two driven tabs in two windows each keep page focus during their hold. |
| Cookies | The profile. |

The session keeps one `TabDriver` per open tab that it drove. The drivers end
with the session, so a disconnect stops every replay, releases every hold and
clears every file slot. `close` clears every file slot.

## Proxy routes

A tab and a domain can take a proxy other than the one of the launch (tab-and-domain-proxy spec).
`contracts/src/engine-ipc.md` holds the methods, the traffic table and the errors. The step is
`integrate_proxy_routes` in `engine/build/integrate.py`.

The switch `--antidetect-proxy-routes=<file>` names a JSON file with the params of
`setProxyRoutes`. `ChromeBrowserMainParts::PreCreateThreadsImpl` reads it, before any network
context and any restored tab. A file that does not parse ends the launch with a log line that names
the fault, and no tab opens.

| Part | Code |
|---|---|
| Route order and domain match | `net/antidetect/proxy_route_table.cc`. Standard library only, so `tests/test_proxy_route_table.py` compiles it alone and runs `contracts/conformance/proxy-domain-match.json`. |
| Decision per request | `HttpStreamFactory::JobController::DoResolveProxy` asks `net/antidetect/proxy_routes.cc` in place of the proxy resolution service. A rule gives one HTTP proxy on `127.0.0.1`, with no bypass list and no fallback. A rule with no port gives `ERR_PROXY_CONNECTION_FAILED`. |
| Route key | `network_restrictions_id`, which the browser process already sends with each request of a frame, a worker, a WebSocket and a preconnect. It encodes the tab, its rule and a change count. No renderer gets it. `content/browser/antidetect/proxy_route_keys.cc` makes the keys. |
| Table in the network service | `NetworkService.SetAntidetectProxyRoutes` carries the whole state. The browser process sends it after each start of the network service, before it makes a network context. |
| Live change | `services/network/antidetect/proxy_route_changes.cc` ends each loader, WebSocket, WebTransport and WebRTC socket whose route changed. |
| WebRTC | A page with a route gets the policy `disable_non_proxied_udp` and no private address. The network service also refuses a UDP socket of such a page. |
| Service and shared workers | A tab with a rule takes no service worker. The service workers of a storage key have one key, and each shared worker has one, with the rule that all its client tabs share. With no tab left, a worker keeps the last one. |
| Downloads | `content/browser/antidetect/download_rule.cc` stores the rule of the tab in the embedder data of the download. A resume and a retry name no tab, so their factory names that rule. |
| Page of `window.open('')` | It gets a network id and a loader factory of its own tab in `RenderFrameHostImpl::CreateNewWindow`, in place of those of its opener. `fetchLater` sends nothing from such a page. |
| Certificate fetches | `CertNetFetcher` names no tab. A routed stream job sets `LOAD_DISABLE_CERT_NETWORK_FETCHES`, and the TLS socket of TURN does the same. A signed exchange gets no such fetch while any rule exists. |
| Tab rule | `chrome/browser/antidetect/tab_proxy_rule.cc` sets it, writes it to the session data under `antidetect.proxy_rule` and reads it back before the first request. A popup, a duplicate and a discarded tab take the rule of their source. |
| Menu item | `Proxy for this tab` in `TabMenuModel`, only with `--antidetect-ipc-socket`. A click goes to the ring that `readTabProxyRequests` reads (`tab_proxy_requests.cc`), with an xdg-activation token on Wayland. |

With no switch and no call of these methods, the engine sends no table and each request takes the
stock proxy resolution.

## The humanInput flag

`click`, `hover`, `type`, `press` and `scroll` carry `humanInput`. A `true` value
means the engine host planned a human mouse path and human key timing and sent
it in a `dispatchGesture` call first (spec 2.5). The engine then counts the
action and sends no event. A `false` value means a direct engine action with no
human shaping. A direct `type` or `press` clicks the element first when it does
not hold focus, and waits 50 ms for that focus before a no-key character.

## Input replay

The replay is in `input_replay.cc`, `gesture_plan.cc` and `input_events.cc`,
with the content half in `content/browser/antidetect/automation_input.cc`
(`integrate_automation_input`). It moves no OS cursor and activates no window,
so several profiles take input at the same time (D6).

1. `gesture_plan.cc` turns each sample into a timed step. A point in viewport
   CSS pixels becomes window DIP through `AntidetectViewportScales`, which holds
   the page zoom, the page scale and the mobile emulation fit scale.
2. `InputReplay` runs each step at its `offsetMs` from a precise
   `base::DeadlineTimer` on the UI thread. Each event carries its planned time
   as its time stamp, as a device stamps an event when it happens, so
   `event.timeStamp` on the page follows the plan. A second gesture while one
   plays fails with `gesture_in_progress`. A disconnect ends the replay.
3. Each event goes to the event handler of the tab view's aura window
   (`RenderWidgetHostViewAura`), with the window as its target. That is where
   the window event processing delivers a device event, so the input router,
   the touch emulator and the wheel phases run as for a person. A press first
   gives the view window the aura focus, as `wm::FocusController` does for a
   real press, so a click moves the focus from the omnibox to the page. In a
   window with no OS focus that step would activate the OS window, so the
   replay skips it there and the page focus hold keeps the page focused.
4. A key press then inserts its character through the view's text input
   client, as `ui::InputMethodMinimal` does. A character with no key on the US
   layout, such as an emoji, goes in with `TextInputClient::InsertText`, and
   the page sees `input` with `inputType` `insertText`. That step waits up to
   500 ms for an editable element to take focus, and the rest of the plan
   moves by the wait. With no editable element after 500 ms, the gesture fails
   with `text_input_unavailable`.

| Gesture | Events |
|---|---|
| Pointer `move`, `hover` | A mouse move at each sample. |
| Pointer `click`, `doubleClick` | The moves, then after a 40 to 90 ms pause a press and a release 60 to 120 ms later with the planned button. A double click repeats it with click count 2. |
| Pointer `down`, `up` | The moves, then a press (`down`) or a release (`up`) of the planned button at the last sample. A held button stays down across gestures, and every event of the window carries it (agent-input-gaps spec 2.8). |
| Keys | Key down at the previous release plus `flightMs`, key up `dwellMs` later. A shifted character holds Shift around its key. |
| Keys of type `down`, `up` | Only the key down, or only the key up. A held modifier adds its flag to every later event of the window (spec 2.9). |
| Keys with `text` | One `InsertText` commit with no key event (spec 2.10). |
| Touch gesture | Each finger touches down at its first sample, moves through the others and lifts at its last one (spec 2.14). |
| Scroll | One wheel event per step at the last pointer position. The offsets round the running total, so the steps add up to the planned delta. |
| Pointer with `touch: true` | No moves. A click is a left press and release at the last sample, which the touch emulator of the mobile emulation turns into a tap. `hover` fails with `hover_not_supported_on_touch`. |
| Scroll with `touch: true` | A finger drag that moves by the opposite of each delta. It lifts and starts again when it would leave the inner 80 % of the viewport. |

The window event sink was rejected as the entry point. Its focus controller
activates the window on a press, and it tracks one global mouse position for
the process. The view handler skips both and keeps the event order of real
input from the view down.

macOS (spec 2.5 step 3, R35) runs the same plan and the same replay. Only
the last step changes, in `content/browser/antidetect/automation_input_mac.mm`
(`integrate_automation_input_mac`). The entry point is the set of
`RenderWidgetHostViewMac` calls that `RenderWidgetHostViewCocoa` makes once
it has turned an `NSEvent` into a web event:

| Event | Entry point |
|---|---|
| Mouse move, press, release | `RouteOrProcessMouseEvent` with the `blink::WebMouseEvent` of `ui::MakeWebMouseEvent`. A press first makes the view the first responder (`Focus`) when its window is the key window, as `-[NSWindow sendEvent:]` does. |
| Wheel | `RouteOrProcessWheelEvent`, which adds the wheel phases. A notch is 40 px, as `WebMouseWheelEventBuilder` counts a Mac mouse wheel. |
| Key down, key up | An `NSEvent` object of a US keyboard, as `cocoa_test_event_utils::SynthesizeKeyEvent` builds one, wrapped in `NativeWebKeyboardEvent`. Then the steps of `-[RenderWidgetHostViewCocoa keyEvent:]`: `BeginKeyboardEvent`, the raw key down through `ForwardKeyboardEventWithCommands`, a keypress for a character, Return and Tab, and `EndKeyboardEvent`. A page that leaves a key unhandled sends it back to AppKit, which gives it to the key window. So in a window that is not key, every replayed key is `skip_if_unhandled`, and it never reaches another window. |
| Shift, Control, Alt, Meta, CapsLock | A flags-changed `NSEvent` with the key's modifier flag and its left or right device flag while the key is down, as hardware sends. |
| Pause, NumLock, F21 to F24, ContextMenu | A Mac keyboard has none of them. The call fails with `invalid_params` and a message that names the key, before any event. |
| Text with no key | `ImeCommitText`, the call of `-insertText:replacementRange:` outside a key event. The page sees `input` with `inputType` `insertText`. |
| Touch (mobile config) | The same left press and release. The touch emulator of the mobile emulation sits in `RenderWidgetHostImpl::ForwardMouseEventWithLatencyInfo`, so it turns them into a tap on macOS as on aura. |

This entry runs the input router, the event routing to cross-site frames, the
touch emulator, the wheel phase handler and the keyboard shortcut check, as
for a person. No event goes to the window server, so no cursor moves and no
window activates. Two other paths were rejected. `CGEventPost` is OS-level
injection: it moves the person's cursor and goes to the window under it.
`-[NSApplication postEvent:]`, `-[NSWindow sendEvent:]` and a direct
`-[RenderWidgetHostViewCocoa mouseDown:]` stay in the process, but the window
makes itself key on a press, which activates it, and the window and the view
hit test the location against a window that headless never shows. The key
`NSEvent` object is kept because `NativeWebKeyboardEvent` takes the Mac key
code, the characters and the DOM key from it, as from a real key, and an
unhandled key goes back to the window's command dispatcher with it, as a real
key does.

Page focus (D7, D17): `PageFocusHold` in `page_focus_hold.cc` starts at a
gesture on a tab. Each tab driver has its own hold, so two tabs in two windows
hold at the same time, and the content half keeps a set of held tabs. While a
hold holds:

- `RenderWidgetHostViewAura::OnWindowFocused` sends no blur when the window
  loses OS focus (`integrate.py` adds the check), so `document.hasFocus()`
  stays true. Focus that moves to another view of the same window, such as the
  omnibox, still blurs the page.
- A hold on a tab whose window has no OS focus focuses the page.
- `WebContentsViewAura::GetVisibility` reports an occluded held tab as
  `VISIBLE` (`integrate.py` adds the check), so the page stays visible and
  painting when another window covers it. The start and the end of the hold
  apply the occlusion of the window again (`AntidetectUpdateVisibility`).
- On macOS, `RenderWidgetHostViewMac::OnWindowIsKeyChanged` skips
  `SetActive(false)` when the window stops being key. It still ends a pointer
  lock there, as stock `SetActive(false)` does, so the person's cursor never
  stays locked. `WebContentsViewMac::OnWindowVisibilityChanged` reports an
  occluded held tab as `VISIBLE`, but not when its window is minimized or the
  displays sleep: the occlusion checker reports both as occluded too.
  `WebContentsViewMac` keeps the last window visibility, so the start and the
  end of the hold apply it again. `WebContentsViewCocoa` reports an occluded
  window only after 1 s, so the hold also reads the window's occlusion at
  once, and a held tab that was just activated in a covered window shows
  without that delay. A new first responder in the window, such as the
  omnibox, still blurs the page. The release blurs a page whose view is first
  responder of a window that is not key.

A capturer (`WebContents::IncrementCapturerCount`) was rejected for the
visibility. A visibly captured tab turns `requestFullscreen` into
fullscreen-within-tab: `document.fullscreenElement` is set while
`innerWidth` and `innerHeight` keep the tab size. A person never produces
that state, so a page can read it. With the occlusion check, fullscreen during
the hold is stock.

The draw lock (frameless-windows spec D1): while a hold is on, it keeps one
`WindowDrawLock` (`window_draw_lock.cc`) on the OS window of its tab. The lock
is one `aura::WindowTreeHost::VideoCaptureLock`. On Wayland a minimized
window gets no frame callback from the compositor, and
`WaylandFrameManager` waits for that callback before it sends the next frame.
Without the lock, the first gesture or screenshot on a minimized window stops
the page: 0 frames per second, a wheel scroll moves 0 px, and a viewport copy
never answers. Under the lock the frame manager stops that wait, so the page
draws, scrolls and takes a click as in a shown window. A restore during the
hold leaves no gap.

The lock is on the window and not on the tab. It adds no capturer to the
`WebContents`, so the page reads no capture state, and `visibilityState`,
`document.hasFocus()` and fullscreen keep the values above. Two held tabs of
one window take two locks. A gesture on a held tab that moved to another
window takes the lock of the new window. The lock ends with the hold. A window
that closes first ends its lock by itself, because the lock keeps a weak
pointer to its host. X11 and Windows take the lock too, with no measured
change. macOS has no aura and takes no lock.

A `screenshot` takes its own `WindowDrawLock` from the start of the copy to
its answer, so a read of a minimized window needs no gesture before it. It
starts no hold, so `document.hasFocus()` does not change.

The 30 s window starts when a gesture ends or fails, and it stops while a
gesture plays. A long text or a wait for text input can take more than 30 s,
and the hold stays on to its last key. The hold ends when that window passes,
when the held tab stops being the active tab of its window, when the person
activates a window of the profile whose active tab no hold keeps, or when the
client disconnects. The window that `newTab` makes the last active one ends no
hold. The release gives the page the visibility of its window again,
then blurs the page when its window has no OS focus. With no gesture, a
profile behaves as stock Chrome. The test-only switch
`--antidetect-test-focus-hold-ms=<ms>` replaces the 30 s, so
`verify-automation.sh` checks the end of the hold in 3 s, and a gesture
longer than a 1.5 s hold. The core never passes it.

Known limits:

- On X11 a press takes the pointer grab of the view window until the release,
  as a real press does. A desk user who moves the mouse over Chrome during the
  press gives the page a stray move.
- A real mouse over the window still reaches the page between replayed events.
- The macOS replay has compiled and run only on Apple silicon. Windows runs the
  aura path, and no Windows build has compiled it yet.

## File drop

`drop_method.cc` replays the `dropFiles` path as an OS drag into the
drag-drop delegate of the view window (`WebContentsViewAura`), the path an OS
drag takes (D14). The drop data is a `ui::OSExchangeData` with the file paths.

1. A drag enter and a drag over at the first sample.
2. A drag over at each later sample, at its time.
3. After a 60 to 120 ms rest on the zone, a last drag over. The page has then
   answered the earlier ones.
4. When the page did not cancel `dragover`, the operation is none: the drag
   exits and the call fails with `drop_rejected`. Else the drop runs through
   `GetDropCallback`, and the page gets `drop` with `dataTransfer.files`.

A mobile profile fails with `hover_not_supported_on_touch`. A drag that the
session leaves before its drop exits, so the page sees `dragleave`. Stock
`WebContentsViewAura` reads the screen point of a drag enter and a drop from
the OS cursor, which a replay never moves. While a replayed drag lives,
`integrate.py`'s edit gives both the screen point of their own sample, as the
drag over has, so `screenX - clientX` is the same on every drag event. The
drop hit test of a cross-site frame answers after the replay ends, so the
drag mark lasts until `WebContentsViewAura::OnDropExit`
(`AntidetectSetAutomationDropPending`).

On macOS, `file_drag_mac.cc` runs the same steps through the
`WebContentsNSViewHost` calls that `WebContentsViewCocoa` makes for an OS
drag: `SetDropData` with the files and `DraggingEntered` at the first sample,
`DraggingUpdated` at each later one, then `PerformDragOperation` or
`DraggingExited`. Each call carries the view point and the screen point of its
own sample in its `DraggingInfo`, so `screenX - clientX` stays the same with
no edit of a stock file. `WebContentsView::GetDropData` tells whether the page
handles the drag.

## File chooser hooks

`armFileChooser` and `fileChooserOutcome` serve `set_input_files` (spec 2.6, D9,
D13). The slot is `FileChooserSlot` in `file_chooser_slot.cc`. Each tab has its
own slot, which the tab's `TabDriver` in the session owns. Two hooks answer the page's own chooser from it
(`integrate_automation_file_chooser`).

1. `armFileChooser` reads each path off the UI thread. A path that is not
   absolute gives `invalid_paths`. A missing path or a folder gives
   `not_a_file`, and the slot stays as it was. Else the files replace an
   earlier slot with their name and size.
2. The page opens its chooser after the trusted click: `input.click()` from a
   button, a click on a visible input, or `showOpenFilePicker`.
3. A hook answers the chooser of the tab from the tab's own slot. The slot
   then empties, and the outcome is `consumed` or `refused`.
4. `fileChooserOutcome` answers with that outcome. With no outcome yet, it
   waits up to `waitMs`. At the deadline it clears the slot and answers
   `expired`. An empty slot answers `expired` at once.

| Chooser | Hook | Armed slot | Engine action |
|---|---|---|---|
| Input, open one file | Start of `FileSelectHelper::RunFileChooser` | One path | Answers the listener with the file. No dialog. `consumed`. |
| Input, open one file | Same | Two or more paths | Cancels the chooser, so the input stays empty. `refused`, code `multiple_not_allowed`. |
| Input, open several files | Same | One or more paths | Answers with every file. `consumed`. |
| `showOpenFilePicker` | Start of `FileSystemChooser::CreateAndShow` | One path, or several with `multiple: true` | Answers with one handle per path. `consumed`. |
| `showOpenFilePicker({ multiple: false })` | Same | Two or more paths | Aborts the pick, so the page's promise rejects with `AbortError`. `refused`, code `multiple_not_allowed`. |
| Folder upload, save, `showDirectoryPicker`, `showSaveFilePicker` | Both | Any | Leaves the slot armed and shows the normal dialog. |
| Any | Both | Empty | The normal dialog, as for a person. |
| A chooser of another tab than the armed one | Both | Any | Leaves the slot armed and shows the normal dialog. |

The answer runs in a posted task, as a dialog answers after the call that
opened it. The input hook answers the `content::FileSelectListener` with
native files, so `FileChooserImpl` grants the renderer read access to each
path. The picker hook gives `FileSystemAccessManagerImpl` the paths as a dialog
would, so the sensitive-path check and the read grant run as for a person.
Content cannot reach chrome, so chrome installs the picker answer at endpoint
start with `content::SetAntidetectFilePickerHook`. The content half is
`content/browser/antidetect/automation_file_picker.cc`.

A file opens from disk when the page reads it, so a path list has no count
limit and a file has no size limit. The outcome lists `name` and `size` per
file, as `armFileChooser` read them. A disconnect destroys the session and
its slots. `close` clears every slot, and a tab that closes takes its slot.

`evaluate` is the one method that runs page script. Its result carries
`kind: "script"`, so a recording separates script from input.

## Leader capture

The capture serves the window synchronizer (window-synchronizer spec 2.3, D1,
D2, D11). The code is `input_capture.cc`, `input_capture_methods.cc` and
`target_probe.cc`, with the content half in
`content/browser/antidetect/input_capture_hook.cc`
(`integrate_automation_capture`). It runs in the browser process and only
reads: it never delays, changes or consumes an event, and no page sees a
listener, a script in its world or a DevTools agent.

| Item | Behavior |
|---|---|
| Observer | A `RenderWidgetHost::InputEventObserver` on the widget of each local root frame of each tab: the main frame and each out-of-process frame. A frame created while the capture runs gets one, and a tab that opens gets the capture. |
| Events | `pointer`, `rest`, `wheel`, `key`, `text`, `redacted`, `navigation`, `tab`, `fileChooser` and `drop`, with the fields of `contracts/src/engineInput.ts`. `x` and `y` are top-level viewport CSS pixels: the widget point goes to the root view (`TransformPointToRootCoordSpaceF`) and is divided by the `dip_per_css` of `AntidetectViewportScales`. A `move` is reported only while a button is down, at most once per 50 ms. Wheel deltas are summed per 50 ms, in DOM sign. A `rest` follows 100 ms with no move. |
| Order | One ring of 2,000 events (`cursor_ring.cc`). An event that waits for its probe holds the later events back, so the ring keeps the order of the person's input. A probe that has not answered after 2 s gives `target: null`. |
| IME | `RenderWidgetHostImpl::ImeCommitText` calls `AntidetectNotifyImeCommit` on every desktop platform. Stock Chrome runs its IME observers on Android only. |
| Tabs | A `TabStripModelObserver` on every window reports `opened`, `closed` and `activated`. A tab with an opener, or whose first entry is a link or a form, has `cause: "page"`. A tab that moves between windows keeps its capture and reports nothing. |
| Navigation | The commit of the primary main frame, with `transition` from the page transition (`typed` covers a typed address and an omnibox search; a bookmark is `other`) and `initiator` from `IsRendererInitiated`. |
| File chooser and drop | `file_chooser_hook.cc` reports each chooser that shows its dialog. `WebContentsViewAura::CompleteDrop` reports a drop with files, except while a `dropFiles` replay of the tab is recent. |
| Lifetime | `startInputCapture` starts or restarts the capture and clears the ring. A disconnect of the client that started it stops it: a 500 ms watch resets the capture, and no event is read in between. |

`readInputEvents` is a cursor read. With `waitMs` (0 to 30,000, default 0),
it answers at the first event above `since` or at the deadline. The wait is a
timer, so the endpoint answers other calls meanwhile. A value outside the
range fails with `invalid_argument`. A read before `startInputCapture`
fails with `capture_not_started`.

The probe runs a script in the reserved isolated world of the local root
frame under the point. It descends into same-origin child frames and names
the nearest ancestor with an interactive role or an editable one. It
computes `role` and `name` with the functions of
`app/mcp/src/locator/selectorScript.ts`, so the core locator
`role=<role>[name="<name>"]` with `nth` finds the element again. The probe
runs at each `rest` and keeps the result. A `down` within 1 CSS pixel of the
rest point takes the kept result, so the descriptor shows the page before
the press. A `down` after a move with no rest probes at the press.

Each step that `InputReplay` sends runs under the replay mark of its tab
driver (`tab_driver.h`). The mark holds the step's planned time, which
stamps its events, and a flag while the step runs. The observer skips a
marked event, so a `dispatchGesture` into a capturing engine adds no event.

A key down into a password field gives `redacted` with no key and no text.
Each key waits in the capture for its ack from the renderer, because the text
input state of a clicked field can arrive after the next keys. At the ack,
two sources decide: the text input state of the tab's active widget
(`ui::TEXT_INPUT_TYPE_PASSWORD`), and a check of `document.activeElement` in
the isolated world of the focused frame. Either one that finds a password
field redacts the key. A key with no ack within 2 s counts as a password key.
An IME commit while the text input state is a password field also gives
`redacted`. The key up and the character event of a password key give
nothing. The password never leaves the engine.
## The DevTools pipe

The engine runs with `--remote-debugging-pipe` only for a profile with the Playwright and Puppeteer
switch on (automation-port spec 2.2, D1, D2). With the switch off, the engine command line has no
remote debugging switch, and `buildRealEngineCommand` drops one that the core config adds. No
launch opens `--remote-debugging-port`, so the engine never listens on a DevTools port.

| Item | Real-engine behavior |
|---|---|
| Transport | The engine reads CDP commands on fd 3 and writes replies and events on fd 4. Node opens both pipes when `EngineCommand.cdpPipe` is true (`processSpawner.ts`). |
| Framing | One JSON message per NUL byte (`CdpPipe`, `app/engine-host/src/cdpPipe.ts`). |
| Owner | Only the core holds the pipe. It bridges the pipe to the endpoint on its own loopback listener (spec 2.4). |
| Lifetime | Chrome closes when fd 3 closes (`CloseBrowserSoon` in `remote_debugging_server.cc`). The host closes the pipe only after the engine exits, so a stop still closes the windows first. |
| Hidden display | The engine of a hidden launch runs with no wrapper, so fds 3 and 4 reach it. The compositor and the bus never get them. |
| `listTabs` | Each tab carries `targetId`, its DevTools target id (`DevToolsAgentHost::GetOrCreateFor(tab)->GetId()`), only when the browser has `--remote-debugging-pipe`. Without the switch, `tab_methods.cc` makes no DevTools call. |
| `navigator.webdriver` | The pipe switch turns on `AutomationControlled`. The core puts `navigator.webdriver: false` in every launch config, which the engine reads first (D5). |
| Fake engine | No pipe and no `targetId` (D12). |

`engine/build/verify-cdp-port.sh <chrome>` runs the real-engine cases of spec 3.3 against a core on
port 5210 in a private Xvfb. `engine/build/cdp-probe.html` is the probe page of those cases.

## Desktop presence

`docs/specs/archive/2026-12-16-agent-display-and-live-move.md` 2.3 to 2.6. The browser process holds one
state: on or off the desktop. `ui/base/antidetect/desktop_presence.cc` keeps it, the switch
`--antidetect-off-desktop` starts the browser off, and `setDesktopPresence` changes it. Each window
system reads the state in its own module: `presence_linux.py`, `presence_win.py` and
`presence_mac.py`, which `integrate_desktop_presence` in `integrate.py` calls.

| Linux window | Off the desktop | Back on the desktop |
|---|---|---|
| Wayland toplevel | No `xdg_toplevel`. The frame manager acknowledges each frame with no commit, so the page draws at the claimed rate. | A new `xdg_toplevel` and a full damage of the window. |
| X11 window | Withdrawn. The client keeps its mapped state, and the window manager state stays as it was. | Mapped again. |
| Buffers of a Wayland window | Each buffer that a frame held is marked as free, because the hide attached a null buffer. | The first frame attaches its buffer, whichever it is. |
| Bubble, also a bubble of a bubble | No surface role. It stays shown, and an active bubble stays active. | Shown again. It takes a frame only after its Wayland window has a configure, so `AckConfigure` damages it then. |
| Menu or tooltip | Closed at the move, as at a dismissal by the compositor. A menu that opens off the desktop gets no role. | Closed at the move. |
| Window that opens off the desktop | It starts off. The first window that is not inactive takes the activation. | |

| Case | Engine behavior |
|---|---|
| Activation off the desktop | One window of the windows off the desktop is active. It keeps that state through the move. When an active window closes, another window off the desktop takes the activation. |
| Activation after a move back | The windows report the activation that they had off the desktop until the compositor focuses the active window. A focus on another window of the browser in the first 2 s is the placement, and the hold ignores it. A focus after that ends the hold. With no focus on any window, the hold stays, and `document.hasFocus()` stays true. |
| Order of a move back | The active window maps last, so the compositor focuses it last. |
| Minimized window | A move back restores it, because a person asked to see it. |
| Maximize, fullscreen, restore off the desktop | Apply at once, with the display bounds or the work area as the size. The next move back carries the state to the compositor. An X11 window maps with its normal size, because a window manager restores to the size at the map. |
| File chooser off the desktop | A chooser that would show a dialog waits for the move back, then runs (`file_chooser_hook.cc`). A chooser of a closed frame is cancelled. An armed agent slot answers at once, as on the desktop. |
| Other dialogs of the system off the desktop | `showOpenFilePicker`, `showSaveFilePicker`, `showDirectoryPicker`, save as, the system print dialog and the portal color picker wait in their Linux portal class, also on a host that then uses GTK. `ui::antidetect::RunOnDesktop` keeps them. A file or print dialog whose window closed meanwhile is cancelled. The screen share portal dialog does not wait. A dialog that is open at a hide stays on the desktop. |
| Launch token | A start off the desktop drops the launch activation token, which expires before the first show. |

### Frames of an X11 window off the desktop

An X server paces a withdrawn window at about 57 frames per second. Off the desktop the output
device of the GPU process (`skia_output_device_gl.cc`, `skia_output_device_vulkan.cc`) draws each
frame, reports it as presented and gives none to the X server. The browser sends the state with
`GpuService.AntidetectSetOffDesktop` (`gpu_off_desktop.cc`), and a new GPU process gets it as the
switch `--antidetect-off-desktop`. The window draws once more 200 ms after it maps.

### Page size hold

`mobile_emulation.cc` keeps the page area of a desktop config through a move. On a move, each tab
holds its last page area and the size of its browser frame. A resize in the 2 s after a move to the
desktop is the placement by the desktop: the page keeps its size and draws scaled from the top left
corner. A smaller window draws it smaller. A larger window never draws it larger than before the
move. The renderer reports the outer window as the page area plus the browser frame
(`integrate_desktop_emulation`).

The first new size after the 2 s is a resize by the person, and it ends the hold with a normal
`resize` event. A sync of the visual properties with the same size, as at a navigation, ends no hold.
A move off the desktop has no placement, so each new size off the desktop ends the hold. A
background tab that gets its first resize later, at its activation, also ends its hold then.

### Claimed display signals

| Signal | Source | Code |
|---|---|---|
| Frame rate | `--antidetect-frame-rate`. The browser caps it at the fastest monitor that is connected when the first GPU process starts, and gives the GPU process the result. A claimed rate within 1 percent of that monitor stays as claimed, so a 59.94 Hz monitor gives a claimed 60. Viz paces every root compositor with a `DelayBasedBeginFrameSource` at that rate on every system, and drops the vsync timing of the monitor. | `claimed_frame_rate.cc`, `monitor_rate.cc`, `integrate_claimed_frame_rate` |
| `prefers-reduced-motion` and `Sec-CH-Prefers-Reduced-Motion` | `media.prefersReducedMotion` of the device config, false with no field. A launch with no config reads the host. | `GetConfigPrefersReducedMotion` in `mobile_emulation.cc` |

Ozone Wayland gives `display::Screen` no refresh rate, so `wayland_output.cc` records the rate of
each current output mode in `monitor_rate.cc`. The rate is fixed for the session: a GPU process
that restarts gets the same value.

These host display preferences still read the host, with no claim in the config:

| Media feature | What it reads on Linux |
|---|---|
| `prefers-color-scheme` | The browser theme setting of the profile. With the system setting, the `color-scheme` portal setting, else the GTK theme (`os_settings_provider_gtk.cc`). |
| `prefers-contrast` | `more` when the GTK theme name holds "high" and "contrast", else `no-preference`. |
| `forced-colors` | Always `none`: no Linux settings provider reports forced colors. Windows reads its contrast themes. |
| `prefers-reduced-transparency` | Always `no-preference` on Linux. macOS and Windows read the host. |
| `inverted-colors` | Always `none` on Linux. macOS reads the host. |

### Presence check

`engine/build/presence_probe.py <chrome> [--platform wayland|x11] [--size WxH] [--only a,b]` runs
the rows of spec 3.3 on a private desktop. The desk of the system starts the desktop, launches the
engine and counts the engine windows that a person can see. Linux uses a private KWin with a
private Xwayland (`private_compositor.py`). `spectacle` takes the screenshots of that desktop for the
rows that count the pixels of one color: a still popup after a return, and a page at its size in
fullscreen, maximized and in a larger window. The other desks skip these rows.
`presence_desk_win.py` and `presence_desk_mac.py` give the same `Desk` class on Windows and macOS.
`verify_automation.py --hidden` runs it as the check `desktop_presence`: on Wayland, on X11, and on
both with a 1280 by 720 desktop for the page size hold.

## Checks

`engine/build/verify-automation.sh <chrome>` proves the endpoint on a compiled
binary. It drives the socket with `engine/build/automation_client.py` and
prints PASS or FAIL per check of spec 3.3.

`engine/build/verify_automation_mac.py --chrome <path on the host> --host <ssh host>` runs the
macOS input checks of spec 3.3 on a macOS host from a Linux machine over ssh. It
needs no Node on the host, so it copies the check scripts, the device catalog and the
engine IPC contract to a temp folder on the host and runs
`verify_automation.py` there in python3. On macOS that script starts each
engine with `--headless=new` and `--use-mock-keychain`, starts no private
desktop and refuses `--headful`, so no window opens on the host. The runner
runs nine checks: `human_click`, `key_timing`, `human_scroll`, `emoji_text`,
`drop`, `background_tab`, `one_window_lane`, `every_method` and
`touch_profile`, each after the checks whose state it reads. On macOS,
`key_timing` also presses Control, Alt, Meta and CapsLock, and the page must
read each modifier only while its key is down. Pause, NumLock, F21 and
ContextMenu must fail with `invalid_params` and the key's name.

| Check left out of the headless run on macOS | Reason |
|---|---|
| `page_focus`, `long_gesture_hold`, `covered_window`, `omnibox_click` | They need OS focus or a window on screen, which headless has not. `--windowed` runs them. |
| `fullscreen_hold`, `two_agents` | Not in the "macOS input" row of spec 3.3. Both also run headless with `--only`, and `--windowed` runs them. |
| `frame_drop`, `two_engines` | Not in that row, and not run on macOS yet. |
| Every check that is not an input check | Outside the macOS input scope of R35. |

A process that ssh starts has no window server session, so `human_click`
cannot read the OS cursor there. `one_window_lane` cannot press Ctrl+Tab on a
headless window, so on macOS a trusted key makes the page open a foreground
tab, which takes the active tab from the replayed one in the same way.

`verify_automation_mac.py --windowed` runs the window and OS focus checks in
the console user's GUI session, with windows on the host's screen:
`page_focus`, `long_gesture_hold`, `fullscreen_hold`, `covered_window`,
`two_agents`, `omnibox_click`, and two macOS checks. `key_redispatch` replays
keys that a page leaves unhandled into a window that is not key, and the key
window's page must get none. `pointer_lock_release` takes a pointer lock after
an agent click, then a test window takes the OS focus, and the lock must end
while the hold keeps the page focused.

- `mac_gui_job.py` bootstraps a launchd agent into `gui/<uid>`, because ssh
  gives no window server session and `launchctl asuser` needs root.
- That session may not read a removable volume, so the runner copies the app
  and its component-build dylibs to `/tmp` and starts the copy once over ssh,
  which absorbs the scan of the new files.
- `mac_desktop.swift`, built into a FocusTest app, gives the window stack,
  the active app and a window that takes the OS focus (`mac_desktop.py`).
  macOS 14 activation is cooperative, so the app starts through
  LaunchServices and yields the activation to an engine.
- On macOS, `omnibox_click` puts the focus in the omnibox with the start tab of
  a new engine, because macOS has no F6 pane key.

The proxy route checks are in `engine/build/proxy_route_probe.py`, with the names `proxy_routes_*`.
Fake proxies on `127.0.0.1` answer every page and log each host, so a check needs no network.
`proxy_routes_first_request`, `proxy_routes_session` and `proxy_routes_menu` open a window on the
private Xvfb. A `--hidden` run opens no menu and reopens no closed tab.

The leader capture checks are in `engine/build/leader_probe.py`.
`input_capture` and `password_redacted` start a windowed engine on the
private Xvfb, and `xte` (XTest) clicks and types into its window. A
`--hidden` run and macOS skip both. `capture_skips_replay` runs headless.

## Extension hiding

The core adds `--antidetect-hide-extensions` when a profile turns Hide extensions on (spec D30).
The browser forwards the switch to every renderer through `kSwitchNames`. `integrate.py` makes
every web-accessible resource need the per-session guid URL. `externally_connectable` keeps
stock behavior, so a vendor sign-in page can still message its extension.
`verify-hide-extensions.sh` proves both on a compiled binary.

## Headless cookie read

An export reads the cookies of a stopped profile with a headless run on a copy (profile-backup-transfer
spec 2.6). The engine host starts it with `headless: true` in `EngineLaunchOptions`, and
`buildRealEngineCommand` then gives `--headless=new`, the user-data-dir of the copy, the automation
socket, the device config, the Google traffic flags, the host arguments and `about:blank`. The run gets
no window, proxy, font set, hidden display or session restore switch, and no `DISPLAY` or Wayland
variable. It needs no C++ change. The endpoint starts in `PostBrowserStart`, which headless runs, and
`getCookies` reads the cookie manager of the `about:blank` tab (`automation_target.cc` `DrivenTab`).

`engine/build/verify_backup_cookies.py <chrome> [--windowed]` proves it on a compiled binary. It sets
cookies on a profile, closes it, copies `Local State` and `Default/Cookies` into a 0700 folder, reads
`getCookies` headless on the copy, and checks that the persistent cookies are equal and that no file of
the original folder changed. `--windowed` runs the first launch on a private Xvfb. An
`out/linux-x64` build passed both modes. A session cookie did not survive the close,
also with `--restore-last-session`, so the read returns persistent cookies only.

The fake engine keeps its jar as JSON in `<userDataDir>/Default/Cookies` (`cookieFile.ts`). It loads
the file at `launch` and saves it after each jar change. It ignores any other content, such as a real
SQLite, and never overwrites it. The fake file also keeps session cookies, which the real engine loses
at close. That is a documented difference.

## User extensions

The core passes the extensions of a profile's launch set as one
`--load-extension=<folder>,<folder>` switch, one library version folder each
(profile-extensions spec 2.2, D1). Chromium loads each folder as location
`kCommandLine` and keeps no record of it in the profile, so the switch list is
the whole set of each launch. The extension data stays in the profile under the
extension id, also for an extension that a launch leaves out (D10, R18).

Stock Chromium ignores `--load-extension` when the profile turns on Enhanced
Safe Browsing. `integrate_load_extension_gate` removes that return from
`ExtensionService::LoadExtensionsFromCommandLineFlag`. The policy gate
(`ExtensionInstallTypeBlocklist`) stays, because the engine runs no policy.

`--antidetect-remove-extension-data=<id>,<id>` clears the data of each id
before any command-line extension loads (spec 2.10, D9). The code is
`chrome/browser/antidetect/extension_data_purge.cc`
(`integrate_remove_extension_data`).

| Store | How it is cleared |
|---|---|
| Origin storage of `chrome-extension://<id>` in the default storage partition | `StoragePartition::ClearDataForOrigin` with every mask except the shader cache: IndexedDB, local storage, Cache Storage, service worker registrations, file systems |
| Extension cookies | `ChromeExtensionCookies::ClearCookies` |
| `chrome.storage` local, sync and managed | `StorageFrontend::DeleteStorageSoon`, then the folders `Local Extension Settings/<id>`, `Sync Extension Settings/<id>` and `Managed Extension Settings/<id>` are deleted on the extension file sequence |

The browser skips an id that is not 32 letters of a to p and logs it. The purge
runs for the first regular profile only. With the switch, `ExtensionService::Init`
loads `--load-extension` from the purge callback, after `SetReadyAndNotifyListeners`,
so a startup URL can load before the extensions do. Without the switch the load
runs at its stock place in the same task.

`launch` answers only after the purge finishes. Its result then holds
`removedExtensionData`, the cleared ids, sorted and without repeats. Without
the switch the field is absent. The fake engine echoes the same field.

`engine/build/verify-user-extensions.sh <chrome>` proves R2, D9, D10, R12,
D13 and R18 to R21 on a compiled binary with the MV3 fixture of
`engine/build/fixtures/user-extension/`. Its r19 check saves a screenshot of the
private screen for the live case L2.

### Load into a running browser (`loadExtensions`)

The extensions-marketplace spec 2.7 (D6, R10) adds the engine IPC method `loadExtensions`. Its
code is `load_extensions_method.cc`, and `integrate_automation_load_extensions` in `integrate.py`
adds the file to the build. The step edits no stock file.

| Param or result | Value |
|---|---|
| `folders` | A list of absolute extension folders. Another value fails with `invalid_params`. |
| `loaded` | One `{id, folder}` per folder whose extension is enabled. `folder` is the text of the param. |
| `failed` | One `{folder, message}` per folder that did not load. `message` is the Chromium load error. |

The method gives each folder to `UnpackedInstaller::LoadFromCommandLine`, the entry that
`--load-extension` uses at startup. The extension therefore has the location `kCommandLine` and
the id of its manifest `key`, and its data stays under that id across a restart. The call reads
the manifest on the UI thread, as startup does. A failure opens no dialog.

| Case | Answer |
|---|---|
| An enabled command-line extension already has the folder's real path | `loaded`, with no second load |
| The folder does not exist | `failed`, "the folder does not exist" |
| The manifest is missing or invalid | `failed`, with the Chromium message |
| The install checks finish with the extension not enabled | `failed` |
| The browser has no window, or it closes during the load | `failed` |

The method answers after every folder has a row. It resolves each folder to its real path on the
extension file sequence first. It unloads nothing. A folder with a new version of a loaded id
replaces that extension, as an update does, so the core sends only ids that the session does not
hold. The policy gate `ExtensionInstallTypeBlocklist` of the startup path does not apply: the
engine runs no policy.

The `live_load` check of `verify-user-extensions.sh` proves the method. It loads the fixture into
an engine that started with no extension, reads the page mark in a new tab and writes data. It
then restarts with `--load-extension` of the same folder and reads the data back.
