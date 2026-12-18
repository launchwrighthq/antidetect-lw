"""The release script builds the wheel, and a clean venv imports it (client-languages D2).

Each test copies the package and the script into a new git repository, so the dirty-tree and tag
checks run against a tree the test controls.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest

from test_signatures import CLIENT, EXPORTS, SESSION

PACKAGE = Path(__file__).resolve().parents[1]
SCRIPT = PACKAGE.parents[1] / "tools" / "build-antidetect-client-python-wheel.sh"
VERSION = tomllib.loads((PACKAGE / "pyproject.toml").read_text())["project"]["version"]
GIT = ["git", "-c", "user.name=test", "-c", "user.email=test@example.invalid",
       "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"]

CHECK = """
import importlib.metadata, importlib.util, inspect, json, sys
import antidetect_client_python as a
expected = json.loads(sys.argv[1])
missing = [n for n in expected["exports"] if not hasattr(a, n)]
sigs = {"Session": {n: str(inspect.signature(getattr(a.Session, n))) for n in expected["Session"]},
        "Client": {n: str(inspect.signature(getattr(a.Client, n))) for n in expected["Client"]}}
print(json.dumps({"requires": importlib.metadata.requires("antidetect-lw"),
                  "file": a.__file__, "sigs": sigs, "exports": sorted(a.__all__),
                  "missing": missing,
                  "old_import": importlib.util.find_spec("antidetect_client") is not None}))
"""


def clean_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if k != "VIRTUAL_ENV" and not k.startswith("UV_")}


def run(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, cwd=cwd, env=clean_env(), capture_output=True, text=True,
                          check=check)


def release_repo(tmp_path: Path, tag: bool = True) -> Path:
    repo = tmp_path / "repo"
    (repo / "tools").mkdir(parents=True)
    shutil.copy2(SCRIPT, repo / "tools" / SCRIPT.name)
    target = repo / "packages" / "antidetect-client-python"
    target.mkdir(parents=True)
    for name in ("pyproject.toml", "README.md", ".gitignore"):
        shutil.copy2(PACKAGE / name, target / name)
    shutil.copytree(PACKAGE / "python", target / "python",
                    ignore=shutil.ignore_patterns("__pycache__"))
    run([*GIT, "init", "-q", "-b", "main"], repo)
    run([*GIT, "add", "."], repo)
    run([*GIT, "commit", "-q", "-m", "release"], repo)
    if tag:
        run([*GIT, "tag", f"antidetect-lw-python-v{VERSION}"], repo)
    return repo


def build(repo: Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    return run(["bash", str(repo / "tools" / SCRIPT.name)], repo, check=check)


def test_script_refuses_a_head_without_the_tag(tmp_path):
    result = build(release_repo(tmp_path, tag=False), check=False)
    assert result.returncode == 1
    assert f"antidetect-lw-python-v{VERSION} does not point at HEAD" in result.stderr


def test_script_refuses_a_dirty_tree(tmp_path):
    repo = release_repo(tmp_path)
    (repo / "stray.txt").write_text("x")
    result = build(repo, check=False)
    assert result.returncode == 1
    assert "clean tree" in result.stderr


@pytest.mark.wheel
def test_wheel_installs_in_a_clean_venv(tmp_path):
    repo = release_repo(tmp_path)
    wheel_path, digest = build(repo).stdout.split()
    wheel = Path(wheel_path)
    dist = repo / "packages" / "antidetect-client-python" / "dist" / "antidetect-lw" / VERSION
    assert wheel == dist / f"antidetect_lw-{VERSION}-py3-none-any.whl"
    assert (dist / "SHA256SUMS").read_text() == f"{digest}  {wheel.name}\n"
    run(["sha256sum", "-c", "SHA256SUMS"], dist)
    assert sorted(path.name for path in dist.iterdir()) == ["SHA256SUMS", wheel.name]

    venv = tmp_path / "venv"
    run(["uv", "venv", "-q", "--python", f"{sys.version_info.major}.{sys.version_info.minor}",
         str(venv)], tmp_path)
    python = venv / "bin" / "python"
    run(["uv", "pip", "install", "-q", "--python", str(python), str(wheel)], tmp_path)
    expected = {"Session": SESSION, "Client": CLIENT}
    request = {**expected, "exports": sorted(EXPORTS)}
    result = run([str(python), "-I", "-c", CHECK, json.dumps(request)], tmp_path)
    found = json.loads(result.stdout)
    assert len(found["requires"]) == 1
    assert found["requires"][0].startswith("httpx")
    assert Path(found["file"]).is_relative_to(venv)
    assert found["sigs"] == expected
    assert found["exports"] == sorted(EXPORTS)
    assert found["missing"] == []
    assert found["old_import"] is False
    assert (venv / "bin" / "antidetect-lw").is_file()
    old = run([str(python), "-I", "-c", "import antidetect_client"], tmp_path, check=False)
    assert old.returncode == 1
    assert "No module named 'antidetect_client'" in old.stderr
