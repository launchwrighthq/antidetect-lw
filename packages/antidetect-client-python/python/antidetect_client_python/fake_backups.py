"""The backups and exports of a FakeSession. Each backup ends at once as a done job and a manual
backup, live while the session is open. Each export ends at once as a done job.
FakeClient.backup_job reads the jobs."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

FAKE_BACKUP_SIZE = 4096


class FakeBackups:
    def __init__(self) -> None:
        self.jobs: dict[str, dict[str, Any]] = {}
        self.entries: list[dict[str, Any]] = []

    def back_up(self, profile_id: str, live: bool) -> dict[str, Any]:
        number = len(self.jobs) + 1
        job = self._done_job(profile_id, "backup", f"/fake-backups/{profile_id}/{number}.adbackup")
        at = job["finishedAt"]
        self.entries.insert(0, {
            "id": f"{profile_id}-backup-{number}", "profileId": profile_id,
            "profileName": profile_id, "path": job["path"], "size": FAKE_BACKUP_SIZE,
            "kind": "manual", "live": live, "createdAt": at,
        })
        return dict(job)

    def export(self, profile_id: str) -> dict[str, Any]:
        number = len(self.jobs) + 1
        path = f"/fake-exports/{profile_id}/{number}.adprofile"
        return self._done_job(profile_id, "export", path)

    def _done_job(self, profile_id: str, kind: str, path: str) -> dict[str, Any]:
        number = len(self.jobs) + 1
        at = datetime.now(UTC).isoformat().replace("+00:00", "Z")
        job = {
            "id": f"{profile_id}-{kind}-job-{number}", "kind": kind, "profileId": profile_id,
            "state": "done", "bytesDone": FAKE_BACKUP_SIZE, "bytesTotal": FAKE_BACKUP_SIZE,
            "path": path, "size": FAKE_BACKUP_SIZE, "error": None, "startedAt": at,
            "finishedAt": at,
        }
        self.jobs[job["id"]] = job
        return dict(job)
