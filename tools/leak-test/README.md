# leak-test

`leak-test` launches hidden clones of a profile through the core, visits the public check sites and
a local probe page, and gives one row per signal with a verdict. The spec is
`docs/specs/2026-11-28-leak-test-skill.md`. The skill `/leak-test` runs it and reads the report.

## Command

```sh
uv run --project tools/leak-test leak-test --from <profile id>
    [--core http://127.0.0.1:4765] [--checks id,id | --groups net,fp,score,local]
    [--desktop-device <device id>] [--phone-device <device id>] [--no-phone]
    [--out <folder>] [--keep-profiles]
```

| Option | Meaning |
|---|---|
| `--from` | The source profile. It must have a proxy. The run never launches or changes it. |
| `--core` | The base URL of the core. Default `http://127.0.0.1:4765`. |
| `--checks` | Run only these check ids, such as `C1,C3`. |
| `--groups` | Run only these groups: `net`, `fp`, `score`, `local`. |
| `--desktop-device` | The device of the two desktop clones. Default: the device of the source. |
| `--phone-device` | The device of the phone clone. Default: the first complete, current Android device of `GET /api/devices`. |
| `--no-phone` | Test no phone clone. |
| `--out` | The report root. Default `~/.antidetect-lw/leak-tests`. |
| `--keep-profiles` | Keep the clones after the run. |

## What a run does

1. It deletes every profile whose name starts with `leak-test-`. A crashed run leaves such clones.
2. It clones the source three times: desktop clone A, desktop clone B and phone clone P. Each clone
   keeps the source proxy. A device option sets `options.hardwarePresetId` of the clone.
3. It launches A twice (launches A1 and A2), then B, then P. Each launch sends
   `{"display": "hidden", "startPages": false}`. One launch stops before the next starts.
4. On each launch it visits every selected check: it loads the check URL, runs the collector, saves
   the page text and a PNG screenshot, and runs the judge.
5. After the last launch it runs the cross judges, which compare A1 with A2 and A with B.
6. It deletes every clone with a permanent delete, also after a failure.

## Verdicts and exit codes

| Verdict | Meaning |
|---|---|
| `pass` | The reading equals the expected value. |
| `fail` | The reading differs, and the difference is a leak or a mismatch. |
| `warn` | The reading differs in a legal way that is worth a look. |
| `broken` | The page did not load, or the collector found no value. A missing reading never passes. |
| `skip` | The check does not apply to this launch. The row says why. |
| `info` | A reading with no rule, such as a trust score. |

| Exit code | When |
|---|---|
| 0 | No `fail` row and no `broken` row. |
| 1 | At least one `fail` row. |
| 2 | At least one `broken` row and no `fail` row. |
| 3 | The run could not start: core down, no proxy, no hidden display, or a bad option. |

## Report folder

Each run writes `<out>/<UTC time>/`:

- `report.md`: the counts per verdict, then one table per launch, then "Changed since" with each
  row whose verdict changed since the newest earlier run. A cell holds at most 120 characters.
- `report.json`: every row in full, the launches, and the proxy exit of each launch.
- `<launch>/<check>.txt` and `<launch>/<check>.png`: the page text and the screenshot of a visit.

The folder holds the proxy exit IP. Stdout masks it, and every host address, to two octets.

## Tests

```sh
cd tools/leak-test && uv run ruff check . && uv run pytest
```

The tests use a fake core transport and a fake page. They never reach the live core or a site.
