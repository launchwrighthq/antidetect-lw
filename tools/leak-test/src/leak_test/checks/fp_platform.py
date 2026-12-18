"""Loads the Chrome 141 platform API table and its in-page tests from the hardware probe.

engine/build/hardware-probe/ sits outside this package, so the files load by path from the
repository that holds this file.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

PROBE_DIR = Path(__file__).resolve().parents[5] / "engine" / "build" / "hardware-probe"
# platform-apis.js ends with the claimed calls, which can prompt (share, contacts, NFC). Only the
# presence tests above this line run.
CALLS_MARKER = "// One call of a claimed API"


def load_platform_checks(probe_dir: Path = PROBE_DIR) -> ModuleType:
    """platform_checks.py runs "from checks import ...", so checks.py is "checks" while it loads."""
    checks = _module("checks", probe_dir / "checks.py")
    previous = sys.modules.get("checks")
    sys.modules["checks"] = checks
    try:
        return _module("hardware_probe_platform_checks", probe_dir / "platform_checks.py")
    finally:
        if previous is None:
            del sys.modules["checks"]
        else:
            sys.modules["checks"] = previous


def presence_script(probe_dir: Path = PROBE_DIR) -> str:
    """An expression that runs the presence tests of platform-apis.js and returns their result."""
    path = probe_dir / "platform-apis.js"
    source = path.read_text()
    head, found, _ = source.partition(CALLS_MARKER)
    if not found:
        raise FileNotFoundError(f"{path} has no line {CALLS_MARKER!r}")
    return f"(() => {{\n{head}\nreturn platformApis(window);\n}})()"


def _module(name: str, path: Path) -> ModuleType:
    if not path.is_file():
        raise FileNotFoundError(f"the hardware probe file {path} is missing")
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise FileNotFoundError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
