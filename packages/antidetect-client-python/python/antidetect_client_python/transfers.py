"""Profile export and import over the transfer routes of the core.

The export writes its file to the export folder of the core machine. download_to fetches that
file over GET /api/transfer-jobs/:id/file, so a client on another machine gets it too. The import
streams a local file as multipart, with the key fields before the file part.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from urllib.parse import quote

from . import backups
from .cookie_files import check_choice, open_private_file
from .errors import AntidetectError
from .transport import Transport

ON_CLASH = ("replace", "copy")
# The HTTP time of one import: the core answers after the restore ends.
TRANSFER_TIMEOUT_S = 600.0


def export(
    transport: Transport,
    profile_id: str,
    passphrase: str,
    include_secrets: bool,
    wait: bool,
    timeout: float,
    download_to: str | os.PathLike[str] | None,
) -> dict:
    if download_to is not None and not wait:
        raise ValueError("download_to needs wait=True: the file exists once the job is done")
    body = {"passphrase": passphrase, "includeSecrets": include_secrets}
    answer = transport.request("POST", f"/api/profiles/{quote(profile_id, safe='')}/export", body)
    job = backups.started_job(answer, "export")
    if not wait:
        return job
    job = backups.wait_for_job(lambda: backups.read_job(transport, job["id"]), job, timeout)
    if download_to is not None:
        download_export(transport, job["id"], download_to, timeout)
    return job


def download_export(
    transport: Transport, job_id: str, path: str | os.PathLike[str], timeout: float
) -> int:
    """Write the file of a done export job to path, mode 0600 on Linux and macOS. A failed
    download deletes the part it wrote."""
    route = f"/api/transfer-jobs/{quote(job_id, safe='')}/file"
    sink = open_private_file(path)
    try:
        with sink:
            return transport.download(route, sink, timeout)
    except BaseException:
        Path(path).unlink(missing_ok=True)
        raise


def import_profile(
    transport: Transport,
    path: str | os.PathLike[str],
    passphrase: str | None,
    recovery_key: str | None,
    on_clash: str | None,
    preview: bool,
) -> dict:
    fields = import_fields(passphrase, recovery_key, on_clash, preview)
    with open(path, "rb") as handle:
        raw = transport.request_raw(
            "POST",
            "/api/profiles/import",
            fields=fields,
            files={"file": (Path(path).name, handle, "application/octet-stream")},
            timeout_s=TRANSFER_TIMEOUT_S,
        )
    report = raw.json()
    if not isinstance(report, dict):
        raise AntidetectError("bad_response", f"the import answer is {report!r:.200}", raw.status)
    return report


def import_fields(
    passphrase: str | None, recovery_key: str | None, on_clash: str | None, preview: bool
) -> dict[str, str]:
    if (passphrase is None) == (recovery_key is None):
        raise ValueError("import_profile needs passphrase or recovery_key, not both")
    fields: dict[str, Any] = (
        {"passphrase": passphrase} if passphrase is not None else {"recoveryKey": recovery_key}
    )
    fields["preview"] = "true" if preview else "false"
    if on_clash is not None:
        check_choice("on_clash", on_clash, ON_CLASH)
        fields["onClash"] = on_clash
    return fields
