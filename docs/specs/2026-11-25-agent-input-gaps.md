# Agent input gaps

Date: 2026-11-25
Status: implemented - every Done means row is on main; the macOS page drag of D10 landed as `feat(engine): replay the page's own drag on macOS`.

An agent or a Python flow drives a profile only through the input tools of the daemon. The engine
replays each tool as trusted input in its own window. The tool set still misses input that a person
gives every day, so some flows and checks cannot run. This spec closes those gaps in one place,
so every task can use them:

1. **Keys with a click.** A click, a double click and a drag take held modifier keys, such as a
   Control-click. A key press takes a chord, such as Control+A.
2. **History.** An agent can go back, go forward and reload a tab.
3. **More pointer shapes.** A double click at a point, a press-and-hold on an element, a drag
   through waypoints, and a mouse button that goes down and up in separate calls.
4. **More key shapes.** A key that goes down and up in separate calls, and text inserted in one
   step with no key events.
5. **Page drag and drop.** A drag from a draggable element onto a drop zone fires the page's drop.
6. **Two-finger touch.** A touch profile can pinch and rotate with two fingers.

## 1. Scope and current behavior

### 1.1 What the user asked

The press-and-hold input lives in the daemon and is reusable for every task. The owner asked
which other input methods are missing, such as a drag, and asked for one spec of every gap. The
gaps are the eleven gaps of the audit in section 1.3.

The owner answered the open questions of 3.6. Section 4 records the answers as amendments.

### 1.2 Acting accounts

No account. Every check runs on the fake engine or on the real engine with a local test page on a
hidden display. A live flow that uses these tools, such as a web signup, belongs to its own
spec.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Modifiers on a pointer gesture | The engine takes `modifiers` on a `click`, `doubleClick` or `drag` gesture (`engine-ipc.md`, PointerGesture). `PointAction` carries them. The window synchronizer uses them. | No tool and no client method passes them. `click_at` and `locator_click` send none. |
| Key chords | The engine takes `modifiers` on a `KeyStroke`. `KeyAction` of kind `press` carries them. | `keyboard_press`, `press_key` and `locator_press` send the key alone. `locator_fill` cannot select the old value with Control+A. |
| History | The engine method `goHistory` takes `back`, `forward` or `reload` and returns the URL. The synchronizer calls it. | No tool and no client method. |
| Double click at a point | `AutomationClient.doubleClickAt` and the `doubleClick` gesture exist. | `double_click` takes only an element ref. No tool takes a point. |
| Press-and-hold | `mouse_press` holds at a point for 100 ms to 20 s. The client has `mouse.press`. | No locator tool. The caller computes the point, for example in a press-and-hold flow. |
| Drag | `mouse_drag` goes from one point to another. `locator_drag_to` goes from an element to an element or an offset. `drop_files` drops files from outside the window. | No drag through waypoints. |
| Mouse down and up | A gesture presses and releases inside one replay. The engine accepts the kinds `move`, `hover`, `click`, `doubleClick` and `drag` only. | No down or up across calls. |
| Key down and up | A `KeyStroke` goes down and up inside one replay. | No key held across calls. |
| Insert text | A `KeyStroke` whose key matches no key goes in as IME text. A multi-character key takes that path today. | No tool. A text equal to a key name, such as `Tab`, presses the key. |
| Page drag and drop | `mouse_drag` on a draggable element fires `dragstart`. | Measured on the real engine on 2026-11-25: `dragstart`, then `dragend` at once. The drop zone got no `dragenter`, `dragover` or `drop`. |
| Multi-touch | A touch profile taps, swipes and long-presses with one finger. | No second finger. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-20-agent-control-real-engine.md` D6 (in-engine human input) | Unchanged. Every new tool replays in the engine as trusted input. |
| `2026-11-20-browser-client-api.md` 2.4 (drag) | `mouse_drag` gains waypoints (D6). Page drag and drop joins `mouse_drag` and `locator_drag_to` (D10). |
| `2026-11-22-window-synchronizer.md` 2.11 (input tools refused during a sync) | Each new input tool joins that list. |

### 1.5 Exclusions

- The window synchronizer does not record or replay the new shapes. A leader key-down still
  replays as today.
- No synthetic DOM event. Each tool goes through the engine replay, so the page reads trusted input.
- No change to the human path planner, the key timing model or the scroll planner.
- No caller flow. A caller adopts the tools in its own code.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Pointer tools take `modifiers` (2.2). | The engine supports it today. | A separate tool per modifier. Too many tools. |
| D2 | Key tools take `modifiers` and a chord string such as `Control+a` (2.3). | A chord is how people write it. | A list only. Callers write chords. |
| D3 | `go_back`, `go_forward` and `reload` tools (2.4). | The engine method exists. | `evaluate("history.back()")`. Not a person's action, and it skips the engine's navigation wait. |
| D4 | `double_click_at` takes a point (2.5). | Matches `click_at`. | A `count` argument on `click_at`. It hides the gesture kind. |
| D5 | `locator_hold` holds the mouse on an element (2.6). | A frame-aware selector replaces caller math. | Only `mouse_press`. Every caller then repeats the box math. |
| D6 | `mouse_drag` takes waypoints in `via` (2.7). | Slider checks trace a path. | Many `mouse_drag` calls. Each one releases the button. |
| D7 | `mouse_down` and `mouse_up` hold a button across calls (2.8). | A flow can press, act, then release. | One sequence tool. It cannot mix keys and other tools. |
| D8 | `keyboard_down` and `keyboard_up` hold a key across calls (2.9). | A held Shift during clicks, a held arrow key. | Modifiers only. They cover four keys. |
| D9 | `keyboard_insert_text` inserts text as one IME commit (2.10). | Paste-like input with no key events. | A clipboard paste. It needs clipboard access and a Control+V. |
| D10 | A drag that starts a page drag fires the page's drop (2.11). | `dragstart` alone breaks every sortable list. | A synthetic `DragEvent`. Untrusted. |
| D11 | Phase 1 (D1 to D6) needs no engine build. Phase 2 (D7 to D10) ships in one engine build (2.12). | Phase 1 can ship today. | One phase. It waits on the engine for no reason. |
| D12 | The client methods ship in antidetect-client 0.5.0 (2.13). | 0.4.0 goes out now with `mouse.press`. | Fold into 0.4.0. That wheel is already in use. |
| D13 | `touch_pinch` and `touch_rotate` move two fingers on a touch profile (2.14, amendment A1). | The user asked to build it. | A generic finger-path tool. No caller needs a free path today. |

### 2.2 Modifiers on pointer tools (D1)

`click_at`, `double_click_at`, `locator_click`, `locator_dblclick`, `mouse_drag` and
`locator_drag_to` take an optional `modifiers` list of `Control`, `Alt`, `Meta` and `Shift`. The
engine holds each one around the press, in list order, and releases them in reverse order. A
repeated or unknown name fails with `invalid_argument`. On a touch profile a non-empty list fails
with `invalid_argument`, because a tap carries no modifier.

The client takes `modifiers=` on `mouse.click`, `mouse.dblclick`, `mouse.drag`, `Locator.click`,
`Locator.double_click` (the existing name) and `Locator.drag_to`. An empty list sends nothing.

### 2.3 Key chords (D2)

`keyboard_press`, `press_key` and `locator_press` take an optional `modifiers` list. The `key`
also takes a chord: modifier names and one key, joined by `+`, such as `Control+a` or
`Shift+Tab`. The tool splits a chord only when every part before the last one is a modifier name.
So `+` alone, and `a+b`, stay one key. A chord and a `modifiers` list together fail with
`invalid_argument`.

`locator_fill` selects the old value with Control+A (Meta+A on a macOS device) before it types.

### 2.4 History (D3)

`go_back`, `go_forward` and `reload` take an optional `tab` and an optional `waitUntil` load state,
default `load`. Each returns `{ url }` after the navigation reaches that state. `go_back` with no
back entry, and `go_forward` with no forward entry, fail with `no_history`. The client has
`go_back()`, `go_forward()` and `reload()` on `Session` and `Tab`, each returning a
`NavigationResult`.

### 2.5 Double click at a point (D4)

`double_click_at` takes `x`, `y`, `button` and `modifiers`, like `click_at`. On a touch profile it
is a double tap. The client has `mouse.dblclick(x, y, button="left", modifiers=None)`.

### 2.6 Press-and-hold on an element (D5)

`locator_hold` takes a locator target, `durationMs` and an optional `position`. It
waits until the match is actionable, as `locator_click` does, aims inside its box and holds there
through the `mouse_press` gesture. A match in a cross-origin frame works, because the locator box
is in top-level viewport pixels. The client has `Locator.hold(duration_ms)`.

`mouse_press` and `locator_hold` take any `durationMs` of 1 ms or more, with no upper limit
(amendment A2). A value under 1, or not a number, fails with `invalid_argument`. Neither tool
clamps. The engine host, the MCP call and the client request wait for the whole hold, so a
120000 ms hold completes and returns `ok`.

### 2.7 Drag through waypoints (D6)

`mouse_drag` takes an optional `via` list of up to 20 points. The engine host plans one human path
per segment, from the start through each waypoint to the end, and sends one drag gesture. So the
button stays down from the first press to the last release. A waypoint outside the viewport fails
with `out_of_viewport`. The client takes `via=[(x, y), ...]` on `mouse.drag`.

### 2.8 Mouse down and up (D7)

`mouse_down` takes `button` and an optional point. With a point, the mouse first moves there on a
human path. `mouse_up` takes `button` and an optional point, and moves there with the button held
first. Between the two, `mouse_move` and every other pointer tool carry the held button.

The engine gains the pointer gesture kinds `down` and `up`, and keeps the held buttons per window.

| Case | Result |
|---|---|
| `mouse_up` of a button that is not held | Fails with `button_not_held`. |
| `mouse_down` of a button that is held | Fails with `button_held`. |
| The tab navigates, closes or loses its window | The engine releases each held button at the last point. |
| The automation connection of the window closes | The engine releases each held button at the last point. |
| A button stays held for 300 s with no other gesture of the window | The engine releases it at the last point (amendment A3). |
| A touch profile | `mouse_down` and `mouse_up` move one finger, as a long press does. |

The client has `mouse.down(x=None, y=None, button="left")` and `mouse.up(...)`.

### 2.9 Key down and up (D8)

`keyboard_down` and `keyboard_up` take one `key`. A held modifier key applies to every later
pointer and key gesture of the window, as a person's held Shift does. The engine gains the key
stroke types `down` and `up`, and keeps the held keys per window. The release rules match 2.8, the 300 s limit included,
with the errors `key_not_held` and `key_held`. The client has `keyboard.down(key)` and
`keyboard.up(key)`.

### 2.10 Insert text (D9)

`keyboard_insert_text` takes `text` of up to 10000 characters. The engine commits it to the
focused element as one IME text, with no key events. The page reads `beforeinput` and `input` with
`inputType` `insertText`. The `KeyStroke` gains an explicit `text` field, so a text such as `Tab`
inserts the word. No focused editable element fails with `text_input_unavailable`. The client has
`keyboard.insert_text(text)`.

### 2.11 Page drag and drop (D10)

During a replayed drag gesture, the engine catches the drag that the page starts from `dragstart`.
It takes the page's drag data, ends the OS drag loop, and replays the rest of the path as drag
enter, drag over and drop into the drop delegate of the tab's view. `dropFiles` replays its files
the same way. Then it reports the drag end to the source element, so the page reads `dragend` with
the drop effect. `mouse_drag` and `locator_drag_to` get this with no new argument. A drop zone that
refuses the drop ends with `dragend` and drop effect `none`, and the tool returns `ok`.

Linux and Windows share this path, because both run `WebContentsViewAura`. On Windows the engine
takes the drag before `DesktopDragDropClientWin`, so no OLE `DoDragDrop` loop starts.
`WebContentsViewMac` skips its Cocoa drag session the same way. The engine replays the drag through
the drag host calls of `WebContentsViewCocoa`, with the page's drop data and allowed operations,
as `dropFiles` does on macOS. The drag end goes to `EndDrag` with the release point.

### 2.12 Delivery order (D11)

Phase 1 holds D1 to D6. It changes the contracts, the MCP handlers, the engine host and the
client, and it needs no engine build. Phase 2 holds D7 to D10, and one engine build carries all
four. Check that the Chromium tree holds no uncommitted edits first.

### 2.13 Client release (D12)

antidetect-client 0.5.0 carries every new method. Each method needs a daemon with its tool, and a
phase 2 method also needs the phase 2 engine. The README lists each method with the daemon commit
it needs.

### 2.14 Two-finger touch (D13)

`touch_pinch` takes a centre `x`, `y`, a `scale` of 0.2 to 5 and an optional `durationMs`, default
400 ms. `scale` is the zoom that the page gets, so 2 doubles `visualViewport.scale`. Two fingers
land on a line through the centre and move along it. `touch_rotate` takes `x`, `y`, `degrees` of
-360 to 360 and an optional `durationMs`. Two fingers land 50 to 80 screen pixels from the centre on
opposite sides and turn around it by `degrees`, clockwise for a positive value. Every finger point
must lie inside the visual viewport, or the tool fails with `out_of_viewport`. A profile with no
touch screen fails with `touch_unavailable`. The client has
`touch.pinch(x, y, scale, duration_ms=None)` and `touch.rotate(x, y, degrees, duration_ms=None)`.

The finger gaps are in screen pixels, as a hand measures them. The host reads
`visualViewport.scale` and divides each gap by it. A phone draws a page with no mobile viewport at
about 0.42, so its CSS gaps are about 2.4 times wider. Aura begins a pinch when the gap is 125 screen
pixels or more and has changed by more than 30. It ends the pinch when the gap drops below 125. The
gaps follow from those rules (amendment A4):

| Pinch | Start gap | End gap | Zoom |
|---|---|---|---|
| Zoom in, `scale` 1 or more | 70 to 95 px | 125 × `scale` | end / 125 |
| Zoom out, `scale` under 1 | end / `scale` + 30 | 130 to 150 px | end / (start - 30) |

A gap that does not fit the visual viewport fails with `out_of_viewport`, so a phone takes a zoom of
about 3 in one pinch. A person makes two pinches for more. The page scale stays inside the page's
own limits, so a page at its smallest scale does not zoom out.

The engine maps each finger point to the screen with the page scale of the gesture start. A scale
read per event spreads the fingers again while the page zooms. On 2026-11-26 that zoomed a page 4.7
times for a gap change of 1.28, and more for more events. The zoom also scales with the fit of the
phone viewport in the window, which the page cannot read. The window of a phone profile has the
phone size, so the fit is about 1.

No pinch or rotate fires `contextmenu`, as on Chrome Android. Aura sends a two-finger tap, which
Blink turns into `contextmenu`, when both fingers lift inside the touch slop of 15 DIP. A pinch on
a phone page moves each finger less than that, so the L1 run of 2026-11-25 saw one `contextmenu`.
A phone profile turns the two-finger tap off, as the touch emulator does. The engine skips a finger
sample that repeats the last point, because Aura refuses a touch move that moves no finger.

### 2.15 Engine IPC changes (phase 2)

| Change | Shape |
|---|---|
| Pointer kinds `down` and `up` (D7) | `PointerGesture.kind` adds `down` and `up`. A `down` replays its path as moves, then presses at the last sample and keeps the button held. An `up` replays its path with the button held, then releases at the last sample. A `move` while a button is held carries the button. Errors `button_held` and `button_not_held`. With `touch` true, a `down` is a touch start and an `up` a touch end. |
| Key stroke types (D8) | `KeyStroke.type` is `press` (default), `down` or `up`. A held key stays down across gestures. A held modifier adds its flag to every later pointer and key event of the window. Errors `key_held` and `key_not_held`. |
| Inserted text (D9) | `KeyStroke.text` holds text to commit as one IME text. `key` is then the empty string. No key event fires. |
| Two fingers (D13) | The gesture type `touch` carries `{ fingers: MouseSample[][] }`: one or two fingers, each with two samples or more. Each finger touches down at its first sample and lifts at its last. Other shapes fail with `invalid_argument`. |
| Release of held input (D7, D8) | On a primary main-frame commit, a tab close, a closed automation connection, or 300 s with no gesture of the window. |
| The page's own drag (D10) | No new field. The engine replays the page's own drag inside a pointer gesture. |

## 3. Delivery and validation

### 3.1 Migration and configuration

No migration and no new setting. The 300 s release limit of 2.8 and 2.9 is a constant.

### 3.2 Documentation

1. `contracts/src/engine-ipc.md`: the new gesture kinds, stroke types, the `text` field and the
   new error codes.
2. `packages/antidetect-client/README.md`: each new method, and a "Changes in 0.5.0" section.
3. `docs/specs/2026-11-22-window-synchronizer.md` 2.11: each new input tool in the refused list.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Modifiers | A fake-engine test sees the modifiers on the click, double click and drag gestures. A touch profile refuses them. |
| Chords | `Control+a` sends key `a` with modifier `Control`. `+` and `a+b` stay one key. A chord plus a list fails. |
| History | `go_back` calls `goHistory` with `back` and returns its URL. No back entry fails with `no_history`. |
| Waypoints | One drag gesture passes within 1 px of each waypoint, in order. |
| `locator_hold` | One hold gesture inside the match box, with the duration asked. |
| Down and up | `up` without `down` fails with `button_not_held`. A held button carries into `mouse_move`. |
| Real engine (phase 2) | `engine/build/verify_automation.py` gains one check each for down and up, key down and up, insert text and page drop. The page logs trusted events. |

The gate command of the repository runs the fake-engine checks. `ah spec render` checks this page.

### 3.4 Live qualification

- **L1. Real-engine event page.** A local page logs every pointer, key, input and drag event. A
  profile on a hidden display runs each new tool once against it. The run records the event list
  per tool, with `isTrusted` for each event.

L1 run on 2026-11-25, on the phase 2 engine (one desktop device, one phone device, hidden
display, a daemon built from the work branch). The event list per tool is in
[2026-11-25-agent-input-gaps-l1-events.json](assets/2026-11-25-agent-input-gaps-l1-events.json).

| Tool | Result on 2026-11-25 |
|---|---|
| Modifiers on click, double click, drag and the locator tools | The modifier key goes down first, and every mouse event carries its flag. |
| Chords and `locator_fill` | `Control+a` and `Shift+Tab` give one chord each. The fill selects, deletes, then types. |
| `locator_hold`, `mouse_press` 25000 ms | One press and one release. The 25 s hold returns `ok` after 25.6 s. |
| `mouse_down`, `mouse_move`, `mouse_up` | `mousedown`, moves with `buttons` 1, then `mouseup`. The errors `button_not_held` and `button_held` come back. |
| `keyboard_down` Shift, a click, `keyboard_up` | The click has `shiftKey` true. `key_not_held` comes back after the release. |
| `keyboard_insert_text` `Tab` | `beforeinput` and `input` with `insertText` and data `Tab`. No key event. |
| `mouse_drag` and `locator_drag_to` onto the zone | `dragstart`, `dragenter`, `dragover`, `drop` on the zone, then `dragend`. |
| `go_back`, `go_forward`, `reload` | Each returns the URL. A forward with no entry gives `no_history`. |
| `touch_pinch`, `touch_rotate` on the phone | Two `touchstart` events, up to 2 touches in `touchmove`, two `touchend` events. A desktop gives `touch_unavailable`. |

Every event of the run is trusted. A pinch also fired one `contextmenu` on the phone page.

The fix of 2.14 ran on 2026-11-25. The verify check `two_finger_touch` counts 0 `contextmenu` for
a pinch of scale 2 and 1.1, a rotate of 90 degrees and a resting finger, on Xvfb and on the hidden
display. Before the fix it counted 1 for each pinch. Through the daemon on the phone device,
3 runs each of `touch_pinch` 2, 1.1 and 0.5 and `touch_rotate` 90 and 10 gave 0 `contextmenu`.

The pinch zoom of amendment A4 ran on 2026-11-26. Before it, a pinch of scale 2 left a page with no
mobile viewport at 0.42 and zoomed a mobile page 2.43 times. Through the daemon on the phone
device, in a hidden window, with the planner and engine of A4:

| `touch_pinch` | Page with no mobile viewport | Page with `width=device-width` |
|---|---|---|
| 1.5 | 1.525 | 1.525 |
| 2 | 2.033 | 2.033 |
| 3 | 3.049 | 3.048 |
| 0.5, after a zoom of 3 | 0.500 | 0.500 |
| 0.8, after a zoom of 3 | 0.798 | 0.798 |

Each pinch ended with `pointercancel`, so the browser took it as a gesture. The verify check
`pinch_zoom` gave a zoom of 2.02 and 2.03 for 10 and 50 steps on the hidden display, and 2.12 and
2.13 on Xvfb, where the fit is 1.06. A zoom out of 0.5 gave 0.500 and 0.497.

The page drag of 2.11 ran on Windows on 2026-11-25, on a Windows machine (`out\win-x64`, an engine with
the Windows hook). `engine/build/verify_automation_win.py` runs each check in its own
headless `verify_automation.py` run, so no window opens on the desktop.

| Check | Windows, headless, 2026-11-25 | Linux, Xvfb, 2026-11-25 | macOS, headless, 2026-11-26 |
|---|---|---|---|
| `page_drop` | Pass | Pass | Pass |
| `drop` | Pass | Pass | Pass |
| `drag_gesture` | Pass | Pass | Not run: no 127.0.0.2 on the host |
| `mouse_down_up` | Pass | Pass | Pass |
| `two_finger_touch` | Not run | Pass, 0 `contextmenu` per gesture | Not run: no touch screen |
| `pinch_zoom` (2026-11-26) | Not run | Pass | Not run: no touch screen |

The control build with only the Linux hook gave `page_drop` no result in 600 s on
Windows, and its engine stayed up until the runner stopped it.

The macOS page drag ran on 2026-11-26 on a Mac (`out/mac-arm64`), through
`engine/build/verify_automation_mac.py`, with each engine headless. The 8 standard macOS
input checks of that runner also passed, so the shared drag host calls kept `dropFiles` working.
After the change the Linux engine passed `page_drop`, `drop`, `drag_gesture`, `mouse_down_up`,
`two_finger_touch` and `pinch_zoom` on Xvfb. Windows did not run again: its page drag code path is
the Linux one.

### 3.5 Risks

- **A held button or key that never comes up.** A crashed caller leaves input held. The 300 s
  release and the release on navigation limit it.
- **The OS drag loop on other platforms.** Linux, Windows and macOS are measured (3.4). A
  platform drag loop that changes upstream needs the hooks of `integrate_page_drag` again.
- **A chord that is a real key.** The split rule in 2.3 keeps `+` and multi-part non-modifier
  strings whole.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Build two-finger touch (pinch and rotate)? | Answered: build it (A1). |
| Q2 | `mouse_press` clamps an out-of-range duration to 100 to 20000 ms. Should it refuse instead, as other tools do? | Answered: no upper limit (A2). |
| Q3 | Is 30 s the right release limit for a held button or key? | Answered: 300 s (A3). |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: build two-finger touch. D13 and 2.14. |
| A2 | The owner decided: a hold has no upper limit and no clamp; 2.6. |
| A3 | The owner decided: the agent picks the release limit for held input. The agent took 300 s, because A2 allows long holds and 30 s would cut a held Shift during a slow read; 2.8. |
| A4 | The owner decided: a pinch zooms the page, after a pinch did not zoom a page with no mobile viewport. `scale` becomes the page zoom, the gaps move to screen pixels, and the engine keeps one page scale per gesture; 2.14. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A click, double click or drag tool sends held modifiers, and a touch profile refuses them. | Fake-engine test of the gesture modifiers and the refusal. | merged |
| D2 | A key tool presses a chord given as a list or as `Control+a`, and keeps `+` and `a+b` whole. | Unit test of the split rule and the sent stroke. | merged |
| D3 | `go_back`, `go_forward` and `reload` navigate the tab and return its URL; no entry fails with `no_history`. | Fake-engine test and a daemon contract test through the client. | merged |
| D4 | `double_click_at` double-clicks at a point, and double-taps on a touch profile. | Fake-engine test of the gesture kind and point. | merged |
| D5 | `locator_hold` holds inside the match box for the duration asked, a cross-origin frame included. | Fake-engine test with a frame match. | merged |
| D6 | `mouse_drag` with `via` keeps the button down through every waypoint in order. | Test of the planned path against the waypoints. | merged |
| D7 | `mouse_down` and `mouse_up` hold a button across calls, with the errors and releases of 2.8. | Real-engine verify check: the page logs one `mousedown`, moves with the button, then `mouseup`. | merged |
| D8 | `keyboard_down` and `keyboard_up` hold a key across calls, and a held Shift applies to a click. | Real-engine verify check of the key events and the click's `shiftKey`. | merged |
| D9 | `keyboard_insert_text` inserts the text with no key events, `Tab` included as a word. | Real-engine verify check: `input` events and no `keydown`. | merged |
| D10 | A drag from a draggable element fires `dragenter`, `dragover` and `drop` on the zone, then `dragend`. | Real-engine verify check with the page of 1.3. | merged |
| D11 | Phase 1 lands with no engine build; phase 2 lands in one engine build. | The commits of phase 1 touch no `engine/` file. | merged |
| D12 | antidetect-client 0.5.0 has every method of this spec, and its README names each one. | Client unit tests and the wheel test. | merged |
| D13 | `touch_pinch` and `touch_rotate` move two fingers on a touch profile, fire no `contextmenu`, and a profile with no touch screen fails with `touch_unavailable`. | Engine-host test of the finger paths; real-engine verify check of two touch points and of no `contextmenu` for a pinch of scale 2 and 1.1 and a rotate. | merged |
| A4 | A `touch_pinch` zooms the page by its `scale`, on a page with no mobile viewport too, and the zoom does not depend on the number of samples. | Engine-host test of the gaps under Aura's pinch rules; verify check `pinch_zoom`; a daemon run on the phone profile. | merged |
| A2 | `mouse_press` and `locator_hold` hold for any duration of 1 ms or more with no clamp, and a long hold completes. | MCP test of a 120000 ms duration passed through unclamped; a value under 1 fails. | merged |
| A3 | Held buttons and keys are released after 300 s with no gesture, on a navigation, a tab close and a closed connection. | Engine code review and a verify check of the release on navigation. | merged |
| R1 | Each new input tool is refused during a sync with `sync_active`. | The input tool list test names each one. | merged |
| R2 | `engine-ipc.md`, the client README and the synchronizer spec name the new tools and codes. | Review of the three documents. | merged |
| L1 | Each new tool gives trusted events on the real engine. | The L1 run records the event list per tool. | merged |
