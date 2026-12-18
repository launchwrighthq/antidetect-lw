# Group rename

Date: 2026-12-15
Status: implemented - 4 rows done, audited at main 00e6d45 on 2026-12-15; landed as `feat(core): back up running profiles live, add agent backup tools and group rename`; app-v0.1.0-aee9274 released.

A group keeps its first name. The sidebar menu of a group holds only Delete group, and the core has
no route that changes a group name. A typo or a new purpose means a new group and a move of every
profile.

This spec delivers:

1. **Rename in place.** An edit button on the group row and Rename group in its menu turn the row
   into a name field with Save and Cancel.
2. **A rename route.** `PATCH /api/groups/:id` changes the name, and refuses an empty name and a name
   that another group holds.

## 1. Scope and current behavior

### 1.1 What the user asked

> "Also small other thing - [screenshot of the group menu with Delete group] - inline rename of
> group here. Edit button and edit + save" (2026-12-15)

> "write a spec" and "/lw-goal-spec" (2026-12-15)

### 1.2 Acting accounts

None.

### 1.3 Current implementation (local `main` `fb8799c`)

| Area | Implemented | Gap |
|---|---|---|
| Sidebar | `app/ui/src/app/ProfileFilters.tsx` draws each group row with its count and the default star. A right click opens a `ContextMenu` with Delete group. `NewGroup` is the inline field of a new group: Enter or Add creates, Escape or X closes. | No rename. |
| UI client | `app/ui/src/api/client.ts` has `createGroup`, `deleteGroup` and `setGroupDefault`. | No rename call. |
| Core | `app/core/src/httpApi.ts` serves `GET`, `POST` and `DELETE /api/groups` and `PUT /api/groups/:id/default`. | No rename route. |
| Store | `app/profiles/src/groups.ts`. The `groups` table has no unique index on `name`. | No rename function. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-22-profile-organisation.md` A2 (Delete group in the menu) | The menu gains Rename group above it. |

### 1.5 Exclusions

- No unique index on `groups.name`. A create still accepts a duplicate name, as today.
- No group colour edit.
- No rename of a tag.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | `PATCH /api/groups/:id` with `{ "name" }` renames a group and answers the `GroupRecord` (2.2). | One route for the sidebar and any script. | A rename by delete and create, which drops the extension rows and the default mark. |
| D2 | A pencil edit button on the row, shown on hover and keyboard focus, and Rename group as the first menu item open the rename (2.3). | The user asked for an edit button. The menu is where a right click looks. | A double click on the name: a click already filters the list. |
| D3 | The rename replaces the row with a name field, all of the name selected, then Save and a cancel X. Enter saves, Escape cancels (2.3). | The same pattern as the New group field. | A dialog for one field. |
| D4 | A name that another group holds, compared trimmed and without case, answers 409 `group_name_taken`. The field stays open and shows the error (2.2, 2.3). | Batch actions and team sync find a group by name, so two groups of one name confuse them. | Allow it, which makes the next batch pick one of them by chance. |

### 2.2 The route (D1, D4)

| Request | Answer |
|---|---|
| `PATCH /api/groups/:id` `{ "name": " Travel 2 " }` | 200 `GroupRecord` with `name: "Travel 2"`. The name is trimmed. |
| The same name as now, or the same name in another case | 200, and the case of the request is stored. |
| An empty or blank name | 422 `group_name_required`. |
| A name of more than 64 characters after the trim | 422 `group_name_too_long`. |
| A name that another group holds | 409 `group_name_taken`, with the field `name`. |
| An unknown id | 404. |

The rename keeps the id, the default mark, the profiles and the extension rows of the group.

### 2.3 The sidebar (D2, D3, D4)

![Sidebar rename: today, hover, menu, editing and a taken name](assets/2026-12-15-group-rename/sidebar-rename.svg)

The board comes from [the board script](assets/2026-12-15-group-rename-boards.py).

Built, 2026-12-15: screenshots of the sidebar in the app build of this branch.

| Hover | Editing | Taken name |
|---|---|---|
| ![The Travel group row under the pointer, with the pencil edit button and the star after its count of 10](assets/2026-12-15-group-rename/built-sidebar-hover.png) | ![The Travel row replaced by a field with the name Travel selected, a Save button that is off, and an X](assets/2026-12-15-group-rename/built-sidebar-editing.png) | ![The field holds Shopping with Save on, and the red error "A group named Shopping exists. Pick another name." under it](assets/2026-12-15-group-rename/built-sidebar-taken.png) |

| Element | Behavior |
|---|---|
| Edit button | A 24 px quiet icon button with the pencil, between the count and the star. It shows while the pointer is over the row or the row holds keyboard focus. Its label is "Rename group <name>". |
| Menu | Rename group, then Delete group. |
| Field | It takes the place of the row, with the current name selected. Save is off while the trimmed name is empty or equal to the current name. |
| Enter or Save | Sends the rename. On success the field closes and the row shows the new name in its sorted place. |
| Escape or X | Closes the field. The name does not change. |
| 409 `group_name_taken` | The field keeps the typed name, gets the danger border, and shows "A group named <name> exists. Pick another name." |
| 422 | The field shows the message of the answer. |

Components: the edit button reuses `Button` (`size="sm"`, `variant="quiet"`, `icon`). The field reuses
the classes of `NewGroup` (`side-add`, `side-add-input`). The menu reuses `ContextMenu`. The icon set
gains `pencil` in `app/ui/src/ui/icons.tsx`, because no icon of the set means edit.

## 3. Delivery and validation

### 3.1 Migration and configuration

No migration, no env key.

### 3.2 Documentation

None beyond this spec. The sidebar has no help page.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Route | Core tests of each row of 2.2. |
| Store | A profiles test renames a group and reads the same id, default mark and profiles. |
| Edit button | A UI test hovers a row, clicks the pencil, types a name, presses Enter and reads the new name. |
| Menu | A UI test opens Rename group from the right click menu. |
| Cancel | Escape and X keep the old name and send no request. |
| Taken | A UI test gets 409 and reads the error under the field, which stays open. |

The gate is `bash tools/verify.sh`. This document renders with
`ah spec render docs/specs/2026-12-15-group-rename.md`.

### 3.4 Live qualification

- **L1.** Rename a group in the desktop app on a Linux host and read the new name in the sidebar and in the Move to
  group menu. Evidence: a screenshot beside the board.

### 3.5 Risks

- **Team sync matches groups by name.** A renamed group gets the profiles of a team group of its new
  name at the next download. That is the expected match.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should a create also refuse a taken name? | No. Create keeps today's behavior (1.5). |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | `PATCH /api/groups/:id` renames a group, keeps its id, default mark, profiles and extension rows, and answers each row of 2.2. | Core and profiles tests. | merged |
| D2 | The row shows a pencil edit button on hover and focus, and the menu has Rename group above Delete group, as the board shows. | UI tests. | merged |
| D3 | The rename field opens with the name selected. Enter or Save saves, Escape or X cancels, and Save is off while the name is empty or unchanged. | UI tests. | merged |
| D4 | A taken name answers 409 `group_name_taken`, and the field stays open with the error. | Core and UI tests. | merged |
