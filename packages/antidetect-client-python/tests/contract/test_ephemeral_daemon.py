"""Client.open and Client.open_ephemeral on a real daemon with the fake engine (spec D4, R3)."""

from __future__ import annotations

import httpx
import pytest

from antidetect_client_python import AntidetectError, Client

pytestmark = pytest.mark.daemon


def summaries(url: str) -> dict[str, dict]:
    profiles = httpx.get(f"{url}/api/profiles", timeout=10).json()
    return {summary["id"]: summary for summary in profiles}


@pytest.mark.scenario("ephemeral_daemon.close_deletes_the_ephemeral_profile_and_its_folder")
def test_close_deletes_the_ephemeral_profile_and_its_folder(daemon_target):
    with Client(daemon_target.url) as client:
        session = client.open_ephemeral(device_id=daemon_target.device_id)
        summary = summaries(daemon_target.url)[session.profile_id]
        assert session.ephemeral
        assert summary["ephemeral"] is True
        assert summary["name"].startswith("ephemeral-")
        folder = None
        if daemon_target.data_dir is not None:
            folder = daemon_target.data_dir / "user-data" / session.profile_id
            assert folder.is_dir()

        session.close()

        assert session.profile_id not in summaries(daemon_target.url)
        if folder is not None:
            assert not folder.exists()
        with pytest.raises(AntidetectError) as raised:
            client.open(session.profile_id)
        assert raised.value.code == "not_found"


@pytest.mark.scenario("ephemeral_daemon.close_keeps_a_saved_profile")
def test_close_keeps_a_saved_profile(daemon_target):
    body = {"name": "contract-saved", "deviceProfileId": daemon_target.device_id}
    created = httpx.post(f"{daemon_target.url}/api/profiles", json=body, timeout=30)
    created.raise_for_status()
    profile_id = created.json()["id"]
    profile_url = f"{daemon_target.url}/api/profiles/{profile_id}"
    try:
        with Client(daemon_target.url) as client:
            with client.open(profile_id) as session:
                assert not session.ephemeral
                assert session.navigate("https://example.com/") == "https://example.com/"
            status = summaries(daemon_target.url)[profile_id]["tileStatus"]
            assert status not in ("running", "paused")
    finally:
        httpx.delete(profile_url, timeout=30).raise_for_status()


@pytest.mark.scenario("ephemeral_daemon.a_listed_phone_opens_as_an_ephemeral_profile")
def test_a_listed_phone_opens_as_an_ephemeral_profile(daemon_target):
    with Client(daemon_target.url) as client:
        devices = client.devices()
        assert daemon_target.device_id in [device["id"] for device in devices]
        phones = [device for device in devices if device["formFactor"] == "mobile"]
        assert phones, "the daemon lists no phone"
        phone = phones[0]
        assert phone["os"] == "Android"
        with client.open_ephemeral(device_id=phone["id"]) as session:
            profile_url = f"{daemon_target.url}/api/profiles/{session.profile_id}"
            detail = httpx.get(profile_url, timeout=10).json()
            assert (detail["deviceProfileId"], detail["device"]["formFactor"]) == (
                phone["id"],
                "mobile",
            )
            assert session.navigate("https://example.com/") == "https://example.com/"
        assert session.profile_id not in summaries(daemon_target.url)
