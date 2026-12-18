"""Download the engine, the font store and the core bundle from the public releases into a cache
folder, check them against SHA256SUMS and unpack them (public-open-source spec 2.7)."""

from __future__ import annotations

import hashlib
import json
import os
import platform
import shutil
import tarfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import httpx

from .errors import AntidetectError

RELEASE_URL = "https://github.com/launchwrighthq/antidetect-lw/releases/download"
# The release files this client version runs. The Node client pins the same values.
ENGINE_VERSION = "159.0.8154.58"
FONTS_COMMIT = "998abfec262a2efaef3295828e3d16efecd97916"
CORE_VERSION = "0.1.0"

CACHE_ENV = "ANTIDETECT_LW_CACHE"
RELEASE_URL_ENV = "ANTIDETECT_LW_RELEASE_URL"
SUMS = "SHA256SUMS"
# tools/build-core-bundle.sh writes it at the bundle root; tools/font-store.py release-pack writes
# the font note <tag>.json, which lists the parts in order.
CORE_MANIFEST = "bundle.json"
ENGINE_MANIFEST = "engine.json"
TARGETS = {
    ("linux", "x86_64"): "linux-x64",
    ("linux", "amd64"): "linux-x64",
    ("darwin", "arm64"): "mac-arm64",
    ("windows", "amd64"): "windows-x64",
    ("windows", "x86_64"): "windows-x64",
}
CHUNK = 1 << 20


@dataclass(frozen=True)
class Installation:
    """The unpacked files of one install. downloaded names each file this run fetched."""

    engine: Path
    fonts: Path
    core: Path
    downloaded: tuple[str, ...]


def platform_target(system: str | None = None, machine: str | None = None) -> str:
    """The release target of this machine, such as linux-x64."""
    key = ((system or platform.system()).lower(), (machine or platform.machine()).lower())
    if key not in TARGETS:
        raise AntidetectError(
            "unsupported_platform",
            f"no engine release for {key[0]} {key[1]}; the targets are "
            f"{', '.join(sorted(set(TARGETS.values())))}",
        )
    return TARGETS[key]


def cache_root(cache_dir: str | os.PathLike[str] | None = None) -> Path:
    """cache_dir, else $ANTIDETECT_LW_CACHE, else ~/.cache/antidetect-lw."""
    chosen = cache_dir or os.environ.get(CACHE_ENV) or Path.home() / ".cache" / "antidetect-lw"
    return Path(chosen).expanduser().resolve()


def install(
    *,
    cache_dir: str | os.PathLike[str] | None = None,
    target: str | None = None,
    engine_version: str = ENGINE_VERSION,
    fonts_commit: str = FONTS_COMMIT,
    core_version: str = CORE_VERSION,
) -> Installation:
    """Download and unpack the engine, the font store and the core bundle. A part that is
    already in the cache is not downloaded again."""
    root = cache_root(cache_dir)
    target = target or platform_target()
    base = (os.environ.get(RELEASE_URL_ENV) or RELEASE_URL).rstrip("/")
    with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(60.0, connect=30.0)) as http:
        fetch = _Fetcher(http, base)
        engine_dir = _ensure(
            root / "engines" / engine_version, f"engine-v{engine_version}", fetch,
            lambda sums: [_listed(sums, f"antidetect-engine-{engine_version}-{target}.tar.gz")],
            lambda files, dest: _unpack_engine(files, dest, fetch, engine_version, target),
        )
        fonts_tag = f"fonts-{fonts_commit}"
        fonts = _ensure(
            root / "fonts" / fonts_commit, fonts_tag, fetch, sorted,
            lambda files, dest: _unpack_parts(files, dest, f"{fonts_tag}.json"),
        )
        bundle = f"antidetect-lw-core-{core_version}-{target}"
        core_dir = _ensure(
            root / "core" / core_version, f"core-v{core_version}", fetch,
            lambda sums: [_listed(sums, f"{bundle}.tar.gz")],
            lambda files, dest: _extract(files[0], dest),
        )
    core = core_dir / bundle
    if not (core / CORE_MANIFEST).is_file():
        raise AntidetectError("bad_release", f"the core bundle {core} has no {CORE_MANIFEST}")
    return Installation(_engine_binary(engine_dir), fonts, core, tuple(fetch.downloaded))


class _Fetcher:
    def __init__(self, http: httpx.Client, base: str) -> None:
        self._http = http
        self._base = base
        self.downloaded: list[str] = []

    def to_file(self, tag: str, name: str, dest: Path) -> str:
        """Stream one release file to dest and return its sha256."""
        url = f"{self._base}/{tag}/{name}"
        digest = hashlib.sha256()
        try:
            with self._http.stream("GET", url) as response:
                if response.is_error:
                    raise AntidetectError(
                        "download_failed", f"GET {url} answered {response.status_code}",
                        response.status_code,
                    )
                with dest.open("wb") as out:
                    for chunk in response.iter_bytes(CHUNK):
                        digest.update(chunk)
                        out.write(chunk)
        except httpx.HTTPError as exc:
            raise AntidetectError("download_failed", f"GET {url}: {exc}") from exc
        self.downloaded.append(f"{tag}/{name}")
        return digest.hexdigest()


def _ensure(
    final: Path,
    tag: str,
    fetch: _Fetcher,
    wanted: Callable[[dict[str, str]], list[str]],
    unpack: Callable[[list[Path], Path], None],
) -> Path:
    """Fill final from the release tag once. Another process may finish the same folder first."""
    if final.is_dir():
        return final
    final.parent.mkdir(parents=True, exist_ok=True)
    work = final.with_name(f"{final.name}.download-{os.getpid()}")
    partial = final.with_name(f"{final.name}.partial-{os.getpid()}")
    for stale in (work, partial):
        if stale.exists():
            shutil.rmtree(stale)
    work.mkdir()
    partial.mkdir()
    try:
        fetch.to_file(tag, SUMS, work / SUMS)
        sums = _parse_sums(work / SUMS, tag)
        files = []
        for name in wanted(sums):
            actual = fetch.to_file(tag, name, work / name)
            if actual != sums[name]:
                raise AntidetectError(
                    "checksum_mismatch",
                    f"{tag}/{name} has sha256 {actual}, and {SUMS} says {sums[name]}",
                )
            files.append(work / name)
        unpack(files, partial)
        try:
            partial.rename(final)
        except OSError:
            if not final.is_dir():
                raise
    finally:
        shutil.rmtree(work)
        if partial.exists():
            shutil.rmtree(partial)
    return final


def _parse_sums(path: Path, tag: str) -> dict[str, str]:
    sums = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        digest, _, name = line.partition(" ")
        name = name.strip().removeprefix("*")
        if len(digest) != 64 or not name or "/" in name or "\\" in name or name.startswith("."):
            raise AntidetectError("bad_release", f"{tag}/{SUMS} has a bad line: {line!r:.200}")
        sums[name] = digest.lower()
    if not sums:
        raise AntidetectError("bad_release", f"{tag}/{SUMS} lists no file")
    return sums


def _listed(sums: dict[str, str], name: str) -> str:
    if name not in sums:
        raise AntidetectError("bad_release", f"{SUMS} has no line for {name}")
    return name


def _extract(archive: Path, dest: Path) -> None:
    with tarfile.open(archive, "r:*") as tar:
        tar.extractall(dest, filter="data")


def _unpack_engine(
    files: list[Path], dest: Path, fetch: _Fetcher, version: str, target: str
) -> None:
    _extract(files[0], dest)
    # The manifest is a release file beside the tarball, newer than any copy inside it.
    fetch.to_file(f"engine-v{version}", f"engine-{target}.json", dest / ENGINE_MANIFEST)


def _unpack_parts(files: list[Path], dest: Path, note_name: str) -> None:
    """The font release splits one tar archive into parts. The note lists them in order."""
    folder = files[0].parent
    try:
        note = json.loads((folder / note_name).read_text(encoding="utf-8"))
        parts = [folder / part["file"] for part in note["parts"]]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise AntidetectError("bad_release", f"the font note {note_name} is unusable: {exc}") \
            from exc
    if not parts or any(part not in files for part in parts):
        raise AntidetectError("bad_release", f"{note_name} names a part that {SUMS} lacks")
    joined = folder / "fonts.tar.gz"
    with joined.open("wb") as out:
        for part in parts:
            with part.open("rb") as source:
                shutil.copyfileobj(source, out, CHUNK)
    _extract(joined, dest)


def _engine_binary(engine_dir: Path) -> Path:
    manifest = json.loads((engine_dir / ENGINE_MANIFEST).read_text(encoding="utf-8"))
    binary = manifest.get("binary") if isinstance(manifest, dict) else None
    if not isinstance(binary, str) or not binary:
        raise AntidetectError("bad_release", f"{engine_dir / ENGINE_MANIFEST} names no binary")
    path = (engine_dir / binary).resolve()
    if not path.is_file() or not path.is_relative_to(engine_dir):
        raise AntidetectError("bad_release", f"the engine binary {path} is not in {engine_dir}")
    return path
