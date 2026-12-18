from pathlib import Path

from conftest import PACKAGE_DIR

from antidetect_device_catalog.paths import DATA_DIR, find_data_dir


def test_source_checkout_falls_back_to_the_package_data() -> None:
    assert DATA_DIR == PACKAGE_DIR / "data"


def test_installed_module_uses_its_bundled_data(tmp_path: Path) -> None:
    module_dir = tmp_path / "site-packages" / "antidetect_device_catalog"
    (module_dir / "data").mkdir(parents=True)
    assert find_data_dir(module_dir) == module_dir / "data"


def test_module_without_bundled_data_uses_the_checkout_layout(tmp_path: Path) -> None:
    module_dir = tmp_path / "python" / "antidetect_device_catalog"
    module_dir.mkdir(parents=True)
    assert find_data_dir(module_dir) == tmp_path / "data"
