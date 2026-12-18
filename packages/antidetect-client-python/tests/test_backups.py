"""Session.backup, Session.list_backups, Client.backup_job and their fakes (live-backup 2.7)."""

from __future__ import annotations

import httpx
import pytest

from antidetect_client_python import (
    AntidetectError,
    Client,
    DiskFull,
    LiveCopyLocked,
    LiveCopyTorn,
    ProfileBusy,
    Session,
    TimeoutError,
    backups,
)
from antidetect_client_python.testing import FakeClient, FakeSession


def job(state: str, error: str | None = None) -> dict:
    return {"id": "job-1", "kind": "backup", "profileId": "p 1", "state": state, "bytesDone": 0,
            "bytesTotal": 0, "path": None, "size": None, "error": error,
            "startedAt": "2026-12-15T10:00:00.000Z", "finishedAt": None}


START = ("POST", "/api/profiles/p%201/backups")
JOB = ("GET", "/api/transfer-jobs/job-1")
BACKUP = {"id": "backup-1", "profileId": "p 1", "profileName": "Daily", "path": "/b/1.adbackup",
          "size": 2048, "kind": "manual", "live": True, "createdAt": "2026-12-15T10:00:00.000Z"}


def stub_session(answers: dict[tuple[str, str], list[httpx.Response]]):
    """A Session and a Client over a mock daemon. Each route plays its answers in order, and
    the last one repeats."""
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        request.read()
        seen.append(request)
        queue = answers[(request.method, request.url.raw_path.decode())]
        return queue.pop(0) if len(queue) > 1 else queue[0]

    client = Client("http://127.0.0.1:1")
    client._transport._http = httpx.Client(
        base_url="http://127.0.0.1:1", transport=httpx.MockTransport(answer)
    )
    return client, Session(client._transport, "p 1", False), seen


@pytest.fixture(autouse=True)
def fast_poll(monkeypatch):
    monkeypatch.setattr(backups, "POLL_INTERVAL_S", 0.01)


def test_backup_waits_for_the_job_and_returns_it_done():
    client, session, seen = stub_session({
        START: [httpx.Response(202, json={"job": job("running")})],
        JOB: [httpx.Response(200, json=job("running")),
                                              httpx.Response(200, json=job("done"))],
    })
    with client:
        assert session.backup() == job("done")
    assert [(request.method, request.url.raw_path) for request in seen] == [
        ("POST", b"/api/profiles/p%201/backups"),
        ("GET", b"/api/transfer-jobs/job-1"),
        ("GET", b"/api/transfer-jobs/job-1"),
    ]


def test_backup_without_wait_returns_the_running_job_and_backup_job_reads_it():
    client, session, seen = stub_session({
        START: [httpx.Response(202, json={"job": job("running")})],
        JOB: [httpx.Response(200, json=job("done"))],
    })
    with client:
        assert session.backup(wait=False) == job("running")
        assert client.backup_job("job-1") == job("done")
    assert len(seen) == 2


@pytest.mark.parametrize(
    ("error", "cls", "code"),
    [
        ("live_copy_torn: Default/Cookies failed the SQLite check 3 times", LiveCopyTorn,
         "live_copy_torn"),
        ("live_copy_locked: Default/History was locked in 3 tries (EBUSY)", LiveCopyLocked,
         "live_copy_locked"),
        ("disk_full", DiskFull, "disk_full"),
        ("the archive could not be written", AntidetectError, "backup_failed"),
    ],
)
def test_a_failed_job_raises_the_error_of_its_code(error, cls, code):
    client, session, _ = stub_session({
        START: [httpx.Response(202, json={"job": job("running")})],
        JOB: [httpx.Response(200, json=job("failed", error))],
    })
    with client, pytest.raises(cls) as caught:
        session.backup()
    assert caught.value.code == code
    assert error in caught.value.message


def test_a_refused_backup_raises_profile_busy():
    client, session, _ = stub_session({
        START: [httpx.Response(
            409, json={"code": "profile_busy", "message": "busy with a running restore"})],
    })
    with client, pytest.raises(ProfileBusy) as caught:
        session.backup()
    assert caught.value.status == 409


def test_a_wait_past_the_timeout_raises_timeout():
    client, session, _ = stub_session({
        START: [httpx.Response(202, json={"job": job("running")})],
        JOB: [httpx.Response(200, json=job("running"))],
    })
    with client, pytest.raises(TimeoutError, match="job-1 still runs after 0.05 s"):
        session.backup(timeout=0.05)


def test_list_backups_reads_the_backups_of_the_profile():
    client, session, seen = stub_session({
        ("GET", "/api/backups?profileId=p+1"): [httpx.Response(200, json=[BACKUP])],
    })
    with client:
        assert session.list_backups() == [BACKUP]
    assert seen[0].url.params["profileId"] == "p 1"


def test_the_fake_session_backs_up_and_lists_and_the_fake_client_reads_the_job():
    fake = FakeClient()
    session = fake.open("p1")
    done = session.backup()
    assert done["state"] == "done"
    assert session.list_backups()[0]["live"] is True
    assert fake.backup_job(done["id"]) == done
    session.close()
    session.backup(wait=False)
    assert [entry["live"] for entry in session.list_backups()] == [False, True]
    with pytest.raises(AntidetectError, match="no transfer job job-none"):
        fake.backup_job("job-none")
    assert ("backup", {"wait": True, "timeout": 600.0}) in session.calls


def test_the_fake_session_raises_a_scripted_failed_job_only_with_wait():
    session = FakeSession()
    session.answer("backup", job("failed", "live_copy_torn: Default/History"))
    with pytest.raises(LiveCopyTorn):
        session.backup()
    assert session.backup(wait=False)["state"] == "failed"
