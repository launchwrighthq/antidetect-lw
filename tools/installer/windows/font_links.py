#!/usr/bin/env python3
"""Keep one copy of each hard-linked font file in an installer payload.

  font_links.py <fonts dir> <links file>

font-store.py unpack hard-links the files that two OS folders share. NSIS writes each path as
a file of its own, so this tool removes every later path of one file and lists it in the links
file: the removed path, then the kept path, one per line, UTF-16 LE with CRLF and no BOM, as the NSIS
command FileReadUTF16LE reads it. The installer makes the links again (spec 2.8).
"""

import sys
from pathlib import Path


def main(fonts_dir, links_file):
    root = Path(fonts_dir)
    kept, lines = {}, []
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        info = path.stat()
        first = kept.setdefault((info.st_dev, info.st_ino), path)
        if first is not path:
            lines += [str(path.relative_to(root)).replace("/", "\\"), str(first.relative_to(root)).replace("/", "\\")]
            path.unlink()
    Path(links_file).write_bytes("".join(line + "\r\n" for line in lines).encode("utf-16-le"))
    print(f"font_links: {len(lines) // 2} links, {len(kept)} files kept")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
