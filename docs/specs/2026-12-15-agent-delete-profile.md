# Agent tool to delete a profile

Date: 2026-12-15
Status: approved

An agent that drives the app over MCP can start, stop and focus a profile, but it cannot delete
one. A run that makes a profile for one job therefore leaves it behind. The run stops it and names
its id in its report, and a person deletes it by hand.

This spec adds one agent tool, `delete_profile`. It moves a profile to the trash, or deletes it
for good with `permanent: true`, through the core function of `DELETE /api/profiles/:id`.

## 1. Scope and current behavior

### 1.1 What the user asked

> "One more thing to build: One open question. I could not confirm that the antidetect app can
> delete a profile over its REST API. Its tool list has no delete. The build checks this first.
> Until then, a run stops its profile and names its id in the report, so you can delete it by
> hand." (2026-12-15)

The user also wrote "Go ahead" in the same message.

### 1.2 What exists on 2026-12-15

| Surface | Delete | Where |
|---|---|---|
| REST | `DELETE /api/profiles/:id` moves the profile to the trash. `?permanent=true` deletes it and its data. | `app/core/src/organisationRoutes.ts`, `CoreApi.deleteProfile` |
| Python client | `Client.delete_profile(profile_id)` deletes the profile and its data, past the trash. | `packages/antidetect-client-python` |
| Node client | `Client.deleteProfile(profileId)` deletes the profile and its data, past the trash. | `packages/antidetect-client-node` |
| Agent tools (MCP and `POST /api/profiles/:id/tools/<name>`) | None. The profile tools are `launch_profile`, `stop_profile` and `focus_profile`. | `contracts/src/mcpProfileTools.ts` |

So the answer to the open question is yes for REST and both clients. The gap is the agent tool
list only.

`CoreApi.deleteProfile` stops a running profile first. A team profile that runs fails with 409
`stop_first`. An ephemeral profile and a team profile skip the local trash.

## 2. Proposed behavior

### 2.1 The tool

| Field | Value |
|---|---|
| Name | `delete_profile` |
| Arguments | `profile` (required): the id or the exact name of a profile, the same as `stop_profile`. `permanent` (optional boolean, default `false`). |
| Result | `{ id, name, trashed }`. `trashed` is `true` when the profile went to the trash, where the person can restore it. |
| Errors | `invalid_argument` (no match, or a shared name). `agents_not_allowed` (over MCP, the profile is closed to agents). `stop_first` (a running team profile). `conflict` (the profile is launching or being deleted). |

### 2.2 Exclusions

- No `create_profile` tool. The run that asked for this makes its profiles through REST or a
  client.
- No agent tool that restores a profile from the trash or empties the trash.
- No change to `DELETE /api/profiles/:id` or to the client delete methods.

### 2.3 Decisions

| ID | Decision | Reason | Rejected option |
|---|---|---|---|
| D1 | The default moves the profile to the trash. `permanent: true` deletes it and its data at once. | The default of `DELETE /api/profiles/:id` and of the UI is the trash. An agent mistake then stays recoverable for the trash retention days. | Permanent by default. A wrong name from an agent would lose a profile with no way back. |
| D2 | The tool calls `CoreApi.deleteProfile`, the function of `DELETE /api/profiles/:id`. A running profile stops first, as the REST route does. | One delete path. The team, warm-up, proxy lease and sync steps stay in one place. | A second delete path in the MCP layer. |
| D3 | Over MCP, the Allow agents switch of a profile guards the tool, as it guards `stop_profile`. A profile with the switch off fails with `agents_not_allowed`. The HTTP tool route reads no switch, as for every tool, because it serves the person's own client code. | An agent must not delete a profile that the person has closed to agents. | No guard, because delete is not a browser action. |
| D4 | The tool also runs as `POST /api/profiles/:id/tools/delete_profile`, for a profile that does not run, as the other profile tools do. | The tool route serves every agent tool. The clients have their own delete method, so they list this tool as excluded. | A client method that calls the tool. |
| D5 | The result says `trashed`. | The agent can tell the person where the profile went: the trash, or nowhere. | No result field. The agent then cannot tell a trash move from a permanent delete of an ephemeral or team profile. |

### 2.4 Risks

| Risk | Answer |
|---|---|
| An agent deletes a profile that a person uses. | D1 keeps the default in the trash, and D3 lets the person close a profile to agents. |
| An agent deletes the profile that it drives. | The core stops the session first (D2). A later call with no profile fails, the same as after `stop_profile`. |

### 2.5 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Must `permanent: true` need its own switch, apart from Allow agents? | No. Allow agents guards both forms. |

## 3. Delivery and validation

- Contract: `contracts/src/mcpProfileTools.ts` gains the tool definition and its result type. The
  generated `contracts/openapi/client-api.json` gains its tool route.
- MCP: `app/mcp/src/profileToolHandlers.ts` gains the handler and the port function.
- Core: `app/core/src/mcpTarget.ts` implements the port over `CoreApi.deleteProfile`, which
  returns whether the profile went to the trash.
- Clients: the Python and Node coverage lists name `delete_profile` as excluded, with the client
  method that covers it.
- Docs: `docs/architecture.md` names the tool beside the other profile tools.
- Tests: the MCP handler test and the core lifecycle test cover the trash move, the permanent
  delete, a running profile, the guard and a missing profile.

## 4. Amendments

None.

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | `delete_profile` moves a profile to the trash by default, and `permanent: true` deletes it and its data. | A core test calls the tool both ways and reads the trash and the data folder. | merged |
| D2 | The tool deletes through the same core function as `DELETE /api/profiles/:id`, and a running profile stops before its delete. | A core test deletes a launched profile with the tool and finds no session. | merged |
| D3 | Over MCP, a profile with Allow agents off fails `delete_profile` with `agents_not_allowed` and stays. | A core test with the switch off. | merged |
| D4 | `POST /api/profiles/:id/tools/delete_profile` deletes a profile that does not run, and both clients list the tool as covered by their delete method. | A core route test and the client coverage tests. | merged |
| D5 | The result is `{ id, name, trashed }`, with `trashed` false after a permanent delete. | The tests of D1 read the result. | merged |
| R1 | The tool list, the generated client API document and the architecture doc name `delete_profile`. | The contracts tests and `git grep delete_profile`. | merged |
