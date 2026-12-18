#!/usr/bin/env python3
"""L1 of docs/specs/2026-11-22-profile-warmup.md (row R8) on a real engine.

A private core on the base port (default 4970) runs hidden warm-up plans over
local fixture sites (base + 1) through a local HTTP proxy (base + 2). A stub
(base + 3) answers the exit IP and the locale country. The core's
WAYLAND_DISPLAY is a decoy compositor, so a window that reaches "the desktop"
shows as a decoy connection. The L1 self-test of D14 reads the engine command
line and a navigator.webdriver probe of the links fixture.

  python3 -I engine/build/verify_warmup.py <chrome> [--dry-run] [--port-base N]

Standard library only. It prints a JSON report and exits 1 on a missing piece.
"""

import argparse
import http.client
import http.server
import json
import os
import select
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
FIXTURES = os.path.join(HERE, "warmup-fixtures")
BUILTIN_LISTS = os.path.join(REPO, "app", "core", "warmup-sites")
CORE_PORT, SITE_PORT, PROXY_PORT, STUB_PORT = 4970, 4971, 4972, 4973
# A warm-up launch must not carry these switches (D14).
FORBIDDEN_SWITCHES = ("--remote-debugging-port", "--load-extension", "--enable-automation")
# TEST-NET-3: an address that no real exit has.
EXIT_IP = "203.0.113.7"
TERMINAL = ("done", "stopped", "failed", "missed", "interrupted")
SITE_HOST = "warmup.test"
PHASE_PATHS = {
    "browse": [("news", "/links"), ("daily", "/banner"), ("members", "/login")],
    "captcha": [("guard", "/captcha")],
}
PAGES = {"/links": "links.html", "/banner": "banner.html",
         "/consent": "consent.html", "/login": "login.html",
         "/captcha": "captcha.html"}


def set_port_base(base):
    global CORE_PORT, SITE_PORT, PROXY_PORT, STUB_PORT
    CORE_PORT, SITE_PORT, PROXY_PORT, STUB_PORT = base, base + 1, base + 2, base + 3


def phase_sites(phase):
    return ["http://%s.%s:%d%s" % (sub, SITE_HOST, SITE_PORT, path)
            for sub, path in PHASE_PATHS[phase]]


def fixture_theme(country):
    """A theme that the built-in list of country lacks. A session mixes that
    list into the plan's lists (spec 2.4), and the plan's themes filter both,
    so this theme keeps every visit on the fixture sites."""
    def themes(name):
        with open(os.path.join(BUILTIN_LISTS, name)) as handle:
            return {site["theme"] for site in json.load(handle)["sites"]}
    names = [n for n in os.listdir(BUILTIN_LISTS)
             if n.endswith(".json") and n != "consent-phrases.json"]
    every = set().union(*(themes(n) for n in names))
    absent = sorted(every - themes(country + ".json"))
    if not absent:
        raise RuntimeError("the built-in %s list covers every theme; pick a "
                           "profile locale whose list lacks one" % country)
    return absent[0]


TIMEZONES = {"GB": "Europe/London", "US": "America/New_York",
             "DE": "Europe/Berlin", "FR": "Europe/Paris"}


def plan_body(profile_id, list_id, minutes, theme):
    return {"profileIds": [profile_id], "siteListIds": [list_id], "themes": [theme],
            "global": False, "minutesPerDay": minutes, "days": 1,
            "window": {"start": "00:00", "end": "23:59"}, "startNow": True,
            "display": "hidden", "cookieBanners": "accept",
            "search": False, "video": False}


def site_list_body(phase, country, theme):
    return {"name": "verify-warmup " + phase, "country": country,
            "sites": [{"url": url, "theme": theme}
                      for url in phase_sites(phase)]}


def describe_plan(args):
    return {
        "engine": args.engine,
        "ports": {"core": CORE_PORT, "site": SITE_PORT, "proxy": PROXY_PORT,
                  "stub": STUB_PORT},
        "core_env": core_env_keys(args, "<temp>/data", "<decoy socket>"),
        "profile": {"name": "verify-warmup-<pid>",
                    "proxy": {"type": "HTTP", "host": "127.0.0.1",
                              "port": PROXY_PORT}},
        "phases": [
            {"phase": "browse", "site_list": site_list_body("browse", "<locale country>", "<theme>"),
             "plan": plan_body("<profile id>", "<list id>", args.minutes, "<theme>"),
             "stop_after_s": args.phase_seconds},
            {"phase": "captcha", "site_list": site_list_body("captcha", "<locale country>", "<theme>"),
             "plan": plan_body("<profile id>", "<list id>", args.minutes, "<theme>")},
        ],
        "evidence": ["event log", "banner click in the child frame",
                     "engine command line", "navigator.webdriver probe",
                     "followed internal link", "login wall", "cookie count",
                     "browse and captcha cookies on disk after the captcha stop",
                     "History rows", "captcha stop screenshot",
                     "decoy connections before, during and after"],
    }


def core_env_keys(args, data, decoy):
    return {"ANTIDETECT_PORT": str(CORE_PORT), "ANTIDETECT_DATA_DIR": data,
            "ANTIDETECT_DEVICE_DB": os.path.join(data, "devices.db"),
            "ANTIDETECT_ENGINE_PATH": args.engine,
            "ANTIDETECT_ENGINE_ARGS": args.engine_args,
            "ANTIDETECT_MCP_ENABLED": "false",
            "ANTIDETECT_EXIT_IP_URL": "http://127.0.0.1:%d/json" % STUB_PORT,
            "ANTIDETECT_GEO_URL": "http://127.0.0.1:%d" % STUB_PORT,
            "WAYLAND_DISPLAY": decoy}


class Quiet(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body, content_type, headers=()):
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(body)))
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)


def site_handler(log):
    class Site(Quiet):
        def do_GET(self):
            path = urllib.parse.urlsplit(self.path).path
            log.append(("GET", self.headers.get("host", ""), path))
            name = "article.html" if path.startswith("/article/") else PAGES.get(path)
            if name is None:
                self.reply(404, b"not found", "text/plain")
                return
            with open(os.path.join(FIXTURES, name), "rb") as handle:
                body = handle.read().replace(b"{{site_port}}", str(SITE_PORT).encode())
            cookie = "visit_%s=1; Max-Age=2592000; Path=/" % path.strip("/").replace("/", "_")
            self.reply(200, body, "text/html; charset=utf-8", [("set-cookie", cookie)])

        def do_POST(self):
            path = urllib.parse.urlsplit(self.path).path
            log.append(("POST", self.headers.get("host", ""), path))
            self.reply(204, b"", "text/plain")
    return Site


def stub_handler(state):
    class Stub(Quiet):
        def do_GET(self):
            if self.path == "/json":
                body = {"ip": EXIT_IP}
            else:
                country = state["country"]
                body = {"ip": EXIT_IP, "country": country,
                        "timezone": TIMEZONES.get(country, "Etc/UTC")}
            self.reply(200, json.dumps(body).encode(), "application/json")
    return Stub


def local_target(host, port):
    """The loopback address for a fixture or stub host, else None: the proxy
    carries no traffic off this machine."""
    if host in ("127.0.0.1", "localhost") or host.endswith("." + SITE_HOST):
        return ("127.0.0.1", port)
    return None


def proxy_handler(counts):
    class Proxy(Quiet):
        def forward(self):
            parts = urllib.parse.urlsplit(self.path)
            target = local_target(parts.hostname or "", parts.port or 80)
            counts[parts.hostname or "?"] = counts.get(parts.hostname or "?", 0) + 1
            if target is None:
                self.reply(502, b"refused", "text/plain")
                return
            length = int(self.headers.get("content-length") or 0)
            body = self.rfile.read(length) if length else None
            upstream = http.client.HTTPConnection(*target, timeout=30)
            path = parts.path + ("?" + parts.query if parts.query else "")
            headers = {k: v for k, v in self.headers.items()
                       if k.lower() not in ("proxy-connection", "connection")}
            upstream.request(self.command, path or "/", body, headers)
            response = upstream.getresponse()
            data = response.read()
            extra = [(k, v) for k, v in response.getheaders()
                     if k.lower() not in ("content-length", "content-type",
                                          "transfer-encoding", "connection")]
            self.reply(response.status, data,
                       response.getheader("content-type", "text/plain"), extra)
            upstream.close()

        do_GET = do_POST = do_HEAD = forward

        def do_CONNECT(self):
            host, _, port = self.path.rpartition(":")
            counts[host] = counts.get(host, 0) + 1
            target = local_target(host, int(port or 443))
            if target is None:
                self.reply(502, b"refused", "text/plain")
                return
            upstream = socket.create_connection(target, timeout=30)
            self.send_response(200, "Connection established")
            self.end_headers()
            tunnel(self.connection, upstream)
    return Proxy


def tunnel(client, upstream):
    pair = [client, upstream]
    try:
        while True:
            ready, _, _ = select.select(pair, [], [], 30)
            if not ready:
                return
            for sock in ready:
                data = sock.recv(65536)
                if not data:
                    return
                (upstream if sock is client else client).sendall(data)
    finally:
        upstream.close()


def serve(port, handler):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def api(method, path, body=None, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        "http://127.0.0.1:%d%s" % (CORE_PORT, path), data=data, method=method,
        headers={"content-type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            payload = response.read()
            status = response.status
    except urllib.error.HTTPError as error:
        payload, status = error.read(), error.code
    if raw:
        return status, payload
    return status, json.loads(payload) if payload else None


def expect_status(result, wanted, what):
    status, body = result
    if status != wanted:
        raise RuntimeError("%s answered %s: %s" % (what, status, body))
    return body


def decoy_connections(socket_path):
    """Client connections on the decoy socket. KWin opens one connection to
    its own socket a few seconds after start; a peer owned by kwin_wayland, or
    one that ss does not list yet, is left out. A real client stays connected,
    so the next sample counts it."""
    out = subprocess.run(["ss", "-xap"], capture_output=True, text=True,
                         check=True).stdout
    owners, peers = {}, []
    for line in out.splitlines():
        fields = line.split()
        if len(fields) < 8 or fields[0] != "u_str":
            continue
        owners[fields[5]] = line
        if fields[1] == "ESTAB" and fields[4] == socket_path:
            peers.append(fields[7])
    return sum(1 for peer in peers if peer in owners and "kwin_wayland" not in owners[peer])


def engine_commands(engine, data):
    """The argv of each running engine browser process that uses a
    user-data-dir under data. Renderers and helpers carry --type and are left out.
    The engine rewrites its process title into one space-joined string, so a
    cmdline without NUL separators splits on spaces."""
    found = []
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open("/proc/%s/cmdline" % pid, "rb") as handle:
                raw = handle.read().decode(errors="replace").rstrip("\0")
        except OSError:
            continue
        argv = raw.split("\0") if "\0" in raw else raw.split(" ")
        if (argv and argv[0] == engine and not any(a.startswith("--type=") for a in argv)
                and any(a.startswith("--user-data-dir=" + data) for a in argv)):
            found.append([a for a in argv if a])
    return found


def wait_engine_exit(engine, data, limit_s=30):
    """Seconds until no engine process uses data. The session row turns
    terminal before SessionManager.stop closes the engine, so a profile file
    read is final only after this."""
    start = time.time()
    while engine_commands(engine, data):
        if time.time() - start > limit_s:
            raise RuntimeError("the engine still ran %d s after the session ended" % limit_s)
        time.sleep(0.5)
    return round(time.time() - start, 1)


def wait_health(core, deadline_s=120):
    deadline = time.time() + deadline_s
    while time.time() < deadline:
        if core.poll() is not None:
            raise RuntimeError("the core exited with %s" % core.returncode)
        try:
            if api("GET", "/api/health")[0] == 200:
                return
        except OSError:
            time.sleep(1)
            continue
        time.sleep(1)
    raise RuntimeError("the core did not answer /api/health in %d s" % deadline_s)


def session_of(plan_id):
    detail = expect_status(api("GET", "/api/warmup/plans/" + plan_id), 200, "plan detail")
    sessions = detail.get("sessions", [])
    return sessions[0] if sessions else None


def browse_evidence_complete(site_log):
    """The fixture requests that the browse rows of R8 and D14 need."""
    seen = {(method, path) for method, _, path in site_log}
    return (("POST", "/consent/accept") in seen and ("GET", "/login") in seen
            and any(m == "POST" and p.startswith("/probe/webdriver/") for m, p in seen)
            and any(m == "GET" and p.startswith("/article/") for m, p in seen))


def wait_session(plan_id, limit_s, ctx, samples, enough=lambda: False):
    """Polls the session to a terminal state. It stops the plan at limit_s,
    or earlier once enough() holds. Each poll records the decoy connections
    and new engine command lines."""
    start, stopped = time.time(), False
    while True:
        samples.append(decoy_connections(ctx["decoy"]))
        for argv in engine_commands(ctx["engine"], ctx["data"]):
            if argv not in ctx["commands"]:
                ctx["commands"].append(argv)
        session = session_of(plan_id)
        if session and session["state"] in TERMINAL:
            return session
        elapsed = time.time() - start
        if (elapsed > limit_s or enough()) and not stopped:
            expect_status(api("POST", "/api/warmup/plans/%s/stop" % plan_id, {}), 200, "plan stop")
            stopped = True
        if elapsed > limit_s + 120:
            raise RuntimeError("the session of %s did not end: %s" % (plan_id, session))
        time.sleep(3)


def events_of(plan_id):
    events, cursor = [], None
    while True:
        query = "limit=500" + ("&after=" + urllib.parse.quote(cursor) if cursor else "")
        page = expect_status(api("GET", "/api/warmup/plans/%s/events?%s" % (plan_id, query)), 200, "events")
        events.extend(page["events"])
        cursor = page.get("cursor")
        if not cursor or not page["events"]:
            return events


def run_phase(phase, ctx, args):
    body = site_list_body(phase, ctx["country"], ctx["theme"])
    listed = expect_status(api("POST", "/api/warmup/site-lists", body), 201, "site list")
    plan = expect_status(api("POST", "/api/warmup/plans",
                             plan_body(ctx["profile"], listed["id"], args.minutes, ctx["theme"])),
                         201, "plan")
    samples = []
    if phase == "browse":
        session = wait_session(plan["id"], args.phase_seconds, ctx, samples,
                               lambda: browse_evidence_complete(ctx["site_log"]))
    else:
        session = wait_session(plan["id"], args.minutes * 60 * 1.2, ctx, samples)
    return {"plan": plan["id"], "session": session, "events": events_of(plan["id"]),
            "decoy_during": samples}


def table_rows(path, query):
    """Rows of a closed engine SQLite file, read from a copy."""
    if not os.path.exists(path):
        return None
    copy = path + ".verify-copy"
    shutil.copyfile(path, copy)
    try:
        connection = sqlite3.connect(copy)
        try:
            return [row[0] for row in connection.execute(query)]
        finally:
            connection.close()
    finally:
        os.remove(copy)


def profile_folder_evidence(data, profile_id):
    folder = os.path.join(data, "user-data", profile_id, "Default")
    cookies = next((p for p in (os.path.join(folder, "Network", "Cookies"),
                                os.path.join(folder, "Cookies")) if os.path.exists(p)), None)
    return {
        "history_urls": table_rows(os.path.join(folder, "History"), "SELECT url FROM urls ORDER BY id"),
        "cookie_hosts": table_rows(cookies, "SELECT host_key FROM cookies") if cookies else None,
    }


def save_screenshot(events, out):
    stop = next((e for e in events if e["kind"] == "stop" and e["hasScreenshot"]), None)
    if stop is None:
        return None
    status, payload = api("GET", "/api/warmup/events/%s/screenshot" % stop["id"], raw=True)
    if status != 200 or not payload.startswith(b"\x89PNG"):
        return {"status": status, "png": False}
    path = os.path.join(out, "captcha-stop.png")
    with open(path, "wb") as handle:
        handle.write(payload)
    return {"status": status, "png": True, "path": path, "bytes": len(payload)}


def missing_pieces(report, site_log):
    browse, captcha = report["browse"], report["captcha"]
    kinds = [(e["kind"], e.get("detail") or "") for e in browse["events"]]
    folder = report["profile_folder"]
    decoy = [report["decoy_before"], *browse["decoy_during"],
             *captcha["decoy_during"], report["decoy_after"]]
    checks = {
        "banner_in_child_frame": ("POST", "cmp.%s:%d" % (SITE_HOST, SITE_PORT),
                                  "/consent/accept") in site_log,
        "banner_event": any(k == "cookie_banner" and "accepted" in d for k, d in kinds),
        "internal_link_followed": any(p.startswith("/article/") for _, _, p in site_log),
        "login_wall": any(k == "login_wall" for k, _ in kinds),
        "proxy_carried_fixtures": any(h.endswith(SITE_HOST) for h in report["proxy_requests"]),
        "cookie_count": (browse["session"].get("cookieCount") or 0) > 0,
        "cookies_kept_after_stop": bool(folder["cookie_hosts"]),
        "captcha_cookie_kept_after_stop": "guard.%s" % SITE_HOST in (folder["cookie_hosts"] or []),
        "history_rows": bool(folder["history_urls"]),
        "captcha_stop": captcha["session"].get("stopReason") == "captcha",
        "captcha_screenshot": bool(report["screenshot"] and report["screenshot"]["png"]),
        "no_desktop_window": len(set(decoy)) == 1,
        "engine_command_seen": bool(report["engine_commands"]),
        "no_forbidden_switch": not any(a.split("=")[0] in FORBIDDEN_SWITCHES
                                       for argv in report["engine_commands"] for a in argv),
        "webdriver_false": any(p == "/probe/webdriver/false" for _, _, p in site_log)
        and not any(p.startswith("/probe/webdriver/") and p != "/probe/webdriver/false"
                    for _, _, p in site_log),
    }
    report["checks"] = checks
    return [name for name, ok in checks.items() if not ok]


def start_core(args, data, decoy, out):
    env = decoy.apply(dict(os.environ))
    env.update(core_env_keys(args, data, decoy.socket_path))
    log = open(os.path.join(out, "core.log"), "wb")
    return subprocess.Popen(["pnpm", "--filter", "@antidetect/core", "start"],
                            cwd=REPO, env=env, stdout=log, stderr=subprocess.STDOUT,
                            start_new_session=True)


def stop_group(process):
    try:
        os.killpg(process.pid, signal.SIGTERM)
        process.wait(timeout=20)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        return


def create_profile(state, preset):
    body = {"name": "verify-warmup-%d" % os.getpid(),
            "proxy": {"type": "HTTP", "host": "127.0.0.1", "port": PROXY_PORT}}
    if preset:
        body["options"] = {"hardwarePresetId": preset}
    profile = expect_status(api("POST", "/api/profiles", body), 200, "profile create")
    locale = profile.get("locale") or "en-GB"
    state["country"] = locale.split("-")[-1].upper()
    return profile["id"], state["country"]


def run(args, report):
    sys.path.insert(0, HERE)
    from private_compositor import PrivateCompositor

    out = args.out or tempfile.mkdtemp(prefix="verify-warmup-")
    data = os.path.join(out, "data")
    os.makedirs(data, exist_ok=True)
    shutil.copyfile(args.device_db, os.path.join(data, "devices.db"))
    site_log, proxy_counts, state = [], {}, {"country": "GB"}
    servers = [serve(SITE_PORT, site_handler(site_log)),
               serve(PROXY_PORT, proxy_handler(proxy_counts)),
               serve(STUB_PORT, stub_handler(state))]
    decoy = PrivateCompositor(args.engine, "default")
    core = profile_id = None
    report["out"] = out
    try:
        decoy.start()
        report["decoy_before"] = decoy_connections(decoy.socket_path)
        core = start_core(args, data, decoy, out)
        wait_health(core)
        profile_id, country = create_profile(state, args.preset)
        ctx = {"profile": profile_id, "country": country, "decoy": decoy.socket_path,
               "engine": args.engine, "data": data, "commands": [], "site_log": site_log,
               "theme": fixture_theme(country)}
        report.update(profile=profile_id, country=country, theme=ctx["theme"])
        report["browse"] = run_phase("browse", ctx, args)
        report["captcha"] = run_phase("captcha", ctx, args)
        report["screenshot"] = save_screenshot(report["captcha"]["events"], out)
        report["decoy_after"] = decoy_connections(decoy.socket_path)
        report["engine_exit_after_captcha_s"] = wait_engine_exit(args.engine, data)
        report["profile_folder"] = profile_folder_evidence(data, profile_id)
        report["engine_commands"] = ctx["commands"]
        report["proxy_requests"] = dict(proxy_counts)
        report["site_requests"] = [list(entry) for entry in site_log]
        report["missing"] = missing_pieces(report, site_log)
    finally:
        if core is not None:
            if profile_id is not None:
                report["cleanup_delete"] = api("DELETE", "/api/profiles/" + profile_id)[0]
            stop_group(core)
        decoy.stop()
        for server in servers:
            server.shutdown()


def parse_args(argv):
    parser = argparse.ArgumentParser(
        description="L1 of the profile-warmup spec: hidden warm-up plans on "
                    "a real engine over local fixture sites (row R8).")
    parser.add_argument("engine", help="the engine binary for ANTIDETECT_ENGINE_PATH")
    parser.add_argument("--dry-run", action="store_true",
                        help="print the plan as JSON and start nothing")
    parser.add_argument("--out", help="the run folder (default: a new temp folder)")
    parser.add_argument("--device-db", default=os.path.expanduser("~/.antidetect-lw/devices.db"),
                        help="a device database to copy into the private data folder")
    parser.add_argument("--engine-args", default="--password-store=basic",
                        help="ANTIDETECT_ENGINE_ARGS of the private core")
    parser.add_argument("--preset",
                        help="a device catalog preset id; unset takes a random device")
    parser.add_argument("--port-base", type=int, default=4970,
                        help="the core port; site, proxy and stub take the next three")
    # A site visit follows a link with a chance of about 1 in 3 (READING in
    # app/core/src/warmup/reading.ts), so the browse phase runs until the
    # fixture log holds every piece, with a 9-minute cap.
    parser.add_argument("--minutes", type=int, default=10,
                        help="minutesPerDay of each plan; 5 is the smallest the plan accepts")
    parser.add_argument("--phase-seconds", type=int, default=540,
                        help="the browse phase stops its plan once the evidence is in, "
                             "or after this many seconds")
    return parser.parse_args(argv)


def main(argv):
    args = parse_args(argv)
    args.engine = os.path.abspath(args.engine)
    set_port_base(args.port_base)
    if args.dry_run:
        print(json.dumps(describe_plan(args), indent=1))
        return 0
    report = {}
    try:
        run(args, report)
    except (OSError, RuntimeError, KeyError, ValueError) as error:
        report["error"] = "%s: %s" % (type(error).__name__, error)
    print(json.dumps(report, indent=1, default=str))
    return 1 if report.get("error") or report.get("missing", ["run"]) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
