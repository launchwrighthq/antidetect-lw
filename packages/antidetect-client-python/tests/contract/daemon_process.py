"""Start the core daemon on the fake engine for the contract suite, in a temporary data folder."""

from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]
START_TIMEOUT_S = 90.0
READY_LINE = re.compile(r"core service on (http://\S+)")
# Variables that would point the daemon at the user's data, a real engine or a display.
DROPPED_PREFIXES = ("ANTIDETECT_",)
DROPPED_NAMES = ("DISPLAY", "WAYLAND_DISPLAY")


def data_dir(workdir: Path) -> Path:
    return workdir / "data"


def daemon_env(workdir: Path) -> dict[str, str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(DROPPED_PREFIXES) and key not in DROPPED_NAMES
    }
    env.update(
        ANTIDETECT_DATA_DIR=str(data_dir(workdir)),
        ANTIDETECT_PORT="0",
        ANTIDETECT_EXIT_IP_URL="",
        ANTIDETECT_GEO_URL="",
        XDG_DATA_HOME=str(workdir / "xdg-data"),
    )
    return env


@contextmanager
def running_daemon(workdir: Path) -> Iterator[str]:
    """Yield the base URL of a daemon started with pnpm, and stop it on exit."""
    pnpm = shutil.which("pnpm")
    if pnpm is None:
        raise RuntimeError("the daemon contract run needs pnpm on PATH")
    if not (REPO_ROOT / "node_modules").is_dir():
        raise RuntimeError(f"run pnpm install in {REPO_ROOT} before the daemon contract run")
    process = subprocess.Popen(
        [pnpm, "--filter", "@antidetect/core", "start"],
        cwd=REPO_ROOT,
        env=daemon_env(workdir),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True,
    )
    output: list[str] = []
    ready = threading.Event()
    found: list[str] = []

    def read_output() -> None:
        assert process.stdout is not None
        for line in process.stdout:
            output.append(line)
            match = READY_LINE.search(line)
            if match and not found:
                found.append(match.group(1))
                ready.set()
        ready.set()

    threading.Thread(target=read_output, daemon=True).start()
    try:
        if not ready.wait(START_TIMEOUT_S) or not found:
            raise RuntimeError(
                f"the daemon did not start within {START_TIMEOUT_S}s:\n{''.join(output)}"
            )
        yield found[0]
    finally:
        stop(process)


def stop(process: subprocess.Popen[str]) -> None:
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)
