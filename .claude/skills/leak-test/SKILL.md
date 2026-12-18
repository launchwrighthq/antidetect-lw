---
name: leak-test
description: Use when the user asks to test, retest or rerun the fingerprint leak test, to check a profile on browserleaks, CreepJS, Pixelscan, BrowserScan or Sannysoft, to see whether a profile leaks its IP, DNS, WebRTC, TLS, canvas, WebGL, fonts or other signals, or what changed since the last leak test. Runs hidden clones of a profile through the core and reports each failed signal.
---

# Leak test

Spec: `docs/specs/2026-11-28-leak-test-skill.md`. The runner is `tools/leak-test`.

The runner clones a source profile (so the clones carry its proxy), launches the clones hidden,
visits the check sites and a local probe page, judges every signal, and deletes the clones. It
never opens a window and never changes the source profile.

## 1. Pick the source profile

- When the user names a profile, use it.
- Otherwise list `GET http://127.0.0.1:4765/api/profiles` and take the first profile with a proxy
  (`proxyState` is not `"none"`) whose `tileStatus` is not running. Name it in the reply. Ask
  nothing.

## 2. Run

Run it in the background. A full run takes several minutes. `<checkout>` is the absolute path of
this checkout:

```bash
uv run --project <checkout>/tools/leak-test leak-test --from <profile id>
```

Options: `--checks C1,C3` or `--groups net,fp,score,local` for a part, `--no-phone` to skip the
phone clone, `--desktop-device` and `--phone-device` for other catalog devices, `--out <folder>`,
`--keep-profiles` to keep the clones for a look. The report goes to
`~/.antidetect-lw/leak-tests/<UTC time>/` unless `--out` names another root.

| Exit | Meaning |
|---|---|
| 0 | No `fail` and no `broken` row. |
| 1 | At least one `fail` row. |
| 2 | Only `broken` rows: a check page changed or did not load. |
| 3 | The run could not start: core down, no proxy, or no hidden display on this host. |

The runner needs a host that can start a hidden display. On a host that cannot, it stops with
exit 3.

## 3. Report

Read `report.md` of the run folder. Open with the three lines of
`.claude/rules/lw/operator-report.md`, then:

1. The counts per verdict, per launch (A1, A2, B, P).
2. Each `fail` row in one plain sentence: the signal, what the profile claims, what the site saw.
3. Each `warn` row in one plain sentence.
4. The `broken` rows as one line: "these check pages changed or did not load", with their IDs.
5. The "Changed since" section, when the run folder has one.
6. The path of the run folder.

The report folder holds the proxy exit IP. Never paste it in full into a chat, an issue or a
commit.

## 4. After the report

- Never fix a leak in the same turn. Offer a spec for it in `Needs you`.
- A `broken` row usually means the site moved its page. Fix the collector of that check (one
  catalogue entry) and its test, then run that check alone with `--checks <id>`.

## 5. Add a check

1. Add one `Check` entry to the group module in `tools/leak-test/src/leak_test/checks/`: an id,
   a URL, a collector and a judge (and `cross` when the rule compares launches).
2. Add a judge test with a pass, a fail and an empty reading that gives `broken`.
3. Add a row to section 2.4 of the spec.
