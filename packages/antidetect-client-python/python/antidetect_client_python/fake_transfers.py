"""The export file and the import of the fakes. A fake export file holds a header line and the
profile id, so FakeClient.import_profile finds the profile again. The fakes check no passphrase."""

from __future__ import annotations

from typing import Any

from .errors import NotAProfileFile, ProfileExists

FAKE_EXPORT_HEADER = b"antidetect-fake-export\n"


def export_bytes(profile_id: str) -> bytes:
    return FAKE_EXPORT_HEADER + profile_id.encode()


def archived_profile_id(data: bytes) -> str:
    if not data.startswith(FAKE_EXPORT_HEADER):
        raise NotAProfileFile(
            "not_a_profile_file", "the file is not a fake export of FakeSession.export", 422
        )
    return data[len(FAKE_EXPORT_HEADER):].decode()


def import_answer(
    profile_id: str,
    key_kind: str,
    taken: bool,
    on_clash: str | None,
    preview: bool,
    copy_id: str,
) -> dict[str, Any]:
    """The preview, or the report with restoredId. A taken id without on_clash raises
    ProfileExists; "copy" restores under copy_id."""
    answer: dict[str, Any] = {
        "profileId": profile_id, "profileName": profile_id, "keyKind": key_kind,
        "clash": {"state": "taken" if taken else "free",
                  "existingName": profile_id if taken else None, "running": False},
    }
    if preview:
        return answer
    if taken and on_clash is None:
        raise ProfileExists(
            "profile_exists", f"profile {profile_id} already exists; pass on_clash", 409
        )
    restored = copy_id if taken and on_clash == "copy" else profile_id
    return {**answer, "restoredId": restored, "restoredName": restored, "onClash": on_clash}
