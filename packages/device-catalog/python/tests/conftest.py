import json
import shutil
from pathlib import Path
from typing import Any

import pytest

from antidetect_device_catalog.paths import DATA_DIR

PACKAGE_DIR = Path(__file__).resolve().parents[2]
FIXTURES_141 = PACKAGE_DIR / "tests" / "fixtures" / "rendered-141"
# The catalog devices with both an OS and a GPU profile, in load order
# (research/public/family-rule.md section 6).
COMPLETE_IDS = [
    "asus-rog-strix-g16-g614jv-win11",
    "asus-zenbook-14-oled-ux3402za-win11",
    "custom-desktop-7800x3d-rtx4070s-win11",
    "dell-inspiron-15-3520-win11",
    "dell-latitude-5440-win10",
    "dell-xps-15-9530-win11",
    "google-pixel-10-android16",
    "google-pixel-10-pro-android16",
    "google-pixel-10-pro-xl-android16",
    "google-pixel-6-android12",
    "google-pixel-7-android13",
    "google-pixel-7-pro-android13",
    "google-pixel-8-android14",
    "google-pixel-8-pro-android14",
    "google-pixel-9-android15",
    "google-pixel-9-pro-android15",
    "google-pixel-9-pro-xl-android15",
    "hp-elitebook-840-g9-win11",
    "hp-omen-16-wf0-win11",
    "hp-pavilion-15-eg0-win10",
    "imac-24-m1-2021-macos14",
    "imac-24-m3-2023-macos15",
    "lenovo-legion-5-16irx9-win11",
    "lenovo-thinkpad-t14-gen4-intel-win11",
    "lenovo-thinkpad-x1-carbon-gen11-ubuntu2404",
    "mac-mini-m2-2023-macos15",
    "macbook-air-15-m3-2024-macos14",
    "macbook-air-m1-2020-macos12",
    "macbook-air-m2-2022-macos13",
    "macbook-pro-14-m1-pro-2021-macos14",
    "macbook-pro-14-m2-pro-2023-macos15",
    "macbook-pro-14-m3-2023-macos15",
    "macbook-pro-14-m4-2024-macos15",
    "motorola-moto-g71-5g-android11",
    "oneplus-11r-android13",
    "oneplus-12r-android14",
    "oneplus-13r-android15",
    "samsung-galaxy-m32-android11",
    "samsung-galaxy-s21-android12",
    "samsung-galaxy-s22-android12",
    "samsung-galaxy-s22-plus-android12",
    "samsung-galaxy-s22-ultra-android12",
    "samsung-galaxy-s23-android13",
    "samsung-galaxy-s23-ultra-android13",
    "samsung-galaxy-s24-android14",
    "samsung-galaxy-s24-ultra-android14",
    "samsung-galaxy-s25-android15",
    "samsung-galaxy-s25-ultra-android15",
]
# The complete device whose GPU profile was measured on its own GPU.
COMPLETE_ID = "macbook-pro-14-m4-2024-macos15"


@pytest.fixture
def data_copy(tmp_path: Path) -> Path:
    """A writable copy of data/, so a test can change a device file."""
    target = tmp_path / "data"
    shutil.copytree(DATA_DIR, target)
    return target


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
