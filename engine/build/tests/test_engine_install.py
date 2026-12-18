"""tools/engine-install.sh with the fake gh of fixtures/install (spec 2.7, D11).

Every run passes --data-dir in a temporary folder and an unused --port, so no
run reaches ~/.antidetect-lw or the core on port 4765.
"""

import hashlib
import io
import json
import os
import shutil
import socket
import subprocess
import tarfile
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "tools" / "engine-install.sh"
FAKE_GH = Path(__file__).resolve().parent / "fixtures" / "install" / "gh"
VERSION = "158.0.8127.36"
TARGET = "linux-x64"
TARBALL = f"antidetect-engine-{VERSION}-{TARGET}.tar.gz"


def unused_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def make_tarball():
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as tar:
        for name, body in (("chrome", b"#!/bin/sh\necho Chromium 158.0.8127.36\n"),
                           ("engine.json", b'{"version": "158.0.8127.36", "checks": {}}\n')):
            info = tarfile.TarInfo(name)
            info.size = len(body)
            info.mode = 0o755
            tar.addfile(info, io.BytesIO(body))
    return data.getvalue()


class EngineInstallTest(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix="engine-install-"))
        self.addCleanup(shutil.rmtree, self.work)
        self.assets = self.work / "assets"
        release = self.assets / f"engine-v{VERSION}"
        release.mkdir(parents=True)
        tarball = make_tarball()
        (release / TARBALL).write_bytes(tarball)
        (release / "SHA256SUMS").write_text(f"{hashlib.sha256(tarball).hexdigest()}  {TARBALL}\n")
        self.manifest = {"version": VERSION, "major": 158, "target": TARGET, "checks": {"verify-hardware": "pass"}}
        (release / f"engine-{TARGET}.json").write_text(json.dumps(self.manifest))
        self.release = release
        bin_dir = self.work / "bin"
        bin_dir.mkdir()
        shutil.copy(FAKE_GH, bin_dir / "gh")
        (bin_dir / "gh").chmod(0o755)
        self.data_dir = self.work / "data"
        self.env = {k: v for k, v in os.environ.items() if k not in ("ANTIDETECT_ENGINE_DIR", "ANTIDETECT_DATA_DIR")}
        self.env.update(PATH=f"{bin_dir}{os.pathsep}{os.environ['PATH']}", FAKE_GH_ASSETS=str(self.assets),
                        HOME=str(self.work / "home"))

    def install(self, version=VERSION, port=None):
        cmd = ["bash", str(SCRIPT), version, "--target", TARGET, "--data-dir", str(self.data_dir),
               "--port", str(port or unused_port())]
        return subprocess.run(cmd, env=self.env, capture_output=True, text=True, timeout=60)

    def test_wrong_checksum_stops_and_leaves_no_folder(self):
        (self.release / "SHA256SUMS").write_text(f"{'a' * 64}  {TARBALL}\n")
        done = self.install()
        self.assertEqual(done.returncode, 1, done.stdout)
        self.assertIn("checksum mismatch", done.stderr)
        self.assertIn("a" * 64, done.stderr)
        self.assertIn(hashlib.sha256((self.release / TARBALL).read_bytes()).hexdigest(), done.stderr)
        store = self.data_dir / "engines"
        self.assertEqual(sorted(p.name for p in store.iterdir()) if store.exists() else [], [])

    def test_good_checksum_installs_into_the_store(self):
        done = self.install()
        self.assertEqual(done.returncode, 0, done.stderr)
        folder = self.data_dir / "engines" / VERSION
        self.assertTrue((folder / "chrome").is_file())
        self.assertEqual(json.loads((folder / "engine.json").read_text()), self.manifest)
        self.assertFalse((self.data_dir / "engines" / f"{VERSION}.partial").exists())
        self.assertIn("no core answers on port", done.stdout)

    def test_engine_dir_overrides_the_data_dir(self):
        store = self.work / "store"
        self.env["ANTIDETECT_ENGINE_DIR"] = str(store)
        done = self.install()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue((store / VERSION / "chrome").is_file())
        self.assertFalse((self.data_dir / "engines").exists())

    def test_latest_picks_the_highest_engine_tag(self):
        older = self.assets / "engine-v157.0.8103.78"
        older.mkdir()
        (self.assets / "app-v0.1.0").mkdir()
        done = self.install(version="latest")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue((self.data_dir / "engines" / VERSION).is_dir())

    def test_a_core_on_the_port_gets_the_rescan(self):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                return

            def do_POST(self):
                calls.append(self.path)
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        done = self.install(port=server.server_address[1])
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(calls, ["/api/engines/rescan"])
        self.assertIn("rescanned the store", done.stdout)


if __name__ == "__main__":
    unittest.main()
