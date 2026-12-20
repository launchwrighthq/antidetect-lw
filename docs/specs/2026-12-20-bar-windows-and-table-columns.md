# One window and table view: tab order, extra windows, a close that stops, and columns

Date: 2026-12-20
Status: approved

Five problems hit a person who works in One window mode and the home table:

- **A closed profile still runs.** A close of the window hides the whole group and stops nothing.
  The home table then shows the profile as running, with a Stop button.
- **One close hides every profile.** An agent's `new_tab` opens a new browser window by default.
  A close of the last tab of that window counts as a close of the group, so every profile goes
  off the desktop. The extra window stays open with a new tab page.
- **An extra window cannot close alone.** Ctrl+N gives a second window of the profile, but its
  close button and its last tab hide the group in the same way.
- **The bar tabs keep their launch order.** A person cannot move a tab.
- **The table columns are fixed.** A long profile name ends in "...", a column cannot grow, and
  a person cannot hide a column they do not use.

This spec delivers:

1. **A close stops the profile.** A close of a profile's last window stops that profile, and the
   tab to its left takes the window's place.
2. **Extra windows close alone.** A second or later window of a profile closes by itself, as in
   plain Chrome. It never hides the group.
3. **Tab order by drag.** A person drags a bar tab to another place, on each dock side.
4. **Column widths.** A person drags a column edge in the table, and the app keeps the width.
5. **Column choice.** A Columns menu shows or hides each optional column, and Reset to default
   brings back the default widths and columns.

## 1. Scope and current behavior

### 1.1 What the user asked

> one window mode - Allow to drag and drop bar tabs so I can reorder them
> Columns - allow to resize columns and app remembers it - Customize columns which to show: you
> can choose which to show + reset to default as well (2026-12-20)

The second item came with a screenshot of the home table.

> 1 more fix - when I close the profile - it shows here as still running - also somehow agents or
> who opened new tab not in the window and I closed new tab and it closed all - allow still to
> open new windows for one-window mode and close separataly? Analyze write a spec for these items
> (2026-12-20)

The first item came with a screenshot of a table row that shows Stop after the close.

### 1.2 Acting accounts

- A person on the desktop app, in One window mode for items 1 to 3 and in either mode for the
  table.
- An agent that drives a profile through MCP. Its `new_tab` call opened the extra window.
- The live cases need the laptop desktop and an engine build with the change of D2. A live case
  is not permission to publish an engine release: the user allows that step.

### 1.3 Current implementation (local `main` `5073705`)

| Area | Implemented | Gap |
|---|---|---|
| Close of a member window | The engine keeps the window and reports `windowClose` (`one_window_close.cc`, `OneWindowHoldsClose`). The core calls `hideAll` (`profileBarService.ts`). Every profile keeps running (one-window spec D6). | The person expects the profile to stop. The home table shows it running. |
| Close of the last tab | `OneWindowKeepsLastTab` adds a new tab page and reports `windowClose` for every normal window of the profile, also a second window. | A close of the last tab of an extra window hides the whole group. |
| Extra windows | Ctrl+N and `new_tab` with `window: true` open a normal window. It shows the bar, and `setDesktopPresence` moves it with its profile, because the presence is per engine process. | It cannot close: the close button and its last tab hide the group. |
| Agent `new_tab` | The default `window: true` opens a new window, shown without focus (`tab_target.cc`, `ShowTabWindow`). | Nothing wrong in itself. The fault is its close. |
| Bar tab order | `BarTabs` in `app/core/src/profileBar/barTabs.ts` keeps launch order in core memory. The bar page polls `GET /api/profile-bar` every 500 ms (`useProfileBarData.ts`). | No move. |
| Table columns | `ProfileTable.tsx` draws nine fixed columns. `table.css` sets each width and hides Device, Trust, then Group in a narrow list by container queries. | No resize, no choice, nothing kept. |
| Layout memory | The sidebar width and the grid or table choice live in `localStorage` per viewer (`sidebarLayout.ts`, `homeView.ts`). | The table has no key. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [One window in the engine](2026-12-17-one-window-in-engine.md) D6 | A close of a profile's last window stops that profile instead of hiding the group (D1). Its Q1 default changes with the user's words of 1.1. |
| [One window in the engine](2026-12-17-one-window-in-engine.md) 2.6, close of the last tab | Only the profile's last normal window holds its close. An extra window closes (D2). |
| [One window in the engine](2026-12-17-one-window-in-engine.md) D12 | The tabs keep launch order until a person moves one (D4). |
| [Home layout](2026-12-14-home-layout.md) 2.3 | The fixed columns gain widths a person sets and a column choice (D5, D6). The narrow-list hiding stays for the default layout (D7). |

### 1.5 Exclusions

- No change in Separate windows mode, except the table, which both modes share.
- No keyboard move of a bar tab. Each bar key is an engine-reserved key, and a new one needs an
  engine change for little gain. The drag is the only move.
- No new column, and no change of the column order. Name, the select box and the actions stay.
- No change of the `new_tab` default. The extra window is a normal part of its profile once it
  closes alone (D2, D3).
- No tab order kept across a core restart. The core keeps the order as it keeps launch order
  today (one-window spec D16).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A close of a profile's last window stops that profile. The tab to its left comes onto the desktop at the bounds of the closed window first, then the profile stops (2.2). | The person closes what they see, and the home table then reads idle. The group of other profiles keeps running. | Hide the group (D6 today): the person sees a closed window and a running profile. Stop every profile of the group: a close by habit ends the agents' work. |
| D2 | Only a profile's last normal window holds its close in One window. A second or later window closes by its button, `Alt+F4`, `Ctrl+Shift+W` or its last tab, and reports nothing (2.3). | An extra window is a plain browser window to the person. | A core-side close of the extra window after the event: the engine has already added a new tab page and kept it. |
| D3 | An extra window stays part of its profile: it shows the bar, shares the group's app id, and goes off and on the desktop with its profile (2.3). | It is so today, and the person keeps every window of the active profile in front. | Make an extra window a group member of its own: two members of one profile would break the tab model. |
| D4 | A person drags a bar tab to another place. The core keeps the new order, and every bar shows it (2.4). | The person sorts the profiles they work in. | A keyboard move: needs a new engine-reserved key (1.5). |
| D5 | A person drags the right edge of a table header to set that column's width. The app keeps each width per viewer in `localStorage` (2.5). | The person sees long names and drops narrow data. | Widths in the core: a table layout is a per-viewer convenience, as the sidebar width is. |
| D6 | A Columns menu in the table header shows or hides each optional column. Reset to default brings back the default columns and widths (2.6). | The person drops columns they do not use. | A column choice in Settings: far from the table it changes. |
| D7 | The default layout keeps today's hiding of Device, Trust and Group in a narrow list. Once the person sets a width or a column, that choice holds, and a table wider than the list scrolls sideways (2.7). | A first-time view stays as it is. A person's choice is never overruled. | Always hide by width: it would hide a column the person picked. |

### 2.2 A close stops the profile (D1)

The engine still keeps the last window and reports `windowClose` (one-window spec 2.6). The core
handles it this way:

1. The core asks the engine of the event for its normal windows (`listTabs`).
2. With one normal window, the profile closes. When another tab exists, the core reads the
   bounds and state of the closed window, shows the tab to its left with them, as a switch does
   (one-window spec D3), and only then stops the profile. When no other tab exists, the core
   stops the profile, and the window goes.
3. The stop is the ordinary stop of the profile, with its cookie flush. The tab leaves the bar,
   and the home table reads idle within one poll.
4. With more than one normal window, the engine is older than D2. The core keeps today's hide of
   the group, so no profile stops by a close of an extra window.

A close of a tab with its cross in the bar already stops the profile. That stays.

| Case | Before | After |
|---|---|---|
| Close button of the active profile's only window | Every member off the desktop, all running | That profile stops. The left tab shows in its place. |
| Close button with one profile in the group | The window off the desktop, the profile running | The profile stops. Nothing of the group stays. |
| Close of the last tab of the only window | As the close button | As the close button |
| Exit from the browser menu | The profile exits, the left tab shows | No change |
| Tray item Show profiles | Shows the hidden group | Shows the group when it is hidden, as after a mode change. A close no longer hides it. |

### 2.3 Extra windows (D2, D3)

The engine decides by the count of normal browser windows of its profile:

| Window | Close button, `Alt+F4`, `Ctrl+Shift+W` | Close of its last tab |
|---|---|---|
| The profile's only normal window | Kept. `windowClose` goes to the core (2.2). | A new tab page stays. `windowClose` goes to the core. |
| One of two or more normal windows | It closes, as in plain Chrome. No event. | It closes. No event. |
| A popup, app or DevTools window | It closes, as today. | It closes, as today. |

An extra window keeps what it has today. It shows the bar view, takes the group's app id, and
goes off the desktop when its profile goes off it, because the engine applies the presence to
its whole process. A switch reads the bounds of the profile's last active window and gives them
to the new member's last active window, as today. An extra window keeps its own bounds.

An agent's `new_tab` with `window: true` keeps opening a window without focus. When its profile
is off the desktop, the window is off the desktop too. A close of that window by the person now
closes only it.

This needs an engine build with the change. An older engine keeps today's close, and 2.2 step 4
keeps it safe.

### 2.4 Tab order by drag (D4)

| Step | Behavior |
|---|---|
| Press on a tab | Nothing moves yet. A release within 4 px is a click, which selects the tab as today. |
| Move past 4 px | The tab lifts and follows the pointer along the strip: left and right on a bottom or top dock, up and down on a left or right dock. The other tabs make room. |
| Pointer past the strip end | The tab stays at the first or the last place. A scrolled strip scrolls toward the pointer. |
| Release | The bar sends `POST /api/profile-bar/tabs/:id/move` with `{ "index": <0-based place> }`. The answer is the bar state, and the bar shows it at once. |
| Escape during the drag | The tab goes back, and nothing is sent. |
| A failed move | The bar shows the error line of the bar, and the next poll shows the order of the core. |

While a drag lasts, the bar keeps its own order and takes no order from a poll. Every other bar
of the group shows the new order within one poll of 500 ms.

The route checks its input. An unknown id answers 404 `no_such_tab`. An index that is not a
whole number answers 422 `invalid_index`, and an index past the end moves the tab to the end.
The move changes no active tab and moves no window. `Ctrl+Alt+1` to `9` and next and previous
follow the new order. A relaunched stopped tab keeps its place, as today.

### 2.5 Column widths (D5)

| Column | Default width | Least width | Resizable |
|---|---|---|---|
| Select box | 36 px | 36 px | No |
| Name | the rest of the list, 160 px at least | 160 px | Yes |
| Locale | 60 px | 48 px | Yes |
| Group | 100 px | 64 px | Yes |
| State | 88 px | 72 px | Yes |
| Proxy | 108 px | 80 px | Yes |
| Device | 140 px | 80 px | Yes |
| Trust | 56 px | 48 px | Yes |
| Actions | 136 px | 136 px | No |

- Each resizable header has a handle on its right edge: an ARIA window splitter with the label
  `Resize <column>`. A pointer drag sets the width, never below the least width.
- On a focused handle, Left and Right change the width by 16 px. Home sets the least width.
  A double click, or Enter, gives the column its default width.
- Name fills the rest of the list until the person sets its width. After that, an empty column
  before Actions takes the rest, so every drag changes the width it drags.
- The widths save in `localStorage` under `antidetect.tableColumns` after each change. A missing
  or damaged value reads as the default, and a width below its least width reads as the least
  width.
- The sort buttons of Name, State and Trust work as today. A drag on a handle never sorts.

### 2.6 Column choice (D6)

The header cell over the actions holds a quiet icon button, `Columns`. It opens a menu:

| Item | Behavior |
|---|---|
| Locale, Group, State, Proxy, Device, Trust | A checkbox each. A change shows or hides the column at once and saves it. |
| Name | Not in the menu. The select box and the actions are not in it either. |
| Reset to default | Brings back every column and every default width, and removes the saved value. |

The menu closes on Escape, on a press outside it, and after Reset to default. The choice saves
in the same `antidetect.tableColumns` value as the widths.

### 2.7 A narrow list (D7)

| Layout | Narrow list |
|---|---|
| Default: no saved value | Today's container queries hide Device below an 884 px list, Trust below 744 px and Group below 688 px. |
| A saved width or column choice | No column hides by width. The table is as wide as its shown columns need, and the list scrolls sideways when it is wider. |

The grid view does not change.

### 2.8 Screens

![The bar drag on a bottom and a left dock, the column handles, and the Columns menu (screens.svg, drawn by 2026-12-20-bar-windows-and-table-columns-boards.py)](assets/2026-12-20-bar-windows-and-table-columns/screens.svg)

The board draws the target only. A capture of the shipped table holds the person's own profile
names, so the board uses invented names.

| Element | Component |
|---|---|
| Lifted tab and drop gap | `BarTab` and `TabStrip` of `app/ui/src/profileBar`, with a drag state. |
| Column handle | New: `ColumnHandle`, a window splitter as the sidebar handle is. |
| Columns button | `Button` with the `settings` icon. |
| Columns menu | New: `ColumnsMenu`, a menu of checkbox items. `ContextMenu` opens at a pointer and has no checkbox item. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database change. The tab order lives in core memory, and the table layout in
   `localStorage`.
2. A viewer with no saved table value sees today's table (D7).
3. The engine change of D2 ships in an engine build. Until the user publishes it, the old close
   of an extra window stays, and 2.2 step 4 keeps it from stopping a profile.

### 3.2 Documentation

- [One window in the engine](2026-12-17-one-window-in-engine.md) gains a status note that names
  this spec for the close and for extra windows.
- `docs/clients.md` says that a close of a profile's window by the person stops that profile in
  One window mode, and that a window from `new_tab` closes alone.

### 3.3 Synthetic checks

The gate is `ah config get harness.gateCommand`, and `ah spec render` checks this document.

| Case | Required observation |
|---|---|
| `windowClose` from a profile with one window and a tab to its left | The left tab shows with the closed window's bounds before the stop. The profile stops, and its tab goes. |
| `windowClose` from the only profile | The profile stops. The group has no tab. |
| `windowClose` while the engine lists two normal windows | The group hides, and no profile stops. |
| Engine: close of the last tab of the second of two windows | The window closes. No `windowClose`. |
| Engine: close button of the second of two windows | The window closes. No `windowClose`. |
| Engine: close of the only window | `windowClose`, and the window stays. |
| Move route | The tab moves. An unknown id gives 404, a bad index 422, and an index past the end moves to the end. |
| Order after a move | `Ctrl+Alt+n`, next and previous follow the new order. A relaunched stopped tab keeps its place. |
| Bar drag | A drag sends one move with the drop index. A release within 4 px selects. Escape sends nothing. A poll during a drag does not move the tabs. |
| Vertical dock drag | The same, along the vertical strip. |
| Column resize | A drag changes the width, never below the least width. The width survives a reload. Keys change it by 16 px, and Enter gives the default. |
| Columns menu | A checkbox hides and shows its column and survives a reload. Reset to default brings back every column and width. |
| Narrow list | With no saved value, Device, Trust and Group hide as today. With a saved value, none hides, and the list scrolls sideways. |
| Damaged saved value | The default table shows. |

### 3.4 Live qualification

- **L1. Close stops.** In One window with two profiles, close the window of the active one. It
  stops, the other shows in its place, and the home table reads idle for the closed profile.
- **L2. Extra window.** Open a second window with Ctrl+N, and one with an agent's `new_tab`. Close
  each by its button and by its last tab. Each closes alone, and every profile stays on the
  desktop as before.
- **L3. Tab drag.** Drag a tab on a bottom dock and on a left dock. Every bar of the group shows
  the new order, and `Ctrl+Alt+1` gives the new first tab.

L2 needs an engine build with D2, and the user's word to install it on the laptop.

### 3.5 Risks

- **A close by habit stops a profile.** That is the person's wish of 1.1. The other profiles of
  the group keep running.
- **An agent loses its session when the person closes its window.** The agent's next call fails
  with the stopped profile, as after a tab cross.
- **An older engine.** Its extra window still hides the group on close until the new engine is
  in place. 2.2 step 4 keeps it from stopping a profile.
- **A wide saved table.** A narrow window then scrolls sideways. Reset to default brings back the
  narrow-list hiding.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Does a close of the window stop only the active profile, or every profile of the group? | Only the active profile (D1). |
| Q2 | Does a close also stop a profile that an agent launched? | Yes. The person's close wins. |
| Q3 | Does the table layout follow the person to another viewer, such as the desktop shell and a browser tab? | No. It lives per viewer, as the sidebar width does. |
| Q4 | May the engine build with D2 be published for Linux, Windows and macOS? | No publish before the user's word. The Linux build runs on the laptop first, as for the one-window release. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | In One window, a close of a profile's only window stops that profile after the tab to its left takes the window's bounds. With two or more normal windows, the group hides as before. | The `windowClose` cases of 3.3, and L1. | merged |
| D2 | A second or later normal window of a profile closes by its button and by its last tab, and reports no `windowClose`. The only window keeps its close. | The engine cases of 3.3, and L2. | merged |
| D3 | An extra window shows the bar and goes off and on the desktop with its profile. | An engine check, and L2. | merged |
| D4 | A drag of a bar tab, on each dock side, moves it in every bar of the group, and the switch keys follow the new order. A click still selects. | The move route and bar drag cases, and L3. | merged |
| D5 | A table column width set by a drag or a key holds across a reload, never below its least width. | The column resize case. | merged |
| D6 | The Columns menu hides and shows each optional column, and Reset to default brings back the default columns and widths. Both hold across a reload. | The Columns menu case. | merged |
| D7 | The default layout hides columns in a narrow list as today. A saved layout hides none and scrolls sideways. | The narrow list and damaged value cases. | merged |
| R1 | Separate windows mode behaves as before. | The existing core and UI tests of that mode pass unchanged. | merged |
