"""Thin adapter over `gh` and `git` for the engine release watch.

Tests replace it with a recorded fake that has the same methods. Every failed command raises
CommandError with the command and its stderr.
"""

import json
import os
import subprocess
import tempfile

from release_issue import ISSUE_LABEL, branch_name
from release_versions import is_version

BUILD_WORKFLOW = "engine-build.yml"
TAG_FILE = "engine/build/CHROMIUM_TAG"
RELEASE_TAG_PREFIX = "engine-v"
BRANCH_REF_PREFIX = "refs/heads/engine-release/"
LIST_LIMIT = "500"


class CommandError(RuntimeError):
    """A `gh` or `git` command failed."""


class GitHub:
    def __init__(self, repo_dir, runner=subprocess.run, remote="origin"):
        self.repo_dir = repo_dir
        self.remote = remote
        self._runner = runner

    def _run(self, args, stdin=None, env=None):
        result = self._runner(
            args, cwd=self.repo_dir, input=stdin, env=env, capture_output=True, text=True,
        )
        if result.returncode != 0:
            raise CommandError(f"{' '.join(args)}: exit {result.returncode}: {result.stderr.strip()}")
        return result.stdout

    def run_gh(self, args, stdin=None):
        return self._run(["gh", *args], stdin=stdin)

    def _git(self, args, stdin=None, env=None):
        return self._run(["git", *args], stdin=stdin, env=env)

    def published_versions(self):
        rows = json.loads(self.run_gh(
            ["release", "list", "--exclude-drafts", "--limit", LIST_LIMIT, "--json", "tagName,isDraft"]
        ))
        versions = []
        for row in rows:
            tag = row["tagName"]
            rest = tag[len(RELEASE_TAG_PREFIX):]
            if not row["isDraft"] and tag.startswith(RELEASE_TAG_PREFIX) and is_version(rest):
                versions.append(rest)
        return versions

    def release_branches(self):
        """Return {version: head sha} of every remote `engine-release/<version>` branch."""
        out = self._git(["ls-remote", "--heads", self.remote, f"{BRANCH_REF_PREFIX}*"])
        branches = {}
        for line in out.splitlines():
            sha, ref = line.split("\t", 1)
            version = ref[len(BRANCH_REF_PREFIX):]
            if is_version(version):
                branches[version] = sha
        return branches

    def fetch_main(self):
        self._git(["fetch", "--quiet", self.remote, "main"])

    def main_chromium_tag(self):
        return self._git(["show", f"{self.remote}/main:{TAG_FILE}"]).strip()

    def create_release_branch(self, version):
        """Commit CHROMIUM_TAG=<version> onto origin/main and push it as the release branch.

        A temporary index keeps the working tree, the index and every local ref untouched.
        """
        base = self._git(["rev-parse", f"{self.remote}/main"]).strip()
        with tempfile.TemporaryDirectory() as scratch:
            env = dict(os.environ, GIT_INDEX_FILE=os.path.join(scratch, "index"))
            self._git(["read-tree", base], env=env)
            blob = self._git(["hash-object", "-w", "--stdin"], stdin=f"{version}\n").strip()
            self._git(["update-index", "--add", "--cacheinfo", f"100644,{blob},{TAG_FILE}"], env=env)
            tree = self._git(["write-tree"], env=env).strip()
        message = f"chore(engine): set the Chromium tag to {version}\n"
        commit = self._git(["commit-tree", tree, "-p", base, "-F", "-"], stdin=message).strip()
        self._git(["push", self.remote, f"{commit}:refs/heads/{branch_name(version)}"])
        return commit

    def find_issue(self, title):
        rows = json.loads(self.run_gh([
            "issue", "list", "--state", "all", "--label", ISSUE_LABEL, "--search", f'"{title}" in:title',
            "--limit", "50", "--json", "number,title,state,url",
        ]))
        matches = [row for row in rows if row["title"] == title]
        matches.sort(key=lambda row: (row["state"] != "OPEN", row["number"]))
        return matches[0] if matches else None

    def _ensure_label(self):
        rows = json.loads(self.run_gh(["label", "list", "--search", ISSUE_LABEL, "--json", "name"]))
        if not any(row["name"] == ISSUE_LABEL for row in rows):
            self.run_gh([
                "label", "create", ISSUE_LABEL, "--color", "5319e7",
                "--description", "Engine release routine",
            ])

    def create_issue(self, title, body):
        self._ensure_label()
        url = self.run_gh(
            ["issue", "create", "--title", title, "--label", ISSUE_LABEL, "--body-file", "-"], stdin=body,
        ).strip()
        return {"number": int(url.rsplit("/", 1)[-1]), "title": title, "state": "OPEN", "url": url}

    def edit_issue(self, number, body):
        self.run_gh(["issue", "edit", str(number), "--body-file", "-"], stdin=body)

    def close_issue(self, number, comment):
        self.run_gh(["issue", "close", str(number), "--reason", "not planned", "--comment", comment])

    def runs_for_commit(self, sha):
        return json.loads(self.run_gh([
            "run", "list", "--workflow", BUILD_WORKFLOW, "--commit", sha, "--limit", "20",
            "--json", "databaseId,status,conclusion,headBranch,url",
        ]))

    def dispatch_build(self, version):
        self.run_gh([
            "workflow", "run", BUILD_WORKFLOW, "--ref", branch_name(version),
            "-f", "target=all", "-f", f"version={version}", "-f", "run_ninja=true",
            "-f", "build_profile=release",
        ])

    def download_release(self, version, dest):
        self.run_gh(["release", "download", f"{RELEASE_TAG_PREFIX}{version}", "--dir", dest])
