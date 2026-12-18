"""install() and launch() against a local fake release (public-open-source spec 2.7, R7)."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import sys
import tarfile
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest

from antidetect_client_python import AntidetectError, install, launch
from antidetect_client_python.cli import main
from antidetect_client_python.installer import (
    CORE_VERSION,
    ENGINE_VERSION,
    FONTS_COMMIT,
    platform_target,
)

REPO = Path(__file__).resolve().parents[3]
ENGINE = "159.0.8000.1"
FONTS = "f" * 40
CORE = "9.9.9"
TARGET = "linux-x64"
FAKE_CORE = """
import json, os
from http.server import BaseHTTPRequestHandler, HTTPServer

class Health(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"status": "ok", "engine": "real",
                           "enginePath": os.environ["ANTIDETECT_ENGINE_PATH"],
                           "fontStore": os.environ["ANTIDETECT_FONT_STORE"],
                           "uiDir": os.environ["ANTIDETECT_UI_DIR"],
                           "dataDir": os.environ.get("ANTIDETECT_DATA_DIR")}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass

print("fake core starting", flush=True)
HTTPServer(("127.0.0.1", int(os.environ["ANTIDETECT_PORT"])), Health).serve_forever()
"""


def tar_of(files: dict[str, bytes | str]) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for name, content in files.items():
            data = content.encode() if isinstance(content, str) else content
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o755
            tar.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def sums_of(files: dict[str, bytes]) -> bytes:
    return "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n"
                   for name, data in files.items()).encode()


def fake_release(core_script: str = FAKE_CORE) -> dict[str, bytes]:
    """Every file of the three fake releases, keyed by its URL path."""
    node = f'#!/bin/sh\nexec "{sys.executable}" "$@"\n'
    engine = {f"antidetect-engine-{ENGINE}-{TARGET}.tar.gz": tar_of({"chrome": "engine"})}
    fonts_tar = io.BytesIO()
    with tarfile.open(fileobj=fonts_tar, mode="w") as tar:
        data = b'{"fonts": []}'
        info = tarfile.TarInfo("linux/manifest.json")
        info.size = len(data)
        tar.addfile(info, io.BytesIO(data))
    raw = gzip.compress(fonts_tar.getvalue())
    half = len(raw) // 2
    # The layout of tools/font-store.py release-pack: parts, a note that orders them, SHA256SUMS.
    fonts = {f"fonts-{FONTS}.tar.gz.part00": raw[:half], f"fonts-{FONTS}.tar.gz.part01": raw[half:]}
    fonts[f"fonts-{FONTS}.json"] = json.dumps(
        {"name": f"fonts-{FONTS}", "parts": [{"file": name} for name in fonts]}).encode()
    # The layout of tools/build-core-bundle.sh: one top folder that holds bundle.json.
    bundle = f"antidetect-lw-core-{CORE}-{TARGET}"
    core = {f"{bundle}.tar.gz": tar_of({
        f"{bundle}/node/bin/node": node,
        f"{bundle}/core/main.py": core_script,
        f"{bundle}/bundle.json": json.dumps({
            "runtime": "node/bin/node", "cwd": "core", "args": ["main.py"],
            "env": {"ANTIDETECT_UI_DIR": "ui"}}),
    })}
    release: dict[str, bytes] = {}
    for tag, files in ((f"engine-v{ENGINE}", engine), (f"fonts-{FONTS}", fonts),
                       (f"core-v{CORE}", core)):
        release.update({f"/{tag}/{name}": data for name, data in files.items()})
        release[f"/{tag}/SHA256SUMS"] = sums_of(files)
    release[f"/engine-v{ENGINE}/engine-{TARGET}.json"] = json.dumps(
        {"version": ENGINE, "target": TARGET, "binary": "chrome"}).encode()
    return release


class ReleaseServer:
    def __init__(self, files: dict[str, bytes]) -> None:
        self.files = files
        self.requests: list[str] = []
        server = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                server.requests.append(self.path)
                # GitHub answers a release download with a redirect to the file host.
                if not self.path.startswith("/blob"):
                    self.send_response(302)
                    self.send_header("location", f"/blob{self.path}")
                    self.end_headers()
                    return
                data = server.files.get(self.path.removeprefix("/blob"))
                self.send_response(200 if data is not None else 404)
                self.end_headers()
                self.wfile.write(data or b"not found")

            def log_message(self, *args: object) -> None:
                pass

        self._http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._http.server_address[1]}"
        threading.Thread(target=self._http.serve_forever, daemon=True).start()

    def downloads(self) -> list[str]:
        return [path for path in self.requests if path.startswith("/blob")]

    def close(self) -> None:
        self._http.shutdown()
        self._http.server_close()


@pytest.fixture
def release(monkeypatch, tmp_path) -> Iterator[ReleaseServer]:
    server = ReleaseServer(fake_release())
    monkeypatch.setenv("ANTIDETECT_LW_RELEASE_URL", server.url)
    monkeypatch.setenv("ANTIDETECT_LW_CACHE", str(tmp_path / "cache"))
    yield server
    server.close()


def install_fake():
    return install(target=TARGET, engine_version=ENGINE, fonts_commit=FONTS, core_version=CORE)


def test_install_fills_the_cache_and_a_second_run_downloads_nothing(release, tmp_path):
    first = install_fake()
    cache = (tmp_path / "cache").resolve()
    assert first.engine == cache / "engines" / ENGINE / "chrome"
    assert first.engine.read_text() == "engine"
    assert json.loads((first.engine.parent / "engine.json").read_text())["binary"] == "chrome"
    assert first.fonts == cache / "fonts" / FONTS
    assert (first.fonts / "linux" / "manifest.json").read_text() == '{"fonts": []}'
    assert first.core == cache / "core" / CORE / f"antidetect-lw-core-{CORE}-{TARGET}"
    assert (first.core / "bundle.json").is_file()
    assert sorted(release.downloads()) == sorted(f"/blob{path}" for path in release.files)
    assert sorted(path.name for path in cache.iterdir()) == ["core", "engines", "fonts"]

    release.requests.clear()
    second = install_fake()
    assert second.downloaded == ()
    assert release.requests == []
    assert (second.engine, second.fonts, second.core) == (first.engine, first.fonts, first.core)


def test_a_checksum_mismatch_refuses_the_part_and_leaves_no_folder(release, tmp_path):
    name = f"/core-v{CORE}/antidetect-lw-core-{CORE}-{TARGET}.tar.gz"
    release.files[name] = release.files[name] + b"tampered"
    with pytest.raises(AntidetectError) as error:
        install_fake()
    assert error.value.code == "checksum_mismatch"
    assert f"core-v{CORE}/antidetect-lw-core-{CORE}-{TARGET}.tar.gz" in error.value.message
    assert sorted(path.name for path in (tmp_path / "cache" / "core").iterdir()) == []


def test_a_missing_release_file_names_the_url(release):
    del release.files[f"/fonts-{FONTS}/SHA256SUMS"]
    with pytest.raises(AntidetectError) as error:
        install_fake()
    assert error.value.code == "download_failed"
    assert f"/fonts-{FONTS}/SHA256SUMS answered 404" in error.value.message


def test_the_cli_prints_the_paths(release, capsys):
    code = main(["install", "--target", TARGET, "--engine-version", ENGINE,
                 "--fonts-commit", FONTS, "--core-version", CORE])
    out = capsys.readouterr().out
    assert code == 0
    assert f"engines/{ENGINE}/chrome" in out
    assert f"fonts/{FONTS}" in out
    assert f"core/{CORE}" in out
    assert main(["install", "--target", TARGET, "--engine-version", ENGINE,
                 "--fonts-commit", FONTS, "--core-version", CORE]) == 0
    assert "downloaded: 0 files" in capsys.readouterr().out


def test_the_cli_reports_a_failure_on_stderr(release, capsys):
    del release.files[f"/engine-v{ENGINE}/SHA256SUMS"]
    assert main(["install", "--target", TARGET, "--engine-version", ENGINE]) == 1
    assert "download_failed" in capsys.readouterr().err


@pytest.mark.skipif(sys.platform == "win32", reason="the fake bundled node is a shell script")
def test_launch_starts_the_cached_core_and_close_stops_it(release, tmp_path):
    installed = install_fake()
    client = launch(installed, data_dir=tmp_path / "data")
    try:
        health = client.health()
        assert health["status"] == "ok"
        assert health["enginePath"] == str(installed.engine)
        assert health["fontStore"] == str(installed.fonts)
        assert health["dataDir"] == str((tmp_path / "data").resolve())
        assert health["uiDir"] == str(installed.core / "ui")
    finally:
        client.close()
    assert client.process.poll() is not None
    with pytest.raises(httpx.ConnectError):
        httpx.get(f"{client.base_url}/api/health", timeout=2.0)


@pytest.mark.skipif(sys.platform == "win32", reason="the fake bundled node is a shell script")
def test_launch_reports_a_core_that_exits(monkeypatch, tmp_path):
    server = ReleaseServer(fake_release('print("no engine here", flush=True)\nraise SystemExit(3)'))
    monkeypatch.setenv("ANTIDETECT_LW_RELEASE_URL", server.url)
    monkeypatch.setenv("ANTIDETECT_LW_CACHE", str(tmp_path / "cache"))
    try:
        with pytest.raises(AntidetectError) as error:
            launch(install_fake(), timeout_s=20)
    finally:
        server.close()
    assert error.value.code == "core_exited"
    assert "code 3" in error.value.message
    assert "no engine here" in error.value.message


def test_platform_targets():
    assert platform_target("Linux", "x86_64") == "linux-x64"
    assert platform_target("Darwin", "arm64") == "mac-arm64"
    assert platform_target("Windows", "AMD64") == "windows-x64"
    with pytest.raises(AntidetectError) as error:
        platform_target("Darwin", "x86_64")
    assert error.value.code == "unsupported_platform"


def test_the_pins_match_the_repository():
    assert FONTS_COMMIT == (REPO / "engine/fonts/STORE_COMMIT").read_text().strip()
    assert ENGINE_VERSION.count(".") == 3
    assert CORE_VERSION.count(".") == 2
