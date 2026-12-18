import subprocess
import sys

import pytest
from conftest import PACKAGE_DIR


@pytest.mark.parametrize("tool", ["gpu_profiles.py", "os_profiles.py"])
def test_profile_generator_check_is_green(tool: str) -> None:
    script = PACKAGE_DIR / "research" / "tools" / tool
    done = subprocess.run(
        [sys.executable, "-I", str(script), "--check"], capture_output=True, text=True
    )
    assert done.returncode == 0, done.stderr
