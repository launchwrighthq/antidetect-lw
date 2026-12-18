# Sidebar layout

Date: 2026-12-16
Status: in-progress - D1 to D4 and A1 built on branch sidebar-layout, not audited

A group row of the sidebar keeps 56 px free for two hidden buttons, so a short group name is cut.
The sidebar has one fixed width of 232 px, and it cannot get out of the way.

This spec delivers:

1. **Full group names.** The row actions show over the count on hover, and take no room at rest.
2. **A width that the user drags.** The right edge of the sidebar is a handle from 200 to 420 px.
3. **A collapsed sidebar.** One column of icons, 56 px wide, with the filters in a flyout.

## 1. Scope and current behavior

### 1.1 What the user asked

> "groups name too tight - [screenshot of a cut group name] - also lets make sidebar
> customizable width and also possible to collapse it as well to 1 line with icons. Go ahead design
> and build layout change" (2026-12-16)

### 1.2 Acting accounts

None.

### 1.3 Current implementation (local `main` `a37f1c5`)

| Area | Implemented | Gap |
|---|---|---|
| Group row | `ProfileFilters.tsx` puts the edit button and the star button after the count. Opacity hides them, so they keep their width. | The name loses 56 px. |
| Default group | The row shows a "Default" badge and also the filled star. | The name loses about 50 px more. |
| Width | `--rail-width: 232px` in `tokens.css`. | No resize and no collapse. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-23-default-group.md` D6 (Default badge and star control) | The badge is a filled star before the count. Its text "Default" stays for a screen reader. |
| `2026-12-15-group-rename.md` D2 (edit button between the count and the star) | The edit button and the star button replace the count while they show. |
| `2026-12-16-profile-tab-bar.md` D5 (a switch raises a window) | A1 uses the same raise code in both window modes. |

### 1.5 Exclusions

- No sync of the width between machines. Each viewer has its own.
- No new order and no hidden entries.
- No keyboard shortcut for the collapse. The handle and the button take keyboard focus.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | At rest a group row holds the name, the star of the default group and the count. On hover or keyboard focus, the edit and star buttons replace the count (2.2). | The name gets the room that the hidden buttons held. | A second line for a long name, which makes the rows uneven. |
| D2 | A drag of the right edge sets the width from 200 to 420 px (2.3). | The user picks how much of a long name shows. | Three preset widths in Settings. |
| D3 | A button in the head, or a drag below 130 px, collapses the sidebar to 56 px of icons (2.4). | The user asked for one column with icons. | Hiding the sidebar in full, which hides the navigation. |
| D4 | In the collapsed sidebar, a folder icon opens the same filters in a flyout (2.4). | Groups have no icon of their own, and every group action stays in reach. | Initials for each group, which are hard to tell apart. |

### 2.2 The group row (D1)

![The sidebar at 232 px with the default group selected, its star and count at the right](assets/2026-12-16-sidebar-layout/built-default.png)

The full name is the tooltip of the row. The counts of all rows line up at the right edge.

### 2.3 The width (D2)

![The sidebar at 330 px during a drag, with a green line on its right edge and every name in full](assets/2026-12-16-sidebar-layout/built-dragging.png)

| Input on the handle | Result |
|---|---|
| Drag | The width follows the pointer, from 200 to 420 px. |
| Drag below 130 px | The sidebar collapses. It keeps the width from before the drag. |
| Double click | The default of 232 px. |
| Left and Right arrow | 16 px less or more. Left at 200 px collapses, and Right expands. |
| Home and End | 200 px and 420 px. |
| Enter | Collapses or expands. |

The `antidetect.sidebar` key of localStorage holds the width and the collapsed state. A missing or
damaged value reads as 232 px and expanded.

### 2.4 The collapsed sidebar (D3, D4)

![The collapsed sidebar as one column of icons, with the filters in a flyout beside the folder icon](assets/2026-12-16-sidebar-layout/built-flyout.png)

| Element | Behavior |
|---|---|
| Icon | Opens its section. Its name is the tooltip and the screen reader label. |
| Folder icon | Opens the flyout. It has a white box while a filter other than All is on. |
| Flyout | Holds All, Running, Trash, Groups and Tags, with each action of a group row. |
| A filter click | Shows the list and closes the flyout. A tag click keeps it open, because tags add up. |
| Escape or a press outside | Closes the flyout. Escape closes an open menu, dialog or name field first. |

### 2.5 The running state (A1)

![The table with two running profiles, the running state of First with the hover ring](assets/2026-12-16-sidebar-layout/built-running-raise.png)

In the table and on a tile, the state `running` is a button. A click sends
`POST /api/profiles/:id/raise`, and the core brings the profile window to the front.

| Case | Result |
|---|---|
| A window on the desktop | It comes to the front, also from the minimized state. No toast shows. |
| The One window mode | The profile also becomes the active tab of the bar. |
| The desktop refuses, or the engine is older than `activateWindow` | `{ "raised": false }`, and a warning toast names the profile. |
| A profile on the hidden display | The state stays plain text. The route answers 409 `hidden_display`. |
| A profile that does not run | The state stays plain text. The route answers 409 `not_launched`. |

KDE Wayland raises the window with a KWin script and works with every engine. The other desktops need
an engine with `activateWindow`. No agent tool calls this route, so an agent cannot take the front.

## 3. Delivery and validation

### 3.1 Migration and configuration

None.

### 3.2 Documentation

None beyond this spec. The sidebar has no help page.

### 3.3 Synthetic checks

`app/ui/tests/SidebarLayout.test.tsx` covers the drag, the keys, the saved layout, the damaged value,
the icons and the flyout. `app/core/tests/profileBarCore.test.ts`, `ProfileTable.test.tsx` and
`ProfileTile.test.tsx` cover the raise. The gate is `bash tools/verify.sh`.

### 3.4 Live qualification

- **L1.** Drag, collapse and reload in the real UI on a throwaway daemon with the fake engine.
  Passed on 2026-12-16 in headless Chromium. It did not run in the desktop shell.
- **L2.** Raise in a private KDE Plasma Wayland session (`kwin_wayland --virtual`) with the installed
  engine and two profiles. A click on each running state made its window the active one, also from
  the minimized state. Passed on 2026-12-16.

### 3.5 Risks

- **A wide sidebar in a small window.** At 420 px in the smallest shell window of 900 px, the list
  keeps 480 px and shows one column of tiles.

### 3.6 Open questions

None.

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | A click on the state `running` focuses the window of the profile (user, 2026-12-16: "can you make running button clickable, it focuses the window currently running"). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | At 232 px, a 13-character group name shows in full at rest, and the edit and star buttons show on hover and keyboard focus. | A screenshot at rest and on hover. | merged |
| D2 | A drag, the arrow keys, Home, End and a double click set the width as 2.3 says, and the width stays after a reload. | UI tests. | merged |
| D3 | The button and a drag below 130 px collapse the sidebar to 56 px of named icons, and an expand returns to the earlier width. | UI tests. | merged |
| D4 | The folder icon opens the filters in a flyout that behaves as 2.4 says. | UI tests. | merged |
| A1 | A click on `running` in the table or on a tile raises the window, and each case of 2.5 answers as written. | Core and UI tests, and one raise on a KDE Wayland session. | merged |
