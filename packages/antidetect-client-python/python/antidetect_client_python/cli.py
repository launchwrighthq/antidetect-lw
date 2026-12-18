"""The antidetect-lw command: `antidetect-lw install` fills the cache and prints the paths."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence

from .errors import AntidetectError
from .installer import CORE_VERSION, ENGINE_VERSION, FONTS_COMMIT, install


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="antidetect-lw")
    commands = parser.add_subparsers(dest="command", required=True)
    setup = commands.add_parser("install", help="download the engine, the fonts and the core")
    setup.add_argument("--cache", help="the cache folder (default $ANTIDETECT_LW_CACHE, "
                                       "else ~/.cache/antidetect-lw)")
    setup.add_argument("--target", help="the release target, such as linux-x64")
    setup.add_argument("--engine-version", default=ENGINE_VERSION)
    setup.add_argument("--fonts-commit", default=FONTS_COMMIT)
    setup.add_argument("--core-version", default=CORE_VERSION)
    args = parser.parse_args(argv)
    try:
        installed = install(cache_dir=args.cache, target=args.target,
                            engine_version=args.engine_version, fonts_commit=args.fonts_commit,
                            core_version=args.core_version)
    except AntidetectError as exc:
        print(f"antidetect-lw install: {exc}", file=sys.stderr)
        return 1
    print(f"engine: {installed.engine}")
    print(f"fonts: {installed.fonts}")
    print(f"core: {installed.core}")
    print(f"downloaded: {len(installed.downloaded)} files")
    return 0


if __name__ == "__main__":
    sys.exit(main())
