"""Run the hardware probe in one browser over the CDP pipe and save the result JSON.

  run.py --chrome PATH --out FILE --config FILE --host-record FILE [--font-store DIR]
         [--engine-arg A]... [--reseed TAG] [--headful [--maximize] [--display-size WxH] [--wm openbox]]
  run.py --chrome PATH --out FILE --collect [--fonts FILE | --catalog-fonts] [--engine-arg A]... [--headful]

--config launches the engine as the core launches a profile (launch-plan.ts). For a desktop
config, a browser with no profile at the same window size then draws the readable-size box.
--collect runs a stock Chrome with no profile, for research data. --maximize
reads the screen again after a maximize. verify-hardware.sh runs --headful in xvfb-run.
With --config, two more launches read the masking section (spec R8) and the text
drawing of consistency.js: one with the same noise seeds and one with other seeds.
"""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
from box import measure_box  # noqa: E402
from cdp import PipeCdp, PipeClosed  # noqa: E402
from server import make_server  # noqa: E402

REPO = HERE.parents[2]
CATALOG_DEVICES = REPO / "packages" / "device-catalog" / "data" / "devices"
CORE = REPO / "app" / "core"
TSX = CORE / "node_modules" / ".bin" / "tsx"
CONFIG_FLAG = "--antidetect-device-config="
BASE_ARGS = ["--no-first-run", "--no-default-browser-check", "--password-store=basic", "--remote-debugging-pipe"]


def launch_plan(chrome, cfg, user_data_dir, opts):
    """The flags, environment, font set and host fit of a profile launch (launch-plan.ts)."""
    config_file = Path(user_data_dir + ".config.json")
    config_file.write_text(json.dumps(cfg))
    cmd = [str(TSX), str(HERE / "launch-plan.ts"), "plan", "--config", str(config_file),
           "--user-data-dir", user_data_dir, "--engine", chrome, "--host", opts.host_record,
           "--font-store", opts.font_store]
    for arg in opts.engine_arg:
        cmd += ["--engine-arg", arg]
    out = subprocess.run(cmd, cwd=CORE, capture_output=True, text=True)
    config_file.unlink()
    if out.returncode != 0:
        raise RuntimeError(f"launch-plan.ts failed: {out.stderr.strip()[-2000:]}")
    return json.loads(out.stdout)


def reseed(cfg, tag):
    for key in cfg["noiseSeeds"]:
        cfg["noiseSeeds"][key] = hashlib.sha256(f"{tag}:{key}".encode()).hexdigest()[:16]


def catalog_fonts():
    names = set()
    for f in CATALOG_DEVICES.glob("*.json"):
        names.update(json.loads(f.read_text())["device"].get("fonts", []))
    return sorted(names)


def browser_env(headful, extra):
    env = {k: v for k, v in os.environ.items()
           if k not in ("WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS") and (headful or k != "DISPLAY")}
    env.update(extra)
    return env


def launch(chrome, args, headful, extra_env):
    to_r, to_w = os.pipe()
    from_r, from_w = os.pipe()
    proc = subprocess.Popen([chrome, *args], env=browser_env(headful, extra_env), pass_fds=(3, 4),
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            preexec_fn=lambda: (os.dup2(to_r, 3), os.dup2(from_w, 4)))
    os.close(to_r)
    os.close(from_w)
    return PipeCdp(proc, to_w, from_r)


def stop(cdp):
    cdp.proc.terminate()
    try:
        cdp.proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        cdp.proc.kill()
        cdp.proc.wait()


def maximize_window(cdp, session, target_id, display_size):
    """Maximize through the window manager. With no window manager the state stays
    normal, so the window then takes the whole display, as a maximize would."""
    win = cdp.call("Browser.getWindowForTarget", {"targetId": target_id})["windowId"]
    cdp.call("Browser.setWindowBounds", {"windowId": win, "bounds": {"windowState": "maximized"}})
    time.sleep(2)
    method = "windowState"
    if cdp.call("Browser.getWindowBounds", {"windowId": win})["bounds"].get("windowState") != "maximized":
        if not display_size:
            raise RuntimeError("the window manager did not maximize the window and --display-size is not set")
        width, height = (int(v) for v in display_size.split("x"))
        cdp.call("Browser.setWindowBounds", {"windowId": win, "bounds": {"left": 0, "top": 0, "width": width,
                                                                         "height": height}})
        time.sleep(2)
        method = "bounds"
    return {"method": method, "bounds": cdp.call("Browser.getWindowBounds", {"windowId": win})["bounds"],
            "screen": cdp.evaluate(session, "window.__screen()")}


def open_page(cdp, url):
    targets = cdp.call("Target.getTargets")["targetInfos"]
    page = next(t for t in targets if t["type"] == "page")
    session = cdp.call("Target.attachToTarget", {"targetId": page["targetId"], "flatten": True})["sessionId"]
    cdp.call("Page.enable", session=session)
    cdp.send("Page.navigate", {"url": url}, session=session)
    cdp.wait_for(lambda m: m.get("method") == "Page.loadEventFired")
    return page["targetId"], session


# Each call of platform-apis.js and the presence key that it needs.
PLATFORM_CALLS = {"share": "share", "digitalGoods": "getDigitalGoodsService", "contacts": "ContactsManager",
                  "barcodeFormats": "BarcodeDetector", "barcodeDetect": "BarcodeDetector", "nfcScan": "NDEFReader",
                  "bluetoothAvailability": "bluetooth", "bluetoothRequestDevice": "bluetooth"}


def platform_calls(cdp, session, present):
    """The outcome of each present platform API call. The call without a user
    activation runs first: the probe run is long enough that its activation expired."""
    calls = {}
    if present.get("share") is True:
        calls["shareNoActivation"] = cdp.evaluate(session, 'window.__platformCall("share")', user_gesture=False)
    for name, key in PLATFORM_CALLS.items():
        if present.get(key) is True:
            calls[name] = cdp.evaluate(session, f"window.__platformCall({json.dumps(name)})")
    return calls


def probe(cdp, url, options, maximize=False, display_size=None, box=False):
    """The probe result of one browser, shared with run_windows.py."""
    target_id, session = open_page(cdp, url)
    result = cdp.evaluate(session, f"window.__probe({json.dumps(options)})")
    result["platformCalls"] = platform_calls(cdp, session, result.get("platformApis") or {})
    result["browserVersion"] = cdp.call("Browser.getVersion")
    if box:
        result["box"] = measure_box(cdp, session)
    if maximize:
        result["afterMaximize"] = maximize_window(cdp, session, target_id, display_size)
    return result


def seed_launch(chrome, cfg, user_data_dir, opts, mode_args, url, font):
    """window.__masking() and the text drawing in `font` of one more profile launch
    with the noise seeds of cfg."""
    plan = launch_plan(chrome, cfg, user_data_dir, opts)
    args = [*plan["args"], *BASE_ARGS, *mode_args, "about:blank"]
    cdp = launch(chrome, args, opts.headful, plan["env"])
    try:
        _, session = open_page(cdp, url)
        return (cdp.evaluate(session, "window.__masking()"),
                cdp.evaluate(session, f"window.__textDrawing({json.dumps(font)})"))
    finally:
        stop(cdp)


def baseline_box(chrome, mode_args, window_args, engine_args, url, headful):
    """The readable-size box of a browser with no profile at the same window size.
    A headful browser in Xvfb sometimes closes the CDP pipe at start (1 of 12
    launches), so a closed pipe gets one more launch."""
    for attempt in (1, 2):
        profile_dir = tempfile.mkdtemp(prefix="hardware-probe-baseline-")
        cdp = launch(chrome, [f"--user-data-dir={profile_dir}", *BASE_ARGS, *engine_args, *mode_args,
                              *window_args, "about:blank"], headful, {})
        try:
            _, session = open_page(cdp, url)
            return measure_box(cdp, session)
        except PipeClosed:
            if attempt == 2:
                raise
            print("run.py: the baseline browser closed the CDP pipe; launching it again", file=sys.stderr)
        finally:
            stop(cdp)
            shutil.rmtree(profile_dir, ignore_errors=True)


def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument("--chrome", required=True)
    ap.add_argument("--out", required=True)
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--config")
    mode.add_argument("--collect", action="store_true")
    ap.add_argument("--host-record", help="launch-plan.ts host output (--config)")
    ap.add_argument("--font-store", default=str(Path.home() / ".antidetect-lw" / "fonts"))
    ap.add_argument("--engine-arg", action="append", default=[], help="ANTIDETECT_ENGINE_ARGS of the core")
    ap.add_argument("--reseed")
    ap.add_argument("--ascii-config", action="store_true",
                    help="diagnostic: pass the config JSON with non-ASCII characters escaped, unlike the core")
    ap.add_argument("--fonts")
    ap.add_argument("--catalog-fonts", action="store_true")
    ap.add_argument("--headful", action="store_true")
    ap.add_argument("--maximize", action="store_true")
    ap.add_argument("--display-size", help="WxH of the X display, the fallback maximize size")
    ap.add_argument("--wm", help="a window manager to start on the X display first, such as openbox")
    opts = ap.parse_args()
    if opts.maximize and not opts.headful:
        ap.error("--maximize needs --headful")
    if opts.config and not opts.host_record:
        ap.error("--config needs --host-record")
    return opts


def main():
    opts = parse_args()
    work = tempfile.mkdtemp(prefix="hardware-probe-")
    profile_dir = os.path.join(work, "profile")
    # A headless browser on Linux draws with SwiftShader. The GPU flags of the
    # core's host probe for the backend of this launch make it draw on the GPU
    # that the host fit was read from.
    mode_args = ["--ozone-platform=x11"] if opts.headful and sys.platform == "linux" else ["--headless=new"]
    plan, extra_env = None, {}
    if opts.config:
        cfg = json.loads(Path(opts.config).read_text())
        if opts.reseed:
            reseed(cfg, opts.reseed)
        plan = launch_plan(opts.chrome, cfg, profile_dir, opts)
        if not opts.headful:
            mode_args += plan["hostProbeGpuArgs"]
        if opts.ascii_config:
            plan["args"] = [CONFIG_FLAG + json.dumps(cfg) if a.startswith(CONFIG_FLAG) else a for a in plan["args"]]
        args = [*plan["args"], *BASE_ARGS, *mode_args]
        extra_env = plan["env"]
        fonts = cfg.get("fonts", [])
    else:
        args = [f"--user-data-dir={profile_dir}", *BASE_ARGS, *opts.engine_arg, *mode_args]
        fonts = json.loads(Path(opts.fonts).read_text()) if opts.fonts else catalog_fonts() if opts.catalog_fonts else []
    args.append("about:blank")

    server = make_server(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    wm = None
    if opts.wm:
        wm = subprocess.Popen([opts.wm], env=browser_env(True, {}), stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL)
        time.sleep(1)
    cdp = launch(opts.chrome, args, opts.headful, extra_env)
    try:
        desktop = plan is not None and not cfg["navigator"]["userAgentData"]["mobile"]
        result = probe(cdp, url, {"fonts": fonts}, opts.maximize, opts.display_size, box=desktop)
        stop(cdp)
        if plan:
            other = json.loads(json.dumps(cfg))
            reseed(other, f"{opts.reseed or 'config'}:other-seed")
            font = ((result.get("consistency") or {}).get("textDrawing") or {}).get("font")
            result["maskingSameSeed"], result["textDrawingSameSeed"] = seed_launch(
                opts.chrome, cfg, os.path.join(work, "same-seed"), opts, mode_args, url, font)
            result["maskingOtherSeed"], result["textDrawingOtherSeed"] = seed_launch(
                opts.chrome, other, os.path.join(work, "other-seed"), opts, mode_args, url, font)
        if desktop:
            window_args = [a for a in plan["args"] if a.startswith("--window-size=")]
            result["boxBaseline"] = baseline_box(opts.chrome, mode_args, window_args, opts.engine_arg, url,
                                                 opts.headful)
        result["launch"] = {"mode": "headful" if opts.headful else "headless", "maximize": opts.maximize,
                            "windowManager": opts.wm, "env": extra_env,
                            "asciiConfig": opts.ascii_config,
                            "configSwitchAscii": all(a.isascii() for a in args if a.startswith(CONFIG_FLAG)),
                            "args": [a for a in args if not a.startswith(CONFIG_FLAG)]}
        if plan:
            result["launch"].update(osKey=plan["osKey"], gpuBackend=plan["gpuBackend"], fit=plan["fit"],
                                    fontSet=plan["fontSet"], hostSignals=plan["hostSignals"])
        Path(opts.out).write_text(json.dumps(result, indent=1))
        print("wrote", opts.out)
    finally:
        if wm:
            wm.terminate()
        stop(cdp)
        server.shutdown()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
