#!/usr/bin/env python3
"""The engine release assets, the publish gate and the publish step (spec 2.6, 2.7).

A draft release engine-v<version> holds, per green target:
  antidetect-engine-<version>-<target>.tar.gz, one SHA256SUMS line,
  engine-<target>.json (the engine.json manifest) and checks-<target>.json
  (one JSON line {"check", "result"} per check that ran on that target).

  release_publish.py attach --version V --target T --out-dir DIR --binary B --commit SHA
                            --schedule JSON --work-dir DIR [--checks FILE]
  release_publish.py pack   the same arguments; it writes the files to --work-dir and calls no GitHub
  release_publish.py check <version> --repo-dir DIR --assets-dir DIR
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

import release_files

GATE_TARGET = "linux-x64"
GATING_CHECKS = ("verify-spoof", "verify-hide-extensions", "verify-mobile-viewport", "verify-geolocation",
                 "verify-automation", "verify-extension-automation", "verify-release", "verify-hardware")
HARDWARE = "verify-hardware"
RESULTS_DIR = "engine/build/hardware-probe/results"
TOTALS = re.compile(r"^TOTALS (\{.*?\})", re.M)


def tarball_name(version, target):
    return f"antidetect-engine-{version}-{target}.tar.gz"


def manifest_name(target):
    return f"engine-{target}.json"


def checks_name(target):
    return f"checks-{target}.json"


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def read_checks(path):
    """Return {check: result} from a JSON Lines checks file; a later line wins."""
    results = {}
    with open(path, encoding="utf-8") as handle:
        for number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            row = json.loads(line)
            if not isinstance(row, dict) or "check" not in row or "result" not in row:
                raise ValueError(f"{path} line {number} is not a {{check, result}} object")
            results[row["check"]] = row["result"]
    return results


def git(repo_dir, *args):
    return subprocess.run(["git", "-C", repo_dir, *args], capture_output=True, text=True)


def hardware_result(repo_dir, version):
    """The verify-hardware result from a results file on origin/main, or None.

    The hardware check runs by hand on a Windows machine (Q4, A3), and
    its report lands as <date>-<os>-<version>.txt with a TOTALS {"PASS": n, "FAIL": m} line.
    """
    listing = git(repo_dir, "ls-tree", "--name-only", "origin/main", RESULTS_DIR + "/")
    names = [n for n in listing.stdout.splitlines() if n.endswith(f"-{version}.txt")]
    if not names:
        return None, f"no {RESULTS_DIR}/<date>-<os>-{version}.txt on origin/main"
    text = git(repo_dir, "show", f"origin/main:{names[-1]}").stdout
    match = TOTALS.search(text)
    if not match:
        return "fail", f"{names[-1]} holds no TOTALS line"
    totals = json.loads(match.group(1))
    if totals.get("FAIL", 1) != 0 or not totals.get("PASS"):
        return "fail", f"{names[-1]} TOTALS {match.group(1)}"
    return "pass", names[-1]


def commit_refusals(version, repo_dir, assets_dir):
    path = os.path.join(assets_dir, manifest_name(GATE_TARGET))
    if not os.path.isfile(path):
        return [f"{manifest_name(GATE_TARGET)} is missing from the draft, so the built commit is unknown"]
    with open(path, encoding="utf-8") as handle:
        manifest = json.load(handle)
    out = []
    if manifest.get("version") != version:
        out.append(f"{manifest_name(GATE_TARGET)} names version {manifest.get('version')}, not {version}")
    fetched = git(repo_dir, "fetch", "--quiet", "origin", "main")
    if fetched.returncode != 0:
        return out + [f"git fetch origin main failed: {fetched.stderr.strip()}"]
    commit = manifest.get("commit", "")
    if git(repo_dir, "merge-base", "--is-ancestor", commit, "origin/main").returncode != 0:
        out.append(f"the built commit {commit} is not an ancestor of origin/main")
    return out


def check_refusals(version, repo_dir, assets_dir):
    path = os.path.join(assets_dir, checks_name(GATE_TARGET))
    if not os.path.isfile(path):
        return [f"{checks_name(GATE_TARGET)} is missing from the draft"]
    results = read_checks(path)
    out = []
    for check in GATING_CHECKS:
        result, detail = results.get(check), None
        if result is None and check == HARDWARE:
            result, detail = hardware_result(repo_dir, version)
        if result is None:
            out.append(f"{checks_name(GATE_TARGET)} lacks the gating check {check}"
                       + (f" ({detail})" if detail else ""))
        elif result != "pass":
            out.append(f"the gating check {check} reports {result}" + (f" ({detail})" if detail else ""))
    return out


def checksum_refusals(version, assets_dir):
    path = os.path.join(assets_dir, "SHA256SUMS")
    if not os.path.isfile(path):
        return ["SHA256SUMS is missing from the draft"]
    out, listed = [], set()
    with open(path, encoding="utf-8") as handle:
        for number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            fields = line.split(None, 1)
            if len(fields) != 2 or not re.fullmatch(r"[0-9a-f]{64}", fields[0]):
                out.append(f"SHA256SUMS line {number} is not in sha256sum format")
                continue
            # sha256sum marks a binary-mode name with a leading asterisk.
            want, name = fields[0], fields[1].strip().lstrip("*")
            listed.add(name)
            tarball = os.path.join(assets_dir, name)
            if not os.path.isfile(tarball):
                out.append(f"SHA256SUMS names {name}, which the draft lacks")
                continue
            got = sha256_file(tarball)
            if got != want:
                out.append(f"{name} has sha256 {got}, SHA256SUMS says {want}")
    if tarball_name(version, GATE_TARGET) not in listed:
        out.append(f"SHA256SUMS has no line for {tarball_name(version, GATE_TARGET)}")
    return out


def check_publish(version, repo_dir, assets_dir):
    """Return one refusal per missing or failed publish condition; an empty list allows publish."""
    return (commit_refusals(version, repo_dir, assets_dir) + check_refusals(version, repo_dir, assets_dir)
            + checksum_refusals(version, assets_dir))


def publish(version, gh):
    """Turn the draft engine-v<version> final through the gh adapter (release_github.GitHub)."""
    gh.run_gh(["release", "edit", f"engine-v{version}", "--draft=false"])


def build_manifest(version, target, binary, binary_path, commit, schedule, checks):
    return {
        "version": version,
        "major": int(version.split(".")[0]),
        "target": target,
        "binary": binary,
        "sha256": sha256_file(binary_path),
        "commit": commit,
        "stableDate": schedule["stableDate"],
        "nextStableDate": schedule["nextStableDate"],
        "checks": {check: checks.get(check, "pending") for check in GATING_CHECKS},
    }


def run(cmd):
    done = subprocess.run(cmd, capture_output=True, text=True)
    if done.returncode != 0:
        raise RuntimeError(f"{' '.join(cmd)}: exit {done.returncode}: {done.stderr.strip()}")
    return done.stdout


def release_info(gh, tag, commit):
    """View the release `tag`, creating it as a draft at `commit` when it does not exist."""
    view = ["release", "view", tag, "--json", "isDraft,targetCommitish,assets"]
    try:
        return json.loads(gh.run_gh(view))
    except RuntimeError:
        # A target that finishes at the same time may create it first.
        try:
            gh.run_gh(["release", "create", tag, "--draft", "--target", commit, "--title",
                       "Engine " + tag.removeprefix("engine-v"), "--notes",
                       "Unsigned engine build. release_watch.py publish turns this draft final."])
        except RuntimeError as error:
            sys.stderr.write(f"release create {tag}: {error}; viewing it again\n")
        return json.loads(gh.run_gh(view))


def merged_sums(old_text, tarball, digest):
    lines = [line for line in old_text.splitlines()
             if line.strip() and line.split(None, 1)[-1].strip().lstrip("*") != tarball]
    return "\n".join(lines + [f"{digest}  {tarball}"]) + "\n"


STAGERS = {"linux": release_files.stage, "mac": release_files.stage_mac, "windows": release_files.stage_windows}


def pack(version, target, out_dir, binary, commit, schedule, checks_path, work_dir, old_sums=""):
    """Stage one target and write its tarball, engine-<target>.json, its checks and SHA256SUMS
    (the lines of `old_sums` for the other targets, then this one) into work_dir. Returns the
    manifest and the written paths."""
    checks = read_checks(checks_path) if checks_path and os.path.isfile(checks_path) else {}
    root = out_dir
    stager = STAGERS.get(target.split("-")[0])
    if stager:
        root = os.path.join(work_dir, f"stage-{target}")
        shutil.rmtree(root, ignore_errors=True)
        stager(out_dir, binary, root)
    manifest = build_manifest(version, target, binary, os.path.join(root, binary), commit, schedule, checks)
    manifest_text = json.dumps(manifest, indent=2) + "\n"
    for path in (os.path.join(root, "engine.json"), os.path.join(work_dir, manifest_name(target))):
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(manifest_text)
    tarball = os.path.join(work_dir, tarball_name(version, target))
    # thinlto-cache is the link cache of an official build: 5 GB at Chrome 141, which puts the
    # tarball over the 2 GB limit of a GitHub release asset.
    run(["tar", "-czf", tarball, "--exclude=obj", "--exclude=gen", "--exclude=thinlto-cache", "-C", root, "."])
    sums_path = os.path.join(work_dir, "SHA256SUMS")
    with open(sums_path, "w", encoding="utf-8") as handle:
        handle.write(merged_sums(old_sums, tarball_name(version, target), sha256_file(tarball)))
    files = [tarball, sums_path, os.path.join(work_dir, manifest_name(target))]
    if checks:
        checks_copy = os.path.join(work_dir, checks_name(target))
        shutil.copyfile(checks_path, checks_copy)
        files.append(checks_copy)
    return manifest, files


def attach(version, target, out_dir, binary, commit, schedule, checks_path, gh, work_dir):
    """Add the tarball, its SHA256SUMS line, engine-<target>.json and the checks of one green
    target to the release engine-v<version> (spec 2.6). The release is created as a draft at
    `commit` when missing; a release at another commit refuses the assets."""
    tag = f"engine-v{version}"
    info = release_info(gh, tag, commit)
    if info.get("targetCommitish") != commit:
        raise RuntimeError(f"{tag} is at commit {info.get('targetCommitish')}, this build is {commit}")
    old = ""
    if "SHA256SUMS" in [asset["name"] for asset in info.get("assets", [])]:
        gh.run_gh(["release", "download", tag, "-p", "SHA256SUMS", "-D", work_dir, "--clobber"])
        with open(os.path.join(work_dir, "SHA256SUMS"), encoding="utf-8") as handle:
            old = handle.read()
    manifest, files = pack(version, target, out_dir, binary, commit, schedule, checks_path, work_dir, old)
    gh.run_gh(["release", "upload", tag, *files, "--clobber"])
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    attach_cmd = sub.add_parser("attach", help="add one green target to the release engine-v<version>")
    pack_cmd = sub.add_parser("pack", help="write the release files of one target to --work-dir only")
    for command in (attach_cmd, pack_cmd):
        for name in ("version", "target", "out-dir", "binary", "commit", "schedule", "work-dir"):
            command.add_argument("--" + name, required=True)
        command.add_argument("--checks", help="the checks file of this target, when checks ran")
    check = sub.add_parser("check", help="print the publish refusals of a downloaded draft")
    check.add_argument("version")
    check.add_argument("--repo-dir", required=True)
    check.add_argument("--assets-dir", required=True)
    args = parser.parse_args(argv)
    if args.command == "attach":
        from release_github import GitHub

        manifest = attach(args.version, args.target, args.out_dir, args.binary, args.commit,
                          json.loads(args.schedule), args.checks, GitHub(os.getcwd()), args.work_dir)
        print(json.dumps(manifest, indent=2))
        return 0
    if args.command == "pack":
        manifest, _ = pack(args.version, args.target, args.out_dir, args.binary, args.commit,
                           json.loads(args.schedule), args.checks, args.work_dir)
        print(json.dumps(manifest, indent=2))
        return 0
    refusals = check_publish(args.version, args.repo_dir, args.assets_dir)
    for refusal in refusals:
        print("refused: " + refusal)
    return 1 if refusals else 0


if __name__ == "__main__":
    sys.exit(main())
