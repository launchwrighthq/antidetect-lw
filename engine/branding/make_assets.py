#!/usr/bin/env python3
"""Write the Chromium logo files from engine/branding/product_logo.png (spec D31).

The output tree theme/ mirrors chrome/app/theme/ of a Chromium checkout, and
engine/build/brand.py copies it in. Needs Pillow; brand.py does not.

  make_assets.py                       rebuild theme/ from product_logo.png
  make_assets.py --cut <render.png>    first cut a round emblem on a flat
                                       background into product_logo.png
"""

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "product_logo.png"
THEME = HERE / "theme"
SIZE = 1024

# Path under chrome/app/theme/ -> pixel size. These are every product logo file
# that the Chromium branding grd files, the Linux installer and the Windows
# resources read.
PNGS = {
    "chromium/product_logo_16.png": 16,
    "chromium/product_logo_24.png": 24,
    "chromium/product_logo_48.png": 48,
    "chromium/product_logo_64.png": 64,
    "chromium/product_logo_128.png": 128,
    "chromium/product_logo_256.png": 256,
    "chromium/linux/product_logo_24.png": 24,
    "chromium/linux/product_logo_48.png": 48,
    "chromium/linux/product_logo_64.png": 64,
    "chromium/linux/product_logo_128.png": 128,
    "chromium/linux/product_logo_256.png": 256,
    "default_100_percent/chromium/product_logo_16.png": 16,
    "default_100_percent/chromium/product_logo_32.png": 32,
    "default_100_percent/chromium/linux/product_logo_16.png": 16,
    "default_100_percent/chromium/linux/product_logo_32.png": 32,
    "default_200_percent/chromium/product_logo_16.png": 32,
    "default_200_percent/chromium/product_logo_32.png": 64,
}
ICOS = ["chromium/win/chromium.ico", "chromium/win/app_list.ico"]
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
XPM = "chromium/linux/product_logo_32.xpm"
MONO = "chromium/product_logo_22_mono.png"
ICNS = "chromium/mac/app.icns"


def cut(render_path):
    """Mask the round emblem of a render out of its flat background."""
    render = Image.open(render_path).convert("RGB")
    gray = render.convert("L")
    corner = gray.getpixel((4, 4))
    # The emblem is every pixel that differs from the corner background.
    differs = gray.point(lambda v: 255 if abs(v - corner) > 40 else 0)
    box = differs.getbbox()
    if box is None:
        sys.exit("make_assets: no emblem found in " + str(render_path))
    left, top, right, bottom = box
    side = max(right - left, bottom - top)
    cx, cy = (left + right) // 2, (top + bottom) // 2
    square = render.crop((cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side))
    square = square.resize((SIZE, SIZE), Image.LANCZOS)
    # A 4x supersampled disc gives an antialiased edge.
    big = Image.new("L", (SIZE * 4, SIZE * 4), 0)
    ImageDraw.Draw(big).ellipse((6, 6, SIZE * 4 - 7, SIZE * 4 - 7), fill=255)
    logo = square.convert("RGBA")
    logo.putalpha(big.resize((SIZE, SIZE), Image.LANCZOS))
    logo.save(SOURCE)
    print("wrote " + str(SOURCE))


def scaled(logo, px):
    out = logo.resize((px, px), Image.LANCZOS)
    if px <= 32:
        # Small sizes lose the neon contrast in the downscale; restore some.
        alpha = out.getchannel("A")
        out = ImageEnhance.Contrast(out.convert("RGB")).enhance(1.25)
        out = out.filter(ImageFilter.UnsharpMask(radius=1, percent=60, threshold=2)).convert("RGBA")
        out.putalpha(alpha)
    return out


def write_png(rel, image):
    path = THEME / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, optimize=True)


def write_xpm(rel, image):
    """A 32 pixel XPM, one char per pixel, with a None entry for transparency."""
    rgba = image.convert("RGBA")
    opaque = rgba.convert("RGB").quantize(colors=90, method=Image.MEDIANCUT)
    palette = opaque.getpalette()
    chars = [chr(c) for c in range(35, 127) if chr(c) not in '"\\']
    used = sorted(set(opaque.getdata()))
    key = {index: chars[n] for n, index in enumerate(used)}
    lines = ['"%d %d %d 1",' % (image.width, image.height, len(used) + 1), '"  c None",']
    for index in used:
        r, g, b = palette[index * 3: index * 3 + 3]
        lines.append('"%s c #%02X%02X%02X",' % (key[index], r, g, b))
    alpha = rgba.getchannel("A")
    for y in range(image.height):
        row = "".join(
            " " if alpha.getpixel((x, y)) < 128 else key[opaque.getpixel((x, y))]
            for x in range(image.width)
        )
        lines.append('"%s"%s' % (row, "," if y < image.height - 1 else ""))
    text = "/* XPM */\nstatic char * linux_icon_chromium_32_xpm[] = {\n" + "\n".join(lines) + "};\n"
    path = THEME / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def mono(logo):
    """The tray icon: a white mark whose opacity follows the emblem's light."""
    small = logo.resize((22, 22), Image.LANCZOS)
    light = small.convert("L").point(lambda v: min(255, v * 2))
    alpha = Image.composite(light, Image.new("L", (22, 22), 0), small.getchannel("A"))
    out = Image.new("RGBA", (22, 22), (255, 255, 255, 0))
    out.putalpha(alpha)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cut", metavar="RENDER")
    args = parser.parse_args()
    if args.cut:
        cut(args.cut)
    if not SOURCE.is_file():
        sys.exit("make_assets: missing " + str(SOURCE))
    logo = Image.open(SOURCE).convert("RGBA")
    for rel, px in PNGS.items():
        write_png(rel, scaled(logo, px))
    for rel in ICOS:
        path = THEME / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        logo.save(path, format="ICO", sizes=[(s, s) for s in ICO_SIZES])
    write_xpm(XPM, scaled(logo, 32))
    write_png(MONO, mono(logo))
    icns = THEME / ICNS
    icns.parent.mkdir(parents=True, exist_ok=True)
    logo.save(icns, format="ICNS")
    count = len(PNGS) + len(ICOS) + 3
    print("wrote %d files under %s" % (count, THEME))


if __name__ == "__main__":
    main()
