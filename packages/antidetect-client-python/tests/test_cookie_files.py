"""Client.import_cookies, Client.export_cookies and the fake client (cookie-import-export R20)."""

from __future__ import annotations

import json
import os
import stat

import httpx
import pytest

from antidetect_client_python import AntidetectError, Client, NotLaunched
from antidetect_client_python.cookie_files import export_summary, write_private_file
from antidetect_client_python.testing import FakeClient

REPORT = {"state": "preview", "format": "netscape", "mode": "merge", "entries": [],
          "summary": {"ready": 0, "written": 0, "refused": 0, "skipped": 0, "evicted": 0,
                      "warnings": []}}
NETSCAPE = (
    "# Netscape HTTP Cookie File\n"
    "#HttpOnly_.example.com\tTRUE\t/\tTRUE\t4102444800\tsid\ts1\n"
    "shop.example.com\tFALSE\t/cart\tFALSE\t0\tcart\tc1\n"
    "bad line\n"
)
LEFT_OUT = {"partitioned": 1, "unrepresentable": 0, "sameSiteLost": 2}
posix_only = pytest.mark.skipif(os.name != "posix", reason="file modes are POSIX only")


def stub_client(handler) -> tuple[Client, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        request.read()
        seen.append(request)
        return handler(request)

    client = Client("http://127.0.0.1:1")
    client._transport._http = httpx.Client(
        base_url="http://127.0.0.1:1", transport=httpx.MockTransport(record)
    )
    return client, seen


def mode_of(path) -> int:
    return stat.S_IMODE(os.stat(path).st_mode)


def test_import_posts_the_raw_bytes_with_the_query(tmp_path):
    jar = tmp_path / "cookies.txt"
    jar.write_bytes(NETSCAPE.encode())
    client, seen = stub_client(lambda request: httpx.Response(200, json=REPORT))
    with client:
        assert client.import_cookies("p 1", jar, format="netscape", dry_run=True) == REPORT
        client.import_cookies("p 1", str(jar), mode="replace")
    first, second = seen
    assert first.method == "POST"
    assert first.url.raw_path.startswith(b"/api/profiles/p%201/cookies/import?")
    assert dict(first.url.params) == {"format": "netscape", "mode": "merge", "dryRun": "true"}
    assert first.headers["content-type"] == "application/octet-stream"
    assert first.content == NETSCAPE.encode()
    assert dict(second.url.params) == {"format": "auto", "mode": "replace", "dryRun": "false"}


def test_import_refuses_an_unknown_choice_before_any_request(tmp_path):
    client, seen = stub_client(lambda request: httpx.Response(200, json=REPORT))
    with client, pytest.raises(ValueError, match="mode must be one of merge, replace"):
        client.import_cookies("p1", tmp_path / "missing.json", mode="wipe")
    assert seen == []


def test_import_error_carries_the_daemon_code(tmp_path):
    jar = tmp_path / "big.json"
    jar.write_bytes(b"[]")
    answer = {"code": "cookie_file_too_large", "message": "the cookie file has 4194305 bytes"}
    client, _ = stub_client(lambda request: httpx.Response(413, json=answer))
    with client, pytest.raises(AntidetectError) as caught:
        client.import_cookies("p1", jar)
    assert (caught.value.code, caught.value.status) == ("cookie_file_too_large", 413)


@posix_only
def test_export_writes_the_body_with_mode_0600_and_reads_the_headers(tmp_path):
    body = b"# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tTRUE\t0\tsid\ts1\n"
    headers = {"X-Cookie-Export-Count": "1", "X-Cookie-Export-Left-Out": json.dumps(LEFT_OUT),
               "Content-Type": "text/plain; charset=utf-8"}
    client, seen = stub_client(lambda request: httpx.Response(200, content=body, headers=headers))
    target = tmp_path / "out.txt"
    with client:
        summary = client.export_cookies("p1", target, format="netscape", domains=["example.com"])
    assert summary == {"path": str(target), "count": 1, "leftOut": LEFT_OUT}
    assert target.read_bytes() == body
    assert mode_of(target) == 0o600
    assert seen[0].url.path == "/api/profiles/p1/cookies/export"
    assert json.loads(seen[0].content) == {"format": "netscape", "domains": ["example.com"]}


@posix_only
def test_export_narrows_the_mode_of_an_existing_file(tmp_path):
    target = tmp_path / "old.json"
    target.write_text("old")
    os.chmod(target, 0o644)
    write_private_file(target, b"[]")
    assert (target.read_bytes(), mode_of(target)) == (b"[]", 0o600)


def test_export_of_a_stopped_profile_raises_not_launched_and_writes_nothing(tmp_path):
    answer = {"code": "not_launched", "message": "start the profile to export its cookies"}
    client, _ = stub_client(lambda request: httpx.Response(409, json=answer))
    target = tmp_path / "out.json"
    with client, pytest.raises(NotLaunched):
        client.export_cookies("p1", target)
    assert not target.exists()


@pytest.mark.parametrize(
    "headers",
    [{}, {"X-Cookie-Export-Count": "x", "X-Cookie-Export-Left-Out": "{}"},
     {"X-Cookie-Export-Count": "1", "X-Cookie-Export-Left-Out": "[1]"}],
)
def test_export_summary_refuses_a_missing_or_bad_header(headers):
    with pytest.raises(AntidetectError) as caught:
        export_summary(httpx.Headers(headers))
    assert caught.value.code == "bad_response"


def test_export_summary_reads_headers_in_any_case():
    headers = httpx.Headers({"x-cookie-export-count": "3", "x-cookie-export-left-out": "{}"})
    assert export_summary(headers) == {"count": 3, "leftOut": {}}


def test_fake_client_queues_for_a_stopped_profile_and_writes_at_open(tmp_path):
    jar = tmp_path / "cookies.txt"
    jar.write_text(NETSCAPE)
    fake = FakeClient()
    preview = fake.import_cookies("p1", jar, dry_run=True)
    assert preview["state"] == "preview"
    assert [e["status"] for e in preview["entries"]] == ["ready", "ready", "skipped"]
    assert preview["entries"][2] == {"index": 4, "name": "", "domain": "", "path": "",
                                     "status": "skipped", "reason": "malformed_line"}
    assert "p1" not in fake.pending_cookies
    pending = fake.import_cookies("p1", jar)
    assert (pending["state"], pending["summary"]["ready"]) == ("pending", 2)
    session = fake.open("p1")
    assert {c["name"]: c["httpOnly"] for c in session.cookies} == {"sid": True, "cart": False}
    assert fake.pending_cookies == {}


@posix_only
def test_fake_client_writes_into_a_running_profile_and_exports(tmp_path):
    fake = FakeClient()
    session = fake.open("p1")
    session.add_cookies([{"name": "old", "value": "o", "domain": "old.test"}])
    source = tmp_path / "in.json"
    source.write_text(json.dumps({"cookies": [
        {"name": "sid", "value": "s1", "domain": ".example.com", "sameSite": "lax",
         "expirationDate": 4102444800, "secure": True},
        {"name": "chip", "value": "c", "domain": "w.example.com", "secure": True,
         "partitionKey": {"topLevelSite": "https://shop.test", "hasCrossSiteAncestor": False}},
        {"value": "no name"},
    ]}))
    written = fake.import_cookies("p1", source, mode="replace")
    assert written["state"] == "written"
    assert [e["status"] for e in written["entries"]] == ["written", "written", "skipped"]
    assert sorted(c["name"] for c in session.cookies) == ["chip", "sid"]

    exported = fake.export_cookies("p1", tmp_path / "out.txt", format="netscape")
    assert exported["count"] == 1
    assert exported["leftOut"] == {"partitioned": 1, "unrepresentable": 0, "sameSiteLost": 1}
    assert mode_of(tmp_path / "out.txt") == 0o600
    as_json = fake.export_cookies("p1", tmp_path / "out.json", domains=["example.com"])
    entries = json.loads((tmp_path / "out.json").read_text())
    assert as_json["count"] == 2
    assert entries[0] == {"name": "sid", "value": "s1", "domain": ".example.com", "path": "/",
                          "hostOnly": False, "secure": True, "httpOnly": False,
                          "sameSite": "lax", "session": False, "expirationDate": 4102444800}
    assert entries[1]["partitionKey"]["topLevelSite"] == "https://shop.test"


def test_fake_client_export_of_a_stopped_profile_raises_not_launched(tmp_path):
    fake = FakeClient()
    fake.open("p1").close()
    with pytest.raises(NotLaunched):
        fake.export_cookies("p1", tmp_path / "out.json")
    assert fake.calls[-1] == ("export_cookies", {"profile_id": "p1", "path": tmp_path / "out.json",
                                                 "format": "json", "domains": None})
