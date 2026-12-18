"""The masking rows of spec R8: Pixelscan's two checks and the per-seed fingerprint hashes.

run.py reads window.__masking() in the probe launch (masking), in a launch with the
same noise seeds (maskingSameSeed) and in a launch with other seeds (maskingOtherSeed).
"""

from checks import g

PIXELSCAN_RED_QUAD = "bf9da7959d914298f9ce9e41a480fd66f76fac5c6f5e0a9b5a99b18cfc6fd997"


def drawing(r, launch, surface, run, key):
    """One hash of one fingerprint drawing run, or None."""
    runs = g(r, f"{launch}.{surface}")
    value = runs[run] if isinstance(runs, list) and len(runs) > run else None
    return value.get(key) if key and isinstance(value, dict) else value


def seed_rows(cfg, r, surface, key=None):
    """Two runs equal, a relaunch with the same seed equal, a launch with another seed different."""
    label = f"{surface} {key or 'readPixels'}"
    if not cfg.get("noiseSeeds", {}).get(surface):
        return [("noise", f"{label}: per seed", "a noiseSeeds entry", None, "nodata")]
    first = drawing(r, "masking", surface, 0, key)
    read = isinstance(first, str)
    # run_windows.py makes no relaunch, so its result has no relaunch rows to check.
    relaunch = "rule" if "maskingSameSeed" in r else "nodata"
    return [("noise", f"{label}: two runs equal", first, drawing(r, "masking", surface, 1, key), "rule",
             lambda got: read and got == first),
            ("noise", f"{label}: same seed relaunch equal", first,
             drawing(r, "maskingSameSeed", surface, 0, key), relaunch, lambda got: read and got == first),
            ("noise", f"{label}: another seed differs", f"not {first}",
             drawing(r, "maskingOtherSeed", surface, 0, key), relaunch,
             lambda got: read and isinstance(got, str) and got != first)]


def masking_rows(cfg, r):
    quad, blocks = g(r, "masking.redQuad", {}), g(r, "masking.solidBlocks", {})
    rows = [("masking", "exact red quad hash is Pixelscan's fixed hash", PIXELSCAN_RED_QUAD, quad.get("exactHash"),
             "rule"),
            ("masking", "red quad readPixels reads back exact (noNoise)", quad.get("exactHash"), quad.get("hash"),
             "rule"),
            ("masking", "solid blocks read back exact, 2 runs (canvasTest)", True, blocks.get("exact"), "rule"),
            ("masking", "solid blocks: the 2 runs give one data URL", True, blocks.get("sameDataUrl"), "rule")]
    return rows + seed_rows(cfg, r, "canvas", "dataUrl") + seed_rows(cfg, r, "canvas", "imageData") + seed_rows(
        cfg, r, "webgl")
