"""The readable-size measure of spec 3.3: the page draws a 100 CSS px black box
(window.__box in page.js), CDP Page.captureScreenshot takes the page in device
pixels, and the size of the dark area is the box in device pixels.
"""

import base64
import struct
import zlib

BOX_CSS_PX = 100


def paeth(a, b, c):
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    return a if pa <= pb and pa <= pc else b if pb <= pc else c


def png_rows(data):
    """Width, height, bytes per pixel and a generator of the unfiltered rows of an 8-bit RGB or RGBA PNG."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("the screenshot is not a PNG")
    at, idat, header = 8, bytearray(), None
    while at < len(data):
        n, kind = struct.unpack(">I4s", data[at:at + 8])
        chunk = data[at + 8:at + 8 + n]
        if kind == b"IHDR":
            header = struct.unpack(">IIBBBBB", chunk)
        elif kind == b"IDAT":
            idat += chunk
        at += 12 + n
    width, height, depth, color = header[0], header[1], header[2], header[3]
    if depth != 8 or color not in (2, 6) or header[6] != 0:
        raise ValueError(f"unsupported PNG: depth {depth}, color type {color}, interlace {header[6]}")
    bpp = 3 if color == 2 else 4
    raw, stride = zlib.decompress(bytes(idat)), width * bpp

    def rows():
        prev = bytearray(stride)
        for y in range(height):
            kind, line = raw[y * (stride + 1)], bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
            for i in range(stride):
                left = line[i - bpp] if i >= bpp else 0
                up, corner = prev[i], prev[i - bpp] if i >= bpp else 0
                pred = (0, left, up, (left + up) // 2, paeth(left, up, corner))[kind]
                line[i] = (line[i] + pred) & 0xFF
            yield line
            prev = line

    return width, height, bpp, rows()


def dark_box(png_base64):
    """The bounding box of the dark pixels (each channel below 64), in device pixels."""
    width, height, bpp, rows = png_rows(base64.b64decode(png_base64))
    xs, ys = [], []
    for y, line in enumerate(rows):
        dark = [x for x in range(width) if max(line[x * bpp:x * bpp + 3]) < 64]
        if dark:
            xs += [dark[0], dark[-1]]
            ys.append(y)
        elif ys:
            break
    if not ys:
        return {"width": 0, "height": 0, "screenshot": [width, height]}
    return {"width": max(xs) - min(xs) + 1, "height": ys[-1] - ys[0] + 1, "screenshot": [width, height]}


def measure_box(cdp, session):
    """Draw the box in the current page and measure it from a screenshot."""
    page = cdp.evaluate(session, "window.__box()")
    shot = cdp.call("Page.captureScreenshot", {"format": "png"}, session, timeout=60)
    return dict(dark_box(shot["data"]), cssPx=BOX_CSS_PX, page=page)
