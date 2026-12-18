"""The login page of the form_fill check in verify_automation.py
(frameless-windows spec 3.3). Standard library only.
"""

import http.server
import shutil
import subprocess
import threading

from png_codec import decode_png

# A sign-in form that posts to /session. Every value is a fake.
LOGIN_HTML = b"""<!doctype html><html><head><title>login probe</title><style>
body { margin: 0; }
form { position: absolute; left: 100px; top: 100px; }
input, button { display: block; width: 240px; height: 32px; margin: 0 0 12px;
  box-sizing: border-box; }
</style></head><body>
<form id="form" action="/session" method="post">
<input id="user" name="username" autocomplete="username"
  aria-label="User field">
<input id="pass" name="password" type="password"
  autocomplete="current-password" aria-label="Password field">
<button id="go" type="submit" aria-label="Sign in">Sign in</button>
</form></body></html>"""

SIGNED_IN_HTML = (b"<!doctype html><html><head><title>signed in</title>"
                  b"</head><body>signed in</body></html>")

# The fill state of the form, for an evaluate in the page world.
FILL_STATE = """(() => {
  const user = document.getElementById("user");
  const pass = document.getElementById("pass");
  return { user: user.value, pass: pass.value,
           userAutofill: user.matches(":autofill"),
           passAutofill: pass.matches(":autofill") };
})()"""


# The page after a sign-in is white. A pixel with a channel under this value
# belongs to browser UI that covers the page.
DARK_CHANNEL = 200
# The Save button of the bubble alone has about 2,500 such pixels.
BUBBLE_PIXELS = 1000


def covered_pixels(window):
    """How many pixels of X11 window `window` are not white, in the right
    half between 15 % and 60 % of its height. The save bubble opens there,
    under the key icon of the address bar. It is no X11 window of its own."""
    grab = shutil.which("import")
    if not grab:
        raise RuntimeError("the save bubble reading needs ImageMagick import "
                           "on PATH")
    out = subprocess.run([grab, "-window", window, "png24:-"],
                         capture_output=True, check=True)
    width, height, rows = decode_png(out.stdout)
    return sum(1 for row in rows[height * 15 // 100:height * 60 // 100]
               for pixel in row[width // 2:] if min(pixel) < DARK_CHANNEL)


class LoginServer:
    """Serves the form at /login and the page after a sign-in at /session."""

    def __init__(self):
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def page(self, body):
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                if self.path == "/login":
                    self.page(LOGIN_HTML)
                    return
                self.send_response(404)
                self.end_headers()

            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                self.page(SIGNED_IN_HTML)

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.origin = "http://127.0.0.1:%d" % self.httpd.server_address[1]
        self.login_url = self.origin + "/login"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()
