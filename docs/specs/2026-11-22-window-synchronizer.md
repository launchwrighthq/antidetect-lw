# Window synchronizer: one leader window drives many profiles

Date: 2026-11-22
Status: approved

A person who runs many profiles repeats the same steps in each profile window. Today the app
gives no way to do a step once and see it happen in every chosen profile. The engine replays
input that the core plans, but it cannot report what a person does in a window. This spec
delivers:

1. **Leader capture.** The engine reports the person's input in one leader profile to the core:
   pointer, keys, wheel, typed navigation, back, forward, reload and tab actions. The capture runs
   in the browser process, so no page can see it.
2. **Follower replay.** The core turns each leader action into the same action in every follower
   profile. It finds the target element again in each follower and plans its own human path and
   timing there, with a random delay per follower.
3. **Control and status.** A new Sync screen starts, pauses and stops a sync, adds and drops
   followers, arranges the windows on the screen, and shows each follower as in sync, lagging,
   diverged or error, with a live picture of each hidden follower.
4. **Text with variation.** Mirrored typing keeps the leader's text and gives each follower its own
   timing. A "Send text" box types one text into every profile, with a variant per follower.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row for this spec:

| # | Feature | What it is |
|---|---|---|
| 8 | Window synchronizer | One person's clicks and typing repeat in many profiles at once |

The scope also covers one leader and several followers; navigation,
clicks, typing, scrolling, tab open and close; start, pause, stop; add or drop a follower; window
arrangement; per-follower status; text input with optional per-follower variation. Item 9 (a
no-code automation builder) is refused, so this spec records no macro and replays nothing later.

### 1.2 Acting accounts

The actor is the person at a Linux host. The person acts in the leader window by hand. Followers
are profiles that this core runs, visible or on the hidden display. No live case in this spec
uses a real account: live runs use a local fixture page and a public page with no
login.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Engine IPC | `contracts/src/engine-ipc.md` and `contracts/src/engineIpc.ts`: one request, one response, matched by `id`. Cursor reads (`readFrameEvents`, `readDialogs`) return ring entries above `since`. | No method reports person input. Nothing pushes an event to the core. |
| Input replay | `dispatchGesture` replays a planned `Gesture` (`pointer`, `keys`, `scroll`) into the tab view (`engine/channel.md` "Input replay", `input_replay.cc`, `gesture_plan.cc`). | `KeyStroke` has no modifiers. Only Shift is held around a key (`gesture_plan.cc` `AddKeys`), so Ctrl+A or Ctrl+Enter cannot replay. |
| Input planners | `app/engine-host/src/input/` plans human paths (`humanMousePath.ts`), key timing (`humanKeyTiming.ts`) and wheel steps (`humanScroll.ts`). `engineInputInjector.ts` sends one `dispatchGesture` per gesture. | None. The follower replay reuses them. |
| Element match | `app/mcp/src/locator/`: `role=`, `text=`, `css=`, `label=`, `placeholder=`, `xpath=` selectors run in the isolated world (`selectorScript.ts`). `actionable` scrolls a match into view, `clickAt` sends a human click. | No way to build a selector from an element the person clicked. |
| Chromium hook | `content/public/browser/render_widget_host.h` at tag 141.0.7390.54 has `RenderWidgetHost::InputEventObserver::OnInputEvent`. `RenderWidgetHostImpl::NotifyObserversOfInputEvent` calls it for each event sent to the renderer. | The engine attaches no observer. The IME text observers (`ime_input_event_observers_`) run on Android only, so a desktop IME commit reports nothing. |
| Sessions | `app/core/src/sessionManager.ts` holds one `LaunchedSession` per running profile, with its `display` and its `AutomationClient`. | No group of sessions. |
| Tool lanes | `app/mcp/src/profileQueue.ts` orders tool calls per tab of one profile. | No notion of a profile that a sync owns. |
| Window | `app/core/src/profileWindow.ts` sets the first window size. `app/core/src/linuxWindowIcon.ts` gives each profile its own window class (`linuxWindowClass`). | No method moves or resizes a running window. |
| Navigation | `navigate` loads a URL with a typed transition. | No back, forward or reload method. |
| UI | `app/ui/src/app/TopBar.tsx` lists Profiles, Devices, Proxy scripts and Settings. `ProfileTile.tsx` shows the status chips. | No Sync place and no leader or follower mark. |
| Settings | `app/core/src/settingsStore.ts` keeps key and value rows in the app database. | No sync setup row. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Agent-control spec](2026-11-20-agent-control-real-engine.md) D6 and 2.5 (input replay) | Adds a capture beside the replay (2.3). The replay marks its own events, so the capture never reports them. `KeyStroke` gains `modifiers` (2.6). |
| [Agent-control spec](2026-11-20-agent-control-real-engine.md) 2.13 (tabs) | No change to the tab rules. The follower replay obeys the one-lane-per-window rule. |
| [Hidden display spec](2026-11-21-hidden-display.md) Q2 ("Launch hidden" in the app UI) | The Sync setup can launch stopped followers hidden (D13). It adds no Launch hidden control to the tile. |
| [Browser-client spec](2026-11-20-browser-client-api.md) 2.4 (locators) | The follower replay reuses the locator script to find the target element (D3). |
| [Bulk actions spec](2026-11-22-bulk-actions.md) | It owns multi-select on the home screen. This spec picks profiles on its own Sync screen and does not depend on it. |
| [Team sharing spec](2026-11-22-team-sharing.md) | It owns the run lock across machines. A sync runs on one core only (D17). |
| [Automation port spec](2026-11-22-automation-port.md) | It owns outside scripts. A sync refuses agent input on its profiles (D14), and an automation port script gets the same refusal. |

### 1.5 Exclusions

- No record and replay later. A sync mirrors live and keeps no action log on disk (item 9 refused).
- No sync over MCP, the HTTP tool route or the Python client. Only the person drives a leader.
- No sync between machines.
- No captcha solving. A follower that shows a challenge waits for the person.
- No mirroring of a file chooser, a file drop or HTML5 `draggable` drag and drop.
- No mirroring of browser UI other than a typed address, back, forward, reload and tab actions.
  Bookmarks, settings pages, the extension menu and the downloads bar stay per profile.
- No mix of mobile and desktop profiles in one sync (D4).
- No window placement on GNOME or another non-KDE Wayland desktop. There a sync only resizes (D12).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The engine captures leader input with `RenderWidgetHost::InputEventObserver` on each widget of each leader tab, plus a desktop IME commit hook. `startInputCapture` arms it. See 2.3. | The observer runs in the browser process. The page sees no listener, no DevTools agent and no extra event. With no capture armed, the profile runs stock. | A listener in the page or the isolated world: it must load in every frame on every navigation, it races the page load, and it cannot see the address bar or the tab strip. An OS hook (XRecord, libinput): Wayland forbids it, and it sees other windows. |
| D2 | The core reads the events with `readInputEvents`, a cursor read that waits up to `waitMs` for the next event. See 2.3. | It keeps the one-request-one-response rule of `engine-ipc.md`. The endpoint already answers from callbacks, so a waiting read blocks no other call. | Server push frames: every client would need a frame router, and the transport rule changes. A fixed poll: it adds up to one poll period of lag to each action. |
| D3 | Each press carries a target descriptor of the element under the pointer. The core builds locators from it and finds the element in each follower. The follower plans its own path to its own box. See 2.4. | Followers have other devices and window sizes, so the same point hits another element. A copied point or path is the same trace in every account. | Relative coordinates: a wrong click in a real account. A snapshot ref: a ref names one node of one tab and never resolves in another profile. |
| D4 | Every follower has the leader's form factor (`navigator.userAgentData.mobile`). Other device fields may differ. A mismatch refuses with `form_factor_mismatch`. See 2.4. | Sites serve another layout to a phone, and a tap differs from a click. Within one form factor, the element match absorbs the size difference. | One device for all: each profile has its own device by design. Any mix: most actions would diverge at once. |
| D5 | The core turns raw events into actions: click, double click, hover, text run, key, scroll, drag, navigate, history and tab actions. A follower never gets the leader's pointer path or key timing. See 2.5. | Actions survive layout differences. Each follower gets its own human motion. | Raw event replay: one motion trace in N accounts. |
| D6 | Each follower waits a random delay before each action, by default 400 to 2,500 ms. Each follower has its own path, key timing and a scroll delta varied by up to 10 %. A range under 200 ms shows a "Lockstep" warning. See 2.7. | Identical timing across accounts links them. Separate delays also spread the load on the site. | Lockstep as the default: it links the accounts. A fixed delay per follower: a constant offset is still a pattern. |
| D7 | After each leader navigation, each follower must reach the same origin and path within 30 s. Query and fragment do not count. A mismatch makes the follower diverged with `page_mismatch`. See 2.8. | Session tokens and tracking parameters differ per account. Origin and path name the page. | Full URL equality: false alarms on every page with a token. No check: a follower on another page gets clicks meant for the leader page. |
| D8 | A follower that cannot map an action stops taking actions and shows `diverged` with a reason. The person picks Resync or Resume. The other followers go on. See 2.8. | A guess in a real account can buy, post or delete the wrong thing. | A fallback to relative coordinates: a wrong click. A stop of the whole sync: one captcha would halt every follower. |
| D9 | A visible frame from a challenge origin makes the follower diverged with `challenge`. The list lives in the core (2.8). | The person must solve it in that window. A click mirrored into a challenge frame is a bot signal. | A solver: out of scope. Page text matching: language-dependent and slow. |
| D10 | The engine contract gains `startInputCapture`, `readInputEvents`, `stopInputCapture`, `goHistory`, `setWindowBounds`, `getWindowBounds`, `KeyStroke.modifiers` and the error code `no_history`. See 2.3 and 2.6. | Capture, chords, history and window bounds have no carrier today. | A side channel outside the IPC: a second socket to secure and version. |
| D11 | The engine reports a key in a password field as `redacted`, with no key and no text. The core never mirrors it. See 2.3. | Each account has its own password. The password then never leaves the leader engine. | Mirroring it: wrong for every follower, and the text would sit in core memory. |
| D12 | Arrange places the visible windows of the sync in a `grid` or a `leader-left` layout. The engine sets the size everywhere and the position where the platform allows it. On KDE Wayland the core places windows with a KWin script. See 2.10. | A Wayland client cannot place its own window. KWin can, by the window class that each profile already has. | `xdotool` or `wmctrl`: X11 only. No arrange: the brief asks for it. |
| D13 | The leader is visible. Followers may run hidden. The setup launches stopped followers, hidden by default. The Sync screen shows a picture of each follower every 2 s. See 2.9. | The person acts in one window and watches the rest on the Sync screen. | A hidden leader: the person has no window to act in. Visible followers only: they cover the screen. |
| D14 | While a sync runs, an agent input tool on a sync profile fails with `sync_active` (409). Read tools still work. See 2.11. | An agent click on a follower moves it off the leader without the sync knowing. | Allowing agent input: silent divergence. |
| D15 | The core maps each leader tab to one tab per follower. A tab the person opens becomes `newTab`. A tab that a page opens must appear in the follower within 5 s of the mirrored click. See 2.5. | Multi-tab flows such as "open in new tab" stay in step. | The active tab only: a flow across two tabs breaks. |
| D16 | Mirrored typing copies the text. A "Send text" box types one text into the leader and each follower, with spintax `{a|b|c}` and the `{profile}` variable, one variant per profile. See 2.7. | Identical text in many accounts is a link signal, and the person must see what each profile gets. | Changing mirrored keys on the fly: a form gets a value the person never saw. |
| D17 | One sync runs per core. Its run state lives in the core process with the sessions. The last setup is kept as the settings row `syncSetup`. See 2.12. | The run drives child engine processes of this core, as `sessionManager.ts` and `profileQueue.ts` do. | Run state in a table: another replica cannot reach these engines, so a shared row adds nothing. |
| D18 | Pause drops leader actions. Resume first checks each follower's page (D7). Stop ends the sync and leaves every profile running. See 2.9. | A queue built during a long pause replays stale actions in a burst. | A queue during pause: a burst of stale clicks. |
| D19 | Status is `in_sync`, `lagging`, `diverged` or `error`, with the thresholds of 2.8. | The person needs one word per follower and the reason. | A free-text log only: the person must read every line. |
| D20 | During a sync, followers answer page dialogs with `accept` after the normal human delay. A follower whose dialog outcome differs from the leader's becomes diverged with `dialog_outcome`. A leader file chooser or file drop makes every follower diverged with `unsupported_action`. See 2.8. | A hidden follower cannot show a dialog to a person. The outcome check catches a confirm the person refused. | Mirroring the answer per dialog: the follower's dialog often opens before the leader's answer. |
| D21 | A sync holds at most 20 followers (`too_many_followers`). See 2.12 and Q2. | Each follower is a full engine, and each leader action fans out to all of them. | No cap: the host runs out of memory with no warning. |

### 2.2 The flow

1. The person opens the Sync screen, picks a running visible leader and checks the followers.
2. Start launches each stopped follower (hidden by default), checks the rules of 2.12, and calls
   `startInputCapture` on the leader.
3. Each follower opens the leader's current URL in its first tab, so all start on one page.
4. The core reads leader events, turns them into actions (2.5) and queues each action per
   follower with its own delay (2.7).
5. Each follower runs its queue: find the target (2.4), replay with its own human input, then
   check the result (2.8).
6. The Sync screen polls `GET /api/sync` once per second and shows each follower's status.
7. Stop calls `stopInputCapture`, clears every queue and restores each follower's dialog policy.

### 2.3 The leader capture in the engine (D1, D2, D10, D11)

New code goes in `engine/overrides/chrome/browser/antidetect/automation/input_capture.cc` and
`input_capture_methods.cc`, copied by a new `integrate_automation_capture` step of
`engine/build/integrate.py`. The types go in `contracts/src/engineInput.ts`, beside
`engineCapture.ts` and `engineFrames.ts`.

| Method | Params | Result |
|---|---|---|
| `startInputCapture` | none | `startedAt`. Starts or restarts the capture for every tab of the profile, and clears the ring. |
| `readInputEvents` | optional `since`, `limit`, `waitMs` | `events`, `cursor`, `truncated`, `capturing` |
| `stopInputCapture` | none | `ok` |

The three methods are profile-wide and take no `tab`. A client disconnect stops the capture.
`readInputEvents` follows the cursor read shape of `engine-ipc.md`. With `waitMs` (0 to 30,000,
default 0), it answers as soon as one event above `since` exists, or at the deadline with no
events. A value outside the range fails with `invalid_argument`. The ring holds 2,000 events
(`INPUT_EVENT_RING_ENTRIES`). A read before any `startInputCapture` fails with
`capture_not_started`.

The capture adds an `InputEventObserver` to the `RenderWidgetHost` of each local root frame of
each tab: the main frame and each out-of-process frame. A `TabLifetime`-style tab helper attaches
it to new tabs and to each new out-of-process frame while the capture runs. The observer only
reads. It never delays, changes or consumes an event.

| Event kind | Fields (besides `seq`, `at`, `tab`) | Source |
|---|---|---|
| `pointer` | `type` (`down`, `up`, `move`), `x`, `y`, `button`, `buttons`, `clickCount`, `modifiers`, `pointerType` (`mouse`, `touch`), `frameId`, `target` on `down` | `WebMouseEvent`, `WebTouchEvent` |
| `rest` | `x`, `y`, `frameId`, `target` | The pointer has not moved for 100 ms. |
| `wheel` | `x`, `y`, `deltaX`, `deltaY`, `frameId`, `target` on the first wheel after a move | `WebMouseWheelEvent` |
| `key` | `type` (`down`, `up`), `key`, `code`, `modifiers`, `text` | `WebKeyboardEvent` |
| `text` | `text` | IME commit: a hook on `RenderWidgetHostImpl::ImeCommitText` for every desktop platform |
| `redacted` | none | A key or IME commit while the focused element is a password field (`ui::TEXT_INPUT_TYPE_PASSWORD`) |
| `navigation` | `url`, `transition` (`typed`, `back`, `forward`, `reload`, `link`, `form`, `other`), `initiator` (`browser`, `page`) | `NavigationHandle` of the primary main frame at commit |
| `tab` | `type` (`opened`, `closed`, `activated`), `windowId`, `openerTab`, `cause` (`user`, `page`) | `TabStripModelObserver` |
| `fileChooser`, `drop` | none | The file chooser hook and the drop delegate of the leader |

`x` and `y` are top-level viewport CSS pixels: the engine maps the widget point to the root view
(`TransformPointToRootCoordSpaceF`) and divides by `AntidetectViewportScales`, the reverse of the
replay. A `move` is reported at most once per 50 ms, and only while a button is down. `wheel`
events are summed per 50 ms. `at` is the event time stamp in milliseconds since the Unix epoch.

`target` is a `TargetDescriptor`, read by a probe script in the reserved isolated world of the
frame under the point:

| Field | Meaning |
|---|---|
| `frameId`, `frameUrl`, `frameName` | The frame of the element. |
| `role`, `name` | The ARIA role and the accessible name, as the locator script computes them. `name` is cut at 120 characters. |
| `tag`, `id`, `testId` | The tag name, the `id` attribute, and the `data-testid` attribute. |
| `text` | The normalized text content, cut at 80 characters. |
| `cssPath` | A CSS path from the nearest ancestor with an `id`, or from `body`. |
| `nth` | The index of the element among the matches of `role` and `name` in its frame. |
| `box` | The element box in top-level viewport CSS pixels. |
| `editable` | True for a text field, a text area or a `contenteditable` element. |

The probe runs at each `rest` event and keeps the result. A `down` at the rest point takes the
kept result, so the descriptor shows the page before the press. A `down` after a move with no rest
probes at the press. The probe descends into same-origin child frames of its frame. A probe that
fails gives `target: null`.

Each step that `InputReplay` sends carries a replay mark on its tab driver, and the observer skips
an event that arrives under the mark. So a gesture that the core sends into the leader, such as
"Send text", never comes back as leader input.

### 2.4 Finding the target in a follower (D3, D4)

The core builds locator candidates from the descriptor, in this order:

1. `role=<role>[name="<name>"]` with `nth`, when `role` and `name` exist.
2. `css=#<id>`, when `id` exists and does not look generated (no run of 6 or more digits).
3. `css=[data-testid="<testId>"]`, when `testId` exists.
4. `text=<text>` with the tag, when `text` exists.
5. `css=<cssPath>`.

The frame is the follower frame whose URL has the same origin and path as `frameUrl`, else the
one with the same `frameName`. The first candidate that resolves within 3 s to a visible element
wins. With no match, the follower becomes diverged with `target_not_found`, and the reason shows
the first candidate.

The press point comes from a hit test (`app/core/src/sync/hitPoint.ts`). The core tests a 9 by 9
grid over the visible part of the match and keeps each point where `elementFromPoint` lands on the
match. A match with an active role or an editable match also takes a hit on a child, because the
probe names that ancestor. Any other match is the deepest element under the leader's pointer, so
only a hit on itself counts. The follower presses a random point among the kept points nearest
their centre. With no kept point in view, `actionable` brings the box centre into view with a human
wheel, and the test runs again. With no kept point then, the follower diverges with
`target_not_found`. A random point of the whole box is never used: in a large box such as `body`,
it hits any control inside.

A follower whose `navigator.userAgentData.mobile` differs from the leader's is refused at start
and at add with `form_factor_mismatch`, naming the profile. A mobile sync replays with
`touch: true`.

### 2.5 Actions (D5, D15)

| Leader events | Action | Follower replay |
|---|---|---|
| `down` and `up` of one button, less than 5 px apart | `click` with `button`, `modifiers`, `target` | Target (2.4), then a human click with the follower's path. |
| Two clicks within 500 ms | `doubleClick` | A human double click. |
| `down`, moves past 5 px, `up` | `drag` with `target` and the delta | `drag` gesture from the target by the same delta in CSS pixels. |
| `down` and `up` on a `<select>` with role `combobox` | `click` | The follower diverges with `unsupported_action`. The engine captures no input in the popup of a select, so the choice never reaches the core. |
| `rest` of 600 ms or more on an element | `hover` with `target` | A human hover. No match and no hit point skip the hover and never diverge. |
| `key` events with characters, `text` | One text run with `focus`, closed by a key without a character, a click or 1 s with no key | First the focus check of the table below. Then a `keys` gesture with the follower's own timing. A miss diverges with `focus_lost`. |
| `key` of Enter, Tab, Escape, Backspace, Delete, an arrow, Home, End, Page Up or Page Down, or a key with Control, Alt or Meta | `key` with `key` and `modifiers` | One `keys` stroke with `modifiers` (2.6). |
| `wheel` events with a gap under 300 ms | `scroll` with the summed delta and `target` | Human wheel steps, delta varied by up to 10 %, with the pointer over the matched element, else at the viewport centre. |
| `navigation` with `typed` and `initiator: browser` | `navigate` with `url` | `navigate`. |
| `navigation` with `back`, `forward` or `reload` | `history` | `goHistory` (2.6). |
| `navigation` from a page (`link`, `form`) | none | The follower's own click causes its own navigation. The page check of 2.8 runs. |
| `tab` `opened` with `cause: user` | `newTab` with the leader's URL | `newTab`, then map the ids. |
| `tab` `opened` with `cause: page` | none | The core waits up to 5 s for a new follower tab after the mirrored action (`listTabs`), then maps it. None diverges with `tab_missing`. |
| `tab` `closed` | `closeTab` | `closeTab` on the mapped tab. |
| `tab` `activated` | none | The next action goes to the mapped tab, which activates it (agent-control 2.13). |
| `redacted` | none | Nothing. The Sync screen shows "Password typing is not mirrored". |
| `fileChooser`, `drop` | none | Every follower diverges with `unsupported_action`. |

The focus check never lets a follower type into a field that the leader did not type into. A key
in a leader password field is `redacted`, so a text run never comes from one, and a focused
follower password field always diverges.

| `focus` of the text run | Set by | Follower check |
|---|---|---|
| `click` | The leader's last click was on an editable element, the run's `target`. | That match holds focus. |
| `none` | The leader's last click was on an element that takes no text, other than a `label`. | No text field holds focus. |
| `unknown` | A Tab key, a click on a `label`, a click with no descriptor, a navigation, or no click yet. | A text field that is not a password field holds focus. |

### 2.6 Engine additions for the replay (D10)

| Addition | Behavior |
|---|---|
| `KeyStroke.modifiers` | Optional list of `Control`, `Alt`, `Meta`, `Shift`. The engine presses each modifier before the key and releases it after, in reverse order, as it does for Shift today. The page reads each modifier only while its key is down. |
| `goHistory` | Params `action` (`back`, `forward`, `reload`) and the optional `tab`. `NavigationController::GoBack`, `GoForward` or `Reload`, browser-initiated as the toolbar button. It answers at commit with `url`. No entry to go to fails with `no_history`. |
| `getWindowBounds` | Optional `window`, default the window of the default tab. Gives `bounds` and `workArea` in screen DIP and `positioned`. |
| `setWindowBounds` | Optional `window` and `bounds` (`x`, `y`, `width`, `height`). `BrowserWindow::SetBounds`. Gives the bounds after the change and `positioned`: false when the platform ignores a client position, as on Wayland. |

`no_history` joins `EngineErrorCode`, and `app/core/src/toolRoute.ts` maps it to 422. The fake
engine implements every new method. It also takes a test-only `fakePersonInput` request, outside
`ENGINE_METHODS`, that appends events to its input ring. The core never sends it.

### 2.7 Timing and text variation (D6, D16)

Each follower keeps a FIFO queue of actions. An action's planned start in a follower is the later
of two times: the leader's action time plus a delay drawn per follower from the jitter range, or
the end of the follower's previous action. The draws are independent, so the follower order
changes from action to action. A text run reaches the queue only when it closes, so its action time
is the close, not its first key.

| Setting | Default | Range |
|---|---|---|
| Delay per action, minimum | 400 ms | 0 to 10,000 ms |
| Delay per action, maximum | 2,500 ms | minimum to 30,000 ms |
| Scroll delta variation | 10 % | fixed |

The paths, key dwell and flight come from the existing planners with each follower's own random
source. A range whose maximum is under 200 ms shows the warning chip "Lockstep" on the Sync screen.

"Send text" takes one text and an optional variation. The core expands spintax `{a|b|c}` once per
profile with that profile's random source, and replaces `{profile}` with the profile name. The
leader and each follower get their variant typed into the element that holds focus, with their
own timing. A profile with no focused editable element shows the error `text_input_unavailable`
on its row and gets no text. The screen lists each profile's variant before Send, and the person
can draw again.

### 2.8 Same page, divergence and status (D7, D8, D9, D19, D20)

After a leader navigation commits, each follower waits for its own `load` (`waitForLoadState`, up
to 30 s), then compares origin and path with the leader's. A mismatch, a timeout or a failed
navigation makes the follower diverged with `page_mismatch`, `page_timeout` or
`navigation_failed`.

After each action and each navigation, the core reads `listFrames` of the follower's tab. A
visible frame from one of these origins makes it diverged with `challenge`:
`https://challenges.cloudflare.com`, `https://*.hcaptcha.com`, `https://www.google.com/recaptcha`,
`https://www.recaptcha.net`, `https://*.arkoselabs.com`, `https://geo.captcha-delivery.com`. The
list is a constant in `app/core/src/sync/challengeOrigins.ts`.

| Status | When | What runs |
|---|---|---|
| `in_sync` | The queue is empty or within the lag limit, and the last check passed. | The queue. |
| `lagging` | The oldest queued action waits more than 5 s past its planned start, or more than 10 actions wait. | The queue. It returns to `in_sync` when it catches up. |
| `diverged` | A reason of this section or of 2.4 and 2.5. | Nothing. New leader actions are dropped for this follower. |
| `error` | The session stopped, the engine failed a call with a code outside this section, or a call timed out. | Nothing. |

A diverged follower offers two actions. Resync navigates its mapped tab to the leader's current
URL, then runs the page check. Resume runs the page check alone, for a person who fixed the
follower by hand, for example after a captcha. A pass returns it to `in_sync`.

A diverged follower replays nothing, but it still follows the leader's active tab and its tab
opens and closes. When no follower tab maps the active leader tab, Resync opens a new follower tab
for it. Resume opens nothing: it takes a follower tab that the person opened by hand. It prefers
the tab on the leader's origin and path, then the active tab, then the newest. With no such tab,
the follower stays diverged with `tab_missing`. An `error`
follower offers Retry, which does the same as Resync when its session still runs, and Drop. When
its session stopped, Retry launches it again with its last display and rejoins it as Add does.

During a sync, each follower tab gets `setDialogPolicy` `accept` with the default delays. The core
reads `readDialogs` of the leader and the followers. A follower dialog of the same type within
10 s of a leader dialog with another outcome makes the follower diverged with `dialog_outcome`.
Stop and Drop set the policy back to `show`, the engine default.

### 2.9 Start, pause, stop, add and drop (D13, D18)

| Control | Behavior |
|---|---|
| Start | Checks the rules of 2.12. Launches each stopped follower with the chosen display (`hidden` by default). Each follower then navigates its first tab to the leader's active tab URL. The sync is `running` once every follower has passed the page check or holds a status. |
| Pause | The sync state is `paused`. The capture keeps running and the core drops each event. Queued actions finish. |
| Resume | Each follower runs the page check, then the state is `running`. |
| Stop | `stopInputCapture`, all queues clear, dialog policies go back to `show`. Every profile keeps running. |
| Add follower | Same checks as Start for one profile. It navigates to the leader's URL and joins. |
| Drop follower | Its queue clears, its policy goes back to `show`. It keeps running. |
| Leader stops or crashes | The sync ends with `leader_stopped`. Followers keep running. |

The Sync screen shows a picture of each follower: a `screenshot` of its mapped tab, every 2 s, at
most 320 px wide. A mapped tab behind another tab of its window answers 409 `tab_hidden`, and the
row shows "No picture" until a mirrored action shows the tab. A visible follower has a Focus button (the window manager raises it on KDE, see
2.10). A hidden follower has Show, which restarts it visible (hidden display spec 2.6) and keeps it
in the sync after the page check.

### 2.10 Window arrangement (D12)

| Layout | Placement in the work area of the leader's display |
|---|---|
| `grid` | Every visible window of the sync in equal cells: 2 windows in 2 columns, 3 or 4 in 2 by 2, then 3 columns, and so on. The leader takes the first cell. |
| `leader-left` | The leader takes the left half. The visible followers share the right half in a grid. The right half is taller than wide, so the grid takes fewer columns: 2 or 3 followers in 1 column, 4 to 8 in 2. |

The core reads the work area with `getWindowBounds` on the leader, computes each cell, and calls
`setWindowBounds` on each window. When a result says `positioned: false` and the desktop is KDE
Plasma on Wayland (`XDG_CURRENT_DESKTOP` holds `KDE`), the core loads a KWin script over the user's
session D-Bus (`org.kde.KWin`, `/Scripting`). The script sets `frameGeometry` of each window whose
`resourceClass` is the profile's `linuxWindowClass`, then unloads. On another Wayland desktop the
windows keep their sizes and the Sync screen says "This desktop does not let apps place windows".
Hidden followers are never arranged. A window counts as sized only when `setWindowBounds` gives
bounds that fit its cell. A browser window has a minimum width near 500 px, so a narrower cell
leaves it wider, and the Sync screen then says that some windows overlap. A desktop profile window smaller than its claimed screen is
normal, so the fingerprint does not change (hardware-leaks spec D1 keeps the cap).

### 2.11 Agent input during a sync (D14)

`app/core` keeps the set of profiles in the running sync. The tool dispatcher of `app/mcp`, used by
the MCP server and by `POST /api/profiles/:id/tools/:name`, checks it before an input tool:
`click`, `double_click`, `hover`, `type`, `press_key`, `keyboard_type`, `keyboard_press`,
`keyboard_down`, `keyboard_up`, `keyboard_insert_text`, `scroll`, `mouse_move`, `click_at`,
`double_click_at`, `mouse_drag`, `mouse_press`, `mouse_down`, `mouse_up`, `touch_pinch`,
`touch_rotate`, `set_input_files`, `drop_files`, every locator action tool (`locator_hold`
included), `navigate`, `go_back`, `go_forward`, `reload`, `new_tab`, `close_tab` and
`set_dialog_policy`. Such a call fails with `sync_active` and HTTP 409, and the message names the
sync leader. Read tools work as before.

A script on the automation port gets the same refusal from the same guard, on the leader and on
each follower. The CDP bridge answers the input and navigation methods with error -32000 and does
not send them to the browser. The message names `sync_active` and the leader and says to stop the
sync. The methods are the `Input.*` dispatch, synthesize and touch emulation methods, `Input.insertText`,
`Input.imeSetComposition`, `DOM.setFileInputFiles`, `Page.navigate`, `Page.reload`,
`Page.navigateToHistoryEntry`, `Target.createTarget`, `Target.closeTarget`, `Page.close` and
`Page.handleJavaScriptDialog`. Read methods such as `Runtime.evaluate` still pass.

### 2.12 Core service, API and persistence (D17, D21)

New files under `app/core/src/sync/`, one concern each: `syncService.ts` (the run and its
controls), `leaderReader.ts` (the `readInputEvents` loop, `waitMs` 25,000), `actionBuilder.ts`
(events to actions, 2.5), `followerRunner.ts` (queue, delay, replay, checks),
`targetLocators.ts` (2.4), `textVariants.ts` (2.7), `windowArrange.ts` and `kwinPlacement.ts`
(2.10), `challengeOrigins.ts` (2.8). The runner drives each follower through
`automationController(session.automation)`, the controller that MCP tools use.

| Route | Body | Answer |
|---|---|---|
| `GET /api/sync` | none | `SyncState`: `state` (`idle`, `starting`, `running`, `paused`), the leader, each follower with `status`, `reason`, `queued`, `lastAction`, `display`, and the settings. |
| `POST /api/sync` | `leaderId`, `followerIds`, `jitter` (`minMs`, `maxMs`), `launchDisplay` (`hidden`, `visible`) | `SyncState`. |
| `POST /api/sync/pause`, `/resume`, `/stop` | none | `SyncState`. |
| `POST /api/sync/followers` | `profileId` | `SyncState`. |
| `DELETE /api/sync/followers/:id` | none | `SyncState`. |
| `POST /api/sync/followers/:id/resync`, `/resume` | none | `SyncState`. |
| `GET /api/sync/followers/:id/picture` | none | A PNG. |
| `POST /api/sync/arrange` | `layout` (`grid`, `leader-left`) | `positioned` count and `sized` count. |
| `POST /api/sync/text/preview` | `text` | One variant per profile. |
| `POST /api/sync/text` | the previewed variants | A result per profile. |

| Refusal | HTTP | When |
|---|---|---|
| `sync_active` | 409 | A second start, or an agent input tool on a sync profile. |
| `no_sync` | 409 | A control with no running sync. |
| `leader_not_running`, `leader_hidden` | 422 | The leader is stopped or runs hidden. |
| `follower_is_leader` | 422 | The leader is in the follower list. |
| `form_factor_mismatch` | 422 | 2.4. The message names each profile. |
| `too_many_followers` | 422 | More than 20 followers. |
| `engine_unsupported` | 422 | A profile's engine answers `unknown_method` to a new method. The message names the profile. |

The run state is process memory of the core, like `sessionManager.ts`: the engines are child
processes of this core and no other replica can reach them. The settings row `syncSetup` keeps
the last leader, followers, jitter and launch display as JSON, so the screen opens with them. The
row holds profile ids and numbers, no secret. A sync keeps no action, text or descriptor on disk,
and the core logger writes an action kind and a status, never typed text or a descriptor.

### 2.13 What a page can see

| Surface | Why it stays stock |
|---|---|
| Leader page | The observer and the IME hook run in the browser process and only read. The probe runs in the reserved isolated world, which shares the DOM and none of the page globals (`engine-ipc.md` "evaluate world"). No DevTools agent attaches. |
| Follower events | Trusted events through the existing replay, with human paths and timing per follower. `navigator.webdriver` stays false. |
| Follower reads | `listFrames`, `readDialogs`, `screenshot` and the locator script read from the browser process or the isolated world. |
| Cross-account timing | Each follower has its own delay, path and key timing (2.7). |
| Window size | Arrange changes only the window size and place, which a person also does. |

### 2.14 The screens

The top bar gains a Sync place between Proxy scripts and Settings. The Sync screen has two
states: setup, with no sync running, and the run. A running profile's tile gains a Leader or
Follower chip.

![Home with the Sync place and the sync chips](assets/2026-11-22-window-synchronizer/home-sync.svg)

![Sync setup: pick a leader and followers](assets/2026-11-22-window-synchronizer/sync-setup.svg)

![Sync running: follower statuses, pictures and controls](assets/2026-11-22-window-synchronizer/sync-running.svg)

![Sync states: paused, ended, arrange menu and refusals](assets/2026-11-22-window-synchronizer/sync-states.svg)

The built screens were checked beside each board on 2026-11-23, with the core on the fake engine
and a temporary data folder. A real sync ran: one leader, three followers, a mirrored click, a
redacted key and one stopped follower.

| Element | Component |
|---|---|
| Sync place in the top bar | `TopBar.tsx` `PLACES`, with a new `sync` icon in `ui/icons.tsx` (two arrows in a circle). |
| Sync screen | New `screens/SyncScreen.tsx`, `screens/sync/SyncSetup.tsx` and `screens/sync/SyncRun.tsx`. |
| Leader picker | `ui/SearchSelect.tsx`, listing running visible profiles. |
| Follower list | New `screens/sync/FollowerPicker.tsx`: a checkbox row per profile with avatar, name, device line and status chip. |
| Delay fields | The number field of `ui/controls.tsx`. |
| Follower row | New `screens/sync/FollowerRow.tsx`: picture, name, the kit `chip` for status, reason text, row buttons. |
| Status chips | Kit `chip` tones: `ok` for In sync, `warn` for Lagging, `danger` for Diverged and Error, neutral for Hidden. |
| Banners | Kit `banner` for paused, ended and lockstep warnings. |
| Arrange menu | The existing `menu-item` styles of `kit.css`. |
| Send text | New `screens/sync/SendText.tsx`: a text area, the variant list and Send. |
| Tile chips | `ProfileTile.tsx` adds a neutral Leader or Follower chip from `ProfileSummary.sync`. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No table change. `settingsStore.ts` gains the `syncSetup` key row.
2. `ProfileSummary` gains `sync`: `leader`, `follower` or absent.
3. An engine without the new methods keeps working. A sync with it refuses with
   `engine_unsupported`.
4. No new environment variable.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: the three capture methods, `goHistory`, the window bounds
  methods, `KeyStroke.modifiers`, `no_history`, and the capture row of the state scope table.
- `engine/channel.md`: a "Leader capture" section (observer, probe, replay mark, password
  redaction) and the history and window methods.
- `docs/architecture.md`: the sync service in the core and its data flow.
- `app/ui/src/app/HelpPanel.tsx`: a Sync entry that names the delay, the password rule and the
  divergence reasons.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Fake capture | `fakePersonInput` events appear in `readInputEvents` in order. A read with `waitMs` 2,000 and no event answers after 2 s with no events. |
| Action builder | Unit tests turn event lists into each action of 2.5, including a text run closed by Enter and a drag. |
| Locator candidates | Unit tests build the candidates of 2.4 from descriptors, and skip a generated id. |
| Follower replay | With three fake engines, a leader click on `e2` sends one human click to `e2` in each follower, each with a different path and a start delay inside the range. |
| Divergence | A follower page with no match gives `diverged` with `target_not_found`. A follower on `/challenge` gives `challenge`. Other followers keep their status. |
| Agent refusal | A `click` tool call on a follower during a sync answers 409 `sync_active`. `snapshot` works. |
| Script refusal | During a sync, `Page.navigate` and `Input.dispatchMouseEvent` on the CDP endpoint of the leader or a follower answer -32000 `sync_active` and never reach the browser. `Runtime.evaluate` reaches it. |
| Refusals | Start with a hidden leader, a mobile follower beside a desktop leader, 21 followers, or a second start answers the code of 2.12. |
| Real capture | `verify_automation.py` check `input_capture`: on the private Xvfb, `xte` (XTest) clicks and types in the engine window. `readInputEvents` returns the events with a `target` whose `role` and `name` match the fixture button. The page records no extra listener call. |
| Replay mark | Check `capture_skips_replay`: a `dispatchGesture` click into a capturing engine adds no event. |
| Password | Check `password_redacted`: typing in a password field gives `redacted` events with no key and no text. |
| Chords and history | Checks `key_modifiers` (Ctrl+A selects the field text) and `go_history` (back, forward, reload commit, and `no_history` on a fresh tab). |
| Window bounds | Check `window_bounds` on Xvfb: `setWindowBounds` moves and sizes the window, `positioned: true`. |
| UI | `app/ui/tests` render the setup, running, paused and ended states with a mock client, and the tile chips. |

The gate is `python3 .claude/agent-harness/bin/ah config get harness.gateCommand`. This document
renders with `python3 .claude/agent-harness/bin/ah spec render docs/specs/2026-11-22-window-synchronizer.md`.

### 3.4 Live qualification

- **L1. Local fixture, three real engines.** On a Linux host, a visible leader and two hidden
  followers with different desktop devices open a local fixture page with a form, a link to a
  second page, a scroll area and a `target=_blank` link. The person clicks, types, scrolls, goes
  back and opens and closes a tab. Evidence: every follower `in_sync` at the end, the form values
  equal in all three, and the measured start delays of each action spread inside the range.
- **L2. Public page, no login.** The same group on a public site with a search box and no
  account. Evidence: a search and two result clicks mirror, and a forced layout difference (one
  follower window narrowed under a breakpoint) still finds the targets or diverges with a reason.
- **L3. Window placement on KDE Wayland.** Arrange `grid` with three visible profiles places them
  in three cells. Evidence: a desktop screenshot after Arrange.

A live case is not permission to use a real account.

### 3.5 Risks

- **Probe after the press.** A press after a move with no rest probes after the page may have
  handled `mousedown`. A menu that opens on `mousedown` can change the element under the point.
  The rest probe covers most human clicks, and a wrong descriptor leads to `target_not_found`, not
  to a wrong click, when no element matches.
- **A match that is wrong.** Two elements with the same role and name in another order can match
  the wrong `nth`. The `nth` check uses the leader's order, which the same page usually keeps. The
  page check limits it to the same origin and path.
- **Flow correlation.** Delays break identical timing, but a site still sees N accounts walk the
  same pages within seconds. The Help entry says this, and the person decides how many accounts
  to sync on one site.
- **Load.** Each follower is a full engine. 20 followers on one host are not measured. L1 runs
  three. The cap is Q2.
- **Person input in a follower.** A visible follower window still takes the person's mouse. A
  click there can move it off the leader. The page check finds that at the next navigation.
- **KWin script API.** Plasma can change the scripting API. The placement then fails, and the core
  falls back to size only with the Sync screen notice.
- **Keyboard layout.** The replay presses keys of the US layout and inserts other characters as
  text (`engine/channel.md` "Input replay" step 4). A follower page that reads `code` of a non-US
  character sees an insert, not a key.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Is a delay of 400 to 2,500 ms per action the right default? | 400 to 2,500 ms. |
| Q2 | Is 20 followers the right cap for one host? | 20. |
| Q3 | Should "Send text" also take a list of texts, one per follower, beside spintax? | Spintax and `{profile}` only. |
| Q4 | Should stopped followers launch hidden or visible by default? | Hidden. |
| Q5 | Should GNOME Wayland get window placement through an extension? | No. Size only. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, a local `out/linux-x64/chrome` build. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

| Row | Check | Result |
|---|---|---|
| D1, D2 | `verify-automation.sh` case `input_capture` | PASS `--headful` |
| D10 | cases `key_modifiers`, `go_history`, `window_bounds`, `every_method` | PASS in all three modes |
| D11 | case `password_redacted` | PASS `--headful`, 7 of 7 runs. The run found keys typed right after a click into a password field leaking before the renderer reported the focus; each key now waits for the renderer acknowledgement before it enters the log. |
| Replay skip | case `capture_skips_replay` | PASS |
| D12 | `verify_kwin_placement.py <chrome>`: three engine windows on a private `kwin_wayland --virtual`, 1600x1000 | `positioned: 3, sized: 3`, each window in its grid cell, 3 of 3 runs |
| D5 | case `click_modifiers` on the D5 build: a Control+click on a link and a Shift+click on a button | PASS headless and `--headful`. The page reads the modifier on `mousedown`, `mouseup` and `click` only while its key is down, and the link opens in a background tab. The full suite passes: 68 PASS and 3 SKIP headless, 71 PASS `--headful`. |
| R3 | L1 with a script as the person (A2): the first run on the D5 build and a second run on a later relink; see "L1, 2026-11-23" | Both followers `in_sync` with equal form values after each run. All 26 measured start delays lie inside 400 to 2,500 ms. |

The run also fixed `readInputEvents` with `waitMs`, which answered at once. On Wayland the engine
frame is 32x42 px smaller than the asked size; KWin placement corrects it.

D5 was open until the D5 build. A leader click with a modifier made every follower diverge
with `unsupported_action`, because a pointer gesture had no modifier list. `PointerGesture.modifiers`
now carries them (`engine-ipc.md` "dispatchGesture"), and the follower replays the leader's chord.

#### L1, 2026-11-23

The run took 4 minutes. A script on a private display played the person; no person
touched the engines. The engine is `out/linux-x64/chrome` built on 2026-11-23: a component
build of Chromium 141.0.7390.54 from main plus the D5 change. A private core on port
5261 with a temporary data folder ran three profiles, and a local server on port 5262 served the
fixture.

| Profile | Device | Screen | Display |
|---|---|---|---|
| Leader | `asus-rog-strix-g16-g614jv-win11` | 1536x960 | Visible, X11 on a private Xvfb with openbox |
| Follower A | `asus-zenbook-14-oled-ux3402za-win11` | 1440x900 | Hidden, its own private `kwin_wayland --virtual` |
| Follower B | `dell-inspiron-15-3520-win11` | 1536x864 | Hidden, its own private `kwin_wayland --virtual` |

`xte` drove the leader window on the Xvfb with stepped pointer moves, real button presses and
typed keys. The jitter range was 400 to 2,500 ms. The socket table showed the leader on the
private X display and each follower on its own compositor, and no engine on the user's desktop.

| Step on the leader | Sync actions | Followers after the step |
|---|---|---|
| Click Name, type "Ada Lovelace" | `click`, `text` | both `in_sync` |
| Click Email, type "user@example.com" | `click`, `text` | both `in_sync` |
| Click the option Green of a list box | `click` | both `in_sync` |
| Click the Subscribe check box | `click` | both `in_sync` |
| Three wheel notches over a scroll area | `scroll`, `hover` | both `in_sync`; `scrollTop` 360 on the leader, 363 and 374 on the followers |
| Control+click the Terms link | `click` with `Control`, `pageTab`, `pageNavigation` | both `in_sync`, each with `/terms` in a background tab |
| Click Send (a GET form) | `click`, `pageNavigation` | both `in_sync` on `/result` |
| Click the Second page link | `click`, `pageNavigation` | both `in_sync` on `/second` |
| Click the toolbar Back button | `history` | both `in_sync` on `/result` |
| Click a `target=_blank` link | `click`, `pageTab`, `pageNavigation` | both `in_sync`, each with `/help` as its active tab |
| Control+W | `closeTab` | both `in_sync`, the `/help` tab closed |

Before Send, each of the three pages read the same form values: name "Ada Lovelace", email
"user@example.com", colour "Green" and Subscribe checked. After Send, each of the three showed
`/result?name=Ada+Lovelace&email=ada%40example.test&colour=Green&subscribe=yes`. At the end both
followers were `in_sync` with no reason and an empty queue. Each of the three had two tabs: that
result page, active, and `/terms` in the background.

A second run took 2 minutes and measured the start delay of each action. It used the same
devices, displays, jitter range and steps, with a private core on port 5321 and the fixture on port
5322. The binary is a later relink of `out/linux-x64/chrome`: main with the D5 change, plus
unmerged `integrate.py` hooks (a canvas noise trigger and consistency hooks). Its mtime did not
change during the run. The outcome matched the first run. Both followers ended `in_sync` with no reason and
an empty queue, the three pages read the same form values and result URL, and `scrollTop` read
360 on the leader and 366 and 384 on the followers.

The follower start is `lastAction.at` of `GET /api/sync`, sampled every 10 ms. The leader time is
the engine's event time of the action's first input as the leader page reads it
(`performance.timeOrigin + event.timeStamp`): `mousedown`, the first typed key or the first wheel.
The page does not see the toolbar Back or Control+W, so those two count from the `xte` press. Each
follower page also logged its input events, and the first replayed input is the first one at or
after the start.

| Leader action | Leader time | Follower A start, first input | Follower B start, first input |
|---|---|---|---|
| Click Name | `mousedown` | 2,434 ms, 2,439 ms | 2,025 ms, 2,033 ms |
| Type "Ada Lovelace" | first key | 2,419 ms, 2,432 ms | 2,021 ms, 2,061 ms |
| Click Email | `mousedown` | 791 ms, 795 ms | 2,048 ms, 2,052 ms |
| Type "user@example.com" | first key | 2,327 ms, 2,339 ms | 2,143 ms, 2,162 ms |
| Click the option Green | `mousedown` | 666 ms, 670 ms | 1,851 ms, 1,856 ms |
| Click Subscribe | `mousedown` | 1,758 ms, 1,762 ms | 1,438 ms, 1,443 ms |
| Wheel over the scroll area | first wheel | 1,613 ms, 1,617 ms | 589 ms, 593 ms |
| Control+click Terms | `mousedown` | 2,035 ms, 2,039 ms | 1,257 ms, 1,261 ms |
| Click Send | `mousedown` | 937 ms, 941 ms | 2,364 ms, 2,369 ms |
| Click Second page | `mousedown` | 1,275 ms, 1,281 ms | 1,525 ms, 1,531 ms |
| Toolbar Back (`history`) | `xte` press | 1,531 ms, no input | 2,152 ms, no input |
| Click the `target=_blank` link | `mousedown` | 707 ms, 712 ms | 662 ms, 666 ms |
| Control+W (`closeTab`) | `xte` press | 746 ms, no input | 518 ms, no input |

All 26 start delays lie inside the range of 400 to 2,500 ms: 666 to 2,434 ms for follower A and
518 to 2,364 ms for follower B. The first replayed input came 4 to 40 ms after the start. Follower
A started first in 5 of the 13 actions and follower B in 8, and the order changed 6 times. Both
"Ada Lovelace" texts started 1 ms after that follower's last click input, so each waited for the
end of its click (2.7), and both delays stay inside the range.

The Back delay includes the leader's navigation time, because it counts from the button press.
The table leaves out `pageTab` (no delay by 2.7), `pageNavigation` (a page check whose leader
time is a commit the page does not see) and `hover` (its leader time is an engine rest probe).
The 10 ms sample missed the short `pageTab` start of follower A at the Terms link; that follower
still showed `/terms` in a background tab.

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | The owner decided: the three-profile sync, where a script played the person on a private display, counts as the live run, and the agent adds the per-action follower start delays it did not measure. L1 for R3 counts the scripted run on a Linux host as the live run. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | The engine reports the person's pointer, key, wheel and IME input in every tab of a capturing profile, and a page sees no new listener or DevTools agent. | Checks `input_capture` and `every_method`; the fixture's listener count is unchanged. | merged |
| D2 | `readInputEvents` with `waitMs` answers at the first new event or at the deadline, and other calls on the same connection answer meanwhile. | Fake engine and real engine checks of 3.3. | merged |
| D3 | A leader click maps to the same element in a follower with another device and window size, with a path that differs from the leader's. | Follower replay test and L1. | merged |
| D4 | A follower of another form factor is refused with `form_factor_mismatch` at start and at add. | Refusals test. | merged |
| D5 | Each leader action of the table in 2.5 reaches every follower as the listed replay. | Action builder tests and the follower replay test. | merged |
| D6 | Each follower starts each action after its own random delay inside the set range, and a range under 200 ms shows the Lockstep warning. | Follower replay test reads the start times; UI test for the warning. | merged |
| D7 | A follower on another origin or path after a leader navigation shows `diverged` with `page_mismatch`. | Divergence test. | merged |
| D8 | A follower that cannot map an action gets no further actions, shows its reason, and returns to `in_sync` after Resync or Resume passes the page check. | Divergence test. | merged |
| D9 | A visible challenge frame in a follower shows `diverged` with `challenge`. | Divergence test on the fake `/challenge` page. | merged |
| D10 | The engine accepts the new methods and `KeyStroke.modifiers` as `engine-ipc.md` describes, and answers `no_history` with no entry to go to. | Checks `key_modifiers`, `go_history`, `window_bounds`; contract tests. | merged |
| D11 | Keys typed into a password field of the leader reach the core as `redacted` with no key and no text, and no follower gets them. | Check `password_redacted` and a core test. | merged |
| D12 | Arrange places the visible sync windows in the chosen layout on X11 and on KDE Wayland, and only resizes on another Wayland desktop with the notice. | Check `window_bounds`, a core test of the KWin path with a fake D-Bus, and L3. | merged |
| D13 | A sync refuses a hidden leader, launches stopped followers with the chosen display, and shows a picture of each follower at most 2 s old. | Refusals test and UI test. | merged |
| D14 | An agent input tool on a sync profile answers 409 `sync_active`, and a read tool still works. | Agent refusal test. | merged |
| D15 | Tabs the person opens or closes in the leader open or close in each follower, and a page-opened tab maps within 5 s or shows `tab_missing`. | Follower replay test with tabs, and L1. | merged |
| D16 | "Send text" shows one variant per profile before Send and types each profile's variant with its own timing. | Core test with a fixed random source; UI test. | merged |
| D17 | The Sync screen opens with the last setup after a core restart, and no action, text or descriptor is written to disk or to the log. | Core test reads the settings row and the log output. | merged |
| D18 | Pause drops leader actions, Resume runs the page check first, and Stop leaves every profile running. | Core test. | merged |
| D19 | Each follower shows `in_sync`, `lagging`, `diverged` or `error` by the rules of 2.8. | Core tests for each status. | merged |
| D20 | Followers accept dialogs during a sync, a different outcome from the leader shows `dialog_outcome`, a leader file chooser shows `unsupported_action`, and Stop restores `show`. | Core test with fake dialogs. | merged |
| D21 | A sync with more than 20 followers is refused with `too_many_followers`. | Refusals test. | merged |
| R1 | The top bar shows the Sync place, and a running sync profile's tile shows a Leader or Follower chip. | UI test and a capture beside `home-sync.svg`. | merged |
| R2 | The Sync screen matches the setup, running and state boards. | Captures beside `sync-setup.svg`, `sync-running.svg` and `sync-states.svg`. | merged |
| R3 | A real three-profile sync on a Linux host ends with every follower in sync and equal form values. | L1 evidence. | proven |
| R4 | During a sync, a script on the automation port of the leader or a follower cannot click, type or navigate: each such call fails with `sync_active`, and its read calls still work. | Script refusal test of 3.3. | merged |
