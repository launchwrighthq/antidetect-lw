"""Downloads on FakeSession and on the fake engine. A URL under /download names its content, so one
test runs on both backends. body(download_id) and cancel(download_id) send read_download_body and
cancel_download, which the daemon's MCP layer does not expose yet, so those steps run on the fake
only.
"""

from __future__ import annotations

import os
import tempfile

import pytest

from antidetect_client_python import AntidetectError

ORDER_URL = "https://example.com/download/order.txt"
REPORT_URL = "https://example.com/download/report.csv"
HUGE_URL = "https://example.com/download/huge.bin"
STREAM_URL = "https://example.com/download/stream.txt"


def small_body(filename: str) -> bytes:
    return (f"fake download of {filename}\n" * 8).encode()


def stream_body(filename: str) -> bytes:
    return (f"fake download of {filename}\n" * 160).encode()


@pytest.mark.scenario("downloads.memory_reads_bytes")
def test_memory_reads_bytes(backend, session):
    downloads = session.downloads()
    record = downloads.start(REPORT_URL)
    assert record["suggestedFilename"] == "report.csv"
    assert record["savedPath"] is None
    assert record["state"] == "complete"
    if backend.scripted:
        assert downloads.body(record["downloadId"]) == small_body("report.csv")


@pytest.mark.scenario("downloads.streams_in_progress")
def test_streams_in_progress(backend, session):
    if not backend.scripted:
        pytest.skip("read_download_body is not exposed on the daemon")
    downloads = session.downloads()
    record = downloads.start(STREAM_URL)
    assert record["state"] == "receiving"
    assert downloads.body(record["downloadId"]) == stream_body("stream.txt")
    after = next(entry for entry in downloads.list() if entry["downloadId"] == record["downloadId"])
    assert after["state"] == "complete"


@pytest.mark.scenario("downloads.start_by_url")
def test_start_by_url(backend, session):
    downloads = session.downloads()
    record = downloads.start(ORDER_URL)
    assert record["url"] == ORDER_URL
    assert record["suggestedFilename"] == "order.txt"
    assert record["state"] == "complete"
    if backend.scripted:
        assert downloads.body(record["downloadId"]) == small_body("order.txt")


@pytest.mark.scenario("downloads.save_to_folder")
def test_save_to_folder(session):
    folder = tempfile.mkdtemp(prefix="antidetect-downloads-")
    downloads = session.downloads()
    downloads.set_policy("save", folder=folder)
    first = downloads.start(REPORT_URL)
    assert os.path.basename(first["savedPath"]) == "report.csv"
    with open(first["savedPath"], "rb") as handle:
        assert handle.read() == small_body("report.csv")
    clash = downloads.start(REPORT_URL)
    assert os.path.basename(clash["savedPath"]) == "report (1).csv"
    replaced = downloads.start(REPORT_URL, overwrite=True)
    assert os.path.basename(replaced["savedPath"]) == "report.csv"


@pytest.mark.scenario("downloads.too_large_interrupts")
def test_too_large_interrupts(session):
    downloads = session.downloads()
    with pytest.raises(AntidetectError) as caught:
        downloads.start(HUGE_URL)
    assert caught.value.code == "download_too_large"


@pytest.mark.scenario("downloads.wait_and_cancel")
def test_wait_and_cancel(backend, session):
    downloads = session.downloads()
    started = downloads.start(STREAM_URL)
    match = downloads.wait_for(url="*stream*", since=0, wait_ms=2000)
    assert match["downloadId"] == started["downloadId"]
    assert match["url"] == STREAM_URL
    if backend.scripted:
        downloads.cancel(match["downloadId"])
        after = next(
            entry for entry in downloads.list() if entry["downloadId"] == match["downloadId"]
        )
        assert after["state"] == "canceled"
