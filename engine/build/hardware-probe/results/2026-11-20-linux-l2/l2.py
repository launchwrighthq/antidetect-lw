"""L2 of the hardware-leaks spec: open public detection pages in one profile launch.

Launches the engine as the core launches a profile (launch-plan.ts through run.py),
headful with --ozone-platform=x11 (run it in xvfb-run), no proxy. For each URL it
opens a tab, waits until the page text stops changing, then saves a full-page PNG,
the page text and a JSON record.

  l2.py --chrome BIN --config CFG --host-record HOST --out-dir DIR --label L
        [--engine-arg=A]... [--wm openbox] URL...
"""

import argparse
import base64
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import run  # noqa: E402
from cdp import WsCdp  # noqa: E402


def slug(url):
    return re.sub(r"[^a-z0-9]+", "-", url.lower().split("://", 1)[-1]).strip("-")[:60]


def wait_stable(cdp, session, quiet_s, max_s):
    """Waits until document.readyState is complete and innerText length is unchanged for quiet_s."""
    end = time.time() + max_s
    last, since = -1, time.time()
    while time.time() < end:
        try:
            n = cdp.evaluate(session, "document.readyState === 'complete' ? document.body.innerText.length : -1", 30)
        except RuntimeError:
            n = -1
        if n != last or n < 0:
            last, since = n, time.time()
        elif time.time() - since >= quiet_s:
            return {"stable": True, "textLength": n, "waitedS": round(max_s - (end - time.time()), 1)}
        time.sleep(1)
    return {"stable": False, "textLength": last, "waitedS": max_s}


def screenshot(cdp, session, path):
    try:
        size = cdp.call("Page.getLayoutMetrics", session=session)["cssContentSize"]
        clip = {"x": 0, "y": 0, "width": size["width"], "height": min(size["height"], 16000), "scale": 1}
        data = cdp.call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True, "clip": clip},
                        session=session, timeout=120)["data"]
    except RuntimeError as error:
        print(f"l2: full-page screenshot failed ({error}); taking the viewport", file=sys.stderr)
        data = cdp.call("Page.captureScreenshot", {"format": "png"}, session=session, timeout=120)["data"]
    path.write_bytes(base64.b64decode(data))


def visit(cdp, url, out_dir, label, quiet_s, max_s):
    target = cdp.call("Target.createTarget", {"url": "about:blank"})["targetId"]
    session = cdp.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
    cdp.call("Page.enable", session=session)
    cdp.call("Page.bringToFront", session=session)
    started = time.time()
    cdp.send("Page.navigate", {"url": url}, session=session)
    try:
        cdp.wait_for(lambda m: m.get("method") == "Page.loadEventFired" and m.get("sessionId") == session, 90)
        load = round(time.time() - started, 1)
    except RuntimeError:
        load = None
    state = wait_stable(cdp, session, quiet_s, max_s)
    base = out_dir / f"{label}--{slug(url)}"
    screenshot(cdp, session, base.with_suffix(".png"))
    text = cdp.evaluate(session, "document.body.innerText", 60)
    base.with_suffix(".txt").write_text(text)
    # Hidden report tables (the BrowserLeaks font list) are in textContent only.
    hidden = cdp.evaluate(session, "(() => { const c = document.body.cloneNode(true);"
                          " c.querySelectorAll('script,style,noscript').forEach(e => e.remove());"
                          " return c.textContent.replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n'); })()", 60)
    base.with_suffix(".all.txt").write_text(hidden)
    if "creepjs" in url:
        # CreepJS keeps its result object on window.Fingerprint: the lie, trash and headless details.
        creep = cdp.evaluate(session, "(() => { const f = window.Fingerprint; if (!f) return null;"
                             " const pick = {}; for (const k of ['lies', 'trash', 'capturedErrors', 'headless',"
                             " 'resistance', 'workerScope', 'speech', 'fonts', 'screen', 'canvasWebgl'])"
                             " pick[k] = f[k]; pick.keys = Object.keys(f); return JSON.stringify(pick); })()", 60)
        if creep:
            base.with_suffix(".creep.json").write_text(json.dumps(json.loads(creep), indent=1))
    record = {"url": url, "finalUrl": cdp.evaluate(session, "location.href"), "loadS": load, **state,
              "title": cdp.evaluate(session, "document.title")}
    base.with_suffix(".json").write_text(json.dumps(record, indent=1))
    cdp.call("Target.closeTarget", {"targetId": target})
    print(f"l2: {label} {url}: load {load} s, {state}", flush=True)


def launch_ws(chrome, args, extra_env, port):
    """CDP over a fixed --remote-debugging-port, not the pipe: Chrome sets navigator.webdriver
    for --remote-debugging-pipe and for port 0, and the core launch has neither switch."""
    proc = subprocess.Popen([chrome, *args], env=run.browser_env(True, extra_env),
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    end = time.time() + 30
    while True:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=2) as answer:
                ws_url = json.load(answer)["webSocketDebuggerUrl"]
            break
        except OSError as error:
            if proc.poll() is not None or time.time() > end:
                proc.kill()
                raise RuntimeError(f"no DevTools endpoint on port {port} ({error}), exit code {proc.poll()}")
            time.sleep(0.3)
    cdp = WsCdp("127.0.0.1", port, "/" + ws_url.split("/", 3)[3])
    cdp.proc = proc
    return cdp


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--chrome", required=True)
    ap.add_argument("--config", required=True)
    ap.add_argument("--host-record", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--font-store", default=str(Path.home() / ".antidetect-lw" / "fonts"))
    ap.add_argument("--engine-arg", action="append", default=[])
    ap.add_argument("--wm")
    ap.add_argument("--quiet", type=float, default=8)
    ap.add_argument("--max", type=float, default=120)
    ap.add_argument("urls", nargs="+")
    opts = ap.parse_args()
    out_dir = Path(opts.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    cfg = json.loads(Path(opts.config).read_text())
    work = tempfile.mkdtemp(prefix="l2-")
    plan = run.launch_plan(opts.chrome, cfg, os.path.join(work, "profile"), opts)
    # A fixed port: Chrome sets navigator.webdriver for --remote-debugging-port=0 too.
    with socket.socket() as probe_socket:
        probe_socket.bind(("127.0.0.1", 0))
        debug_port = probe_socket.getsockname()[1]
    base_args = [a for a in run.BASE_ARGS if a != "--remote-debugging-pipe"] + [f"--remote-debugging-port={debug_port}"]
    args = [*plan["args"], *base_args, "--ozone-platform=x11", "about:blank"]
    (out_dir / f"{opts.label}--launch.json").write_text(json.dumps(
        {"args": [a for a in args if not a.startswith(run.CONFIG_FLAG)], "env": plan["env"],
         "osKey": plan["osKey"], "fit": plan["fit"], "fontSet": plan["fontSet"]}, indent=1))
    wm = None
    if opts.wm:
        wm = subprocess.Popen([opts.wm], env=run.browser_env(True, {}), stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL)
        time.sleep(1)
    cdp = launch_ws(opts.chrome, args, plan["env"], debug_port)
    try:
        cdp.call("Browser.getVersion")
        for url in opts.urls:
            try:
                visit(cdp, url, out_dir, opts.label, opts.quiet, opts.max)
            except RuntimeError as error:
                print(f"l2: {opts.label} {url}: FAILED {error}", flush=True)
    finally:
        run.stop(cdp)
        if wm:
            wm.terminate()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
