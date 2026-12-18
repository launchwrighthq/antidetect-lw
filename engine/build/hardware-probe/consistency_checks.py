"""The rows of docs/specs/2026-11-23-fingerprint-consistency.md, 2.5.

The page gives the consistency section, and the dedicated worker gives suppliedPixels and
textDrawing. run.py reads the text drawing again in a launch with the same noise seeds
(textDrawingSameSeed) and in a launch with other seeds (textDrawingOtherSeed).
"""

from checks import g

RECT_BOX = [100, 100, 200, 50]
RECT_APIS = (("getBoundingClientRect", "getBoundingClientRect"), ("getClientRects", "getClientRects"),
             ("Range.getBoundingClientRect", "rangeGetBoundingClientRect"),
             ("IntersectionObserver", "intersectionObserver"))
SUPPLIED_PIXELS = 1024
SUPPLIED_CASES = (("supplied pixels read back", "suppliedPixels"),
                  ("supplied pixels after a same-size reset", "suppliedAfterReset"),
                  ("supplied pixels drawn under composite copy", "suppliedComposite"))
# ANGLE GL readings on Linux: the engine 0 to 23 pixels, Chrome 149 8, and a GPU noise unlike the CPU noise 730 to 813.
FIRST_READ_DRIFT_LIMIT = 100
POINTER_KEYS = (("any-pointer: fine", "anyPointerFine"), ("any-pointer: coarse", "anyPointerCoarse"),
                ("any-hover: hover", "anyHover"), ("hover", "hover"), ("ontouchstart", "ontouchstart"))
HASH_SHOWN = 16


def rect_rows(r):
    return [("rects", f"rectangle APIs agree: {label}", RECT_BOX, g(r, f"consistency.rects.{key}"), "rule",
             lambda got: got == RECT_BOX) for label, key in RECT_APIS]


def supplied_rows(r):
    want = {"pixels": SUPPLIED_PIXELS, "differing": 0}
    return [("canvas", f"{name} ({label})", want, g(r, f"{path}.{key}"), "rule")
            for name, key in SUPPLIED_CASES
            for label, path in (("page", "consistency"), ("worker", "dedicatedWorker"))]


def first_read(r, path):
    reads = g(r, f"{path}.reads")
    return reads[0] if isinstance(reads, list) and reads and isinstance(reads[0], str) else None


def shown(value):
    return value[:HASH_SHOWN] if isinstance(value, str) else value


def text_rows(cfg, r):
    """The page and the worker read the same bytes, and the noise follows the seed."""
    page, worker = first_read(r, "consistency.textDrawing"), first_read(r, "dedicatedWorker.textDrawing")
    drawn = page is not None and (g(r, "consistency.textDrawing.inked") or 0) > 0
    rows = [("canvas", f"page and worker canvas agree ({g(r, 'consistency.textDrawing.font')})", shown(page),
             shown(worker), "rule", lambda got: drawn and worker == page)]
    if not cfg.get("noiseSeeds", {}).get("canvas"):
        return rows + [("canvas", "canvas noise is live", "a noiseSeeds entry", None, "nodata")]
    reads = g(r, "consistency.textDrawing.reads")
    # The second and the third read: the first one of a GPU canvas differs in stock Chrome too (common.js).
    second, third = (reads[1], reads[2]) if isinstance(reads, list) and len(reads) > 2 else (None, None)
    # run_windows.py and run_mac.py make no relaunch, so their results have no relaunch rows to check.
    relaunch = "rule" if "textDrawingSameSeed" in r else "nodata"
    same, other = first_read(r, "textDrawingSameSeed"), first_read(r, "textDrawingOtherSeed")
    return rows + [
        ("canvas", "canvas noise is live: two reads equal", shown(second), shown(third), "rule",
         lambda got: drawn and second is not None and third == second),
        ("canvas", "pixels that differ, first read against second", f"at most {FIRST_READ_DRIFT_LIMIT}",
         g(r, "consistency.textDrawing.firstReadDrift"), "rule",
         lambda got: isinstance(got, int) and 0 <= got <= FIRST_READ_DRIFT_LIMIT),
        ("canvas", "canvas noise is live: same seed relaunch equal", shown(page), shown(same), relaunch,
         lambda got: drawn and same == page),
        ("canvas", "canvas noise is live: another seed differs", f"not {shown(page)}", shown(other), relaunch,
         lambda got: drawn and other is not None and other != page)]


def pointer_want(cfg):
    """Spec 2.4: the device file decides, on a host with a touch screen and on one without."""
    if cfg["navigator"]["userAgentData"]["mobile"]:
        return {"anyPointerFine": False, "anyPointerCoarse": True, "anyHover": False, "hover": False,
                "ontouchstart": True}
    touch = cfg["navigator"]["maxTouchPoints"] > 0
    return {"anyPointerFine": True, "anyPointerCoarse": touch, "anyHover": True, "hover": True, "ontouchstart": False}


def pointer_rows(cfg, r):
    want = pointer_want(cfg)
    return [("pointer", f"pointer types follow the device: {label}", want[key],
             g(r, f"consistency.pointerTypes.{key}"), "profile") for label, key in POINTER_KEYS]


def consistency_rows(cfg, r):
    return rect_rows(r) + supplied_rows(r) + text_rows(cfg, r) + pointer_rows(cfg, r)
