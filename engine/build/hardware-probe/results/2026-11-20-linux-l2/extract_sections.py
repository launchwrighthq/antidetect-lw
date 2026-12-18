"""Writes <device>--sections.txt for each device of an L2 result folder: the screen, font,
WebGL, WebGPU and voice sections of CreepJS and BrowserLeaks as text, plus the CreepJS
lie, trash and headless records.
Usage: extract_sections.py <dir>"""
import json
import re
import sys
from pathlib import Path

d = Path(sys.argv[1])
CREEP_HEADS = ["WebRTC", "Timezone", "Intl", "Headless", "Resistance", "Worker", "WebGL", "Screen",
               "Canvas 2d", "Fonts", "DOMRect", "SVGRect", "Audio", "Speech", "Media", "Features",
               "CSS Media Queries", "Computed Style", "Math", "Error", "Window", "HTMLElement",
               "Navigator", "Status", "Tests"]


def creep_section(lines, name):
    start = next((i for i, l in enumerate(lines) if re.fullmatch(re.escape(name) + r"[0-9a-f]{8}|" + re.escape(name), l)), None)
    if start is None:
        return [f"({name}: not found)"]
    end = next((i for i in range(start + 1, len(lines))
                if any(re.fullmatch(re.escape(h) + r"([0-9a-f]{8})?", lines[i]) for h in CREEP_HEADS)
                or lines[i].startswith("Features:")), len(lines))
    return lines[start:end]


def between(text, start, stop):
    i = text.find(start)
    if i < 0:
        return f"({start}: not found)"
    j = text.find(stop, i + len(start)) if stop else -1
    return text[i:j if j > 0 else None].strip()


for config in sorted(d.glob("*.config.json")):
    device = config.name.removesuffix(".config.json")
    out = [f"# {device}: L2 sections"]
    creep_txt = d / f"{device}--abrahamjuliot-github-io-creepjs.txt"
    creep_json = d / f"{device}--abrahamjuliot-github-io-creepjs.creep.json"
    if creep_txt.exists():
        lines = creep_txt.read_text().splitlines()
        out.append("\n## CreepJS (https://abrahamjuliot.github.io/creepjs/)")
        out += lines[:2]
        for name in ["Screen", "CSS Media Queries", "Fonts", "WebGL", "Worker", "Speech", "Navigator", "Headless",
                     "Timezone"]:
            out.append(f"\n### CreepJS {name}")
            out += creep_section(lines, name)
    if creep_json.exists():
        c = json.loads(creep_json.read_text())
        h = c["headless"]
        out.append("\n### CreepJS result object (window.Fingerprint)")
        out.append(f"lies: {c['lies']['totalLies']} {json.dumps(c['lies']['data'])}")
        out.append("trash: " + json.dumps([f"{t['name']}: {t['value']}" for t in c["trash"]["trashBin"]]))
        out.append(f"captured errors: {json.dumps(c['capturedErrors']['data'])}")
        out.append(f"headless {h['headlessRating']}%, like headless {h['likeHeadlessRating']}%, stealth "
                   f"{h['stealthRating']}%; like-headless flags: "
                   + ", ".join(k for k, v in h["likeHeadless"].items() if v)
                   + "; headless flags: " + (", ".join(k for k, v in h["headless"].items() if v) or "none"))
        out.append(f"worker scope lied: {c['workerScope'].get('lied')}")
    pages = [("javascript", "Screen Object", "Date/Time"), ("javascript", "SpeechSynthesis", "Further Reading"),
             ("webgl", "WebGL Context Info", "Further Reading"), ("webgpu", "WebGPU Adapter Info", "Further Reading"),
             ("canvas", "Canvas Fingerprint", "How Canvas"), ("fonts", "Font Metrics", "Further Reading")]
    for page, start, stop in pages:
        f = d / f"{device}--browserleaks-com-{page}.{'all.txt' if page == 'fonts' else 'txt'}"
        if f.exists():
            out.append(f"\n## BrowserLeaks {page}: {start} (https://browserleaks.com/{page})")
            out.append(between(f.read_text(), start, stop))
    (d / f"{device}--sections.txt").write_text("\n".join(out) + "\n")
    print("wrote", d / f"{device}--sections.txt")
