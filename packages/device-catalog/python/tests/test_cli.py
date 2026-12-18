import json
import subprocess
import sys
from pathlib import Path

import pytest
from conftest import COMPLETE_IDS, FIXTURES_141, read_json, write_json

from antidetect_device_catalog.cli import main


def run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "antidetect_device_catalog", *args],
        capture_output=True,
        text=True,
        check=False,
    )


ROW_FIELDS = {"id", "label", "class", "platform", "complete"}


def test_list_prints_only_the_complete_devices() -> None:
    done = run_cli("list")
    assert done.returncode == 0, done.stderr
    devices = json.loads(done.stdout)
    assert [entry["id"] for entry in devices] == COMPLETE_IDS
    assert all(set(entry) == ROW_FIELDS and entry["complete"] for entry in devices)


def test_list_all_prints_55_devices_with_the_complete_flag() -> None:
    done = run_cli("list", "--all")
    assert done.returncode == 0, done.stderr
    devices = json.loads(done.stdout)
    assert len(devices) == 55
    assert all(set(entry) == ROW_FIELDS for entry in devices)
    assert [entry["id"] for entry in devices if entry["complete"]] == COMPLETE_IDS


def test_list_at_a_release_prints_the_offered_devices_with_their_target() -> None:
    done = run_cli("list", "--chrome", "131")
    assert done.returncode == 0, done.stderr
    devices = json.loads(done.stdout)
    assert all(set(entry) == ROW_FIELDS | {"impersonate"} for entry in devices)
    targets = {entry["platform"]: entry["impersonate"] for entry in devices}
    assert targets == {
        "Windows": None,
        "Linux": None,
        "macOS": "chrome131",
        "Android": "chrome131_android",
    }
    phones = [entry["id"] for entry in devices if entry["platform"] == "Android"]
    assert len(phones) == 20
    assert "google-pixel-9-android15" in phones and "samsung-galaxy-s25-android15" not in phones


def test_render_prints_the_config() -> None:
    done = run_cli("render", "google-pixel-9-android15", "--chrome", "141")
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout) == read_json(FIXTURES_141 / "google-pixel-9-android15.json")


def test_render_compact_prints_one_line() -> None:
    done = run_cli("render", "dell-xps-15-9530-win11", "--chrome", "141", "--compact")
    assert done.returncode == 0, done.stderr
    assert done.stdout.count("\n") == 1
    assert json.loads(done.stdout) == read_json(FIXTURES_141 / "dell-xps-15-9530-win11.json")


def test_headers_prints_the_header_set() -> None:
    done = run_cli("headers", "dell-xps-15-9530-win11", "--chrome", "152")
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout)["sec_ch_ua_platform"] == '"Windows"'


@pytest.mark.parametrize(
    ("args", "message"),
    [
        (("render", "dell-xps-15-9530-win11", "--chrome", "150"), "available: 131, 141, 152"),
        (("headers", "google-pixel-9-android15", "--chrome", "152"), "(Android) at Chrome 152"),
        (("render", "oneplus-13r-android15", "--chrome", "131"), "launched 2025-01-13"),
        (("render", "nokia-3310", "--chrome", "141"), "no device nokia-3310"),
        (("render", "dell-xps-15-9530-win11"), "--chrome"),
        (("explode",), "invalid choice"),
    ],
)
def test_failure_prints_on_stderr_and_exits_1(args: tuple[str, ...], message: str) -> None:
    done = run_cli(*args)
    assert done.returncode == 1
    assert done.stdout == ""
    assert message in done.stderr


def test_list_leaves_out_a_retired_device(data_copy: Path, capsys) -> None:
    path = data_copy / "devices" / "dell-xps-15-9530-win11.json"
    write_json(path, {**read_json(path), "retired": True})
    assert main(["list", "--all"], root=data_copy) == 0
    ids = {entry["id"] for entry in json.loads(capsys.readouterr().out)}
    assert len(ids) == 54
    assert "dell-xps-15-9530-win11" not in ids
    assert main(["render", "dell-xps-15-9530-win11", "--chrome", "141"], root=data_copy) == 0
