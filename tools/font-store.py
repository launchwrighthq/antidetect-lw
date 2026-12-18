#!/usr/bin/env python3
"""Move the font store in and out of the git branch `fonts` (one-file-installer spec 2.4), and
pack it into release parts (public open-source spec 2.5).

pack <store>              commit the store as a chain of commits, each under --batch-bytes of new
                          blobs, so each push stays under GitHub's 2 GB limit; prints each commit
unpack <commit> <dir>     write each blob once, hardlink duplicates, join split files
check <commit> <store>    compare every file of the commit with the store
release-pack <store> <out>
                          write <name>.tar.gz.partNN files, each under --part-bytes, with
                          <name>.json and SHA256SUMS; hardlinked files stay hardlinks
release-unpack <out> <dir>
                          check SHA256SUMS, join the parts and extract the store into <dir>
release-upload <out> <tag>
                          create the GitHub release <tag> when it is absent and upload every file
release-fetch <tag> <out> download SHA256SUMS of the release <tag> and every file it names
fetch <commit> <dir>      release-fetch fonts-<commit> and release-unpack it; when the release
                          cannot be downloaded, unpack the commit from the git branch `fonts`
"""

import argparse
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

PART_BYTES = 95 * 1024 * 1024
PARTS_SUFFIX = ".parts.json"
# A GitHub release asset must be under 2 GiB (2147483648 bytes).
RELEASE_PART_BYTES = 1_900_000_000
SUMS = "SHA256SUMS"
RELEASE_REPO = os.environ.get("ANTIDETECT_ENGINE_REPO") or "launchwrighthq/antidetect-lw"


def git(*args, input_bytes=None, env=None):
    done = subprocess.run(["git", *args], input=input_bytes, capture_output=True, env=env)
    if done.returncode != 0:
        raise SystemExit(f"font-store: git {' '.join(args[:3])}: {done.stderr.decode().strip()}")
    return done.stdout


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def store_files(store):
    files = sorted(p for p in store.rglob("*") if p.is_file())
    if not any(p.name == "manifest.json" for p in files):
        raise SystemExit(f"font-store: {store} holds no <os-key>/manifest.json")
    return files


def split_entries(path, rel, scratch):
    """Write the pieces of one large file to scratch; return (rel path, scratch file) pairs."""
    entries, index = [], 0
    with open(path, "rb") as handle:
        while chunk := handle.read(PART_BYTES):
            piece = scratch / f"{len(os.listdir(scratch))}.part"
            piece.write_bytes(chunk)
            entries.append((f"{rel}.part{index:02d}", piece))
            index += 1
    note = scratch / f"{len(os.listdir(scratch))}.json"
    note.write_text(json.dumps({"size": path.stat().st_size, "sha256": sha256_file(path), "parts": index}))
    entries.append((f"{rel}{PARTS_SUFFIX}", note))
    return entries


def hash_paths(paths):
    out = git("hash-object", "-w", "--stdin-paths", input_bytes="\n".join(str(p) for p in paths).encode())
    return out.decode().split()


def pack(store, batch_bytes, parent):
    with tempfile.TemporaryDirectory() as tmp:
        scratch = Path(tmp) / "pieces"
        scratch.mkdir()
        entries = []
        for path in store_files(store):
            rel = path.relative_to(store).as_posix()
            if path.stat().st_size > PART_BYTES:
                entries.extend(split_entries(path, rel, scratch))
            else:
                entries.append((rel, path))
        blobs = hash_paths([source for _, source in entries])
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(tmp) / "index")}
        if parent:
            git("read-tree", parent, env=env)
        seen = set(git("ls-tree", "-r", "--object-only", parent).decode().split()) if parent else set()
        batch, batch_size, commits = [], 0, []
        for (rel, source), blob in zip(entries, blobs):
            size = 0 if blob in seen else source.stat().st_size
            seen.add(blob)
            if batch and batch_size + size > batch_bytes:
                parent = commit_batch(batch, parent, env, len(commits) + 1)
                commits.append(parent)
                batch, batch_size = [], 0
            batch.append(f"100644 {blob}\t{rel}")
            batch_size += size
        if batch:
            commits.append(commit_batch(batch, parent, env, len(commits) + 1))
    for commit in commits:
        print(commit)


def commit_batch(lines, parent, env, number):
    git("update-index", "--add", "--index-info", input_bytes=("\n".join(lines) + "\n").encode(), env=env)
    tree = git("write-tree", env=env).decode().strip()
    args = ["commit-tree", tree, "-m", f"fonts: font store, batch {number}"]
    if parent:
        args += ["-p", parent]
    return git(*args, env=env).decode().strip()


def tree_entries(commit, remote="origin"):
    if subprocess.run(["git", "cat-file", "-e", f"{commit}^{{commit}}"], capture_output=True).returncode != 0:
        git("fetch", "--depth=1", remote, commit)
    entries = []
    for line in git("ls-tree", "-r", "-z", commit).decode().split("\0"):
        if line:
            meta, path = line.split("\t", 1)
            entries.append((meta.split()[2], path))
    return entries


def write_blobs(entries, target):
    written = {}
    batch = subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    for blob, path in entries:
        dest = target / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        if blob in written:
            os.link(written[blob], dest)
            continue
        batch.stdin.write(f"{blob}\n".encode())
        batch.stdin.flush()
        size = int(batch.stdout.readline().split()[2])
        with open(dest, "wb") as handle:
            remaining = size
            while remaining:
                chunk = batch.stdout.read(min(remaining, 1 << 20))
                handle.write(chunk)
                remaining -= len(chunk)
        batch.stdout.read(1)
        written[blob] = dest
    batch.stdin.close()
    batch.wait()


def join_parts(target):
    joined = {}
    for note_path in sorted(target.rglob(f"*{PARTS_SUFFIX}")):
        note = json.loads(note_path.read_text())
        dest = Path(str(note_path)[: -len(PARTS_SUFFIX)])
        pieces = [Path(f"{dest}.part{i:02d}") for i in range(note["parts"])]
        if note["sha256"] in joined:
            os.link(joined[note["sha256"]], dest)
        else:
            with open(dest, "wb") as handle:
                for piece in pieces:
                    handle.write(piece.read_bytes())
            if dest.stat().st_size != note["size"] or sha256_file(dest) != note["sha256"]:
                raise SystemExit(f"font-store: {dest} does not match its parts note")
            joined[note["sha256"]] = dest
        for piece in pieces:
            piece.unlink()
        note_path.unlink()


def require_empty(target):
    if target.exists() and any(target.iterdir()):
        raise SystemExit(f"font-store: {target} is not empty")
    target.mkdir(parents=True, exist_ok=True)


def unpack(commit, target, remote="origin"):
    require_empty(target)
    write_blobs(tree_entries(commit, remote), target)
    join_parts(target)
    print(f"font-store: unpacked {commit} into {target}")


def check(commit, store):
    entries = dict((path, blob) for blob, path in tree_entries(commit))
    problems = []
    expected = set()
    for path, blob in entries.items():
        if path.endswith(PARTS_SUFFIX):
            rel = path[: -len(PARTS_SUFFIX)]
            expected.add(rel)
            note = json.loads(git("cat-file", "blob", blob))
            local = store / rel
            if not local.is_file() or sha256_file(local) != note["sha256"]:
                problems.append(rel)
        elif ".part" not in Path(path).suffix:
            expected.add(path)
            local = store / path
            if not local.is_file() or git("hash-object", str(local)).decode().strip() != blob:
                problems.append(path)
    extra = sorted(p.relative_to(store).as_posix() for p in store_files(store))
    problems += [f"not in the commit: {p}" for p in extra if p not in expected]
    for problem in problems:
        print(f"font-store: differs: {problem}", file=sys.stderr)
    print(f"font-store: {len(expected)} files checked, {len(problems)} differ")
    return 1 if problems else 0


class PartWriter:
    """A write-only stream that cuts its bytes into <prefix>.partNN files of at most part_bytes."""

    def __init__(self, prefix, part_bytes):
        self.prefix, self.part_bytes = prefix, part_bytes
        self.paths, self.handle, self.used = [], None, 0
        self.whole = hashlib.sha256()
        self.size = 0

    def _next(self):
        if self.handle:
            self.handle.close()
        path = Path(f"{self.prefix}.part{len(self.paths):02d}")
        self.paths.append(path)
        self.handle, self.used = open(path, "wb"), 0

    def write(self, data):
        view = memoryview(data)
        self.whole.update(view)
        self.size += len(view)
        while view:
            if self.handle is None or self.used == self.part_bytes:
                self._next()
            take = min(len(view), self.part_bytes - self.used)
            self.handle.write(view[:take])
            self.used += take
            view = view[take:]
        return len(data)

    def flush(self):
        if self.handle:
            self.handle.flush()

    def close(self):
        if self.handle:
            self.handle.close()
            self.handle = None


def reset_owner(info):
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    info.mtime = 0
    return info


# The fields of a manifest that name the machine or the phone that gave the files. A public
# release carries neutral values (public-open-source spec R8); the font files stay as they are.
NEUTRAL_SOURCE = {"sourceHost": "source-host", "source": "a source device"}
# collect-os-fonts.sh writes "<distribution> <version>, Ubuntu <codename> base" on Linux. The
# distribution of a derivative names the vendor of the source machine, so only the base stays.
DERIVATIVE_OS = re.compile(r"^.+, (Ubuntu \w+ base)$")


def neutral_value(key, value):
    if not isinstance(value, str):
        return neutral_manifest(value)
    if key in NEUTRAL_SOURCE:
        return NEUTRAL_SOURCE[key]
    if key == "sourceOsVersion":
        return DERIVATIVE_OS.sub(r"\1", value)
    return value


def neutral_manifest(data):
    if isinstance(data, dict):
        return {key: neutral_value(key, value) for key, value in data.items()}
    if isinstance(data, list):
        return [neutral_manifest(item) for item in data]
    return data


def add_release_file(tar, path, arcname):
    data = json.loads(path.read_text()) if path.name == "manifest.json" else None
    neutral = neutral_manifest(data)
    if data is None or neutral == data:
        tar.add(path, arcname=arcname, recursive=False, filter=reset_owner)
        return
    body = (json.dumps(neutral, indent=2) + "\n").encode()
    info = reset_owner(tar.gettarinfo(str(path), arcname=arcname))
    info.size = len(body)
    tar.addfile(info, io.BytesIO(body))


def release_pack(store, out, name, part_bytes):
    files = store_files(store)
    if part_bytes <= 0 or part_bytes >= 2**31:
        raise SystemExit(f"font-store: --part-bytes {part_bytes} must be above 0 and under 2147483648")
    out.mkdir(parents=True, exist_ok=True)
    stale = [p for p in out.iterdir() if p.name.startswith(f"{name}.") or p.name == SUMS]
    if stale:
        raise SystemExit(f"font-store: {out} already holds {stale[0].name}; use an empty folder")
    writer = PartWriter(out / f"{name}.tar.gz", part_bytes)
    # mtime 0 and owner 0 make the same store give the same bytes. tarfile writes a second path
    # of one inode as a hardlink, so the hardlinked keys of `unpack` stay small.
    with (
        gzip.GzipFile(fileobj=writer, mode="wb", compresslevel=6, mtime=0) as gz,
        tarfile.open(fileobj=gz, mode="w|", format=tarfile.PAX_FORMAT) as tar,
    ):
        for path in files:
            add_release_file(tar, path, path.relative_to(store).as_posix())
    writer.close()
    parts = [{"file": p.name, "size": p.stat().st_size, "sha256": sha256_file(p)} for p in writer.paths]
    note = {"name": name, "files": len(files), "size": writer.size, "sha256": writer.whole.hexdigest(), "parts": parts}
    note_path = out / f"{name}.json"
    note_path.write_text(json.dumps(note, indent=2) + "\n")
    lines = [f"{part['sha256']}  {part['file']}" for part in parts]
    lines.append(f"{sha256_file(note_path)}  {note_path.name}")
    (out / SUMS).write_text("\n".join(lines) + "\n")
    print(f"font-store: {len(files)} files in {len(parts)} parts, {writer.size} bytes, into {out}")


def read_sums(out):
    path = out / SUMS
    if not path.is_file():
        raise SystemExit(f"font-store: {path} is missing")
    sums = {}
    for number, line in enumerate(path.read_text().splitlines(), 1):
        match = re.fullmatch(r"([0-9a-f]{64})  (\S+)", line)
        if not match:
            raise SystemExit(f"font-store: {SUMS} line {number} is not in sha256sum format")
        sums[match.group(2)] = match.group(1)
    return sums


def checked_note(out, name):
    sums = read_sums(out)
    for file, want in sums.items():
        local = out / file
        if not local.is_file():
            raise SystemExit(f"font-store: {SUMS} names {file}, which {out} lacks")
        got = sha256_file(local)
        if got != want:
            raise SystemExit(f"font-store: {file} has sha256 {got}, {SUMS} says {want}")
    note_name = f"{name}.json"
    if note_name not in sums:
        raise SystemExit(f"font-store: {SUMS} has no line for {note_name}")
    note = json.loads((out / note_name).read_text())
    missing = [part["file"] for part in note["parts"] if part["file"] not in sums]
    if missing:
        raise SystemExit(f"font-store: {SUMS} has no line for {missing[0]}")
    return note


class PartReader:
    """A read-only stream over the parts in order, which also checks the sha256 of the whole."""

    def __init__(self, paths):
        self.paths, self.handle = list(paths), None
        self.whole = hashlib.sha256()

    def read(self, size=-1):
        while True:
            if self.handle is None:
                if not self.paths:
                    return b""
                self.handle = open(self.paths.pop(0), "rb")
            chunk = self.handle.read(size if size and size > 0 else 1 << 20)
            if chunk:
                self.whole.update(chunk)
                return chunk
            self.handle.close()
            self.handle = None


def release_unpack(out, target, name):
    note = checked_note(out, name)
    require_empty(target)
    reader = PartReader(out / part["file"] for part in note["parts"])
    with gzip.GzipFile(fileobj=reader, mode="rb") as gz:
        with tarfile.open(fileobj=gz, mode="r|") as tar:
            tar.extractall(target, filter="data")
        # Read the gzip trailer too, so the whole-file sha256 covers every byte.
        gz.read()
    if reader.whole.hexdigest() != note["sha256"]:
        raise SystemExit(f"font-store: the joined parts do not match the sha256 of {name}.json")
    count = sum(1 for p in target.rglob("*") if p.is_file())
    if count != note["files"]:
        raise SystemExit(f"font-store: {target} holds {count} files, {name}.json says {note['files']}")
    print(f"font-store: unpacked {count} files from {len(note['parts'])} parts into {target}")


def gh(*args):
    done = subprocess.run(["gh", *args], capture_output=True, check=False)
    if done.returncode != 0:
        raise SystemExit(f"font-store: gh {' '.join(args[:3])}: {done.stderr.decode().strip()}")


def release_upload(out, tag, name, repo):
    note = checked_note(out, name)
    files = [out / part["file"] for part in note["parts"]] + [out / f"{name}.json", out / SUMS]
    target = ["--repo", repo] if repo else []
    if subprocess.run(["gh", "release", "view", tag, *target], capture_output=True, check=False).returncode != 0:
        notes = (f"The font store in {len(note['parts'])} parts. Check them with SHA256SUMS, "
                 "then run tools/font-store.py release-unpack.")
        gh("release", "create", tag, *target, "--latest=false", "--title", tag, "--notes", notes)
    gh("release", "upload", tag, *target, "--clobber", *map(str, files))
    print(f"font-store: uploaded {len(files)} files to the release {tag}")


def download(url, dest):
    with urllib.request.urlopen(url, timeout=60) as response, open(dest, "wb") as handle:
        shutil.copyfileobj(response, handle, 1 << 20)


def release_fetch(tag, out, base_url):
    """Download the release files into out. A public release needs no gh login."""
    require_empty(out)
    download(f"{base_url}/{tag}/{SUMS}", out / SUMS)
    for file in read_sums(out):
        if Path(file).name != file or file in (".", ".."):
            raise SystemExit(f"font-store: {SUMS} of {tag} names {file}, which is not a file name")
        download(f"{base_url}/{tag}/{file}", out / file)
    print(f"font-store: downloaded the release {tag} from {base_url} into {out}")


def fetch(commit, target, base_url, remote):
    tag = f"fonts-{commit}"
    require_empty(target)
    # The parts sit beside the target, so a small tmpfs /tmp does not have to hold them.
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".font-parts-") as tmp:
        try:
            release_fetch(tag, Path(tmp), base_url)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            print(f"font-store: cannot download the release {tag} from {base_url} ({error}); "
                  f"unpacks the commit from the git remote {remote}", file=sys.stderr)
            unpack(commit, target, remote)
            return
        release_unpack(Path(tmp), target, tag)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    p_pack = sub.add_parser("pack")
    p_pack.add_argument("store", type=Path)
    p_pack.add_argument("--parent", default="", help="the fonts commit to build on")
    p_pack.add_argument("--batch-bytes", type=int, default=1_200_000_000)
    p_unpack = sub.add_parser("unpack")
    p_unpack.add_argument("commit")
    p_unpack.add_argument("dir", type=Path)
    p_unpack.add_argument("--remote", default="origin", help="the git remote or URL that holds the commit")
    p_check = sub.add_parser("check")
    p_check.add_argument("commit")
    p_check.add_argument("store", type=Path)
    p_rpack = sub.add_parser("release-pack")
    p_rpack.add_argument("store", type=Path)
    p_rpack.add_argument("out", type=Path)
    p_rpack.add_argument("--name", default="fonts")
    p_rpack.add_argument("--part-bytes", type=int, default=RELEASE_PART_BYTES)
    p_runpack = sub.add_parser("release-unpack")
    p_runpack.add_argument("out", type=Path)
    p_runpack.add_argument("dir", type=Path)
    p_runpack.add_argument("--name", default="fonts")
    p_rupload = sub.add_parser("release-upload")
    p_rupload.add_argument("out", type=Path)
    p_rupload.add_argument("tag")
    p_rupload.add_argument("--name", default="fonts")
    p_rupload.add_argument("--repo", default="", help="owner/repo; default the repository of the checkout")
    base_help = f"the URL that holds <tag>/<file>; default the releases of {RELEASE_REPO}"
    p_rfetch = sub.add_parser("release-fetch")
    p_rfetch.add_argument("tag")
    p_rfetch.add_argument("out", type=Path)
    p_rfetch.add_argument("--base-url", default="", help=base_help)
    p_fetch = sub.add_parser("fetch")
    p_fetch.add_argument("commit")
    p_fetch.add_argument("dir", type=Path)
    p_fetch.add_argument("--base-url", default="", help=base_help)
    p_fetch.add_argument("--remote", default="origin", help="the git remote or URL for the fallback")
    args = parser.parse_args(argv)
    base_url = getattr(args, "base_url", "") or f"https://github.com/{RELEASE_REPO}/releases/download"
    if args.command == "pack":
        pack(args.store.resolve(), args.batch_bytes, args.parent)
    elif args.command == "unpack":
        unpack(args.commit, args.dir.resolve(), args.remote)
    elif args.command == "release-pack":
        release_pack(args.store.resolve(), args.out.resolve(), args.name, args.part_bytes)
    elif args.command == "release-unpack":
        release_unpack(args.out.resolve(), args.dir.resolve(), args.name)
    elif args.command == "release-upload":
        release_upload(args.out.resolve(), args.tag, args.name, args.repo)
    elif args.command == "release-fetch":
        release_fetch(args.tag, args.out.resolve(), base_url.rstrip("/"))
    elif args.command == "fetch":
        fetch(args.commit, args.dir.resolve(), base_url.rstrip("/"), args.remote)
    else:
        return check(args.commit, args.store.resolve())
    return 0


if __name__ == "__main__":
    sys.exit(main())
