# Default group for new profiles

Date: 2026-11-23
Status: approved

A new profile with no group chosen lands with no group. The user then sorts it by hand, or an
extension set assigned to a group never reaches it. This spec lets the user mark one group as the
default, and sends every new profile with no chosen group to that group. The main gain is per-group
extension defaults: a profile created in the default group loads the group's extensions at once.

1. **A default group.** The user marks one group as the default from the group rail, and clears it.
   At most one group is the default at a time.
2. **New profiles route to it.** A profile created with no chosen group joins the default group. A
   profile created with a chosen group keeps that group. Existing profiles do not move.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked for a default group: a group can be marked as the default, and every new profile
with no chosen group goes to it. This follows an earlier question: whether the app can pick default extensions per group or
per installation. The answer named the group model and the missing machine default. This spec adds
that default.

### 1.2 Acting accounts

All behavior is local to one core daemon and its app database. No live account and no network call
is needed.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Groups table | `groups` in `contracts/db/app-schema.sql` holds `id`, `name`, `color`, `created_at`. `app/profiles/src/groups.ts` has `createGroup`, `listGroups`, `removeGroup`. | No default flag and no way to mark one. |
| Profile create | `SqliteProfileStore.create` in `app/profiles/src/profileStore.ts` writes `group_id` from `input.groupId`, or NULL when it is absent. `profiles.group_id` is `REFERENCES groups(id) ON DELETE SET NULL`. | A profile with no chosen group gets no group. |
| Group routes | `GET /api/groups` and `POST /api/groups` in `app/core/src/httpApi.ts`. `coreApi.listGroups` and `createGroup` return `GroupRecord` (`id`, `name`, `color`) from `app/core/src/dto.ts`. | No route to mark a default, and the record carries no default flag. |
| Group rail | `RailNav` in `app/ui/src/screens/ProfileList.tsx` lists groups with counts and a New group box. | No default badge and no set-default control. |
| Migration | `addMissingColumns` in `app/profiles/src/db.ts` adds a schema column with a default to an existing database by `ALTER TABLE`. | None. A new column with a default migrates by itself. |
| Team default | Team mode keeps its own `isDefault` on a server group and links a profile by `profiles.team_group_id` (`app/core/src/team/`). | Separate concept. This spec does not change it. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Profile organisation](2026-11-22-profile-organisation.md) 1.5 | That spec keeps groups as they are. This spec adds the default flag and the routing, and leaves rename and delete out. |
| [Per-profile extensions](2026-11-22-profile-extensions.md) D4 | No change. A group turns an extension on for its profiles. The default group now gathers new profiles, so its extensions reach them. |

### 1.5 Exclusions

- Moving existing profiles into the default group. Only new profiles route to it.
- Rename and delete routes for groups. Still out of scope, as in the organisation spec.
- The team server's own default group and `team_group_id`. This spec changes neither.
- A per-installation default that is not a group. The default is a group, so it syncs with the
  group model.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Add `is_default INTEGER NOT NULL DEFAULT 0` to `groups`, and a partial unique index on `is_default` where it is 1 (2.2). | One column holds the flag. `addMissingColumns` migrates it by its default. The index makes one default the most the database allows. | A separate `settings` key for the default group id, which can point at a deleted group. |
| D2 | Marking a group default clears the current default and sets the new one in one transaction (2.3). | Keeps at most one default even under two callers. | A plain update per row, which can leave two defaults. |
| D3 | `create` sends a profile with no `input.groupId` to the default group's id, and keeps an explicit `input.groupId` (2.4). | The store is the one path every caller shares, so the UI, the API and bulk create all route the same. | Routing in each route handler, which repeats the rule and misses callers. |
| D4 | Deleting the default group leaves no default. New profiles then get no group until the user marks another (2.5). | The foreign key already sets `group_id` NULL on delete. No default is a valid state. | Blocking the delete of a default group. |
| D5 | `PUT /api/groups/:id/default` takes `{"isDefault": true}` or `false`, and `GroupRecord` and `ProfileGroup` carry `isDefault` (2.6). | One route marks and clears. The flag rides the existing group list, so the rail needs no extra call. | A new list route for the default group. |
| D6 | The group rail shows a Default badge on the default group and a set-default control on each group (2.7). | The user marks the default where the groups already show. | A separate settings screen for the default. |

### 2.2 Schema and the single-default guard (D1)

`groups` gains `is_default INTEGER NOT NULL DEFAULT 0`. A new index guards it:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_single_default ON groups(is_default) WHERE is_default = 1;
```

The partial index holds one row at most, because every indexed value is 1. An existing database
gains the column through `addMissingColumns`, which reads the column's default and runs
`ALTER TABLE groups ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0`. Every existing group then has
`is_default` 0, so the database starts with no default.

### 2.3 Marking the default (D2)

`setGroupDefault(db, id, isDefault)` in `app/profiles/src/groups.ts`:

- `isDefault` true: in one transaction, `UPDATE groups SET is_default = 0 WHERE is_default = 1`,
  then `UPDATE groups SET is_default = 1 WHERE id = ?`. A second update with no row match throws
  `GroupNotFoundError`.
- `isDefault` false: `UPDATE groups SET is_default = 0 WHERE id = ?`. An unknown id throws
  `GroupNotFoundError`.

`defaultGroupId(db)` returns the id of the row with `is_default` 1, or `null`. `listGroups` selects
`is_default` and maps it to `isDefault`.

### 2.4 Routing a new profile (D3)

`SqliteProfileStore.create` resolves the group id before it inserts the row:

```
const groupId = input.groupId ?? defaultGroupId(this.db) ?? undefined;
```

An explicit `input.groupId` wins. With none, the default group id applies. With no default, the
profile gets no group, as today. The resolved id reaches `insertProfileRow` unchanged, so every
caller of `create` routes the same.

### 2.5 Deleting the default group (D4)

`removeGroup` deletes the row. The foreign key `ON DELETE SET NULL` sets `group_id` NULL on its
profiles. The default is then gone, and `defaultGroupId` returns `null`. A new profile gets no group
until the user marks another default.

### 2.6 API (D5)

| Route | Body | Result |
|---|---|---|
| `PUT /api/groups/:id/default` | `{"isDefault": true}` or `{"isDefault": false}` | The updated `GroupRecord`. An unknown id returns 404. |
| `GET /api/groups` | none | Each `GroupRecord` with `isDefault`. |

`GroupRecord` in `app/core/src/dto.ts` and `ProfileGroup` in `app/profiles/src/index.ts` gain
`isDefault: boolean`. `coreApi.setGroupDefault(id, isDefault)` calls the store and returns the
record. The UI client gains `setGroupDefault(id, isDefault)`.

### 2.7 Rail control (D6)

The group rail row shows a star control. The default group's star is filled and its row shows a
Default badge. A click on an unset star marks that group default. A click on the filled star clears
the default. The New group box stays as it is.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains the `is_default` column on `groups` and the partial unique
   index, both idempotent.
2. An existing database gains the column at the next core start through `addMissingColumns`, with
   every group non-default.
3. No migration moves a profile and none drops a table.
4. No new env key and no new core config key.

### 3.2 Documentation

- `docs/architecture.md`: the default group and the create-time routing, where it names groups.
- No new help page. The Default badge and the star control are the user help.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Migration | An old database with a `groups` table and no `is_default` gains the column with value 0 on open, and keeps its rows. |
| Single default | After two `setGroupDefault(a, true)` then `setGroupDefault(b, true)` calls, only b is default. |
| Clear default | `setGroupDefault(a, false)` leaves no default, and `defaultGroupId` returns null. |
| Unknown id | `setGroupDefault` on an unknown id throws `GroupNotFoundError`. |
| Route to default | With a default group set, `create` with no `groupId` writes the default group's id. |
| Explicit wins | `create` with a `groupId` keeps that group even when a default is set. |
| No default | With no default group, `create` with no `groupId` writes NULL, as before. |
| Delete default | `removeGroup` on the default leaves no default, and a later create writes NULL. |
| API | `PUT /api/groups/:id/default` sets and clears the flag, returns the record, and 404s an unknown id. `GET /api/groups` carries `isDefault`. |
| UI | The rail shows the Default badge and the star, a click marks the default, and a second click clears it, against the fake client. |

The gate is `bash tools/verify.sh`. This document renders with
`ah spec render docs/specs/2026-11-23-default-group.md`.

### 3.4 Live qualification

None. The feature is local to the core and the database, with no browser surface and no network
call. The synthetic checks and the UI test cover it.

### 3.5 Risks

- **Two defaults from a hand-edited database.** A direct `UPDATE` outside the app could set two
  rows to 1. The partial unique index refuses the second one, so the database cannot hold two.
- **A default group that the user forgot.** New profiles keep joining it. The Default badge in the
  rail shows which group it is, so the user can clear it.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should an explicit "No group" choice in the create dialog bypass the default, separate from "not chosen"? | No. The create input carries a group id or nothing, and nothing routes to the default. |
| Q2 | Should a command offer to move existing ungrouped profiles into the default group? | No. Only new profiles route. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the feature is built and merged to `main`, so the target level of every row is `merged`. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | `groups` has an `is_default` column that defaults to 0, and the database holds one default group at most. | Migration test and single-default test. | merged |
| D2 | Marking a group default clears any previous default, and clearing it leaves none. | Store tests for set and clear. | merged |
| D3 | A profile created with no chosen group joins the default group, and one created with a chosen group keeps it. | Store tests for both paths. | merged |
| R1 | With no default group set, a profile created with no chosen group gets no group, as before this change. | Store test against the prior behavior. | merged |
| R2 | An existing profile does not move when a group becomes the default. | Store test: set a default, then read an earlier profile's group. | merged |
| D4 | Deleting the default group leaves no default, and later new profiles get no group until the user marks another. | Store test over delete then create. | merged |
| D5 | `PUT /api/groups/:id/default` sets and clears the flag and returns the record, 404s an unknown id, and `GET /api/groups` carries `isDefault`. | Core API tests. | merged |
| D6 | The group rail shows a Default badge on the default group and a star control that marks and clears it. | UI test against the fake client. | merged |
| R3 | `setGroupDefault` on an unknown id throws `GroupNotFoundError`. | Store test. | merged |
