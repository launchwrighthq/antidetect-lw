# Home layout: window controls, table view, group moves, tile grid and toasts

Date: 2026-12-14
Status: approved

The home screen breaks at common window sizes. Tiles in one row have different heights, Launch
sits at a different height in each tile, and the flag jumps when a name wraps. A move of one
profile opens the 400 px progress panel, and the grid then drops to one wide column. No control
takes a profile out of its group. Each screen keeps its own toast state, so most writes give no
feedback, and a new profile gives none.

This spec delivers:

1. **Window controls.** Minimize, maximize and close work on every OS, and F11 toggles full
   screen.
2. **Grid and table views.** Two buttons at the right of the toolbar switch the home between the
   tile grid (the default) and a table.
3. **Remove from group.** The Move to group menu takes a profile out of its group, and the tile
   menu and the table row menu offer the same moves.
4. **One tile layout.** Every tile has one fixed height, one name line, a fixed locale slot, two
   chip lines and a foot pinned to the bottom, at every window width.
5. **One layout at every window size.** No control is cut off, the selection bar keeps one line,
   and no batch panel takes width from the grid.
6. **One toast service.** One provider shows every toast of the app, and each write that the
   user starts gives one toast. A batch reports in one batch toast with a spinner, a bar and its
   item lines, and the right batch panel goes (A1).

## 1. Scope and current behavior

### 1.1 What the user asked

> ## Layout
> 1. Make sure app has in the right corner minimize and maximize button (right now it don't have
> maximize fullscreen button) as other apps have
> 2. [Image #1] - can you add here on the right 2 views: grid and table, 2 icons. Default=grid
> (current)
> 3. There is no way to move profile out of group [Image #4], add here like clear + any other
> usable way ?
> 4. [Image #2] - layout of grid is broken:
> a. buttons jumping , it should be always in the bottom
> b. height should be fixed
> c. language shouldn't change position regardless of name length
> d. I propsoe to redesign layout make every detail correctly align on different screens width
> and height and not be broken like this
> e. [Image #3] - somehow hwne move is happening this strange layout appears
>
> I propose to make toasts, and show them:
> - when moving
> - when account created/deleted , any action
>
> Reuse it acros the app, 1 reusable component
>
> Analyze, wirte a spec

The user, 2026-12-14. The four screenshots show real account names, so this public repository
keeps none of them. The boards redraw the same cases with invented names.

### 1.2 Acting accounts

All behavior is local to the desktop app and its core daemon. No live account and no network call
is needed. The live checks (3.4) run on a Linux host (KDE Plasma on Wayland) and on the Windows
and macOS build hosts.

### 1.3 Current implementation (local `main` `6ac0be4`)

Measured on 2026-12-14 with a headless Chromium against the local core at
`http://127.0.0.1:4765/`, 9 profiles, read only. The progress panel was added to the page by
script, so no batch ran.

| Area | Implemented | Gap |
|---|---|---|
| Window frame | `app/shell/src-tauri/src/lib.rs` builds the `main` window with `WebviewWindowBuilder`: 1180 x 760, minimum 900 x 600. It leaves `decorations`, `resizable` and `maximizable` at the Tauri defaults (on). The OS draws the frame. On a KDE Plasma host, KWin uses Breeze with minimize, maximize and close on the right. Breeze draws minimize as a down chevron and maximize as an up chevron. | No F11 full screen. No check proves that maximize works on each OS. The up chevron does not read as maximize to the user. |
| Home views | `ProfileList.tsx` draws one `.tile-grid`. `useProfilesNav.ts` keeps the home query in `localStorage`. | No table view and no view switch. |
| Move to group | `MoveMenu` in `SelectionBar.tsx` lists every group and "New group". The core move batch takes `{groupId: string \| null}` or `{groupName}` (`app/core/src/batchActions.ts`). | No item sends `groupId: null`, so no control in the home takes a profile out of its group. The current group is listed as a target. The tile menu has no move. Only the profile editor has "No group". |
| Tile layout | `ProfileTile.tsx` and `styles.css`: a flex column with `gap: 14px`. The name wraps with `overflow-wrap: anywhere`. The locale badge follows the name in a wrapping line. The chips wrap freely, and the tags take one more row. The select box keeps a 26 px slot before the avatar when it is invisible. | At 1180 x 760 the tiles of one grid are 185 px and 219 px high, and the foot top is at 127 px or 161 px. The flag sits at (205, 21) or at (96, 59) in the tile. At 900 x 600 the heights are 159 to 219 px. |
| Grid and panel | `.tile-grid` is `repeat(auto-fill, minmax(280px, 1fr))`. The batch panel docks as a 400 px grid column (`selection.css`) at every width over 860 px. | With the panel open at 1180 x 760 the list keeps 548 px and shows one 500 px column. At 900 x 600 it keeps 268 px for a 280 px tile, so the tile overflows. |
| Selection bar | `.selection-bar` wraps (`flex-wrap: wrap`). | At 1180 px with the panel it takes three lines (image 3). The head and the bar run past the right edge in image 4. |
| Batch feedback | Every batch, a move of one profile too, opens the docked panel (`usePanelBatch`). | A one-item move needs a Close click and changes the layout. |
| Toasts | `ui/Toasts.tsx` draws a list of toasts that its owner passes in: tones `ok`, `warn`, `danger`, an optional action and a close button. A success toast closes after `TOAST_MS` (4000 ms). Six screens (`ProfileList`, `Settings`, `Solvers`, `proxy/ConfigTab`, `Extensions`, `team/TeamLists`) each keep their own toast state and render their own `<Toasts>`. `.toasts` sits 20 px above the window bottom. | No shared service: a toast ends when its screen unmounts. The editor save gives no toast, so a new profile gives none. A batch gives no toast. The 28 px status bar sits under the toasts. A toast covers the panel foot. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-19-antidetect-app.md` D20 (the home tile grid) | The tile keeps its content and gets a fixed layout (T1 to T7). A table view joins it (V1). |
| `2026-11-19-antidetect-app.md` D39 and R61 (toasts in a corner, success closes after 4 s) | Kept. One provider owns every toast (N1), and the stack moves above the status bar (N3). |
| `2026-11-22-bulk-actions.md` D7 and D14, section 2.6 (the progress panel docks at the right, with Cancel, Retry failed and Stop launched) | The panel goes (A1, M1). Every batch reports in one batch toast that keeps Cancel, Retry failed, Stop launched and the item errors (N5, N7). |
| `2026-11-22-bulk-actions.md` D13 (multi-select on the grid) | The same selection works in the table (V5). The select box moves onto the avatar (T6). |
| `2026-11-22-profile-organisation.md` 2.6 (tile chips, tags, the trash toast with Undo) | Tags join the two chip lines (T5). The trash toast moves to the provider unchanged. |
| `2026-11-23-default-group.md` | Remove from group sets no group. It never sends the profile to the default group (G1). |

### 1.5 Exclusions

- A custom title bar drawn by the app. The OS frame stays (W1).
- Drag and drop of a tile onto a group of the sidebar (Q2).
- New columns of data in the table: it shows only fields that `ProfileSummary` carries today.
- A change to the core batch API. Every write in this spec uses an existing route.
- Dark mode and a phone layout.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| W1 | Keep the OS window frame. Minimize, maximize and close stay the frame's own buttons, and double-click on the title maximizes (2.2). | Each OS draws the buttons its users know, with snapping and tiling. Breeze draws maximize as an up chevron on every KDE app. | A custom title bar (`decorations(false)`): it loses edge resize and snapping on Linux and needs drag regions on each screen. |
| W2 | F11 toggles full screen while the app window has focus. Escape does not leave full screen (2.2). | The user asked for full screen. F11 is the shortcut of browsers and file managers. | A toolbar button: it takes room in the head for a rare action. |
| V1 | The toolbar ends with two icon buttons, Grid and Table. Grid is the default (2.3). | The user asked for two icons with grid as the default. | A select with two options: one more click and no glance at the state. |
| V2 | The chosen view stays in the `localStorage` of the app window, beside the home query (2.3). | A view is a preference of one person on one machine. The home query already lives there. | A core setting: every client of the core would share one view. |
| V3 | The table shows one row per profile with fixed columns: select, Name, Locale, Group, State, Proxy, Device, Trust, actions (2.3). | Each column has one place, so no value moves. All values exist in `ProfileSummary`. | Tags and notes columns: they have no fixed width. They stay in the grid and the editor. |
| V4 | A click on the Name, State or Trust head sorts by the existing sort values `name`, `status` and `trust`. The Sort select shows the same value (2.3). | One sort state for both views. The core already sorts by these values. | A client-side sort on every column: it disagrees with the core order of the grid. |
| V5 | The table and the grid share the selection, the selection bar, shift-click and Escape (2.3). | One way to select, whatever the view. | A separate table selection: a switch of view would lose it. |
| V6 | The tile menu and the table row menu are one component with one item list (2.3). | Two copies of the menu drift apart. The code-limits rule extracts on the second copy. | A shorter row menu: the user then looks for an action that only the tile has. |
| G1 | The Move to group menu starts with "Remove from group". It sends `{groupId: null}`. It shows when at least one selected profile has a group (2.4). | The user asked for a clear option in this menu. The core already accepts `null`. | A "No group" pseudo group in the list: it reads as a group named "No group". |
| G2 | In a group view the current group shows a check, the word "current", and is disabled (2.4). | A move to the same group writes nothing and still opens feedback. | Hide the current group: the user then cannot see which group the list shows. |
| G3 | The tile and row menu gets "Move to group", which opens the same list for one profile (2.4). | One profile needs no selection first. | Only the selection bar: two clicks more for the common case. |
| G4 | A move toast has Undo. Undo moves each profile back to the group it had before, with one move batch per earlier group (2.4). | A wrong move is easy and the old group is not visible after it. | No Undo: the user has to find the profile and move it back by hand. |
| T1 | The tile name holds one line and ends in an ellipsis. Hover shows the full name in a tooltip (2.5). | A wrapped name changes the tile height and moves the flag. The table shows the full name. | Two clamped lines: the height is fixed but a two-line name still moves the device line. |
| T2 | Every tile is 184 px high at every width. The foot (Launch or Stop, Show, the team buttons and the menu) sits 56 px over the bottom edge (2.5). | The user asked for a fixed height and buttons always at the bottom. 184 px holds the head, two chip lines and the foot. | `margin-top: auto` on the foot alone: the buttons align, but the tiles of two rows still differ. |
| T3 | The device line holds one line and ends in an ellipsis (2.5). | It keeps the head at 40 px. | Wrap: a long OS name moves the chip lines. |
| T4 | The locale flag and its match mark sit in a fixed 36 px slot at the right end of the head, before the notes icon (2.5). | The user asked that the language never move. | The flag after the name: it moves with the name length. |
| T5 | The chips (live state, proxy, user status, behind stable, trust, CDP, Hidden, warm-up, sync, busy, team, then tags) fill two lines in that order. The chips that do not fit become one `+N` chip, and its tooltip lists them (2.5). | A fixed height needs a fixed chip area. The order keeps the live state and the proxy in view. | Drop the low chips: the user loses them with no sign. |
| T6 | The select box replaces the avatar on hover, on focus and while a selection exists (2.5). | It frees the 26 px slot that the invisible box holds today. | Keep the slot: the name loses 26 px at every width. |
| T7 | The foot holds one line. A team button or Show that does not fit moves into the tile menu (2.5). | The foot keeps its height at 280 px. | Wrap the foot: the tile grows. |
| M1 | The home has no batch panel. The list keeps its full width while a batch runs, and the batch toast of N7 reports it (A1, 2.6). | The user asked to remove the right panel and show the batch in a toast. Image 3 and image 5 show the cost of the panel. | A floating drawer below 1280 px (the first draft): it still covers tiles and needs a Close click. |
| M2 | The head, the toolbar and the selection bar never run past the right edge at any window width from 900 px (2.6). | Image 4 shows the head and the bar cut off. | A horizontal scroll bar on the head: a control off screen is still lost. |
| M3 | The selection bar holds one line. Actions that do not fit move into More, in the order Warm up, Tags, Proxy, Move to group (2.6). | Image 3 shows three lines of buttons over the grid. | Wrap the bar: it pushes the grid down and changes height with the width. |
| N1 | One `ToastProvider` at the app root owns every toast. A screen calls `useToasts()` to show, update or close a toast. Each screen drops its own toast state and its own `<Toasts>` (2.7). | The user asked for one component used across the app. A toast then survives a change of screen. | Keep per-screen lists: six copies of the same state already exist. |
| N2 | A toast has a tone (`ok`, `info`, `warn`, `danger`), a text, an optional action, and an optional key. A toast with the key of a shown toast replaces it (2.7). | A batch updates one toast from "Moving" to "Moved". Two equal errors show once. | A new toast per update: the stack fills with stale lines. |
| N3 | The stack sits at the bottom right of the main view, 12 px over the status bar. At most 3 toasts show. The newest is at the bottom (2.7). | Today the stack covers the status bar. | Top right: it covers the head buttons. |
| N4 | An `ok` or `info` toast closes after 4 s. A `warn` or `danger` toast stays until the user closes it or its cause clears. A batch toast starts its timer only when its batch ends. The timer pauses while the pointer or the focus is on the toast (2.7). | The existing rule of D39 and R61, plus time to reach Undo. | Close every toast after 4 s: an error is lost before the user reads it. |
| N5 | Every batch (create, CSV import, launch, stop, delete, clone, self-test, proxy, move, tags) reports in one batch toast with the batch id as its key. It runs as "Creating 12 profiles", then gives the result (A1, 2.7). | The user asked for "Creating.. Profile 1.. Profile 2" and a loader in a toast in place of the panel. | Toasts for short batches and the panel for long ones (the first draft): the user asked to remove the panel. |
| N6 | Each write that the user starts in the app gives one toast: success or error. Table 2.7 lists the texts (2.7). | The user asked for a toast on create, delete and any action. | Toasts only on the home: the user asked for every action. |
| N7 | A live batch toast shows a spinner, the title, "3 of 12", a bar and one line per item with its state. It offers Cancel. At the end it offers Retry failed and Stop launched where the panel did, and lists each failed item with its error (2.7). | The panel actions and errors must survive its removal. | A toast with the counts only: the user then cannot see which profile failed. |

### 2.2 Window controls (W1, W2)

The shell keeps the frame that the OS draws. No code in the shell turns off `decorations`,
`resizable` or `maximizable`. The live check L1 proves on each OS that the maximize button
maximizes and restores the window, and that double-click on the title does the same.

| OS | Minimize | Maximize | Close |
|---|---|---|---|
| Linux, KDE Breeze | down chevron | up chevron | cross |
| Linux, GNOME Adwaita | line | square | cross |
| Windows | line | square | cross, hides to the tray |
| macOS | yellow | green, full screen on click, maximize on Option-click | red, hides to the tray |

F11 toggles full screen. A second F11 restores the window size and position. The shell's init
script (`downloads::INIT_SCRIPT` today) catches the F11 `keydown` in the page and asks the shell
to toggle. The shell has no IPC command today, and the page comes from the core over HTTP. So the
request is a navigation to a reserved URL that the `on_navigation` handler of the window builder
refuses and acts on. The fallback is one `toggle_fullscreen` command that a Tauri capability
allows for the core origin only. The build picks one, and L1 proves it.

A global shortcut is rejected: `tauri-plugin-global-shortcut` uses the `global-hotkey` crate, which
supports X11 only on Linux, and KDE Plasma on Wayland is a target desktop.

### 2.3 Grid and table views (V1 to V6)

![The table view with the view switch](assets/2026-12-14-home-layout/table-view.svg)

The toolbar ends with one group of two icon buttons, Grid and Table, each with `aria-pressed`. The
selection bar replaces the toolbar while a selection exists, and the switch then ends the selection
bar, so the user can change the view with a selection (V5). The view key is `antidetect.home.view` in `localStorage`, value `grid` or `table`. A missing
or unknown value reads as `grid`.

| Column | Content | Width |
|---|---|---|
| Select | The select box. The head box selects all shown profiles. | 36 px |
| Name | The color strip, the avatar, the name with an ellipsis and the full name in a tooltip. | rest, 200 px at least |
| Locale | The locale flag and its match mark. | 60 px |
| Group | The group name, or "No group" in the muted ink. | 100 px |
| State | The live state chip. | 88 px |
| Proxy | The proxy chip of the tile. | 108 px |
| Device | OS and Chrome, with an ellipsis. | 140 px |
| Trust | The trust score, or "n/a". | 56 px |
| Actions | Launch or Stop, and the profile menu. | 136 px |

Rows are 48 px high. The head row sticks to the top while the list scrolls. Name keeps 160 px at
least. Below an 884 px wide list the Device column hides, below 744 px the Trust column, and below
688 px the Group column. The 1180 px window gives a 900 px list with every column, as the board
draws it. The 900 px window gives a 620 px list without Device, Trust and Group. The table reads the same list
answer as the grid and the same poll.

### 2.4 Move out of a group (G1 to G4)

![Remove from group in the menu, the tile menu and the toast](assets/2026-12-14-home-layout/move-group.svg)

The Move to group menu lists, in order: "Remove from group", a line, every group by name, a line,
"New group". "Remove from group" starts a `move` batch with `{groupId: null}`. The profile then
shows under All profiles only. The default group of the default-group spec does not apply: it
routes new profiles only.

The tile menu and the table row menu get "Move to group" after "Clone". It opens the same list as a
submenu for that one profile and starts the same batch.

Before a move, the list records the `groupId` of each selected profile. Undo groups the profiles
by that id and starts one `move` batch per id, `null` included. Undo shows for 10 s and is gone
after a later move of the same profiles.

### 2.5 The tile (T1 to T7)

![Today and target tiles at 289 px and 280 px](assets/2026-12-14-home-layout/tile-grid.svg)

| Part | Top from the tile edge | Height | Content |
|---|---|---|---|
| Head | 16 px | 40 px | The avatar (or the select box), the name line, the locale slot and the notes icon. The device line under the name. |
| Chip area | 68 px | 46 px | Two lines of 20 px chips with a 6 px gap, and `+N`. |
| Foot | 128 px | 56 px | A top line, then a 28 px button row 12 px under it. |

The sync progress bar of a team profile sits on the top line of the foot and takes no height. The
grid keeps `repeat(auto-fill, minmax(280px, 1fr))`, so a tile grows in width and never in height.

The `+N` chip counts what the chip area hides at the current width. It measures again when the
tile width changes. Its tooltip lists the hidden chips in order, comma separated.

### 2.6 Layout at every window size (M1 to M3)

![Batch feedback at 1180 px: today and target](assets/2026-12-14-home-layout/batch-feedback.svg)

| Window width | Tile columns, with or without a batch |
|---|---|
| 900 px (minimum) | 2 |
| 1180 px (default) | 3 |
| 1440 px | 3 |

The column counts follow from the rail of 232 px, the gutter of 24 px or 32 px and the 280 px
minimum tile. A batch never changes them, because no panel takes width (M1).

The head keeps the title and the count on the left. Import and New profile stay on the right, and
the title takes an ellipsis first. The selection bar keeps the count, Select all and Clear on the
left. It moves actions into More from the right end, as M3 orders them, until one line holds.

### 2.7 One toast service (N1 to N6)

`app/ui/src/ui/Toasts.tsx` keeps the drawing. A new `ToastProvider` in the same folder holds the
list and renders `<Toasts>` once, in `App.tsx`. `useToasts()` gives `show(toast)`, which returns
the key, and `close(key)`. The list lives in React state of the provider: it is a view of this
window only.

| Event | Tone | Text |
|---|---|---|
| New profile saved | ok | Created `<name>` |
| Profile saved | ok | Saved `<name>` |
| Create several, CSV import | info, then ok | Creating 12 profiles, then Created 12 profiles |
| Clone | ok | Cloned `<name>` |
| Move to trash | ok, Undo | Moved `<name>` to the trash |
| Restore, delete for good | ok | Restored `<name>`, Deleted `<name>` |
| Move | info, then ok, Undo | Moving 3 profiles, then Moved 3 profiles to `<group>` |
| Remove from group | ok, Undo | Moved `<name>` out of `<group>` |
| Tags | ok | Added `<tag>` to 3 profiles, Removed `<tag>` from 3 profiles |
| Launch, stop, show | ok | Launched `<name>`, Stopped `<name>`, Opened `<name>` on the desktop |
| Group or tag created, renamed, deleted | ok | Created group `<name>`, and so on |
| Settings, proxy, solver, extension, team writes | ok | The text that the screen shows today |
| Any failed write | danger | The error message of the core, as today |
| Core does not answer | warn, no close | The core service does not answer. The list tries again. |

#### The batch toast (N5, N7)

A batch toast replaces `BatchPanel`. It polls the batch with the existing `useBatch` hook and
keeps the batch id as its key. It is 380 px wide, like every toast.

| Part | While the batch runs | After the end |
|---|---|---|
| Head | A spinner, the title ("Creating 12 profiles", "Launching 3 profiles") and "3 of 12" at the right. | A check or a warning mark, and the result ("Created 12 profiles", "Launched 2 of 3 profiles"). |
| Bar | The bar of the ended items, colored by state. | Gone. |
| Item lines | One 24 px line per item: a state mark (spinner, check, cross, dot), the name with an ellipsis, and a failed item's error under it. Four lines show, and the rest scroll. | Only the failed, skipped and interrupted items, with their errors. |
| Note | The cancelling line, the host stop line and the interrupted line of today's panel. | The no-retry note of today's panel. |
| Actions | Cancel. | Retry failed, when the action is retryable and an item failed. Stop launched, after a launch with a launched item. |

The tone is `info` while the batch runs. At the end it is `ok` when every item is done, and `danger`
otherwise, so N4 closes a clean result after 4 s and keeps a failed one. A move toast keeps the
Undo of G4 at its end. The close button hides the toast and leaves the batch running. The "1 batch
running" chip of the home shows the toast again. After a reload of the window, the home adopts the
newest active batch with `useActiveBatch` and shows its toast.

The home still reloads its tiles, tags and groups each time an item ends, as the panel's
`onChanged` does today. A batch that App starts, such as a CSV import, shows its toast through the
provider.

### 2.8 Components

The script `assets/2026-12-14-home-layout-boards.py` draws the four boards. It reuses the kit
pieces of the bulk-actions board script.

| Element | Component | New or reused |
|---|---|---|
| View switch | A new `ViewSwitch` in `ui/`, two icon buttons. Two new icons, `grid` and `rows`, in `ui/icons.tsx`. | New: no segmented control exists. |
| Table | A new `ProfileTable` in `screens/`. | New. |
| Profile menu | `ProfileMenu`, moved out of `ProfileTile.tsx`, used by the tile and the row. | Extracted. |
| Group list | `GroupMoveList`, moved out of `MoveMenu`, used by the bar and the profile menu. | Extracted. |
| Tile | `ProfileTile`, new layout. | Reused. |
| Chip area with `+N` | A new `ChipLines` in `ui/`. | New: the tile and later lists need it. |
| Toasts | `Toasts` drawing, a new `ToastProvider` and `useToasts`. | Extended. |
| Batch toast | A new `BatchToast` in `screens/`, drawn inside the toast stack. It takes the item list, notes and actions of `BatchPanel`. `BatchPanel` and its dock layout are deleted. | New: it replaces the panel (A1). |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration. No core route changes.
2. The shell adds no plugin. With the fallback of 2.2 it adds one capability file under
   `app/shell/src-tauri/capabilities/` for the core origin.
3. An app with no `antidetect.home.view` key shows the grid.

### 3.2 Documentation

- `README.md` and the in-app help (`HelpPanel`) name F11, the view switch and Remove from group,
  where they list the home controls today. On 2026-12-14 neither lists a home control, so neither
  changes.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Tile height | A test renders tiles with a 60-character name, 14 chips and a team button at 280 px and 400 px. Every tile measures 184 px, and the foot top is at 128 px. |
| Locale slot | The flag box has the same offset from the tile right edge for a 5-character and a 60-character name. |
| `+N` | At 280 px a tile with 14 chips shows two lines and one `+N` chip whose title lists the rest. |
| View switch | A click on Table shows the table, a reload keeps it, a cleared storage shows the grid. |
| Table parity | The selection made in the table shows in the grid after a switch. The row menu lists the tile menu items. |
| Remove from group | The menu item starts a batch with `{groupId: null}`. It is absent when no selected profile has a group. |
| Current group | In a group view the current group item is disabled. |
| Undo | Undo after a move of two profiles from two groups starts two batches with the two earlier ids. |
| Move feedback | A move batch shows one toast that turns from Moving to Moved, with Undo. |
| Batch toast | A launch batch of three items shows a spinner, "1 of 3" and three item lines while it runs, and Cancel cancels it. At the end with one failure the toast is `danger`, lists the failed item with its error, and offers Retry failed and Stop launched. A clean create batch ends as an `ok` toast. |
| No panel | During a batch at 900, 1180 and 1440 px the page has no batch panel, and the grid keeps the column count of 2.6. |
| No cut-off | At 900, 1180 and 1440 px, with and without a batch and a selection, no control of the head, the toolbar or the bar ends past the right edge of the list. |
| Toast service | A toast shown on the home stays when the user opens Settings. A second toast with the same key replaces the first. A fourth toast closes the oldest `ok` toast. |
| Toast place | The stack bottom is 12 px over the status bar. |
| Write coverage | A test per screen runs each write of table 2.7 against the fake client and reads one toast. |
| Gate | `ah config get harness.gateCommand` exits 0. `ah spec render docs/specs/2026-12-14-home-layout.md` renders. |

The layout checks run headless at the three widths with the script method of 1.3, against the
fake client of `app/ui/tests` or the dev core. They never open a window on the user desktop.

### 3.4 Live qualification

- **L1. Window controls.** On KDE Wayland, GNOME, Windows and macOS: minimize,
  maximize, restore, double-click on the title and F11, in the installed shell. The record is a
  screenshot of each state with the date.
- **L2. Home on the real install.** On a Linux host, at 1180 x 760 and at a maximized window: the
  grid, the table, a move of one profile out of its group with Undo, and a launch batch with its
  batch toast. The record is a screenshot set. It needs the owner's go, because the core
  on that host holds profiles in use.

The user gave the go for L1 and L2 on 2026-12-14. Each run started the shell built from the landed
source in a private session, so no click reached the desktop in use. The screenshots show real
account names, so they stay on the test host and out of the repository.

| Run (2026-12-14, UTC) | Where | Result |
|---|---|---|
| L1 KDE, 14:45 | A Linux host, private `kwin_wayland --virtual` 1920 x 1080, input through KWin EIS | Pass. The maximize button, restore, title double-click both ways, minimize, F11 to full screen with no title bar, a second F11 back to 1180 x 788 at the same place, and F11 with another window in focus does nothing. |
| L1 GNOME, 15:08 | A GNOME Linux host, private headless gnome-shell 50.1 with a test extension in unsafe mode | Pass with the user setting `appmenu:close`, which shows only close, and with `:minimize,maximize,close`. Title double-click, the maximize, restore and minimize buttons, and F11 as on KDE. |
| L1 Windows, 15:23 | A Windows host, a remote desktop session | Partly. The frame shows minimize, maximize and close. The session was in use, so the run stopped after the first click. |
| L1 macOS | A macOS host | Not run. The ssh session has no Accessibility or Screen Recording right, and a remote desktop run needs a password. |
| L2, 14:47 to 14:57 | A Linux host, the installed shell on its core, private KWin session | The grid and the table at 1180 x 760 and maximized, a remove from group with Undo, and a hidden launch of two profiles with its batch toast. Two differences from the boards were fixed: the table now shows Device from an 884 px list, and the batch toast title wraps to two lines. |

### 3.5 Risks

- **Hidden chips.** A state chip such as CDP open can land in `+N` at 280 px. The order of T5 puts
  the live state and the proxy first, and the table shows the state in its own column.
- **F11 in a page.** A page of the app that uses F11 loses it. No page of the app uses F11 today.
- **Undo after a change.** A profile moved again by another client before Undo goes back to its
  first group. The Undo time of 10 s limits this.
- **The F11 request path.** A WebView can refuse to report a navigation to an unknown scheme.
  L1 tests the navigation path on each OS first, and the build takes the capability fallback of
  2.2 where it fails.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | The title bar in image 3 has three buttons: minimize (down chevron), maximize (up chevron) and close. Does a click on the up chevron fail to maximize the window? | It works, and the KDE Breeze style draws it as a chevron. This spec adds F11 and the L1 check. A failed click is a bug that L1 finds. |
| Q2 | Should a drag of a tile onto a group in the sidebar move it, and a drop on All profiles remove it from its group? | Not in this spec. The menus of G1 and G3 cover the move. |
| Q3 | Should the window reopen at its last size and maximized state? | No. It opens at 1180 x 760 as today. |
| Q4 | The core sort value `status` orders by the user status (New, Warming), and the State column shows the live state (idle, running). Should the State head sort by the user status, or should the column show the user status? | The head sorts by `status`, as V4 says, and the column shows the live state. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | The user, 2026-12-14, on image 5 (the launch batch beside the panel): "this right drawe state - completely remove and instead show in toaster Creating.. Profile 1.. Profile .. 2 + some loader?". The batch panel goes. Every batch reports in a batch toast (M1, N5, N7). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| W1 | The shell window minimizes, maximizes and restores with the OS frame buttons and a double-click on the title on Linux, Windows and macOS. | L1 screenshots, and a shell test that the builder leaves `decorations`, `resizable` and `maximizable` on. | proven |
| W2 | F11 toggles full screen while the app window has focus, and does nothing while another app has focus. | L1 on each OS. | proven |
| V1 | The home toolbar ends with Grid and Table icon buttons, and the grid shows when no choice exists. | The "View switch" check. | merged |
| V2 | The chosen view comes back after a reload of the app window. | The "View switch" check. | merged |
| V3 | The table shows the nine columns of 2.3 in 48 px rows, with a sticky head, and hides Device, then Trust, then Group on a narrow list, so no column is cut off at 900 px. | `tools/home-layout-check.mjs` reads the heads, the row height and the right edge at 1440 px and 900 px. | merged |
| V4 | A click on the Name, State or Trust head sorts the list with `name`, `status` or `trust`, and the Sort select shows that value. | A UI test clicks each head and reads the query and the select. | merged |
| V5 | A selection made in one view stays after a switch, and shift-click and Escape work in the table. | The "Table parity" check. | merged |
| V6 | The table row menu and the tile menu list the same items. | The "Table parity" check. | merged |
| G1 | "Remove from group" leads the Move to group menu when a selected profile has a group, and its batch leaves each profile with no group. | The "Remove from group" check. | merged |
| G2 | In a group view the current group item shows a check and "current" and cannot be clicked. | The "Current group" check. | merged |
| G3 | The tile menu and the row menu move one profile to a group, to a new group, or out of its group. | A UI test per item. | merged |
| G4 | Undo on a move toast puts each moved profile back in its earlier group, also when the profiles came from different groups. | The "Undo" check. | merged |
| T1 | A tile name holds one line with an ellipsis and shows the full name on hover. | The "Tile height" check reads one line box and the `title`. | merged |
| T2 | Every tile is 184 px high and its foot top is at 128 px, at every width from 280 px. | The "Tile height" check. | merged |
| T3 | The device line holds one line with an ellipsis. | The "Tile height" check. | merged |
| T4 | The locale flag keeps one position in the tile head whatever the name length. | The "Locale slot" check. | merged |
| T5 | The chips fill two lines in the order of T5, and a `+N` chip lists the rest in its tooltip. | The "`+N`" check. | merged |
| T6 | The select box replaces the avatar on hover, on focus and during a selection, and no empty slot shows before the avatar. | A UI test reads the avatar and the box in the three states. | merged |
| T7 | The foot holds one line at 280 px, and a button that does not fit shows in the tile menu. | A UI test with two team buttons and Show at 280 px. | merged |
| M1 | No batch panel shows during a batch, and the grid keeps its column count. | The "No panel" check, and a search that finds no `BatchPanel`. | merged |
| M2 | No control of the head, the toolbar or the selection bar ends past the right edge at 900, 1180 and 1440 px. | The "No cut-off" check. | merged |
| M3 | The selection bar holds one line, and the actions that do not fit show in More in the order of M3. | A UI test at 900 px. | merged |
| N1 | One provider shows every toast of the app, and a toast stays when the user changes screen. | The "Toast service" check, and a search that finds no screen rendering its own `<Toasts>`. | merged |
| N2 | A toast with the key of a shown toast replaces it. | The "Toast service" check. | merged |
| N3 | The stack sits 12 px over the status bar, with at most 3 toasts and the newest at the bottom. | The "Toast place" and "Toast service" checks. | merged |
| N4 | An `ok` or `info` toast closes after 4 s, the timer pauses on hover and focus, a `warn` or `danger` toast stays until closed, and a live batch toast never closes by itself. | A fake-timer test. | merged |
| N5 | Every batch reports in one toast keyed by the batch id, from the running title to the result text, also after a reload of the window. | The "Move feedback" and "Batch toast" checks, and a test that adopts an active batch on load. | merged |
| N6 | Each write of table 2.7 gives one toast with its text, and each failed write gives a danger toast. | The "Write coverage" check. | merged |
| N7 | A live batch toast shows a spinner, the progress count, a bar, the item lines and Cancel. An ended one lists the failed items with their errors, and offers Retry failed and Stop launched where they apply. | The "Batch toast" check. | merged |
| R1 | The home matches the four boards of this spec at 1180 x 760. | L2 screenshots beside the boards. | proven |
