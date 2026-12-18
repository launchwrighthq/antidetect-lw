# Tabs in the Python client

Date: 2026-11-21
Status: implemented - 9 rows done, audited; released as antidetect-client-v0.3.1

The engine and the daemon drive tabs since agent-control spec 2.13. The tools
`list_tabs`, `new_tab` and `close_tab` exist, and every tab-scoped tool takes an optional `tab`.
`antidetect-client` 0.2.0 cannot use them: a `Session` always drives the default tab, and a
popup that a page opens is out of reach. This spec delivers:

1. **Tab objects.** `Session.tabs()`, `Session.new_tab()` and `Tab.close()`. A `Tab` has the
   whole page API of a `Session`, bound to its tab id.
2. **Popups.** `Session.expect_popup()` returns the tab that an action opens.
3. **Release 0.3.0** with fake parity and contract tests.

## 1. Scope and current behavior

### 1.1 What the owner asked

The engine has tabs, and the client cannot drive popups or new tabs yet. The owner asked for the
client to close that gap.

### 1.2 Acting accounts

No account action. The caller is a Python worker.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Engine and tools | `list_tabs` gives id, url, title, windowId, active, default. `new_tab {url?, window?}` gives a `TabInfo`. `close_tab {tab}` refuses the last tab (`last_tab`). Every tab-scoped tool takes `tab`; profile-wide tools (cookies, tab list, new tab) do not. Unknown tab: `no_such_tab`. | Nothing. |
| Python client | `Session` page API: navigate, locators, frames, capture, waits, dialogs, keyboard, mouse. | No tab argument, no tab list, no popup wait. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Browser client API](2026-11-20-browser-client-api.md) D10 | Extended: the Python surface gains `Tab`. |
| [Agent control](2026-11-20-agent-control-real-engine.md) 2.13 | Used as it is. No engine or tool change. |

### 1.5 Exclusions

- No engine, daemon or tool change.
- No per-tab cookies. Cookies stay profile-wide, as the engine keeps them.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | `Tab` shares one page-API implementation with `Session`. The only difference is the `tab` argument on each tab-scoped tool. See 2.2. | One code path keeps the two in step. | A copy of the page API: it drifts. |
| D2 | `expect_popup()` lists the tabs on enter and waits on exit for a tab id that was not there. See 2.3. | The engine has no popup event. A tab-list diff sees every new tab, including `window.open` and `target=_blank`. | A popup event in the engine: an engine change for one wait. |
| D3 | The version is 0.3.0 and keeps every 0.2.0 name. | Consumers upgrade in place. | A breaking rename. |
| D4 | A `Session` pins the tab that is the default at open, and sends its id on every tab-scoped call. Profile-wide calls send no tab. | The engine default moves to the last active window. Without a pin, `new_tab()` or a popup takes over the session's calls (smoke test of 2026-11-21: `session.url` read the new tab). | Calls with no tab, as in 0.3.0. |
| D5 | `new_tab(url)` opens a blank tab, then navigates it with `navigate(url)`, and returns after the page loads. | The engine answers `new_tab` with the tab still on `about:blank`, and its load state reads `load` at once (smoke test of 2026-11-21). | Passing the URL to the engine `new_tab`. |

### 2.2 Tabs (D1)

| Member | Behavior |
|---|---|
| `Session.tabs()` | A list of `Tab` with `id`, `url`, `title`, `window_id`, `active`, `default`. |
| `Session.new_tab(url=None, window=True)` | Opens a tab and returns it. |
| `Session.tab(id)` | A `Tab` for a known id. |
| `Tab.close()` | Closes the tab. The last tab raises `AntidetectError` with code `last_tab`. |
| `Tab.<page API>` | navigate, url, title, content, locators and `get_by_*`, frames, evaluate, screenshot, capture, `expect_response`, load and navigation waits, `wait_for_url`, `wait_for_function`, frame events, dialogs, keyboard, mouse, uploads. Each call carries the tab id. |
| Cookies | `add_cookies`, `clear_cookies`, `get_cookies` stay on `Session` and act on the profile. |

A call on a closed tab raises `NoSuchTab` (code `no_such_tab`).

### 2.3 Popups (D2)

`with session.expect_popup(timeout_ms=30000) as popup:` lists tab ids on enter. The caller acts
inside the block. On exit the client polls `list_tabs` until a new id appears, then gives the
`Tab`. A miss raises `TimeoutError`. A `Tab` has its own `expect_popup()`.

### 2.4 Fake parity

`FakeSession` gains `tabs()`, `new_tab()`, `tab()`, `expect_popup()` and a `FakeTab` with the same
members, scripted per tab. `fake.open_popup(url)` simulates a page that opens a tab.

## 3. Delivery and validation

### 3.1 Migration and configuration

The wheel `antidetect-client` 0.3.0 ships on a GitHub release in
`dist/antidetect-client/0.3.0/` with `SHA256SUMS`. It needs a daemon with the tab tools of agent-control spec 2.13.

### 3.2 Documentation

The package README gains a tabs and popups section.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Tab list | A fresh profile lists one default tab. |
| New tab | `new_tab(url)` returns a tab whose `url` matches after load. Actions on it do not reach the first tab. |
| Popup | A click on a `target=_blank` link inside `expect_popup()` returns the new tab. |
| Close | `close()` removes the tab. The last tab gives `last_tab`. A call on a closed tab gives `NoSuchTab`. |
| Parity | The contract suite runs each case on the fake and on a daemon with the fake engine. |

The gate is `bash tools/verify.sh`.

### 3.4 Live qualification

- **L1. Two tabs on the real engine.** Under `xvfb-run`, open a page, then a popup through a
  `target=_blank` link, fill a form in each tab, and read both values back. Record the date.

  Result 2026-11-21: pass. The engine is a local build with the tab tools,
  driven by a worktree daemon under `xvfb-run` and `dbus-run-session`.
  The device is `dell-xps-15-9530-win11`. The pages are local, on `http://127.0.0.1:<port>/`.

  | Step | Observed |
  |---|---|
  | `open_ephemeral`, `navigate("/index.html")` | `tabs()` gives one tab, `tab-1721173676`, `default` and `active`. |
  | `expect_popup()` around a click on the `target=_blank` link | The popup is `tab-1721173677` at `/second.html`. `tabs()` gives two tabs. The popup is the default. |
  | `fill` in each tab's form | First tab `#name1` reads `alpha-first-tab`. Popup `#name2` reads `bravo-popup-tab`. The first tab stays on `/index.html`. |
  | `close()` on the popup | `tabs()` gives one tab, `tab-1721173676`, default again. |
  | `input_value` on the closed tab | `NoSuchTab`, code `no_such_tab`: "no open tab tab-1721173677". |

- **Smoke for D4 and D5.** Result 2026-11-21: pass. The worktree client 0.3.1 drives a daemon
  on a local port, whose health reports the `real` engine. The device is
  `dell-xps-15-9530-win11`, on an ephemeral profile.

  | Step | Observed |
  |---|---|
  | `open_ephemeral` | `session.tab_id` is `tab-797547160`. |
  | `navigate("https://example.com/")` | The result is `https://example.com/`. |
  | `new_tab("https://example.org/")` | The tab is `tab-797547162`. Right after the return, `second.url` is `https://example.org/`. `tabs()` marks `tab-797547162` default. |
  | `session.url` after `new_tab` | `https://example.com/`: the session stays on its pinned tab. |
  | `session.locator("p").first.text()` | "This domain is for use in documentation examples without needing permission. ..." (the example.com paragraph). |
  | `second.close()` | `tabs()` gives one tab, `tab-797547160`, default again. `session.url` is `https://example.com/`. |

### 3.5 Risks

- **A tab that another agent opens** appears in a popup diff. The diff takes the first new id, so
  a parallel opener on the same profile can be mistaken for the popup.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | None open. | |

## 4. Amendments

| ID | Amendment |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | `Tab` has every page-API member of `Session`, and each call reaches only its tab. | Signature test; contract suite on fake and fake engine. | merged |
| D2 | `expect_popup()` returns the tab that an action opens and raises `TimeoutError` on a miss. | Contract suite. | merged |
| R1 | `tabs()`, `new_tab()`, `close()`, `last_tab` and `NoSuchTab` behave as 2.2. | Contract suite. | merged |
| R2 | `FakeSession` and `FakeTab` have every new member. | Signature test. | merged |
| R3 | Two tabs work on the real engine: a popup opens, each tab takes its own input. | L1 with the date. | proven |
| D3 | 0.3.0 is on a GitHub release in the vendoring layout. | `gh release view`. | pushed |
| D4 | After `new_tab()` or a popup, `Session` calls still reach the session's own tab. | Contract suite on fake and fake engine; real-engine smoke with the date. | merged |
| D5 | `new_tab(url)` returns after the URL has loaded, with `url` equal to the loaded URL. | Contract suite; real-engine smoke with the date. | merged |
| R4 | 0.3.1 with D4 and D5 is on a GitHub release in the vendoring layout. | `gh release view`. | pushed |
