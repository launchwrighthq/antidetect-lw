"""C8: browserleaks canvas. The hash is stable for A and unique between A and B (spec R1)."""

from __future__ import annotations

from leak_test.checks.fp_page import read_cells
from leak_test.checks.fp_rows import stability_cross
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C8"
URL = "https://browserleaks.com/canvas"
# The OS name browserleaks guesses from the signature, per OS family of the config.
OS_WORDS = {"Win32": "Windows", "MacIntel": "Mac"}
# The OS guess comes from the signature stats request. Until it answers, or when the signature is
# not in the browserleaks database, #canvas-detect-line keeps class "n" (hidden) and
# #canvas-detect-os holds the placeholder "Operating System".
GUESS_JS = """(() => {
  const line = document.getElementById("canvas-detect-line");
  const os = document.getElementById("canvas-detect-os");
  if (!line || !os || line.classList.contains("n")) return null;
  return os.textContent.trim() || null;
})()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    cells = read_cells(page, ("canvas-hash", "canvas-ratio"), ("canvas-hash", "canvas-ratio"))
    if cells is None:
        return None
    return {"hash": cells.get("canvas-hash"), "uniqueness": cells.get("canvas-ratio"),
            "guessedOs": page.evaluate(GUESS_JS, world="main")}


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or not reading.get("hash"):
        return [broken(ID, "canvas hash", "#canvas-hash")]
    rows = [row(ID, "canvas hash", "", reading["hash"], "info"),
            row(ID, "canvas uniqueness", "", reading.get("uniqueness"), "info")]
    return rows + [_guess_row(reading.get("guessedOs"), ctx.config)]


def _guess_row(guessed: str | None, cfg: dict) -> Row:
    """A guess of another OS than the config claims is legal noise, so warn."""
    want = claimed_os_word(cfg)
    if not guessed:
        return row(ID, "OS guessed from the canvas signature", want, "no guess", "info")
    verdict = "pass" if want.lower() in guessed.lower() else "warn"
    return row(ID, "OS guessed from the canvas signature", want, guessed, verdict)


def claimed_os_word(cfg: dict) -> str:
    nav = cfg.get("navigator", {})
    if nav.get("userAgentData", {}).get("mobile"):
        return "Android"
    return OS_WORDS.get(nav.get("platform", ""), "Linux")


CHECK = Check(id=ID, name="browserleaks canvas", group="fp", url=URL, collect=collect, judge=judge,
              cross=stability_cross(ID, "hash", unique=True))
