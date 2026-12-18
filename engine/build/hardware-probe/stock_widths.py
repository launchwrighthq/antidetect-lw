"""Print the probe test-string widths of one font file, shaped with HarfBuzz.

  uv run --no-project --with uharfbuzz python -I stock_widths.py FILE [--index N]

The widths are the sums of the shaped advances at 48 px with no hinting, the
value of canvas measureText in Chrome. The tool gives the widths of a stock OS
file that the reference machine did not draw (stock-widths.json).
"""

import argparse
import json

import uharfbuzz as hb

TEST_STRINGS = ["mmmmmmmmmmlli1WQ@#&", "The quick brown fox jumps over the lazy dog 0123456789"]
SIZE_PX = 48


def widths(path, index):
    face = hb.Face(hb.Blob.from_file_path(path), index)
    font = hb.Font(face)
    out = []
    for text in TEST_STRINGS:
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(font, buf, {})
        out.append(sum(p.x_advance for p in buf.glyph_positions) * SIZE_PX / face.upem)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--index", type=int, default=0, help="face index in a .ttc collection")
    opts = ap.parse_args()
    print(json.dumps(widths(opts.file, opts.index)))


if __name__ == "__main__":
    main()
