# Proxy screen: provider accounts and script help

Date: 2026-12-02
Status: in-progress - building, 2026-12-02

The sidebar entry "Proxy scripts" holds two unrelated things: the script editor and the secrets of
the built-in providers. A profile can use one Webshare API key only, because each provider reads
one fixed secret name. A stored value never comes back, so the operator cannot check or copy a
key. The Help section under the editor is a block of code fragments with a raw `docs/proxy-scripts.md`
link, and it also holds the warm-up help, which has nothing to do with proxies.

This spec delivers:

1. **One Proxy screen with two tabs.** The sidebar entry is "Proxy". Its tabs are Config and
   Scripts.
2. **Provider accounts.** Config lists each provider with one or more named accounts. A profile
   picks the account, so two Webshare accounts serve two sets of profiles at the same time.
3. **Masked secrets with reveal and copy.** Each set secret shows as dots. An eye button shows the
   value, and a copy button puts it on the clipboard.
4. **Script help in a dialog.** The Scripts tab has a "Script format" button that opens the
   documentation in a dialog. No screen shows a repository path as a link.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked for these changes, with a spec first:

- The sidebar entry is "Proxy", with two tabs, Config and Scripts.
- Config shows the secrets. A provider can have several configurations, such as two Webshare
  keys at the same time.
- A secret shows masked by default, with an eye button to show it and a button to copy it.
- Scripts keeps the script tab of today.
- The Help section under the editor gets a cleaner form: a button that opens the documentation in
  a dialog, and no link text in the form of a repository path.

In this spec a configuration of a provider is an account, so the word "profile" keeps its meaning
of a browser profile.

### 1.2 Acting accounts

The operator of the desktop app or of a core reached through `ANTIDETECT_HOST`. The live cases
need two Webshare API keys that the user supplies. No case creates a provider account.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Navigation | `MainView` `"scripts"`, sidebar label "Proxy scripts" (`app/ui/src/app/Sidebar.tsx`). | No tabs. |
| Screen | `ProxyScripts.tsx`: script list, `ScriptEditor`, then `SecretsForm`, then `HelpPanel`. | Secrets and scripts on one page. |
| Secret store | `ProxySecretStore` (`app/core/src/proxySecrets.ts`) keeps `proxy-secret/<name>` in the file keychain `<dataDir>/secrets.json`, mode 0600. Built-in names: `iproyal.username`, `iproyal.password`, `iproyal.apiToken`, `webshare.apiKey`. | One name per provider field. |
| Secret API | `GET /api/proxy-secrets` returns `{ name, set }`. `PUT` and `DELETE /api/proxy-secrets/:name`. | No route returns a value. |
| Lease sources | `webshareSource.ts` reads the constant `webshare.apiKey`. `iproyalSource.ts` reads constants too. | No account choice. |
| Profile source | `ProxySourceConfig` holds `provider`, `country`, `lifetimeMinutes`, `policy`, `gate`. | No account field. |
| Import keys | `POST /api/proxy/providers/:provider/key` writes `proxy-provider/<provider>/api-key` for the proxy-list import of IPRoyal, Webshare and DataImpulse (`ProviderImport.tsx`). | A second Webshare key, invisible after save. |
| Archive | `proxyArchive.ts` maps a provider to its secret names (`PROVIDER_SECRETS`) for Include proxy secrets. | Knows the fixed names only. |
| Help | `HelpPanel.tsx` `ProxyScriptsHelp` shows code fragments and the warm-up entry. `DocLink` shows the path `docs/proxy-scripts.md` in code style. The Automation group shows `docs/cdp-access.md` the same way. | Raw paths, warm-up help on the wrong screen. |

### 1.4 Related specs

[Programmable proxy](2026-11-19-programmable-proxy.md) built the secrets, the sources and the
Proxy scripts screen. [Proxy exit gate](2026-11-20-proxy-exit-gate.md) added the gate fields of a
provider source.

| Earlier row | Change in this spec |
|---|---|
| Programmable proxy D10, "never returns a value" | One guarded route returns one value on request (D4, D5). The list route still returns no value. |
| Programmable proxy 2.11, the Proxy scripts screen | The screen becomes the Proxy screen with Config and Scripts tabs (D1). |
| Programmable proxy 2.6, fixed secret names of IPRoyal and Webshare | The names belong to the Default account. An added account reads its own names (D2). |

### 1.5 Exclusions

- The keys of the captcha solvers stay on the Solvers screen.
- The operating-system keychain adapter. Values stay in `<dataDir>/secrets.json`.
- Team sync of account secrets. This spec changes no team route.
- An account for a script source. A script keeps its own `meta.secrets` names.
- A clipboard that clears itself. The browser gives no reliable way to clear it.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The sidebar entry is "Proxy". The screen has the tabs Config and Scripts. Config opens first (2.2). | The user's words. Secrets and scripts are separate jobs. | Two sidebar entries: the user asked for one. |
| D2 | A provider account is a provider, a label and a slug. The Default account of each provider reads today's names. An added account reads `<provider>.<slug>.<field>` (2.3). | Stored keys keep working with no migration of a value. | A free secret name per profile: a typo fails only at launch. |
| D3 | A provider source carries `account`, a slug. Absent means Default. The editor shows an Account select when the provider has two accounts or more (2.4). | A profile picks the key it leases with. | A global "active account": it cannot run two accounts at the same time. |
| D4 | A set secret shows as dots. The eye button shows the value. The copy button copies it without showing it (2.5). | The user's words. | Returning values in the list route: every list load would carry every key. |
| D5 | `GET /api/proxy-secrets/:name/value` returns one value. It answers only under the local Host check of `localHost.ts` (2.6). | A core on `ANTIDETECT_HOST` must not hand keys to the network. | No guard: any page that reaches the port could read the keys. |
| D6 | Config also lists the script secrets and the import keys, with the same row controls (2.7). | All secrets of the proxy in one place. | Merging the import key into the Webshare account: its names differ and DataImpulse has no lease source (Q2). |
| D7 | The Scripts tab keeps the list and the editor. A "Script format" button in the tab header opens `docs/proxy-scripts.md` in a dialog. The inline Help section goes (2.8). | The user's words. | An inline collapsible block: still a wall of text under the editor. |
| D8 | A documentation link shows a title and a book icon, never a repository path. This covers the CDP link of the Automation group (2.8). | The user asked for no repository path as link text. | A link to GitHub: the app works offline. |
| D9 | The warm-up help moves to the warm-up dialog, behind a "How warm-up works" button (2.9). | It describes warm-up, not proxies. | Keeping it on the Proxy screen. |

### 2.2 Screen and tabs (D1)

![The Config tab, with two Webshare accounts and one value shown](assets/2026-12-02-proxy-screen-accounts/config-tab.svg)

| Element | Behavior |
|---|---|
| Sidebar | Label "Proxy", the same `code` icon, `MainView` `"proxy"`. |
| Header | Title "Proxy". The action of the header depends on the tab: "Add account" on Config, "New script" on Scripts. |
| Tabs | `role="tablist"` with Config and Scripts, the pattern of `AddExtensionDialog.tsx`. The tab stays picked while the app runs. A restart opens Config. |
| Links into the screen | The hint of a provider source reads "Set it in Proxy, Config". The empty script list reads "Write one in Proxy, Scripts". |

### 2.3 Provider accounts (D2)

The table `proxy_accounts` holds the accounts. A value never goes to the database.

| Column | Meaning |
|---|---|
| `id` | Row id. |
| `provider` | `iproyal` or `webshare`. |
| `slug` | `[a-z0-9][a-z0-9-]{0,31}`, unique per provider, never `default`. Fixed after create. |
| `label` | The name the operator types, 1 to 64 characters. Editable. |
| `created_at` | Creation time. |

The Default account of each provider has no row. It always exists, has the label "Default", and
cannot be removed or renamed. Its names are the names of today:

| Provider | Default account names | Added account `team-b` names |
|---|---|---|
| Webshare | `webshare.apiKey` | `webshare.team-b.apiKey` |
| IPRoyal | `iproyal.username`, `iproyal.password`, `iproyal.apiToken` | `iproyal.team-b.username`, `iproyal.team-b.password`, `iproyal.team-b.apiToken` |

Config shows one card per provider. A card lists its accounts. Each account row shows the label,
the number of profiles that use it, and one secret row per field. "Add account" opens a dialog
with the provider, the label and the slug, which the label fills by default.

| Action | Result |
|---|---|
| Add | `POST /api/proxy-accounts` `{ provider, label, slug }` makes the row. 409 when the slug exists. |
| Rename | `PATCH /api/proxy-accounts/:id` `{ label }`. |
| Remove, no profile uses it | `DELETE /api/proxy-accounts/:id` removes the row and each keychain value of its names. |
| Remove, profiles use it | 409 `account_in_use` with the count. The dialog names the count and removes nothing. |

A profile in the trash does not count. After a restore, its lease fails with a message that names
the slug, and the editor shows the Account select to move it.

### 2.4 The account of a profile (D3)

`ProxySourceConfig` gains `account?: string`. The provider source fields show an Account select
after Provider when the provider has two accounts or more. With one account the select is hidden
and `account` stays absent.

| Case | Result |
|---|---|
| A lease is acquired | The source reads the names of the account of the profile. |
| A secret of the account is empty | The lease fails with a message that names the secret and the account label, as today's `the secret webshare.apiKey is not set`. |
| The country list | `GET /api/proxy/countries?provider=webshare&account=<slug>` lists the countries of that account. |
| The exit gate | Unchanged. It checks the exit that the account's lease gives. |
| Export with Include proxy secrets | The archive carries the names of the account and the account row. Import makes the row when the slug is missing. |
| A saved source names a removed account | Removal is refused while a profile uses it (2.3), so this needs a hand edit of the database. The lease fails with a message that names the slug. |

### 2.5 Masked value, reveal and copy (D4)

![A secret row in its four states](assets/2026-12-02-proxy-screen-accounts/secret-row-states.svg)

| State | Row |
|---|---|
| Empty | Name, "empty" chip, a password input and Save. |
| Set, hidden | Name, "set" chip, `••••••••••••`, eye button, copy button, Replace, Clear. |
| Set, shown | The value in monospace, eye-off button, copy button. |
| Replace | The password input and Save, as Empty, plus Cancel. |

- The eye button calls the value route (2.6) and shows the value. The value hides again on the
  eye-off button, on a tab change, when the screen closes, or after 30 seconds.
- The copy button calls the value route and writes the value to the clipboard. The toast reads
  "Copied <name>". The copy does not show the value.
- The UI keeps a value in component state only while it is shown. No request log, toast or error
  message holds a value.
- A refused value route (403) shows the message in the row: "Shown only on this computer".

### 2.6 The value route (D5)

`GET /api/proxy-secrets/:name/value` answers `{ name, value }`, or 404 when the name is empty.

- The route runs `localHostGuard` of `app/core/src/localHost.ts`. A Host other than `127.0.0.1`,
  `localhost` or `[::1]` with the core port gets 403 `forbidden_host`.
- The route also refuses a connection whose peer address is not loopback, with 403
  `forbidden_host`. A client sets the Host header itself, so the Host check alone does not stop
  a request from the network. A core in Docker sees the bridge gateway as the peer and refuses.
- With a team on the core, the route runs the team auth hook too, and answers only an owner or an
  admin (Q1). Another role gets 403 `forbidden_role`.
- The route sets `Cache-Control: no-store`.
- The names it answers are the names `GET /api/proxy-secrets` lists and the names of each account.
- An import key has the same guards on `GET /api/proxy/providers/:provider/key/value`. Its
  keychain name `proxy-provider/<provider>/api-key` does not fit the secret name pattern.

### 2.7 Script secrets and import keys (D6)

Below the provider cards, Config shows two more cards with the row of 2.5.

| Card | Rows |
|---|---|
| Script secrets | Each name in the `meta.secrets` of a saved script that no provider account owns. A hint names the scripts that read it. |
| Proxy list import keys | IPRoyal, Webshare and DataImpulse, the keys `proxy-provider/<provider>/api-key` that the import of a static proxy list uses. `GET /api/proxy/providers/keys` lists them with set or empty, and `DELETE /api/proxy/providers/:provider/key` clears one. |

### 2.8 Scripts tab and documentation links (D7, D8)

| Today | Target |
|---|---|
| ![The Help section under the script editor today](assets/2026-12-02-proxy-screen-accounts/today-scripts-help.png) | ![The Scripts tab with the Script format button and its dialog](assets/2026-12-02-proxy-screen-accounts/scripts-tab.svg) |

- The tab shows the script list and the editor of today. The Secrets section and the Help section
  are gone from it.
- The tab header holds a "Script format" button with a book icon, beside "New script".
- The button opens a wide dialog titled "Proxy script format". It renders `docs/proxy-scripts.md`
  with `MarkdownDoc`. A list of the `##` headings at the top of the dialog jumps to each section.
- The empty state of the list reads "A script is a PAC file with acquire and renew hooks. Read the
  script format." The last words open the same dialog.
- `DocLink` shows its title and a book icon. It never shows a path. The Automation group link
  reads "Playwright and Puppeteer snippets".

### 2.9 Warm-up help (D9)

The warm-up entry leaves `HelpPanel.tsx` `ProxyScriptsHelp`. `WarmupDialog.tsx` gets a "How
warm-up works" button that opens a dialog with the same five paragraphs. The text keeps its words.

### 2.10 Components

The boards come from `assets/2026-12-02-proxy-screen-accounts-boards.py`. It draws with the kit
pieces of the captcha solvers board script.

| Element | Component |
|---|---|
| Page head, cards, chips, buttons | `PageHeader`, `Section`, `Chip`, `Button` of `app/ui/src/ui/`. |
| Tabs | The `role="tablist"` pattern of `AddExtensionDialog.tsx`, moved to `app/ui/src/ui/Tabs.tsx` on its second use. |
| Secret row | `SecretsForm.tsx` `SecretRow`, extended with the states of 2.5. |
| Add account and Rename | `Dialog` with `Field` inputs. |
| Copy toast | `Toasts.tsx`. |
| Documentation dialog | `DocLink` and `MarkdownDoc`, with a new heading list. |
| New icons | `copy`, `eye-off` and `book` in `icons.tsx`, on its 16-unit grid. The kit has no glyph for them. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The schema adds `proxy_accounts` with `CREATE TABLE IF NOT EXISTS`, as `app/profiles/src/db.ts`
   does for each table.
2. The migration copies no value and renames no keychain key. Each stored value stays under its
   name and belongs to the Default account.
3. A saved provider source with no `account` uses the Default account.
4. No environment variable changes.

### 3.2 Documentation

- `docs/proxy-scripts.md`: the IPRoyal and Webshare source names per account.
- The provider hints of `ProxySourceFields.tsx` name the account and "Proxy, Config".

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Tabs | The sidebar shows "Proxy". Config opens first. Scripts shows the list and the editor and no Secrets section. |
| Default account | A stored `webshare.apiKey` shows as set under Webshare, Default, with no migration step. |
| Two accounts | A profile on account `team-b` leases with `webshare.team-b.apiKey`. A profile on Default leases with `webshare.apiKey`. A fake Webshare server sees each key. |
| Removal in use | `DELETE` of an account that one profile uses answers 409 `account_in_use` and leaves the row and its values. |
| Removal unused | `DELETE` removes the row and each keychain value of its names. |
| Mask | A set row shows dots. The DOM holds no value before the eye button. |
| Reveal | The eye button shows the value. It hides after 30 seconds and on a tab change. |
| Copy | The copy button writes the value to the clipboard and the row still shows dots. |
| Value route guard | A request with `Host: evil.example` gets 403 `forbidden_host`. |
| No value elsewhere | `GET /api/proxy-secrets` and every other proxy route answer no value of the test secret. |
| Script format | The button opens the dialog. The page shows no text `docs/proxy-scripts.md`. |
| CDP link | The Automation group shows "Playwright and Puppeteer snippets" and no path. |
| Warm-up help | The warm-up dialog's button opens the five paragraphs. The Proxy screen has no warm-up text. |
| Archive | An export with Include proxy secrets of a `team-b` profile carries `webshare.team-b.apiKey` and the account row. Import on a clean core makes the row. |

The gate is `bash tools/verify.sh`. `ah spec render docs/specs/2026-12-02-proxy-screen-accounts.md`
checks this document.

### 3.4 Live qualification

- **L1. Two Webshare accounts.** Two profiles on two accounts launch on the local dev build. Each
  exit IP comes from the address list of its own key. The user supplies both keys.
- **L2. Reveal on a second machine.** On its core, the eye button works in the desktop app and the value
  route answers 403 from another computer on the network.

### 3.5 Risks

- **Key exposure.** The value route is new surface. The Host check, the team admin check and
  `no-store` limit it. A local process of the same user can read `secrets.json` already.
- **Shoulder reading.** A shown value stays on screen. The 30-second hide limits it.
- **Name collision.** An account slug and a script secret could form the same name. The slug
  pattern has no dot, and a script secret name that starts with `webshare.` or `iproyal.` shows
  a warning on save.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | On a core with a team, may a member who is not an admin see a value? | No. Only an admin gets the value route. |
| Q2 | Should the proxy-list import use the Webshare account key, so one key serves both? | No. The import keys stay separate and show in their own card. |
| Q3 | Should a reveal or a copy write an activity entry with the name and no value? | No entry. |

## 4. Amendments

| ID | Amendment |
|---|---|
| | None yet. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | The sidebar entry reads "Proxy" and opens a screen with the tabs Config and Scripts, Config first. | UI test of the sidebar and the tabs. | merged |
| D2 | An operator adds, renames and removes a provider account. The Default account reads today's names with no migration of a value. | Core API tests of `/api/proxy-accounts`. A stored `webshare.apiKey` shows as set under Default. | merged |
| D3 | A profile on an added account leases with that account's secrets. A profile with no account uses Default. | Lease test with a fake Webshare server that records the key of each call. | merged |
| D4 | A set secret shows as dots. The eye button shows it and it hides after 30 seconds or on a tab change. The copy button copies it and keeps the dots. | UI tests of the secret row. | merged |
| D5 | The value route answers only under the local Host check and sends `no-store`. No other proxy route returns a value. | API tests with a foreign Host and a scan of every proxy response for the test secret. | merged |
| D6 | Config lists the script secrets and the three proxy-list import keys with the same row controls. | UI test with a script that declares a secret. | merged |
| D7 | The Scripts tab shows no Help section. "Script format" opens `docs/proxy-scripts.md` in a dialog with a heading list. | UI test of the button and the dialog. | merged |
| D8 | No screen shows a `docs/` path. The CDP link reads "Playwright and Puppeteer snippets". | UI test scans the Proxy screen and the Automation group for `docs/`. | merged |
| D9 | The warm-up help opens from the warm-up dialog and is gone from the Proxy screen. | `HelpPanel.test.tsx` moves to the warm-up dialog test. | merged |
| R1 | Removal of an account that a profile uses is refused with the count. | API test, 409 `account_in_use`. | merged |
| R2 | An export with Include proxy secrets carries the account names and row, and an import makes the row. | Archive round-trip test. | merged |
| R3 | The country list follows the account of the query. | `proxyCountriesApi.test.ts` with two accounts. | merged |
| R4 | Two profiles on two Webshare accounts launch with exits from their own address lists (L1). | Live run on the dev build with the user's keys. | proven |
