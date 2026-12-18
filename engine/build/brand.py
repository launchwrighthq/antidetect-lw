#!/usr/bin/env python3
"""Copy the Antidetect LW browser icon into a Chromium tree (spec D31, R42).

engine/branding/theme/ mirrors chrome/app/theme/; make_assets.py writes it.
Each file replaces the stock Chromium logo at the same path. CHROMIUM_SRC must
point at the src tree. Run it after integrate.py and before gn-gen.sh.

  brand.py           copy every file in
  brand.py --check   exit 1 when a tree file differs from the mirror
"""

import filecmp
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
MIRROR = os.path.join(os.path.dirname(HERE), "branding", "theme")
THEME_IN_TREE = os.path.join("chrome", "app", "theme")


def mirror_files():
    for root, _dirs, files in os.walk(MIRROR):
        for name in sorted(files):
            yield os.path.relpath(os.path.join(root, name), MIRROR)


def main():
    src = os.environ.get("CHROMIUM_SRC", "")
    if not src or not os.path.isdir(src):
        sys.exit("brand: CHROMIUM_SRC is not a directory: " + repr(src))
    check = sys.argv[1:] == ["--check"]
    if sys.argv[1:] and not check:
        sys.exit("usage: brand.py [--check]")
    rels = list(mirror_files())
    if not rels:
        sys.exit("brand: the mirror is empty: " + MIRROR)
    differs = 0
    for rel in rels:
        source = os.path.join(MIRROR, rel)
        dest = os.path.join(src, THEME_IN_TREE, rel)
        if not os.path.isdir(os.path.dirname(dest)):
            sys.exit("brand: target folder missing, the Chromium layout moved: " + os.path.dirname(dest))
        same = os.path.isfile(dest) and filecmp.cmp(source, dest, shallow=False)
        if check:
            if not same:
                print("differs " + rel)
                differs += 1
        elif not same:
            shutil.copyfile(source, dest)
            print("branded " + rel)
    if check:
        print("brand: %d of %d files match" % (len(rels) - differs, len(rels)))
        sys.exit(1 if differs else 0)
    print("brand: done")


if __name__ == "__main__":
    main()
