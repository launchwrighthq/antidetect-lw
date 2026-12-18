from pathlib import Path

MODULE_DIR = Path(__file__).resolve().parent


def find_data_dir(module_dir: Path) -> Path:
    """The wheel carries data/ inside the module. A source checkout keeps it two levels up."""
    bundled = module_dir / "data"
    if bundled.is_dir():
        return bundled
    return module_dir.parents[1] / "data"


DATA_DIR = find_data_dir(MODULE_DIR)
