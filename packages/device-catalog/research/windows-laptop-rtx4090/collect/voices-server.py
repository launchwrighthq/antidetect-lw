"""Serve voices.html at / and save one POST /result.

voices-server.py <port> --options FILE --save-dir DIR --once
"""
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
args = sys.argv[1:]
port = int(args[0])
save_dir = Path(args[args.index("--save-dir") + 1])
done = threading.Event()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        return

    def do_GET(self):
        path = urlsplit(self.path).path
        body = (HERE / "voices.html").read_bytes() if path == "/" else b"{}"
        self.send_response(200)
        self.send_header("Content-Type", "text/html" if path == "/" else "application/json")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        url = urlsplit(self.path)
        name = parse_qs(url.query).get("name", ["voices"])[0]
        if not re.fullmatch(r"[\w.-]+", name):
            self.send_error(400)
            return
        body = self.rfile.read(int(self.headers["Content-Length"]))
        text = json.dumps(json.loads(body), indent=1, ensure_ascii=False)
        (save_dir / f"{name}.json").write_text(text)
        print("saved", name, flush=True)
        self.send_response(200)
        self.end_headers()
        done.set()


server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
done.wait()
server.shutdown()
