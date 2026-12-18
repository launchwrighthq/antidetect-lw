import argparse
import dataclasses
import json
import sys
from pathlib import Path
from typing import Any, NoReturn

from .devices import get_device, load_devices
from .errors import CatalogError
from .headers import headers
from .paths import DATA_DIR
from .profiles import is_complete, load_profiles
from .releases import load_release
from .render import render


class Parser(argparse.ArgumentParser):
    """An argparse parser that exits 1 on a usage error, like every other failure."""

    def error(self, message: str) -> NoReturn:
        self.print_usage(sys.stderr)
        self.exit(1, f"{self.prog}: error: {message}\n")


def build_parser() -> Parser:
    parser = Parser(prog="python -m antidetect_device_catalog")
    commands = parser.add_subparsers(dest="command", required=True, parser_class=Parser)
    listing = commands.add_parser(
        "list", help="the devices of the random pool: not retired, with an OS and a GPU profile"
    )
    listing.add_argument(
        "--all", action="store_true", help="also list the devices without an OS or GPU profile"
    )
    listing.add_argument(
        "--chrome",
        type=int,
        metavar="MAJOR",
        help="only the devices that this Chrome release offers, each with its curl_cffi target",
    )
    for name in ("render", "headers"):
        command = commands.add_parser(name)
        command.add_argument("device_id")
        command.add_argument("--chrome", type=int, required=True, metavar="MAJOR")
    commands.choices["render"].add_argument(
        "--compact", action="store_true", help="print the config on one line"
    )
    return parser


def list_rows(root: Path, include_incomplete: bool, chrome: int | None) -> list[dict[str, Any]]:
    fields = ("id", "label", "class", "platform")
    profiles = load_profiles(root)
    targets = None if chrome is None else load_release(chrome, root)["impersonate"]
    rows = []
    for entry in load_devices(root=root, chrome=chrome):
        row = {field: entry[field] for field in fields}
        row["complete"] = is_complete(entry, profiles)
        if targets is not None:
            row["impersonate"] = targets[entry["platform"]]
        rows.append(row)
    return [row for row in rows if include_incomplete or row["complete"]]


def run(args: argparse.Namespace, root: Path) -> Any:
    if args.command == "list":
        return list_rows(root, args.all, args.chrome)
    entry = get_device(args.device_id, root)
    if args.command == "render":
        return render(entry, args.chrome, root)
    return dataclasses.asdict(headers(entry, args.chrome, root))


def main(argv: list[str] | None = None, root: Path = DATA_DIR) -> int:
    args = build_parser().parse_args(argv)
    try:
        result = run(args, root)
    except CatalogError as err:
        print(f"antidetect_device_catalog: {err}", file=sys.stderr)
        return 1
    if getattr(args, "compact", False):
        print(json.dumps(result, separators=(",", ":")))
    else:
        print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0
