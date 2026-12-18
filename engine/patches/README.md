# Engine patch series

A numbered patch series, rebased onto the pinned Chromium tag and applied in
order (spec 2.9, D11). `series` lists the patches in apply order. The build
applies them with `engine/build/apply-series.sh`.

| Patch | Surface group (spec 2.2) |
|---|---|
| 0001 | Device profile loader, the config switch, the private automation endpoint. |
| 0002 | navigator |
| 0003 | uach (user-agent client hints) |
| 0004 | screen |
| 0005 | webgl |
| 0006 | canvas |
| 0007 | audio |
| 0008 | rects |
| 0009 | fonts |
| 0010 | timezone-icu |
| 0011 | mediadevices |
| 0012 | netinfo |
| 0013 | sensors |
| 0014 | misc |
| 0015 | tls-h2 |
| 0016 | automation-hardening |

## How a patch reads

Each patch opens with a header that names the target files it owns in Chromium,
the mechanism, and the config fields it reads from the device profile. The diff
body lands the override unit as new files under `components/antidetect/`. Patch
0001 adds the device profile loader, so every surface reads one config through
`DeviceProfile::Get()` (see `../channel.md`).

## The IMPLEMENT convention

A surface patch lands the override as new files, which git apply accepts onto any
tree. The one call-site edit into the existing Chromium function needs the real
surrounding lines, which exist only on the pinned tag. Each patch marks that edit
with an `IMPLEMENT:` block in the `.cc`, naming the exact Chromium file and
function. A build engineer applies those edits during the rebase (spec 2.9
step 4). An IMPLEMENT block is a step that is not done until the rebase completes
it, so the build pipeline reports it as open, never as built.

## Apply the series

```
export CHROMIUM_SRC="$HOME/chromium/src"
engine/build/apply-series.sh
```

The script copies `../args/common.gni` into the tree as
`//antidetect_args_common.gni`, then applies each patch in `series` order.

## Validate without a Chromium tree

```
cd ../patchtest && node --test
```

The test runs `git apply` on the series against a fresh temporary tree, so it
confirms every patch is a well-formed, applicable new-file diff. It applies to
the pinned Chromium tree only when `CHROMIUM_SRC` and depot_tools are present.
