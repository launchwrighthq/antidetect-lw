"""The sync_active refusal of window-synchronizer spec 2.11 maps to a typed error."""

from __future__ import annotations

from antidetect_client_python.errors import AntidetectError, SyncActive, error_for


def test_sync_active_maps_to_its_class() -> None:
    message = "click is refused: a sync led by Leader One drives this profile"
    error = error_for("sync_active", message, 409)
    assert isinstance(error, SyncActive)
    assert isinstance(error, AntidetectError)
    assert error.code == "sync_active"
    assert error.status == 409
    assert "Leader One" in error.message
