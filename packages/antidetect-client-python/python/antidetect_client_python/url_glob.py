"""The URL glob of the engine (contracts/src/engine-ipc.md, Network capture).

"*" matches any run of characters, "/" included. Every other character is literal, "?" too. The
glob matches the whole URL.
"""

from __future__ import annotations

import re


def glob_matches(glob: str, url: str) -> bool:
    pattern = ".*".join(re.escape(part) for part in glob.split("*"))
    return re.fullmatch(pattern, url, flags=re.DOTALL) is not None
