"""Session.export, Client.import_profile and their fakes."""

from __future__ import annotations

import os
import stat

import httpx
import pytest

from antidetect_client_python import (
    AntidetectError,
    Client,
    ExportFileMissing,
    LiveCopyTorn,
    NotAProfileFile,
    PassphraseTooShort,
    ProfileExists,
    Session,
    WrongPassphrase,
    backups,
)
from antidetect_client_python.testing import FakeClient, FakeSession

PASSPHRASE = "correct horse battery"
START = ("POST", "/api/profiles/p%201/export")
JOB = ("GET", "/api/transfer-jobs/job-1")
FILE = ("GET", "/api/transfer-jobs/job-1/file")
IMPORT = ("POST", "/api/profiles/import")
PREVIEW = {"profileId": "p 1", "profileName": "Daily", "keyKind": "passphrase",
           "clash": {"state": "free", "existingName": None, "running": False}}
REPORT = {**PREVIEW, "restoredId": "p 1", "restoredName": "Daily", "onClash": None}


def job(state: str, error: str | None = None) -> dict:
    return {"id": "job-1", "kind": "export", "profileId": "p 1", "state": state, "bytesDone": 0,
            "bytesTotal": 0, "path": "/exports/Daily.adprofile" if state == "done" else None,
            "size": None, "error": error, "startedAt": "2026-12-23T10:00:00.000Z",
            "finishedAt": None}


def stub_session(answers: dict[tuple[str, str], list[httpx.Response]]):
    """A Session and a Client over a mock daemon. Each route plays its answers in order, and the
    last one repeats."""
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


def test_export_sends_the_passphrase_waits_and_returns_the_done_job():
    client, session, seen = stub_session({
        START: [httpx.Response(202, json={"job": job("running")})],
        JOB: [httpx.Response(200, json=job("running")), httpx.Response(200, json=job("done"))],
    })
    with client:
        assert session.export(PASSPHRASE, include_secrets=False) == job("done")
    assert [(request.method, request.url.raw_path) for request in seen] == [
        ("POST", b"/api/profiles/p%201/export"),
        ("GET", b"/api/transfer-jobs/job-1"),
        ("GET", b"/api/transfer-jobs/job-1"),
    ]
    assert seen[0].read() == b'{"passphrase":"correct horse battery","includeSecrets":false}'


def test_export_without_wait_returns_the_running_job_and_backup_job_reads_it():
    client, session, seen = stub_session({
        START: [httpx.Response(202, json={"job": job("running")})],
        JOB: [httpx.Response(200, json=job("done"))],
    })
    with client:
        assert session.export(PASSPHRASE, wait=False) == job("running")
        assert client.backup_job("job-1") == job("done")
    assert len(seen) == 2


def test_export_downloads_the_done_file_with_mode_0600(tmp_path):
    client, session, seen = stub_session({
        START: [httpx.Response(202, json={"job": job("done")})],
        FILE: [httpx.Response(200, content=b"archive bytes",
                              headers={"Content-Type": "application/octet-stream"})],
    })
    target = tmp_path / "Daily.adprofile"
    with client:
        assert session.export(PASSPHRASE, download_to=target)["state"] == "done"
    assert target.read_bytes() == b"archive bytes"
    if os.name == "posix":
        assert stat.S_IMODE(target.stat().st_mode) == 0o600
    assert seen[-1].url.raw_path == b"/api/transfer-jobs/job-1/file"


def test_a_missing_export_file_raises_and_leaves_no_partial_file(tmp_path):
    client, session, _ = stub_session({
        START: [httpx.Response(202, json={"job": job("done")})],
        FILE: [httpx.Response(404, json={"code": "export_file_missing", "message": "gone"})],
    })
    target = tmp_path / "Daily.adprofile"
    with client, pytest.raises(ExportFileMissing):
        session.export(PASSPHRASE, download_to=target)
    assert not target.exists()


def test_download_to_without_wait_is_an_error(tmp_path):
    client, session, seen = stub_session({})
    with client, pytest.raises(ValueError, match="download_to needs wait=True"):
        session.export(PASSPHRASE, wait=False, download_to=tmp_path / "x.adprofile")
    assert seen == []


@pytest.mark.parametrize(
    ("error", "cls", "code"),
    [
        ("live_copy_torn: Default/Cookies failed the SQLite check 3 times", LiveCopyTorn,
         "live_copy_torn"),
        ("the archive could not be written", AntidetectError, "export_failed"),
    ],
)
def test_a_failed_export_job_raises_the_error_of_its_code(error, cls, code):
    client, session, _ = stub_session({
        START: [httpx.Response(202, json={"job": job("running")})],
        JOB: [httpx.Response(200, json=job("failed", error))],
    })
    with client, pytest.raises(cls) as caught:
        session.export(PASSPHRASE)
    assert caught.value.code == code
    assert caught.value.message == f"export job job-1 failed: {error}"


def test_a_short_passphrase_raises_passphrase_too_short():
    client, session, _ = stub_session({
        START: [httpx.Response(
            422, json={"code": "passphrase_too_short", "message": "12 characters or more"})],
    })
    with client, pytest.raises(PassphraseTooShort):
        session.export("short")


def multipart_order(body: bytes) -> list[str]:
    names = []
    for part in body.split(b"Content-Disposition: form-data; name=\"")[1:]:
        names.append(part.split(b'"', 1)[0].decode())
    return names


def test_import_streams_the_fields_before_the_file(tmp_path):
    archive = tmp_path / "Daily.adprofile"
    archive.write_bytes(b"encrypted archive")
    client, _, seen = stub_session({IMPORT: [httpx.Response(201, json=REPORT)]})
    with client:
        assert client.import_profile(archive, passphrase=PASSPHRASE, on_clash="copy") == REPORT
    body = seen[0].read()
    assert seen[0].headers["content-type"].startswith("multipart/form-data; boundary=")
    assert multipart_order(body) == ["passphrase", "preview", "onClash", "file"]
    assert b"correct horse battery" in body
    assert b'filename="Daily.adprofile"' in body
    assert b"encrypted archive" in body


def test_import_preview_sends_the_recovery_key_and_returns_the_preview(tmp_path):
    archive = tmp_path / "Daily.adbackup"
    archive.write_bytes(b"x")
    client, _, seen = stub_session({IMPORT: [httpx.Response(200, json=PREVIEW)]})
    with client:
        assert client.import_profile(archive, recovery_key="AAAA-BBBB", preview=True) == PREVIEW
    body = seen[0].read()
    assert multipart_order(body) == ["recoveryKey", "preview", "file"]
    assert b"\r\n\r\ntrue\r\n" in body


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({}, "passphrase or recovery_key"),
        ({"passphrase": PASSPHRASE, "recovery_key": "K"}, "passphrase or recovery_key"),
        ({"passphrase": PASSPHRASE, "on_clash": "merge"}, "on_clash must be one of"),
    ],
)
def test_import_refuses_bad_arguments_before_any_request(tmp_path, kwargs, message):
    archive = tmp_path / "a.adprofile"
    archive.write_bytes(b"x")
    client, _, seen = stub_session({})
    with client, pytest.raises(ValueError, match=message):
        client.import_profile(archive, **kwargs)
    assert seen == []


@pytest.mark.parametrize(
    ("status", "code", "cls"),
    [(409, "profile_exists", ProfileExists), (422, "wrong_passphrase", WrongPassphrase)],
)
def test_an_import_refusal_raises_the_error_of_its_code(tmp_path, status, code, cls):
    archive = tmp_path / "a.adprofile"
    archive.write_bytes(b"x")
    client, _, _ = stub_session({IMPORT: [httpx.Response(status, json={"code": code,
                                                                       "message": code})]})
    with client, pytest.raises(cls) as caught:
        client.import_profile(archive, passphrase=PASSPHRASE)
    assert caught.value.status == status


def test_the_fakes_export_download_and_import_a_copy(tmp_path):
    fake = FakeClient()
    session = fake.open("p1")
    target = tmp_path / "p1.adprofile"
    done = session.export(PASSPHRASE, download_to=target)
    assert done["kind"] == "export"
    assert fake.backup_job(done["id"]) == done
    preview = fake.import_profile(target, passphrase=PASSPHRASE, preview=True)
    assert preview["clash"]["state"] == "taken"
    with pytest.raises(ProfileExists):
        fake.import_profile(target, passphrase=PASSPHRASE)
    report = fake.import_profile(target, passphrase=PASSPHRASE, on_clash="copy")
    assert report["restoredId"] == "p1-copy-1"
    assert [summary["id"] for summary in fake.profiles()] == ["p1-copy-1"]
    assert ("export", {"passphrase": PASSPHRASE, "include_secrets": True, "wait": True,
                       "timeout": 600.0, "download_to": target}) in session.calls


def test_the_fake_import_refuses_a_file_that_is_not_a_fake_export(tmp_path):
    other = tmp_path / "notes.txt"
    other.write_bytes(b"hello")
    with pytest.raises(NotAProfileFile):
        FakeClient().import_profile(other, passphrase=PASSPHRASE)


def test_the_fake_session_refuses_a_short_passphrase_and_raises_a_scripted_failed_job():
    session = FakeSession()
    with pytest.raises(PassphraseTooShort):
        session.export("short")
    session.answer("export", job("failed", "live_copy_torn: Default/History"))
    with pytest.raises(LiveCopyTorn):
        session.export(PASSPHRASE)
    assert session.export(PASSPHRASE, wait=False)["state"] == "failed"
