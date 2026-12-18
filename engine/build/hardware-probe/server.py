"""Serve the hardware probe page on 127.0.0.1 and record the request headers.

  server.py <port> [--options FILE] [--save-dir DIR] [--once]

/echo returns the headers of the last request for each path, keyed by the path
on 127.0.0.1 and by host and path on another host name. /options.json
returns the --options file ({"fonts": [...]}) or {}. POST /result?name=N saves
the body to <save-dir>/N.json; --once exits after the first saved result.
run.py imports make_server() and runs it in a thread.
"""

import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
STATIC = {"/": "probe.html", "/probe.html": "probe.html", "/frame.html": "frame.html",
          "/common.js": "common.js", "/page.js": "page.js", "/worker.js": "worker.js", "/sw.js": "sw.js",
          "/platform-apis.js": "platform-apis.js", "/masking.js": "masking.js", "/consistency.js": "consistency.js"}
HINTS = ["Sec-CH-UA-Platform-Version", "Sec-CH-UA-Arch", "Sec-CH-UA-Model", "Sec-CH-UA-Bitness",
         "Sec-CH-UA-Full-Version-List", "Sec-CH-UA-WoW64", "Sec-CH-UA-Form-Factors", "Device-Memory",
         "Sec-CH-Device-Memory", "DPR", "Sec-CH-DPR", "Viewport-Width", "Sec-CH-Viewport-Width"]
# A cross-site frame gets a hint only when the top document delegates it.
DELEGATE = ", ".join(f"ch-{h.lower().removeprefix('sec-ch-')}=*" for h in HINTS if h.startswith("Sec-CH-"))


def make_server(port, options=None, save_dir=None, once=False):
    seen = {}
    done = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            return

        def send_body(self, body, ctype):
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-CH", ", ".join(HINTS))
            self.send_header("Critical-CH", "Sec-CH-DPR, Sec-CH-UA-Platform-Version")
            self.send_header("Permissions-Policy", DELEGATE)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = urlsplit(self.path).path
            host = self.headers.get("Host", "")
            seen[path if host.startswith("127.0.0.1") else host + path] = dict(self.headers.items())
            if path == "/echo":
                self.send_body(json.dumps(seen).encode(), "application/json")
            elif path == "/options.json":
                self.send_body(json.dumps(options or {}).encode(), "application/json")
            elif path in STATIC:
                name = STATIC[path]
                ctype = "text/html" if name.endswith(".html") else "text/javascript"
                self.send_body((ROOT / name).read_bytes(), ctype)
            else:
                self.send_error(404)

        def do_POST(self):
            url = urlsplit(self.path)
            name = parse_qs(url.query).get("name", ["collect"])[0]
            if url.path != "/result" or save_dir is None or not re.fullmatch(r"[\w.-]+", name):
                self.send_error(400)
                return
            body = self.rfile.read(int(self.headers["Content-Length"]))
            out = Path(save_dir) / f"{name}.json"
            out.write_text(json.dumps(json.loads(body), indent=1))
            print("saved", out, flush=True)
            self.send_body(b"{}", "application/json")
            if once:
                done.set()

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.result_saved = done
    return server


def main():
    args = sys.argv[1:]
    port = int(args[0])
    options = json.loads(Path(args[args.index("--options") + 1]).read_text()) if "--options" in args else None
    save_dir = args[args.index("--save-dir") + 1] if "--save-dir" in args else None
    server = make_server(port, options, save_dir, "--once" in args)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    print(f"serving http://127.0.0.1:{port}/", flush=True)
    server.result_saved.wait()
    server.shutdown()


if __name__ == "__main__":
    main()
