"""Start the cached core on a free port with the cached engine, and stop it when the client
closes (public-open-source spec 2.7)."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import time
from collections.abc import Mapping
from pathlib import Path

import httpx

from .client import Client
from .errors import AntidetectError
from .installer import CORE_MANIFEST, Installation, install

STOP_GRACE_S = 10.0
POLL_S = 0.2
LOG_TAIL_BYTES = 2000


class LaunchedClient(Client):
    """A Client of a core that launch started. close() also stops that core."""

    def __init__(self, base_url: str, process: subprocess.Popen[bytes], log: Path,
                 timeout_s: float) -> None:
        super().__init__(base_url, timeout_s)
        self.base_url = base_url
        self.process = process
        self.log = log

    def close(self) -> None:
        try:
            super().close()
        finally:
            _stop(self.process)


def launch(
    installation: Installation | None = None,
    *,
    data_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
    timeout_s: float = 60.0,
) -> LaunchedClient:
    """Start the core of installation, or of install(), and return a client once GET /api/health
    answers ok. data_dir sets ANTIDETECT_DATA_DIR; env adds variables to the core."""
    installation = installation or install()
    command, cwd, bundle_env = _core_command(installation.core)
    port = _free_port()
    core_env = {**os.environ, **bundle_env, **(env or {})}
    core_env.update({
        "ANTIDETECT_PORT": str(port),
        "ANTIDETECT_ENGINE_PATH": str(installation.engine),
        "ANTIDETECT_FONT_STORE": str(installation.fonts),
    })
    if data_dir is not None:
        core_env["ANTIDETECT_DATA_DIR"] = str(Path(data_dir).expanduser().resolve())
    logs = installation.core.parent.parent / "logs"
    logs.mkdir(exist_ok=True)
    log = logs / f"core-{port}.log"
    with log.open("ab") as out:
        process = subprocess.Popen(command, cwd=cwd, env=core_env, stdin=subprocess.DEVNULL,
                                   stdout=out, stderr=subprocess.STDOUT)
    base_url = f"http://127.0.0.1:{port}"
    try:
        _wait_healthy(base_url, process, log, timeout_s)
    except BaseException:
        _stop(process)
        raise
    return LaunchedClient(base_url, process, log, timeout_s)


def _core_command(core: Path) -> tuple[list[str], Path, dict[str, str]]:
    """bundle.json of tools/build-core-bundle.sh: "runtime", "cwd" and each "env" value are
    paths under the bundle root, and "args" are relative to "cwd"."""
    manifest_path = core / CORE_MANIFEST
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        command = [str(core / manifest["runtime"]), *(str(arg) for arg in manifest["args"])]
        cwd = core / manifest.get("cwd", ".")
        env = {str(key): str(core / value) for key, value in manifest.get("env", {}).items()}
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        raise AntidetectError("bad_release", f"{manifest_path} is not a core manifest: {exc}") \
            from exc
    return command, cwd, env


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _wait_healthy(base_url: str, process: subprocess.Popen[bytes], log: Path,
                  timeout_s: float) -> None:
    deadline = time.monotonic() + timeout_s
    last = "no answer"
    with httpx.Client(timeout=2.0) as http:
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise AntidetectError(
                    "core_exited",
                    f"the core exited with code {process.returncode} before it was healthy; "
                    f"{log} ends with: {_tail(log)}",
                )
            try:
                response = http.get(f"{base_url}/api/health")
                last = f"HTTP {response.status_code} {response.text[:200]}"
                body = response.json() if response.status_code == 200 else None
                if isinstance(body, dict) and body.get("status") == "ok":
                    return
            except (httpx.HTTPError, ValueError) as exc:
                last = str(exc)
            time.sleep(POLL_S)
    raise AntidetectError(
        "core_unhealthy",
        f"{base_url}/api/health was not ok in {timeout_s} s (last: {last}); "
        f"{log} ends with: {_tail(log)}",
    )


def _tail(log: Path) -> str:
    data = log.read_bytes()[-LOG_TAIL_BYTES:]
    return data.decode("utf-8", "replace").strip() or "(empty)"


def _stop(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(STOP_GRACE_S)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
