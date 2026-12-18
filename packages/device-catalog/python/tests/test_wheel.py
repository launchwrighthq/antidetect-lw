import hashlib
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest
from conftest import COMPLETE_IDS, PACKAGE_DIR

SCRIPT = PACKAGE_DIR.parents[1] / "tools" / "build-device-catalog-wheel.sh"
SKIPPED = shutil.ignore_patterns(
    "dist", ".venv", "node_modules", "__pycache__", ".pytest_cache", ".ruff_cache"
)
GIT_CONFIG = (
    "-c",
    "user.name=catalog-test",
    "-c",
    "user.email=catalog-test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "tag.gpgsign=false",
    "-c",
    "core.hooksPath=/dev/null",
)


def git(repo: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(repo), *GIT_CONFIG, *args], check=True, capture_output=True)


def make_repo(base: Path) -> Path:
    """A throwaway git repository with the package and the builder, committed once."""
    repo = base / "repo"
    shutil.copytree(PACKAGE_DIR, repo / "packages" / "device-catalog", ignore=SKIPPED)
    (repo / "tools").mkdir()
    shutil.copy2(SCRIPT, repo / "tools" / SCRIPT.name)
    (repo / ".gitignore").write_text("dist/\n", encoding="utf-8")
    git(repo, "init", "-q", "-b", "main")
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "catalog")
    return repo


def build(repo: Path) -> subprocess.CompletedProcess[str]:
    script = repo / "tools" / SCRIPT.name
    return subprocess.run(["bash", str(script)], capture_output=True, text=True, check=False)


def test_dirty_tree_is_refused(tmp_path: Path) -> None:
    repo = make_repo(tmp_path)
    git(repo, "tag", "device-catalog-v0.3.0")
    (repo / "packages" / "device-catalog" / "data" / "stray.json").write_text("{}\n")
    done = build(repo)
    assert done.returncode == 1
    assert "refused: clean tree" in done.stderr


def test_version_mismatch_is_refused(tmp_path: Path) -> None:
    repo = make_repo(tmp_path)
    package_json = repo / "packages" / "device-catalog" / "package.json"
    manifest = json.loads(package_json.read_text())
    package_json.write_text(json.dumps({**manifest, "version": "0.4.0"}, indent=2) + "\n")
    git(repo, "commit", "-q", "-am", "bump one side")
    git(repo, "tag", "device-catalog-v0.4.0")
    done = build(repo)
    assert done.returncode == 1
    assert "refused: version match: package.json has 0.4.0, pyproject.toml has 0.3.0" in done.stderr


def test_untagged_head_is_refused(tmp_path: Path) -> None:
    repo = make_repo(tmp_path)
    done = build(repo)
    assert done.returncode == 1
    assert "refused: release tag: device-catalog-v0.3.0 does not point at HEAD" in done.stderr


def test_tag_on_an_older_commit_is_refused(tmp_path: Path) -> None:
    repo = make_repo(tmp_path)
    git(repo, "tag", "device-catalog-v0.3.0")
    git(repo, "commit", "-q", "--allow-empty", "-m", "after the tag")
    assert "refused: release tag" in build(repo).stderr


@pytest.fixture(scope="module")
def wheel(tmp_path_factory: pytest.TempPathFactory) -> Path:
    repo = make_repo(tmp_path_factory.mktemp("tagged"))
    git(repo, "tag", "device-catalog-v0.3.0")
    done = build(repo)
    assert done.returncode == 0, done.stderr
    path_line, digest = done.stdout.splitlines()
    path = Path(path_line)
    dist = repo / "packages" / "device-catalog" / "dist" / "antidetect-lw-device-catalog" / "0.3.0"
    assert path == dist / "antidetect_lw_device_catalog-0.3.0-py3-none-any.whl"
    assert len(digest) == 64
    sums = (dist / "SHA256SUMS").read_text(encoding="utf-8")
    assert sums == f"{digest}  {path.name}\n"
    assert hashlib.sha256(path.read_bytes()).hexdigest() == digest
    return path


def test_wheel_holds_every_device_and_release_file(wheel: Path) -> None:
    names = set(zipfile.ZipFile(wheel).namelist())
    data = PACKAGE_DIR / "data"
    for folder in ("devices", "releases", "os", "gpu"):
        for path in (data / folder).glob("*.json"):
            assert f"antidetect_device_catalog/data/{folder}/{path.name}" in names
    for name in (
        "devices.lock.json",
        "profiles.lock.json",
        "os-keys.json",
        "host-signals.json",
        "launch-dates.json",
    ):
        assert f"antidetect_device_catalog/data/{name}" in names
    assert not any(name.startswith(("tests/", "python/")) for name in names)


RENDER_ALL = """
import antidetect_device_catalog as c
from antidetect_device_catalog.paths import DATA_DIR
devices = c.load_devices()
for entry in devices:
    c.render(entry, 141)
    c.render(entry, 152)
assert len(c.load_devices(chrome=131)) == 49
assert c.headers(c.get_device("google-pixel-9-android15"), 131).impersonate == "chrome131_android"
print(DATA_DIR, len(devices))
"""


def test_fresh_venv_with_only_the_wheel_renders_every_device(wheel: Path, tmp_path: Path) -> None:
    venv = tmp_path / "venv"
    subprocess.run(["uv", "venv", "-q", "--python", sys.executable, str(venv)], check=True)
    python = venv / "bin" / "python"
    subprocess.run(
        ["uv", "pip", "install", "-q", "--no-deps", "--python", str(python), str(wheel)],
        check=True,
    )
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    env = {key: value for key, value in os.environ.items() if not key.startswith("VIRTUAL_ENV")}

    def run(*args: str) -> str:
        done = subprocess.run(
            [str(python), "-I", *args], cwd=outside, env=env, capture_output=True, text=True
        )
        assert done.returncode == 0, done.stderr
        return done.stdout

    data_dir, count = run("-c", RENDER_ALL).split()
    assert Path(data_dir).is_relative_to(venv)
    assert count == "55"
    module = ("-m", "antidetect_device_catalog")
    assert len(json.loads(run(*module, "list", "--all"))) == 55
    assert [row["id"] for row in json.loads(run(*module, "list"))] == COMPLETE_IDS
    config = json.loads(run(*module, "render", "google-pixel-9-android15", "--chrome", "141"))
    assert config["chromeVersion"] == "141.0.7390.54"
    sent = json.loads(run(*module, "headers", "dell-xps-15-9530-win11", "--chrome", "152"))
    assert sent["impersonate"] == "chrome152"
