#!/usr/bin/env python3
"""Evaluate an async JS expression in a headless chrome over the CDP pipe.

It prints the resolved value as JSON on stdout. Use it for async surfaces that
--dump-dom cannot wait for, such as navigator.mediaDevices.enumerateDevices,
which needs a browser-process round trip that finishes after the dump point.

  cdp-eval.py <chrome> <url> <expr> [options and extra chrome args...]

Two options are read here and not passed to chrome: --cdp-headful runs a
window instead of new headless, and --cdp-tap=X,Y sends a left mouse press and
release at widget point X,Y after the load and before the evaluation.

The page is navigated to <url> and awaited, so <url> must be a secure context
(a file:// page) for a surface that is exposed only in secure contexts. <expr>
must evaluate to a value or a promise; the promise is awaited and its value is
returned by value.
"""

import json
import os
import select
import signal
import subprocess
import sys
import time


def main():
    chrome, url, expr = sys.argv[1], sys.argv[2], sys.argv[3]
    extra = [a for a in sys.argv[4:] if not a.startswith("--cdp-")]
    options = [a for a in sys.argv[4:] if a.startswith("--cdp-")]
    headless = [] if "--cdp-headful" in options else ["--headless=new"]
    tap = next((a.split("=", 1)[1] for a in options
                if a.startswith("--cdp-tap=")), None)
    # The browser reads CDP commands from fd 3 and writes replies to fd 4, with
    # each message terminated by a NUL byte.
    to_chrome_r, to_chrome_w = os.pipe()
    from_chrome_r, from_chrome_w = os.pipe()
    args = [chrome, *headless, "--no-sandbox", "--disable-gpu",
            "--remote-debugging-pipe", *extra, url]
    # The browser and its children get no stdout and their own process group.
    # A child that outlives the browser then holds no pipe of the caller, and
    # one group kill stops them all.
    proc = subprocess.Popen(
        args, pass_fds=(3, 4), stdout=subprocess.DEVNULL, start_new_session=True,
        preexec_fn=lambda: (os.dup2(to_chrome_r, 3), os.dup2(from_chrome_w, 4)))
    os.close(to_chrome_r)
    os.close(from_chrome_w)

    buf = bytearray()
    counter = [0]

    def send(method, params=None, session=None):
        counter[0] += 1
        msg = {"id": counter[0], "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        os.write(to_chrome_w, json.dumps(msg).encode() + b"\0")
        return counter[0]

    def recv(timeout):
        end = time.time() + timeout
        while time.time() < end:
            nul = buf.find(b"\0")
            if nul >= 0:
                msg = bytes(buf[:nul])
                del buf[:nul + 1]
                return json.loads(msg)
            ready, _, _ = select.select(
                [from_chrome_r], [], [], max(0.0, end - time.time()))
            if from_chrome_r in ready:
                chunk = os.read(from_chrome_r, 65536)
                if not chunk:
                    return None
                buf.extend(chunk)
        return None

    # The timeout bounds the whole wait: a page that keeps sending events
    # must not hold the run past it.
    def wait_for(pred, timeout=25):
        end = time.time() + timeout
        while True:
            msg = recv(max(0.0, end - time.time()))
            if msg is None:
                return None
            if pred(msg):
                return msg

    try:
        tid = send("Target.getTargets")
        targets = wait_for(lambda m: m.get("id") == tid)
        page = next(t for t in targets["result"]["targetInfos"]
                    if t["type"] == "page")
        send("Target.attachToTarget",
             {"targetId": page["targetId"], "flatten": True})
        attached = wait_for(
            lambda m: m.get("method") == "Target.attachedToTarget")
        session = attached["params"]["sessionId"]
        send("Page.enable", session=session)
        nav = send("Page.navigate", {"url": url}, session=session)
        wait_for(lambda m: m.get("id") == nav)
        wait_for(lambda m: m.get("method") == "Page.loadEventFired", timeout=20)
        if tap:
            # An official build fires the load event before the first frame.
            # A tap before that frame loses its touch events, so wait for two.
            fid = send("Runtime.evaluate",
                       {"expression": "new Promise(function (r) { requestAnimationFrame("
                                      "function () { requestAnimationFrame(r); }); })",
                        "awaitPromise": True}, session=session)
            wait_for(lambda m: m.get("id") == fid)
            # Send the release without waiting for the press reply: the
            # reply can come after the long-press timeout of an emulated
            # touch, which turns the tap into a long press.
            x, y = (float(v) for v in tap.split(","))
            ids = [send("Input.dispatchMouseEvent",
                        {"type": kind, "x": x, "y": y, "button": "left",
                         "clickCount": 1}, session=session)
                   for kind in ("mousePressed", "mouseReleased")]
            for mid in ids:
                wait_for(lambda m, mid=mid: m.get("id") == mid)
        eid = send("Runtime.evaluate",
                   {"expression": expr, "awaitPromise": True,
                    "returnByValue": True}, session=session)
        result = wait_for(lambda m: m.get("id") == eid)
        if result is None:
            sys.stderr.write("cdp-eval: no result before timeout\n")
            sys.exit(1)
        details = result.get("result", {}).get("exceptionDetails")
        if details:
            sys.stderr.write("cdp-eval: evaluation threw: " +
                             json.dumps(details) + "\n")
            sys.exit(1)
        value = result.get("result", {}).get("result", {}).get("value")
        print(json.dumps(value))
    finally:
        stop_group(proc)


def stop_group(proc):
    try:
        os.killpg(proc.pid, signal.SIGTERM)
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        sys.stderr.write("cdp-eval: the browser ignored SIGTERM for 5 s, sending SIGKILL\n")
    except ProcessLookupError:
        return
    # SIGKILL also reaches a child that outlived the browser.
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        return
    proc.wait()


if __name__ == "__main__":
    main()
