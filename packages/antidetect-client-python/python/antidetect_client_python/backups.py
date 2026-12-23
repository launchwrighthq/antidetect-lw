"""Profile backups over the backup routes of the core (live-backup spec 2.7).

A running profile backs up live and keeps running. A wait polls GET /api/transfer-jobs/:id once a
second until the job ends, and a failed job raises the error class of the code in its error field.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable
from urllib.parse import quote, urlencode

from .errors import AntidetectError, TimeoutError, error_for
from .transport import Transport

POLL_INTERVAL_S = 1.0
# The core writes a job error as "<code>" or "<code>: <detail>", or as a bare message.
_JOB_ERROR = re.compile(r"^([a-z][a-z0-9_]*)(?::|$)")


def back_up(transport: Transport, profile_id: str, wait: bool, timeout: float) -> dict:
    answer = transport.request("POST", f"/api/profiles/{quote(profile_id, safe='')}/backups")
    job = started_job(answer, "backup")
    return wait_for_job(lambda: read_job(transport, job["id"]), job, timeout) if wait else job


def started_job(answer: object, kind: str) -> dict:
    """The job of a { job } answer that starts an export or a backup."""
    if not isinstance(answer, dict) or not isinstance(answer.get("job"), dict):
        raise AntidetectError("bad_response", f"the {kind} start is {answer!r:.200}")
    return answer["job"]


def list_backups(transport: Transport, profile_id: str) -> list[dict]:
    backups = transport.request("GET", f"/api/backups?{urlencode({'profileId': profile_id})}")
    if not isinstance(backups, list):
        raise AntidetectError("bad_response", f"the backup list is {backups!r:.200}")
    return backups


def read_job(transport: Transport, job_id: str) -> dict:
    job = transport.request("GET", f"/api/transfer-jobs/{quote(job_id, safe='')}")
    if not isinstance(job, dict) or not isinstance(job.get("state"), str):
        raise AntidetectError("bad_response", f"the job is {job!r:.200}")
    return job


def wait_for_job(read: Callable[[], dict], job: dict, timeout: float) -> dict:
    """Poll until the job leaves state running. A failed job raises; timeout is in seconds."""
    deadline = time.monotonic() + timeout
    while job["state"] == "running":
        if time.monotonic() >= deadline:
            message = f"{_kind(job)} job {job['id']} still runs after {timeout} s"
            raise TimeoutError("timeout", message)
        time.sleep(POLL_INTERVAL_S)
        job = read()
    if job["state"] == "failed":
        raise job_error(job)
    return job


def job_error(job: dict) -> AntidetectError:
    error = job.get("error") or ""
    match = _JOB_ERROR.match(error)
    kind = _kind(job)
    code = match.group(1) if match else f"{kind}_failed"
    return error_for(code, f"{kind} job {job['id']} failed: {error}", None)


def _kind(job: dict) -> str:
    kind = job.get("kind")
    return kind if isinstance(kind, str) and kind else "backup"
