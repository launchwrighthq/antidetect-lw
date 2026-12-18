"""The network capture checks of browser-client spec 3.3 (D1, D2, R1).

verify_automation.py runs each check of CAPTURE_CHECKS on its own engine.
An http server on 127.0.0.1 serves the probe pages and the API answers, and
keeps the request headers it got, so the A/B check can compare them.
"""

import base64
import datetime
import http.server
import json
import statistics
import threading
import time

BIG_BYTES = 20 * 1024 * 1024
CAP_DEFAULT = 1024 * 1024
RES_BYTES = 32 * 1024
AB_REQUESTS = 40
AB_ROUNDS = 5

PAGE_HTML = b"""<!doctype html><html><head><title>capture probe</title></head>
<body><button id="go" onclick="clickFetch()">Fetch on click</button><script>
async function post() {
  const r = await fetch('/cap/api/echo', {method: 'POST',
    headers: {'content-type': 'application/json', 'x-probe-token': 'tok-42'},
    body: JSON.stringify({user: 'alice', n: 7})});
  return await r.json();
}
async function postBlob() {
  const blob = new Blob([JSON.stringify({blob: 'b'.repeat(70000)})],
                        {type: 'application/json'});
  const r = await fetch('/cap/api/echo?blob', {method: 'POST', body: blob});
  return (await r.json()).echo.blob.length;
}
function clickFetch() {
  fetch('/cap/api/click').then(r => r.json()).then(j => window.clicked = j);
}
</script></body></html>"""

WORKERS_HTML = b"""<!doctype html><html><head><title>worker probe</title></head>
<body><script>
window.fromWorker = new Promise(resolve => {
  const worker = new Worker('/cap/worker.js');
  worker.onmessage = event => resolve(event.data);
});
window.fromServiceWorker = (async () => {
  await navigator.serviceWorker.register('/cap/sw.js');
  const registration = await navigator.serviceWorker.ready;
  return new Promise(resolve => {
    navigator.serviceWorker.onmessage = event => resolve(event.data);
    registration.active.postMessage('go');
  });
})();
</script></body></html>"""

WORKER_JS = b"""fetch('/cap/api/from-worker').then(r => r.text())
  .then(text => postMessage(text));"""

SERVICE_WORKER_JS = b"""self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(clients.claim()));
self.addEventListener('message', event => {
  event.waitUntil(fetch('/cap/api/from-sw').then(r => r.text())
    .then(text => event.source.postMessage(text)));
});"""

BIG_HTML = b"""<!doctype html><html><head><title>big probe</title></head>
<body><script>
window.big = (async () => {
  const bytes = new Uint8Array(await (await fetch('/cap/big')).arrayBuffer());
  let ok = true;
  for (let i = 0; i < bytes.length; i += 4099) {
    if (bytes[i] !== i % 251) { ok = false; break; }
  }
  return {length: bytes.length, ok, last: bytes[bytes.length - 1]};
})();
</script></body></html>"""

AB_HTML = b"""<!doctype html><html><head><title>timing probe</title></head>
<body><script>
window.timing = async (tag, count) => {
  performance.clearResourceTimings();
  const start = performance.now();
  await Promise.all(Array.from({length: count}, (_, i) =>
    fetch('/cap/res?i=' + i + '&tag=' + tag).then(r => r.arrayBuffer())));
  const total = performance.now() - start;
  const entries = performance.getEntriesByType('resource')
      .filter(e => e.name.includes('&tag=' + tag));
  const durations = entries.map(e => e.duration);
  const waits = entries.map(e => e.responseStart - e.requestStart);
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
  return {total, count: entries.length, duration: mean(durations),
          ttfb: mean(waits), globals: Object.getOwnPropertyNames(window).length};
};
</script></body></html>"""


def big_body():
    pattern = bytes(i % 251 for i in range(251 * 4096))
    reps = BIG_BYTES // len(pattern) + 1
    return (pattern * reps)[:BIG_BYTES]


class CaptureServer:
    """The probe pages and the API answers of the capture checks."""

    def __init__(self):
        self.headers = {}
        self.clicks = 0
        self.big = big_body()
        server = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def answer(self, status, kind, body, extra=()):
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                for name, value in extra:
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                path, _, query = self.path.partition("?")
                server.headers.setdefault(path, []).append(
                    (query, [name.lower() for name in self.headers.keys()]))
                pages = {
                    "/cap/page.html": PAGE_HTML,
                    "/cap/workers.html": WORKERS_HTML,
                    "/cap/big.html": BIG_HTML,
                    "/cap/ab.html": AB_HTML,
                }
                if path in pages:
                    self.answer(200, "text/html", pages[path],
                                [("Set-Cookie", "capwire=page-cookie; Path=/")])
                elif path == "/cap/worker.js":
                    self.answer(200, "text/javascript", WORKER_JS)
                elif path == "/cap/sw.js":
                    self.answer(200, "text/javascript", SERVICE_WORKER_JS)
                elif path == "/cap/api/click":
                    server.clicks += 1
                    self.answer(200, "application/json", json.dumps(
                        {"clicked": True, "n": server.clicks}).encode())
                elif path in ("/cap/api/from-worker", "/cap/api/from-sw"):
                    self.answer(200, "text/plain", path.encode())
                elif path == "/cap/big":
                    self.answer(200, "application/octet-stream", server.big)
                elif path == "/cap/res":
                    self.answer(200, "application/octet-stream",
                                b"r" * RES_BYTES)
                else:
                    self.answer(404, "text/plain", b"not found")

            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                reply = json.dumps({"ok": True,
                                    "echo": json.loads(body)}).encode()
                self.answer(200, "application/json", reply,
                            [("X-Probe-Reply", "pong"),
                             ("Set-Cookie", "capreply=post-cookie; Path=/"),
                             ("Set-Cookie", "capsecond=two; Path=/")])

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def header(headers, name):
    """The values of `name` in a HeaderList, in order."""
    return [h["value"] for h in headers or [] if h["name"].lower() == name]


def requests_for(client, suffix, since=0):
    """The newest copy of each captured request whose URL ends with suffix."""
    found = {}
    result = client.call("readCapturedRequests", {"since": since})
    for request in result["requests"]:
        if request["url"].split("?")[0].endswith(suffix):
            found[request["requestId"]] = request
    return list(found.values())


def wait_request(client, suffix, check, timeout=10):
    deadline = time.time() + timeout
    seen = []
    while time.time() < deadline:
        seen = requests_for(client, suffix)
        for request in seen:
            if check(request):
                return request
        time.sleep(0.1)
    raise AssertionError("no captured request for %s fits; saw %r" %
                         (suffix, seen[-2:]))


def read_body(client, request_id):
    data = b""
    while True:
        chunk = client.call("readResponseBody",
                            {"requestId": request_id, "offset": len(data)})
        data += base64.b64decode(chunk["dataBase64"])
        if chunk["eof"] or chunk["size"] == 0:
            return data, chunk


def load(client, url):
    client.call("navigate", {"url": url})
    for _ in range(200):
        state = client.call("evaluate", {"script": "document.readyState"})
        if state["json"] == "complete":
            return
        time.sleep(0.05)
    raise AssertionError("the page did not finish loading: " + url)


def page(client, script):
    return client.call("evaluate", {"script": script, "world": "main"})["json"]


# Checks: each takes (expect, client, server) and raises through expect.


def capture_post(expect, client, server):
    client.call("startNetworkCapture", {"urls": [server.base + "/cap/*"]})
    load(client, server.base + "/cap/page.html")
    reply = page(client, "post()")
    expect(reply == {"ok": True, "echo": {"user": "alice", "n": 7}},
           "the page got %r" % reply)
    post = wait_request(client, "/cap/api/echo",
                        lambda r: r["state"] == "complete" and
                        r["bodyState"] == "complete")
    expect(post["method"] == "POST" and post["status"] == 200 and
           post["source"] == "document" and post["frameId"].startswith("f"),
           "the POST entry reads %r" % post)
    expect(header(post["requestHeaders"], "x-probe-token") == ["tok-42"],
           "requestHeaders lack x-probe-token: %r" % post["requestHeaders"])
    parts = post.get("requestBody") or []
    sent = b"".join(base64.b64decode(p["dataBase64"]) for p in parts
                    if p["type"] in ("bytes", "blob"))
    expect(json.loads(sent) == {"user": "alice", "n": 7},
           "requestBody reads %r" % parts)
    expect(header(post["responseHeaders"], "x-probe-reply") == ["pong"] and
           post["mimeType"] == "application/json",
           "responseHeaders read %r" % post["responseHeaders"])
    body, chunk = read_body(client, post["requestId"])
    expect(json.loads(body) == reply and chunk["eof"],
           "readResponseBody gave %r" % body[:200])
    expect(page(client, "postBlob()") == 70000, "the blob POST failed")
    blob = wait_request(client, "/cap/api/echo",
                        lambda r: r["url"].endswith("?blob") and
                        r["state"] == "complete")
    blob_parts = [p for p in blob.get("requestBody") or []
                  if p["type"] == "blob"]
    expect(blob_parts and blob_parts[0]["truncated"] is True and
           len(base64.b64decode(blob_parts[0]["dataBase64"])) == 64 * 1024 and
           blob_parts[0]["size"] == 70011,
           "the blob body part reads %r" %
           [{k: v for k, v in p.items() if k != "dataBase64"}
            for p in blob.get("requestBody") or []])
    navigation = wait_request(client, "/cap/page.html",
                              lambda r: r["state"] == "complete")
    expect(navigation["source"] == "navigation" and
           navigation.get("navigationId") and
           navigation["resourceType"] == "document",
           "the navigation entry reads %r" % navigation)
    print("NOTE capture_post: %d request header(s), %d byte body, %d byte "
          "reply" % (len(post["requestHeaders"]), len(sent), len(body)))


def wire_headers(expect, client, server):
    client.call("startNetworkCapture", {"urls": [server.base + "/cap/*"]})
    load(client, server.base + "/cap/page.html")
    page(client, "post()")
    post = wait_request(client, "/cap/api/echo",
                        lambda r: r["state"] == "complete" and
                        r.get("rawResponseHeaders"))
    cookies = header(post.get("rawRequestHeaders"), "cookie")
    expect(any("capwire=page-cookie" in c for c in cookies),
           "rawRequestHeaders lack the Cookie: %r" %
           post.get("rawRequestHeaders"))
    for name in ("sec-fetch-mode", "origin", "accept-encoding"):
        expect(header(post["rawRequestHeaders"], name),
               "rawRequestHeaders lack %s" % name)
    set_cookies = header(post["rawResponseHeaders"], "set-cookie")
    expect(set_cookies == ["capreply=post-cookie; Path=/",
                           "capsecond=two; Path=/"],
           "rawResponseHeaders Set-Cookie reads %r" % set_cookies)
    expect(not header(post["responseHeaders"], "set-cookie"),
           "the loader headers carry Set-Cookie, so D2 proves nothing")
    navigation = wait_request(client, "/cap/page.html",
                              lambda r: r.get("rawResponseHeaders"))
    expect(header(navigation["rawResponseHeaders"], "set-cookie") ==
           ["capwire=page-cookie; Path=/"],
           "the navigation lacks its raw Set-Cookie: %r" %
           navigation["rawResponseHeaders"])


def response_wait(expect, client, server):
    load(client, server.base + "/cap/page.html")
    snapshot = client.call("snapshot")
    button = [e for e in snapshot["elements"] if e["name"] == "Fetch on click"]
    expect(button, "the snapshot has no button")
    wait = client.call("armResponseWait",
                       {"url": "*/cap/api/click", "method": "GET",
                        "status": 200})["waitId"]
    started = time.time()
    client.call("click", {"ref": button[0]["ref"], "humanInput": False})
    outcome = client.call("responseWaitOutcome",
                          {"waitId": wait, "waitMs": 10000})
    took = (time.time() - started) * 1000
    body = json.loads(base64.b64decode(outcome["body"]["dataBase64"]))
    expect(body == {"clicked": True, "n": server.clicks},
           "the outcome body reads %r" % body)
    expect(outcome["request"]["status"] == 200 and
           outcome["request"]["state"] == "complete" and
           outcome["body"]["truncated"] is False,
           "the outcome request reads %r" % outcome["request"])
    try:
        client.call("responseWaitOutcome", {"waitId": wait, "waitMs": 0})
        raise AssertionError("a cleared wait answered")
    except Exception as error:
        expect(getattr(error, "code", "") == "no_such_wait",
               "a cleared wait gave %r" % error)
    missed = client.call("armResponseWait",
                         {"url": "*/cap/never"})["waitId"]
    try:
        client.call("responseWaitOutcome", {"waitId": missed, "waitMs": 300})
        raise AssertionError("a wait with no response answered")
    except Exception as error:
        expect(getattr(error, "code", "") == "timeout",
               "a missed wait gave %r" % error)
    expect(error_code(client.call, "responseWaitOutcome",
                      {"waitId": missed, "waitMs": 0}) == "no_such_wait",
           "a second outcome call after a timeout did not give no_such_wait")
    print("NOTE response_wait: click to outcome %.0f ms, no capture running"
          % took)


def error_code(call, *args):
    """The error code of a call that must fail."""
    try:
        call(*args)
    except Exception as error:
        return getattr(error, "code", repr(error))
    raise AssertionError("the call gave a result")


def wait_expiry(expect, client, server):
    """A wait with no outcome call by expireMs goes, with its matched record;
    an outcome call that started before then keeps it."""
    for bad in (0, 600001, 1.5, "1000"):
        code = error_code(client.call, "armResponseWait",
                          {"url": "*/cap/never", "expireMs": bad})
        expect(code == "invalid_argument",
               "expireMs %r gave %r, want invalid_argument" % (bad, code))
    load(client, server.base + "/cap/page.html")
    idle = client.call("armResponseWait",
                       {"url": "*/cap/never", "expireMs": 400})["waitId"]
    matched = client.call("armResponseWait",
                          {"url": "*/cap/api/click", "expireMs": 1500})["waitId"]
    clicks = server.clicks
    page(client, "fetch('/cap/api/click').then(r => r.text()); 1")
    deadline = time.time() + 1.2
    while server.clicks == clicks and time.time() < deadline:
        time.sleep(0.05)
    expect(server.clicks > clicks, "the fetch did not reach the server")
    time.sleep(max(0, deadline + 0.8 - time.time()))
    for wait in (idle, matched):
        code = error_code(client.call, "responseWaitOutcome",
                          {"waitId": wait, "waitMs": 0})
        expect(code == "no_such_wait",
               "an expired wait %s gave %r, want no_such_wait" % (wait, code))
    held = client.call("armResponseWait",
                       {"url": "*/cap/never", "expireMs": 300})["waitId"]
    started = time.time()
    code = error_code(client.call, "responseWaitOutcome",
                      {"waitId": held, "waitMs": 1000})
    took = (time.time() - started) * 1000
    expect(code == "timeout" and took >= 900,
           "an outcome call past expireMs gave %r after %.0f ms, want timeout"
           " after 1000 ms" % (code, took))


def worker_sources(expect, client, server):
    client.call("startNetworkCapture", {"urls": [server.base + "/cap/*"]})
    load(client, server.base + "/cap/workers.html")
    expect(page(client, "window.fromWorker") == "/cap/api/from-worker",
           "the dedicated worker fetch failed")
    expect(page(client, "window.fromServiceWorker") == "/cap/api/from-sw",
           "the service worker fetch failed")
    worker = wait_request(client, "/cap/api/from-worker",
                          lambda r: r["state"] == "complete")
    expect(worker["source"] == "dedicatedWorker" and
           worker.get("frameId", "").startswith("f"),
           "the worker fetch reads source %r frame %r" %
           (worker["source"], worker.get("frameId")))
    script = wait_request(client, "/cap/worker.js",
                          lambda r: r["state"] == "complete")
    expect(script["source"] == "dedicatedWorker",
           "the worker script reads source %r" % script["source"])
    sw = wait_request(client, "/cap/api/from-sw",
                      lambda r: r["state"] == "complete")
    expect(sw["source"] == "serviceWorker" and "frameId" not in sw,
           "the service worker fetch reads source %r frame %r" %
           (sw["source"], sw.get("frameId")))
    body, _ = read_body(client, sw["requestId"])
    expect(body == b"/cap/api/from-sw", "the service worker body reads %r" %
           body)


def body_cap(expect, client, server):
    client.call("startNetworkCapture", {"urls": [server.base + "/cap/big"]})
    load(client, server.base + "/cap/big.html")
    got = page(client, "window.big")
    expect(got == {"length": BIG_BYTES, "ok": True,
                   "last": (BIG_BYTES - 1) % 251},
           "the page got %r of a %d byte body" % (got, BIG_BYTES))
    big = wait_request(client, "/cap/big",
                       lambda r: r["bodyState"] != "capturing" and
                       r["state"] == "complete")
    expect(big["bodyState"] == "truncated" and big["bodySize"] == CAP_DEFAULT,
           "the entry reads bodyState %r bodySize %r" %
           (big["bodyState"], big["bodySize"]))
    body, chunk = read_body(client, big["requestId"])
    expect(body == server.big[:CAP_DEFAULT] and chunk["eof"],
           "the held body differs from the first %d bytes" % CAP_DEFAULT)


def timing_round(client, tag, capture_on):
    if capture_on:
        client.call("startNetworkCapture", {})
    result = page(client, "timing(%s, %d)" % (json.dumps(tag), AB_REQUESTS))
    if capture_on:
        client.call("stopNetworkCapture")
    return result


def timing_ab(expect, client, server):
    load(client, server.base + "/cap/ab.html")
    timing_round(client, "warm", False)
    rounds = {False: [], True: []}
    for index in range(AB_ROUNDS):
        for capture_on in (False, True):
            tag = "%s%d" % ("on" if capture_on else "off", index)
            rounds[capture_on].append(timing_round(client, tag, capture_on))
    for result in rounds[False] + rounds[True]:
        expect(result["count"] == AB_REQUESTS,
               "a round saw %d resource entries" % result["count"])
    globals_seen = {r["globals"] for r in rounds[False] + rounds[True]}
    expect(len(globals_seen) == 1, "the window globals changed: %r" %
           globals_seen)
    names = {}
    for query, seen in server.headers["/cap/res"]:
        tag = query.split("tag=")[-1]
        if tag != "warm":
            names.setdefault(tag[:2] == "on", set()).add(tuple(sorted(seen)))
    expect(names[True] == names[False],
           "the server saw other headers with capture on: %r" % names)
    errors = [m for m in client.call("readConsole")["messages"]
              if m["level"] == "error"]
    expect(not errors, "the page logged errors: %r" % errors)

    def median(capture_on, key):
        return statistics.median(r[key] for r in rounds[capture_on])

    def spread(capture_on, key):
        values = [r[key] for r in rounds[capture_on]]
        return max(values) - min(values)

    rows = []
    for key in ("duration", "ttfb", "total"):
        off, on = median(False, key), median(True, key)
        rows.append("%s off %.2f on %.2f ms (off spread %.2f)" %
                    (key, off, on, spread(False, key)))
    print("NOTE timing_ab %s: %d rounds of %d fetches of %d KiB: %s" %
          (datetime.date.today().isoformat(), AB_ROUNDS, AB_REQUESTS,
           RES_BYTES // 1024, "; ".join(rows)))
    noise = max(spread(False, "duration"), 1.0)
    excess = median(True, "duration") - median(False, "duration")
    expect(excess <= noise,
           "capture on adds %.2f ms per resource, over the %.2f ms noise" %
           (excess, noise))


CAPTURE_CHECKS = [
    ("capture_post", capture_post),
    ("wire_headers", wire_headers),
    ("response_wait", response_wait),
    ("wait_expiry", wait_expiry),
    ("worker_sources", worker_sources),
    ("body_cap", body_cap),
    ("timing_ab", timing_ab),
]
