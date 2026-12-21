# Tag list Show more, extensions for all profiles, and the new profile device

Date: 2026-12-21
Status: approved

Three problems slow a person who runs many profiles:

- **The tag list is too long.** The sidebar draws every tag, so 30 or more tags push the rest of
  the sidebar far down.
- **An extension reaches profiles only through a group.** A profile with no group gets an
  extension only by its own switch in the editor. A person with no groups cannot give an
  extension to every profile at once.
- **A new profile gets desktop or mobile by chance.** A profile created with no device picked gets
  a random complete device of any kind. A person who works only on desktop gets mobile profiles
  too.

This spec delivers:

1. **Show more for tags.** The sidebar shows the first 20 tags and a button that shows the rest.
2. **All profiles for an extension.** An extension can go to every profile, with or without a
   group, beside the group choice.
3. **The new profile device setting.** Settings picks the random device kind: Random, Random
   desktop or Random mobile.

## 1. Scope and current behavior

### 1.1 What the user asked

> Tags "Show more" - Tags list on the left in sidebar is too long - Show 20 first and show more
> button to expand
>
> Extensions - Extensions are installed only for groups ? - Can we also allow to select "No group"
> or call it Default, it install extension on every profile
>
> Mobile identities - Default identities are random mobile or desktop - ALlow to customize
> default: "Random", "Random Desktop", "Random Mobile"
>
> Analyze write a spec, then /lw-goal-spec (2026-12-21)

### 1.2 Acting accounts

- A person on the desktop app or the browser UI.
- A script that creates profiles through `POST /api/profiles`, the Python or Node client, or the
  CSV batch. It gets the device of the setting (D10).

### 1.3 Current implementation (local `main` `506c58e`)

| Area | Implemented | Gap |
|---|---|---|
| Sidebar tags | `ProfileFilters.tsx` draws one `SideItem` per tag of `lookups.tags`, in name order (`tags.ts`, `ORDER BY t.name COLLATE NOCASE`). | No limit and no Show more. |
| Sidebar memory | `sidebarLayout.ts` keeps the width and the collapsed state in `localStorage` under `antidetect.sidebar`. | No tag list state. |
| Extension reach | `extensionLibrary.ts` `profileSet` joins the group rows of the profile's group (`group_extensions`) with the profile's own rows (`profile_extensions`, On or Off) through `launchSet`. | A profile with no group inherits nothing. |
| Assign dialog | `AssignDialog.tsx` shows one `GroupCheckList` row per group and saves with `PUT /api/extensions/:id/groups`. With no group it says "No group exists yet". | No choice for every profile. |
| Install dialog | `InstallDialog.tsx` shows the same group rows, with the default group checked, and commits with `groupIds`. | The same gap. |
| Profile editor | `ExtensionsGroup.tsx` shows "From group: on" or "No group: off" for a profile that follows the library. | No text for a reach to every profile. |
| Backup archive | `extensionArchive.ts` marks each inherited extension `origin: "group"`. `extensionRestore.ts` turns one into a profile row when the target group does not give it. | The archive and the restore know groups only. |
| Random device, one profile | `coreApi.ts` `createProfile` calls `randomDeviceId` (`deviceCatalog.ts`) over every complete device when `deviceProfileId` is absent. | No desktop or mobile choice. |
| Random device, batch | `deviceDeal.ts` deals the rule `random` of a CSV row or Create several from every complete device. | The same gap. |
| Form factor | `formFactorOf` (`deviceReadModel.ts`) reads `navigator.userAgentData.mobile` of the device config. | Nothing to change. |
| App settings | `settingsStore.ts` keeps key and value rows in the `settings` table. `WindowModeRow.tsx` saves its value at once. | No device setting. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Profile organisation](2026-11-22-profile-organisation.md) 2.6, the sidebar filters | The Tags section shows 20 tags, then Show more (D1 to D3). |
| [Sidebar layout](2026-12-16-sidebar-layout.md) 2.3 | The tag list state lives in `localStorage` beside the layout (D3). |
| [Profile extensions](2026-11-22-profile-extensions.md) D4, a group turns an extension on | An extension can also turn on for every profile (D4 to D8). The group rows stay. |
| [Extensions marketplace](2026-12-09-extensions-marketplace.md) 2.6, the install dialog | The install dialog gains the All profiles row (D6). |
| [Hardware leaks](2026-11-20-hardware-leaks.md) D9, D12, a random complete device | The random pool narrows to the form factor of the setting (D9, D10). |
| [Bulk actions](2026-11-22-bulk-actions.md) D10, the device rule `random` | The rule `random` follows the setting too (D10). |

### 1.5 Exclusions

- No change of the tag order, and no tag search. The Tags filter of the filter menu stays.
- No limit on the Groups section. Its rows stay as they are.
- No All profiles choice for an agent. The agent tool `install_extension` keeps its reach of one
  profile.
- No All profiles box in the Add from file or folder dialog. That dialog adds to the library, and
  Assign gives the reach, as today.
- No change of a device filter or a device id. Only an absent device and the rule `random` follow
  the setting.
- No device change of an existing profile.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The Tags section shows the first 20 tags in name order. With more than 20, a button `Show N more` follows. After it, every tag shows, and `Show fewer` follows (2.2). | The user's words. The rest of the sidebar comes back into view. | A scroll box inside the sidebar: two scroll bars in one column. |
| D2 | A tag of the active filter past the first 20 stays in view under a line after the 20th tag (2.2). | The person sees each filter in force. | Hide it: a filter in force with no visible row. |
| D3 | The Show more state stays per viewer in `localStorage` under `antidetect.sidebarTags` (2.2). | It is a viewer convenience, as the sidebar width is. | A core setting: one viewer's choice would change every viewer. |
| D4 | An extension has an All profiles choice. On, every live profile follows it as it follows a group row: at its next launch, and at once when it runs (2.3). | The user's words "install extension on every profile". | Turn it on in each profile's own row: a new profile would miss it, and a later Off would be lost. |
| D5 | The choice is named All profiles (2.3). | The sidebar already uses Default for the default group of new profiles. "No group" reads as the profiles without a group. | Default and No group, the user's two offers: each has another meaning in the app. Q1 asks the user. |
| D6 | The Assign dialog and the install dialog show an All profiles row above the groups. While it is checked, the group boxes keep their checks and are disabled (2.4). | One reach covers every group. The group choice comes back when the person unchecks All profiles. | Clear the group rows: a person who tries All profiles loses the group choice. |
| D7 | A profile's own Off still wins over All profiles. The editor shows "From All profiles: on" (2.3). | The profile row is the person's choice for one profile, as with a group. | All profiles over every Off: a person cannot keep one profile clean. |
| D8 | The reach lives in a new table `all_profile_extensions`. The API carries it as `allProfiles` (2.6). | A table with `IF NOT EXISTS` needs no migration step, and its row goes with the extension by cascade. | A column on `extensions`: needs an `ALTER` step. A reserved group id: breaks the foreign key to `groups`. |
| D9 | A setting `newProfileDevice` takes `random`, `random-desktop` or `random-mobile`. The default is `random`. Settings, Profiles, shows it as three radio options that save at once (2.7). | The user's words. `random` keeps today's behavior. | A choice in each create dialog: the user asked for a default. |
| D10 | Every create with no device picked takes a random complete device of the setting's form factor. That covers the editor, `POST /api/profiles`, the clients, an ephemeral profile, and the rule `random` of a CSV row or Create several (2.7). | One default for every way a profile starts. | Only the editor: a script would still get any device. |
| D11 | With no complete device of the form factor, the create answers 422 `no_device_for_setting`, and the message names the setting (2.7). | The person learns why and what to change. | Fall back to any device: a desktop person would get a mobile profile without a word. |

### 2.2 The tag list (D1 to D3)

| Tags | Collapsed | After Show more |
|---|---|---|
| 20 or fewer | Every tag. No button. | Not reachable. |
| More than 20 | The first 20 tags, then the active filter tags past the 20 under a line, then `Show N more`. N counts the tags it shows that are not in view. | Every tag in name order, then `Show fewer`. |

- The button is a quiet text button with a chevron. It has `aria-expanded`, and its label names
  the count.
- A click on `Show fewer` collapses the list. The page keeps its scroll place on the button.
- The state saves under `antidetect.sidebarTags` as `{"expanded": true}` or `false`. A missing or
  damaged value reads as collapsed.
- A tag click works as today on every row, the rows under the line included.
- With the sidebar collapsed to its rail, the tag list does not show, as today.

### 2.3 All profiles (D4, D5, D7)

The set of extensions a profile inherits is the union of two parts:

1. The extensions with All profiles on.
2. The extensions of the profile's group, when it has one.

The launch set is that union with the profile's own rows over it, as `launchSet` does today. A
profile row On adds an extension, and a profile row Off removes it.

| Case | Before | After |
|---|---|---|
| Profile with no group, extension on All profiles | Off | On at the next launch |
| Profile in group Retail, extension on All profiles only | Off | On |
| Profile with its own Off, extension on All profiles | Off | Off |
| A new profile, extension on All profiles | Off until a group or a switch | On at its first launch |
| All profiles turned off, extension still on group Retail | On for Retail | On for Retail, off for the rest |

A change of All profiles loads or unloads the extension in each running profile at once, as a
change of the groups does today (`syncRunningProfiles`). The library row's usage text adds "All
profiles" before the group names. The shared-set warning of hidden extensions counts the new
reach, because it reads the same launch sets.

The profile editor reads the inherited part this way:

| Inherited from | Inherit label | Row note |
|---|---|---|
| All profiles | `From All profiles: on` | `<version>. From All profiles` |
| The group only | `From group: on`, as today | `<version>. From group <name>`, as today |
| Nothing, no group | `No group: off`, as today | The version, as today |

### 2.4 The dialogs (D6)

The Assign dialog:

- The lead reads "Every profile that a checked row covers gets it at its next launch."
- The first row is a checkbox `All profiles`, with the note `<n> profiles, with or without a
  group`. It shows with no group too.
- While All profiles is checked, each group box is disabled and keeps its check. A line under
  the groups reads "All profiles covers every group. The group choice comes back when it is
  off."
- Save sends the groups and All profiles in one call.

The install dialog of the store:

- The same All profiles row sits above the groups, unchecked at first. The default group stays
  checked at first, as today.
- With All profiles checked, the footnote reads "Every profile gets it. Running profiles load it
  at once."
- With no group, the dialog shows the All profiles row, and the footnote "No group exists yet"
  changes to "Check All profiles, or the extension goes to the library only."

### 2.5 Screens

![The tag list collapsed, expanded and with a filter tag past the 20, the Assign dialog with All profiles, the Settings row and the editor hint (screens.svg, drawn by 2026-12-21-tags-extensions-device-default-boards.py)](assets/2026-12-21-tags-extensions-device-default/screens.svg)

The board draws the target only. A capture of the shipped sidebar holds the person's own tag
names, so the board uses invented tags.

| Element | Component |
|---|---|
| Tag rows | `SideItem` of `ProfileFilters.tsx`, as today. |
| Show more and Show fewer | A `Button` of variant `quiet` with the `chevron` icon. |
| The line before an active tag past the 20 | A divider of `sidebar.css`. |
| All profiles row | `GroupCheckList` gains an optional first row. No new component. |
| New profile device | New: `NewProfileDeviceRow`, a radio group as `WindowModeRow` is. |
| Editor hint | The device hint and the random button of `DeviceGroup.tsx`, with the kind in the text. |

### 2.6 API and storage (D8)

| Surface | Change |
|---|---|
| `contracts/db/app-schema.sql` | New table `all_profile_extensions (extension_id TEXT PRIMARY KEY REFERENCES extensions(id) ON DELETE CASCADE)`. |
| `PUT /api/extensions/:id/groups` | Body `{"groupIds": [...], "allProfiles": true}`. An absent `allProfiles` keeps the stored value. A value that is not a boolean answers 422 `invalid_input`. |
| `POST /api/extensions/stage/:stageId/commit` | Options gain `allProfiles?: boolean`. A replacement keeps the reach of its entry and refuses `allProfiles`, as it refuses `groupIds`. |
| `ExtensionSummary.usage` | Gains `allProfiles: boolean`. |
| `ProfileExtensions` | Each entry gains `fromAllProfiles: boolean`. A `launchSet` item gains `origin: "all"` beside `group` and `profile`. |
| Remove from library | The row goes by cascade, and the purge of each profile that used it follows today's rule. |
| Backup archive | No format change. An inherited extension stays `origin: "group"`. The restore treats the target's All profiles set as inherited too. So an extension on All profiles on the target adds no profile row. |

### 2.7 The new profile device (D9 to D11)

| Value | Label | Hint | Pool |
|---|---|---|---|
| `random` | Random | Any complete device, desktop or mobile, as before. | Every complete device |
| `random-desktop` | Random desktop | A device with a desktop browser. | Complete devices whose `formFactorOf` is `desktop` |
| `random-mobile` | Random mobile | A device with a mobile browser. | Complete devices whose `formFactorOf` is `mobile` |

- The row sits in Settings, Profiles, under Window mode: label "New profile device", help "The
  device a new profile gets when no device is picked." A change saves at once and shows the toast
  "New profile device saved".
- `GET /api/settings` gives `newProfileDevice`. `PATCH /api/settings` takes it and answers 422
  `invalid_input` for another value.
- The core stores it in the `settings` table, so every core process reads one value.
- `createProfile` with no `deviceProfileId` picks from the pool of the setting. The batch dealer
  reads the setting once per batch, and the rule `random` deals from that pool. Fit first and
  shortfall devices last stays as today.
- An empty pool answers 422 `no_device_for_setting`: "no complete mobile device in the device
  list; set New profile device in Settings to another value, or pick a device". A batch row
  fails with the same message.
- The editor hint and button follow the setting: "No device picked. Save assigns a random mobile
  device." and "Use a random mobile device". With `random` they read as today.
- The Create several dialog labels its rule `Random (mobile)` or `Random (desktop)` when the
  setting narrows the pool, and `Random` otherwise.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The new table comes from `app-schema.sql` with `IF NOT EXISTS`, so an existing database gets
   it at the next core start. No row means no extension on All profiles: every profile keeps its
   set.
2. A missing `newProfileDevice` row reads as `random`, so the device pick does not change until
   the person sets it.
3. A missing `antidetect.sidebarTags` value reads as collapsed.

### 3.2 Documentation

- `docs/architecture.md` lists the table `all_profile_extensions` beside `group_extensions`, and
  says that the inherited set joins All profiles and the group.
- `docs/clients.md` says that a profile created with no device gets the form factor of the
  setting `newProfileDevice`.

### 3.3 Synthetic checks

The gate is `ah config get harness.gateCommand`, and `ah spec render` checks this document.

| Case | Required observation |
|---|---|
| 34 tags | The sidebar shows 20 and `Show 14 more`. A click shows 34 and `Show fewer`. |
| 20 tags | Every tag, and no button. |
| A filter tag past the 20, collapsed | It shows under a line after the 20th, and the count of the button leaves it out. |
| Show more state | It survives a remount from `localStorage`. A damaged value reads as collapsed. |
| All profiles on, profile with no group | The launch set holds the extension. |
| All profiles on, profile with its own Off | The launch set does not hold it. |
| All profiles off, the group still on | Only the group's profiles hold it. |
| `PUT /api/extensions/:id/groups` | `allProfiles` saves, an absent value keeps it, and a non-boolean answers 422. |
| Commit with `allProfiles` | The new entry is on All profiles. A replacement with `allProfiles` answers 422. |
| A running profile | A change of All profiles loads or unloads it at once. |
| Remove from library | The All profiles row goes. |
| Restore of an archive | An inherited extension that the target gives through All profiles adds no profile row. |
| Assign dialog | The All profiles row shows with and without groups. Checked, the group boxes disable and keep their checks. Save sends both. |
| Install dialog | All profiles commits with `allProfiles: true`. The footnotes follow 2.4. |
| Editor | "From All profiles: on" for an inherited extension with no group. |
| Setting values | `PATCH /api/settings` saves each of the three values and refuses a fourth with 422. |
| Create with `random-mobile` | A profile with no device gets a mobile device. With `random-desktop`, a desktop device. |
| Batch with `random-desktop` | Every row of rule `random` gets a desktop device. A filter row keeps its filter. |
| Empty pool | The create answers 422 `no_device_for_setting`. |
| Editor hint | The hint and the button name the kind of the setting. |

### 3.4 Live qualification

- **L1. Tags.** With more than 20 tags on the laptop, the sidebar shows 20 and Show more, and the
  choice holds after a reload.
- **L2. All profiles.** Assign an extension to All profiles. A profile with no group launches
  with it. A profile set to Off launches without it.
- **L3. Mobile default.** Set Random mobile, create a profile by name only, and launch it. The
  profile reads mobile in the table and in the browser.

### 3.5 Risks

- **All profiles reaches profiles that hide extensions.** The shared-set warning names them, as
  it does for a group today.
- **A mobile default on a host with no mobile fit.** The dealer gives a shortfall device with a
  warning, as today for any rule.
- **A person checks All profiles by mistake.** Each profile's own Off still wins, and an uncheck
  brings back the group choice.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Is "All profiles" the right name, or "Default" or "No group" as the user offered? | All profiles (D5). |
| Q2 | Does the Show more state follow the person to another viewer? | No. It lives per viewer (D3). |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | With more than 20 tags, the sidebar shows the first 20 and `Show N more`. After the click it shows every tag and `Show fewer`. With 20 or fewer, no button shows. | The tag cases of 3.3, and L1. | merged |
| D2 | A tag of the active filter past the first 20 shows under a line in the collapsed list, and the button count leaves it out. | The filter tag case. | merged |
| D3 | The Show more state holds across a reload per viewer, and a damaged value reads as collapsed. | The state case, and L1. | merged |
| D4 | An extension on All profiles is in the launch set of every profile, with or without a group, and a new profile too. A running profile loads or unloads it at once on a change. | The All profiles cases, and L2. | merged |
| D5 | The choice reads "All profiles" in the Assign dialog, the install dialog, the library usage text and the editor. | The dialog and editor cases. | merged |
| D6 | The Assign and install dialogs show the All profiles row, with and without groups. Checked, the group boxes disable and keep their checks, and Save sends both. | The dialog cases. | merged |
| D7 | A profile's own Off removes an All profiles extension from its launch set, and the editor shows "From All profiles: on" for an inherited one. | The Off case, the editor case, and L2. | merged |
| D8 | The groups route and the commit take `allProfiles`, the library summary and the profile extensions carry it, Remove clears it, and a restore treats it as inherited. A bad value answers 422. | The API, remove and restore cases. | merged |
| D9 | Settings, Profiles, saves `newProfileDevice` as Random, Random desktop or Random mobile at once, and the API refuses another value. | The setting case. | merged |
| D10 | A profile created with no device, alone or by the batch rule `random`, gets a complete device of the setting's form factor. A filter or an id keeps its choice. The editor hint names the kind. | The create, batch and hint cases, and L3. | merged |
| D11 | With no complete device of the form factor, the create answers 422 `no_device_for_setting` with a message that names the setting. | The empty pool case. | merged |
| R1 | `docs/architecture.md` and `docs/clients.md` describe the new table, the inherited set and the device setting. | A read of both files. | merged |
