# Snapshot element states

Date: 2026-12-14
Status: draft

A page snapshot gives each element a role, a name, a box and a text value. It gives no state. After
a click on a checkbox, a switch, a toggle button, an accordion or a tab, the next snapshot looks the
same as the one before. An agent cannot read from the snapshot whether its click worked.

The fake engine hides the gap in tests. It writes the word `checked` into the `value` of a checked
box, and the real engine writes nothing.

This spec delivers:

1. **States in the snapshot.** Each node of the tree and each entry of `elements` carries
   `checked`, `pressed`, `disabled`, `expanded` and `selected` where the state applies.
2. **One shape in both engines.** The fake engine gives the same fields as the real engine, and
   no longer writes `checked` into `value`.

## 1. Scope and current behavior

### 1.1 What the user asked

> "Still open: page snapshots still do not report whether a checkbox is checked. Its bug ? how to
> fix" (2026-12-14)

> "write a spec" and "/lw-goal-spec" (2026-12-14)

### 1.2 Acting accounts

None. The checks run on local test pages in a private engine. No live site and no account.

### 1.3 Current implementation (local `main` `8308e54`)

| Area | Implemented | Gap |
|---|---|---|
| Engine snapshot | `ax_snapshot.cc` `Walk` reads the accessibility tree of each frame. A tree node gets `ref`, `role`, `name`, `value` (from `StringAttribute::kValue`) and `children`. An entry of `elements` gets `ref`, `role`, `name`, `box`, `focusable` and `editable`. | Chromium holds the checked state, the restriction, the expanded and collapsed states and the selected attribute on the same `ui::AXNodeData`. The walk reads none of them. |
| Contract | `contracts/src/engineIpc.ts` `A11yNode` and `SnapshotElement`. | No state field. |
| Fake engine | `engine/fake-engine/src/pageModel.ts` `displayValue` gives `value: "checked"` for a checked box and no value for an unchecked one. | The real engine never does this, so a test that passes on the fake engine fails on the real one. |
| MCP | The `snapshot` tool returns the engine snapshot as JSON (`app/mcp/src/toolHandlers.ts`). `locator_query` reads `checked` from the DOM (`app/mcp/src/locator/locatorState.ts`). | A new engine field reaches the agent with no MCP change. The tool description names no state. |
| Clients | The Node client types `A11yNode` and `SnapshotElement` in `packages/antidetect-client-node/src/types/results.ts`. The Python client returns a `dict`. | No state field in the Node types. Both READMEs describe the snapshot without states. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-12-14-extension-automation.md` | None. Extension pages take the same snapshot, so they get the states too. |

### 1.5 Exclusions

- No other ARIA states: `required`, `readonly`, `invalid`, `busy`, `current`, `level`, value
  ranges. An agent reads them with `evaluate` or a locator.
- No state on the snapshot root `document` node beyond what Chromium gives it.
- No engine release. The engine release waits for the separate go of the user.
- No change to `locator_query`, which already reads `checked` from the DOM.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The snapshot carries five optional state fields: `checked`, `pressed`, `disabled`, `expanded`, `selected` (2.2). | These five tell an agent whether a click on a common control worked. | All ARIA states, which make every snapshot larger for rare use. |
| D2 | Each field is on the tree node and on the `elements` entry of the same ref (2.2). | An agent reads the tree for text and the list for acting. Both must agree. | The list only, which leaves the tree wrong for a reader of the tree. |
| D3 | A field is absent when the state does not apply. `disabled` is present only as `true` (2.2). | The snapshot stays small, and an absent field is not a claim. | Every field on every node, which adds five keys to each of hundreds of nodes. |
| D4 | The engine reads the states from `ui::AXNodeData` in `ax_snapshot.cc` (2.3). | Chromium already computes the states from native controls and ARIA. A DOM read per node costs a script run. | A script pass over the DOM, which misses ARIA semantics and frames. |
| D5 | A toggle button reports `pressed`, not `checked` (2.3). | Chromium maps `aria-pressed` to the checked state of role `toggleButton`. ARIA names it pressed. | `checked` on a toggle button, which an agent reads as a checkbox. |
| D6 | The fake engine gives the same fields and stops writing `checked` into `value` (2.4). | The fake engine is the reference for tests. A different shape hides gaps such as this one. | Keep the fake value, which makes the two engines differ. |

### 2.2 The fields (D1, D2, D3)

`A11yNode` and `SnapshotElement` in `contracts/src/engineIpc.ts` gain:

| Field | Type | Present when | Example |
|---|---|---|---|
| `checked` | `boolean \| "mixed"` | The node has a checked state and is not a toggle button. Checkbox, radio, switch, menu item checkbox, menu item radio. | `<input type=checkbox checked>` gives `true`. An indeterminate box gives `"mixed"`. |
| `pressed` | `boolean \| "mixed"` | The node is a toggle button with a checked state. | `<button aria-pressed="false">` gives `false`. |
| `disabled` | `true` | The node is disabled. | `<button disabled>` gives `true`. An enabled button has no field. |
| `expanded` | `boolean` | The node is expanded or collapsed. | `<details open>` summary gives `true`. `aria-expanded="false"` gives `false`. |
| `selected` | `boolean` | The node carries a selected value: an option, a tab, a row, a tree item. | The active `role=tab` gives `true`, the other tabs `false`. |

The fields sit after `name` (and `value` on a tree node) and before `children`. A consumer that
ignores unknown keys keeps working.

### 2.3 The engine (D4, D5)

In `ax_snapshot.cc` `Walk`, one function builds the state fields from `node->data()` and both
dictionaries take them:

| Field | Source in `ui::AXNodeData` |
|---|---|
| `checked`, `pressed` | `GetCheckedState()`: `kTrue` gives `true`, `kFalse` gives `false`, `kMixed` gives `"mixed"`, `kNone` gives no field. Role `kToggleButton` writes `pressed`, any other role `checked`. |
| `disabled` | `GetRestriction() == ax::mojom::Restriction::kDisabled`. |
| `expanded` | `HasState(State::kExpanded)` gives `true`, `HasState(State::kCollapsed)` gives `false`, neither gives no field. |
| `selected` | `HasBoolAttribute(BoolAttribute::kSelected)` gives its value. Absent attribute gives no field. |

The function reads serialized attributes only. The walk already avoids the computed data of
`AXNode`, because this standalone tree has no `AXTreeManager` (the comment above `Walk` gives the
crash).

### 2.4 The fake engine (D6)

`PageElement` in `engine/fake-engine/src/pageModel.ts` gains optional `pressed`, `disabled`,
`expanded` and `selected`, beside the existing `checked`. `snapshotPage` copies each defined field
onto the tree node and the `elements` entry. `displayValue` no longer gives `"checked"`.
A `<select>` keeps its value, the label of the chosen option.

A new fixture page `/states` holds one control per row of 2.2: a checked box, an unchecked box,
an indeterminate box, a toggle button, a disabled button, an expanded and a collapsed disclosure,
and two tabs. A click on the unchecked box checks it, and a click on the toggle button flips it.

### 2.5 Docs and clients

- The `snapshot` tool description in `contracts/src/mcpTools.ts` names the five states.
- `contracts/src/engine-ipc.md` row `snapshot` names the state fields.
- The Node client `A11yNode` and `SnapshotElement` gain the five optional fields.
- Both client READMEs name the state fields in the `snapshot()` row.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database change, no env key and no secret.
2. The fields are optional, so an older engine stays valid against the new contract. A profile on
   an older engine gives a snapshot with no state field.
3. The engine change reaches users with the next engine release, which needs the go of the user.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: the `snapshot` row.
- `packages/antidetect-client-node/README.md` and `packages/antidetect-client-python/README.md`:
  the `snapshot()` row.
- `contracts/openapi/client-api.json`: regenerated with `pnpm run gen:client-api` after the tool
  description change.

### 3.3 Synthetic checks

A new engine check `snapshot_states` in `engine/build/verify_automation.py` adds the controls of
2.4 to the probe page with `evaluate`, takes a snapshot and removes them.

| Case | Required observation |
|---|---|
| Engine: checkbox | A checked box gives `checked: true`, an unchecked one `false`, an indeterminate one `"mixed"`, on the tree node and the `elements` entry. |
| Engine: click flips | A `click` on the unchecked box, then a snapshot, gives `checked: true`. |
| Engine: toggle button | `aria-pressed="true"` gives `pressed: true` and no `checked`. |
| Engine: disabled | A disabled button gives `disabled: true`. An enabled button has no `disabled`. |
| Engine: expanded | An open `<details>` summary gives `expanded: true`. A button with `aria-expanded="false"` gives `false`. |
| Engine: selected | Of two `role=tab` with `aria-selected`, one gives `selected: true` and the other `false`. |
| Engine: plain node | A paragraph has none of the five fields. |
| Fake engine | The `/states` fixture gives the same fields. A click flips `checked`. No node has `value: "checked"`. |
| MCP | A `snapshot` tool call on the fake `/states` page returns the fields. |
| Node client | A type test reads `checked` and `pressed` from an element. |

The gate is `bash tools/verify.sh`. This document renders with
`ah spec render docs/specs/2026-12-14-snapshot-element-states.md`.

### 3.4 Live qualification

- **L1. Linux engine.** `verify_automation.py` passes `snapshot_states` on a Linux engine built by
  CI from the branch. Alone, the check needs the launch checks before it:
  `--only socket_access,launch_first,navigate,snapshot_states`.
- **L2. macOS and Windows.** The same check passes through `verify_automation_mac.py` on the
  macOS build host and `verify_automation_win.py` on the Windows build host.

Results, 2026-12-15, on engines built from `92fc6d5`:

| Platform | Engine | `snapshot_states` | Other snapshot checks |
|---|---|---|---|
| Linux x64 | CI run 49422823030, dev build, run on a Linux host in a private Xvfb | PASS in the full suite of 37 checks, with the check fix `d1cfdcd` | `stable_refs` and `contenteditable_snapshot` PASS |
| macOS arm64 | incremental build on the macOS build host | PASS | `stable_refs` and `contenteditable_snapshot` PASS |
| Windows x64 | incremental build on the Windows build host, 6 steps | PASS | `stable_refs` and `contenteditable_snapshot` PASS |

CI run 49422823030 itself failed `snapshot_states` with the check of `92fc6d5`. In the full suite,
`contenteditable_snapshot` runs first and declares `const box` in the page. The second
declaration threw, so the controls were never added. The check fix `d1cfdcd` runs the script in
a function and fails when it does not return. The engine code did not change.

### 3.5 Risks

- **A test reads the fake `value: "checked"`.** A search on 2026-12-14 found no test that reads it.
  The gate shows any such test.
- **A role with a checked state that is not in the list of 2.2.** `checked` follows the checked
  state of Chromium for any role other than a toggle button, so a tree item with `aria-checked`
  gets it too. That is correct.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Ship these fields in an engine release now? | No release. The fields wait in the code for the next release the user approves. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A snapshot gives `checked`, `pressed`, `disabled`, `expanded` and `selected` for the controls of 2.2, with the values of 2.2. | Engine check `snapshot_states` cases checkbox, toggle button, disabled, expanded, selected. | merged |
| D2 | The tree node and the `elements` entry of one ref carry the same state fields. | Engine check `snapshot_states` compares both. A fake engine test does the same. | merged |
| D3 | A node where a state does not apply has no field for it, and an enabled node has no `disabled`. | Engine check case plain node and disabled. | merged |
| D4 | After a click on an unchecked box, the next snapshot gives `checked: true`. | Engine check case click flips. | merged |
| D5 | A toggle button gives `pressed` and never `checked`. | Engine check case toggle button. | merged |
| D6 | The fake engine gives the same fields on the `/states` fixture, and no node has `value: "checked"`. | Fake engine tests. | merged |
| R1 | The contract types, the `snapshot` tool description, `engine-ipc.md`, the Node client types and both client READMEs name the five fields. | A reviewer reads each place. The contracts and Node client tests pass. | merged |
| R2 | The `snapshot` MCP tool returns the state fields. | An MCP test on the fake `/states` page. | merged |
| R3 | The engine check passes on Linux, macOS and Windows engines built from the branch. | The check reports of L1 and L2. | merged |
