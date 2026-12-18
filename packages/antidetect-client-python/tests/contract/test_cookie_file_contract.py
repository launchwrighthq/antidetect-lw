"""Client.import_cookies and Client.export_cookies on a daemon with the fake engine (R20)."""

from __future__ import annotations

import json
import os
import stat
import time
from collections.abc import Iterator

import pytest

from antidetect_client_python import Client, NotLaunched

pytestmark = pytest.mark.daemon

EXPIRES = int(time.time()) + 30 * 86400


def cookie_file(tmp_path, name: str) -> str:
    path = tmp_path / name
    path.write_text(json.dumps([
        {"name": "sid", "value": "contract-sid", "domain": ".example.com", "path": "/",
         "httpOnly": True, "secure": True, "sameSite": "lax", "expirationDate": EXPIRES},
        {"name": "pref", "value": "dark", "domain": "shop.example.com", "hostOnly": True,
         "expirationDate": EXPIRES},
    ]))
    return str(path)


@pytest.fixture
def client(daemon_target) -> Iterator[Client]:
    with Client(daemon_target.url) as client:
        yield client


@pytest.fixture
def profile_id(client, daemon_target, request) -> Iterator[str]:
    created = client.create_profile(daemon_target.device_id, name=f"cookies-{request.node.name}")
    try:
        yield created
    finally:
        client.delete_profile(created)


def names(cookies: list[dict]) -> dict[str, bool]:
    return {cookie["name"]: cookie["httpOnly"] for cookie in cookies}


@pytest.mark.scenario("cookie_file.import_and_export_on_a_running_profile")
def test_import_and_export_on_a_running_profile(client, profile_id, tmp_path):
    source = cookie_file(tmp_path, "in.json")
    with client.open(profile_id) as session:
        preview = client.import_cookies(profile_id, source, dry_run=True)
        assert preview["state"] == "preview"
        assert [entry["status"] for entry in preview["entries"]] == ["ready", "ready"]
        assert "sid" not in names(session.get_cookies())

        report = client.import_cookies(profile_id, source)
        assert report["state"] == "written"
        assert report["summary"]["written"] == 2
        assert "contract-sid" not in json.dumps(report)
        assert names(session.get_cookies()) == {"sid": True, "pref": False}

        target = tmp_path / "out.json"
        exported = client.export_cookies(profile_id, target)
        assert (exported["path"], exported["count"]) == (str(target), 2)
        assert set(exported["leftOut"]) == {"partitioned", "unrepresentable", "sameSiteLost"}
        if os.name == "posix":
            assert stat.S_IMODE(os.stat(target).st_mode) == 0o600
        entries = {entry["name"]: entry for entry in json.loads(target.read_text())}
        assert entries["sid"]["httpOnly"] is True and entries["sid"]["value"] == "contract-sid"

        netscape = tmp_path / "out.txt"
        summary = client.export_cookies(profile_id, netscape, format="netscape",
                                        domains=["shop.example.com"])
        assert summary["count"] == 1
        assert netscape.read_text().startswith("# Netscape HTTP Cookie File")


@pytest.mark.scenario("cookie_file.import_into_a_stopped_profile_waits_for_its_start")
def test_import_into_a_stopped_profile_waits_for_its_start(client, profile_id, tmp_path):
    source = cookie_file(tmp_path, "in.json")
    report = client.import_cookies(profile_id, source)
    assert report["state"] == "pending"
    assert [entry["status"] for entry in report["entries"]] == ["ready", "ready"]

    target = tmp_path / "out.json"
    with pytest.raises(NotLaunched):
        client.export_cookies(profile_id, target)
    assert not target.exists()

    with client.open(profile_id) as session:
        assert names(session.get_cookies()) == {"sid": True, "pref": False}
