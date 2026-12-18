"""The proxy route checks of tab-and-domain-proxy spec 3.3 on a compiled engine.

verify_automation.py runs each check of ROUTE_CHECKS. A check starts its own
engines, with fake proxies of fake_proxy.py as the launch proxy and as the
relays of the rules. Every page is on a made-up host that a fake proxy answers.
"""

import json
import os
import shutil
import subprocess
import time

from automation_client import EngineError
from fake_proxy import CUT_PATH, FakeProxy, StunSocket, closed_port, incomplete_chain, wait_for
from input_probe import human_path

RESTORE = ["--restore-last-session", "--hide-crash-restore-bubble"]
# The time in which a request that must not happen would have come.
SETTLE_S = 1.5

HTML, SCRIPT = "text/html", "text/javascript"

# A page that loads one resource of each kind of spec 2.5.
PARTS_HTML = b"""<!doctype html><title>parts</title>
<img src="http://cdn.ruled.test/image"><iframe src="http://frame.test/plain"></iframe>
<script>
fetch("http://fetch.test/data", {mode: "no-cors"});
navigator.sendBeacon("http://beacon.test/data", "x");
new Worker("/worker.js");
window.sockets = ["ws://socket.test/", "ws://socket.ruled.test/"].map(url => new WebSocket(url));
</script>"""
WORKER_JS = b"""fetch("http://worker.test/data", {mode: "no-cors"});
new WebSocket("ws://workersocket.test/");"""
SOCKET_HTML = b"""<!doctype html><title>socket</title><script>
window.mark = Math.random();
window.socket = new WebSocket("ws://" + new URLSearchParams(location.search).get("host") + "/");
</script>"""
LINKS_HTML = b"""<!doctype html><title>links</title><style>
a, button { position: absolute; left: 100px; width: 200px; height: 40px; }
</style>
<a style="top:100px" target="_blank" href="http://blank.test/plain">blank</a>
<a style="top:200px" href="http://control.test/plain">control</a>
<button style="top:300px" onclick="window.open('http://opened.test/plain')">open</button>"""
FORM_HTML = b"""<!doctype html><title>form</title>
<form id="form" method="post" action="http://form.test/answer"><input name="a" value="b"></form>"""
PRECONNECT_HTML = b"""<!doctype html><title>preconnect</title>
<link rel="preconnect" href="https://hint.test"><link rel="preconnect" href="https://hint.ruled.test">
<link rel="dns-prefetch" href="https://lookup.test"><link rel="prefetch" href="http://prefetch.test/data">"""
SERVICE_JS = b"""self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(clients.claim()));
self.addEventListener("fetch", event => {
  if (new URL(event.request.url).pathname === "/from-worker")
    event.respondWith(new Response("worker"));
});
self.addEventListener("message", event => event.waitUntil(fetch(event.data, {mode: "no-cors"})));"""
SERVICE_HTML = b"<!doctype html><title>service</title>"
SHARED_JS = b"""onconnect = event => {
  event.ports[0].onmessage = message => fetch(message.data, {mode: "no-cors"});
};"""
EMPTY_HTML = b"""<!doctype html><title>empty</title><style>
button { position: absolute; left: 100px; top: 100px; width: 200px; height: 40px; }
</style><button onclick="opened = window.open(''); opened.document.write('<title>written</title>')">open</button>"""

PAGES = {
    "/parts": (HTML, PARTS_HTML),
    "/worker.js": (SCRIPT, WORKER_JS),
    "/socket": (HTML, SOCKET_HTML),
    "/links": (HTML, LINKS_HTML),
    "/form": (HTML, FORM_HTML),
    "/preconnect": (HTML, PRECONNECT_HTML),
    "/service.js": (SCRIPT, SERVICE_JS),
    "/service": (HTML, SERVICE_HTML),
    "/from-worker": ("text/plain", b"network"),
    "/shared.js": (SCRIPT, SHARED_JS),
    "/empty": (HTML, EMPTY_HTML),
}

# Gathers ICE candidates with a STUN server on the port, and gives them all.
CANDIDATES = """new Promise(resolve => {
  const found = [];
  const pc = new RTCPeerConnection({iceServers: [{urls: "stun:127.0.0.1:%d"}]});
  const end = () => { pc.close(); resolve(found); };
  pc.createDataChannel("probe");
  pc.onicecandidate = event => event.candidate ? found.push(event.candidate.candidate) : end();
  pc.createOffer().then(offer => pc.setLocalDescription(offer));
  setTimeout(end, 8000);
})"""


class Probe:
    """One check: its proxies, its routes file and its engine. start(name,
    extra, headful) and stop(engine, client) come from verify_automation.py. So
    does person(engine), a keyboard and a mouse on the private X display, which
    is None for a headless engine."""

    def __init__(self, name, expect, start, stop, person, work):
        self.name = name
        self.work = work
        self.expect = expect
        self.start_engine, self.stop_engine, self.person_of = start, stop, person
        self.routes_file = os.path.join(work, "routes-%s.json" % name)
        self.closers = []
        self.engine = self.client = None
        self.launch, self.tab, self.other, self.domain = (
            self.proxy(kind) for kind in ("launch", "tab", "other", "domain"))

    def proxy(self, kind):
        proxy = FakeProxy(kind, PAGES)
        self.closers.append(proxy.close)
        return proxy

    def routes(self, **ports):
        """The table of the rules tab, other and domain. The domain rule covers
        ruled.test. ports replaces or adds the port of a rule, None removes it."""
        table = {"tab": self.tab.port, "other": self.other.port, "domain": self.domain.port, **ports}
        return {"routes": [{"rule": rule, "port": port} for rule, port in table.items() if port],
                "domains": [{"domain": "ruled.test", "rule": "domain"}]}

    def start(self, routes=None, proxied=True, extra=(), headful=None):
        """An engine with the routes file, and with the launch proxy unless
        proxied is False. The same name keeps the profile folder."""
        with open(self.routes_file, "w") as handle:
            json.dump(routes or self.routes(), handle)
        args = ["--antidetect-proxy-routes=" + self.routes_file, *extra]
        if proxied:
            args += ["--proxy-server=http://127.0.0.1:%d" % self.launch.port, "--proxy-bypass-list=<-loopback>"]
        self.engine, self.client = self.start_engine("routes-" + self.name, args, headful)

    def stop(self, gently=False):
        """gently closes through the engine, which then writes its session."""
        if gently:
            self.client.call("close")
            try:
                self.engine.wait(timeout=20)
            except subprocess.TimeoutExpired:
                self.expect(False, "the engine still runs 20 s after close")
        if self.engine:
            self.stop_engine(self.engine, self.client)
        self.engine = self.client = None

    def close(self):
        self.stop()
        for close in self.closers:
            close()

    def open(self, url, rule=None, window=False):
        params = {"url": url, "window": window, "foreground": not window}
        if rule:
            params["proxyRule"] = rule
        tab = self.client.call("newTab", params)["tab"]
        self.loaded(tab["id"], url)
        return tab

    def loaded(self, tab, url):
        done = wait_for(lambda: self.value(
            tab, "document.readyState === 'complete' && location.href") == url, 15)
        self.expect(done, "%s did not load %s" % (tab, url))

    def value(self, tab, script):
        """None for undefined, which is also the answer of a page that goes away."""
        return self.client.call("evaluate", {"tab": tab, "script": script, "world": "main"}).get("json")

    def info(self, tab):
        return next((t for t in self.client.call("listTabs")["tabs"] if t["id"] == tab), None)

    def tab_at(self, url):
        return wait_for(lambda: next(
            (t for t in self.client.call("listTabs")["tabs"] if t["url"] == url), None), 15)

    def click(self, tab, point, **pointer):
        self.client.call("dispatchGesture", {"tab": tab, "gesture": {"type": "pointer", "touch": False, "pointer": {
            "kind": "click", "button": "left", "path": human_path((20, 20), point), **pointer}}})

    def person(self):
        return self.person_of(self.engine)

    def only(self, proxy, *hosts):
        """Each of hosts reached proxy and no other one."""
        for host in hosts:
            self.expect(wait_for(lambda: proxy.count(host)),
                        "%s did not reach the %s proxy, which saw %r" % (host, proxy.name, sorted(proxy.hosts())))
        time.sleep(0.2)
        for other in (self.launch, self.tab, self.other, self.domain):
            wrong = set(hosts) & other.hosts()
            self.expect(other is proxy or not wrong, "%r also reached the %s proxy" % (sorted(wrong), other.name))

    def fails(self, tab, url, code="ERR_PROXY_CONNECTION_FAILED"):
        try:
            self.client.call("navigate", {"tab": tab, "url": url})
        except EngineError as error:
            self.expect(error.code == "navigation_failed" and code in error.message,
                        "%s failed with %s, want %s" % (url, error, code))
            return
        self.expect(False, "%s loaded with no proxy behind its rule" % url)


def check_order(probe):
    """D1 to D3: the domain, then the tab, then the launch proxy, for each kind
    of request of a page."""
    probe.start()
    ruled = probe.open("http://page.test/parts", "tab")
    plain = probe.open("http://plainpage.test/plain")
    probe.client.call("evaluate", {"tab": plain["id"], "script": "new Image().src = 'http://second.ruled.test/i'; 0"})
    probe.only(probe.tab, "page.test", "frame.test", "fetch.test", "beacon.test", "worker.test", "socket.test",
               "workersocket.test")
    probe.only(probe.domain, "cdn.ruled.test", "socket.ruled.test", "second.ruled.test")
    probe.only(probe.launch, "plainpage.test")
    probe.expect(ruled.get("proxyRule") == "tab" and "proxyRule" not in plain,
                 "listTabs gives the rules %r and %r" % (ruled.get("proxyRule"), plain.get("proxyRule")))
    # The address of the machine itself takes the same order (D4).
    probe.open("http://app.localhost/plain", "tab")
    probe.only(probe.tab, "app.localhost")


def check_no_fallback(probe):
    """D6: a proxy that refuses and a rule with no port block their tab."""
    probe.start(probe.routes(dead=closed_port()))
    tab = probe.client.call("newTab", {"window": False, "proxyRule": "dead"})["tab"]["id"]
    probe.fails(tab, "http://dead.test/plain")
    # A direct connection would reach this port, since the host is an address.
    probe.fails(tab, "http://127.0.0.1:%d/plain" % probe.other.port)
    probe.client.call("setTabProxy", {"tab": tab, "rule": "gone", "reload": False})
    probe.fails(tab, "http://gone.test/plain")
    good = probe.open("http://good.test/plain", "tab")["id"]
    probe.tab.close()
    probe.fails(good, "http://stopped.test/plain")
    time.sleep(SETTLE_S)
    blocked = {"dead.test", "gone.test", "stopped.test", "127.0.0.1"}
    for proxy in (probe.launch, probe.other, probe.domain):
        with proxy.lock:
            seen = {host for _, host, _, _ in proxy.requests}
        probe.expect(not blocked & seen, "the %s proxy got %r" % (proxy.name, sorted(blocked & seen)))
    probe.open("http://still.test/plain")
    probe.only(probe.launch, "still.test")


def check_first_request(probe, headful):
    """D9: the first request of a new tab and of each restored tab takes the
    rule, with the port that the second launch gives it."""
    probe.start(extra=RESTORE, headful=headful)
    probe.open("http://first.test/plain", "tab")
    probe.open("http://second.test/plain", "tab")
    probe.only(probe.tab, "first.test", "second.test")
    probe.stop(gently=True)
    again = probe.proxy("again")
    before = {host: probe.tab.count(host) for host in ("first.test", "second.test")}
    probe.start(probe.routes(tab=again.port), extra=RESTORE, headful=headful)
    for host in before:
        tab = probe.tab_at("http://%s/plain" % host)
        probe.expect(tab and tab.get("proxyRule") == "tab", "%s came back as %r" % (host, tab))
        if not again.count(host):
            # The tab loads when it shows.
            probe.client.call("goHistory", {"tab": tab["id"], "action": "reload"})
        probe.expect(wait_for(lambda: again.count(host)), "%s did not reach its proxy after the restart" % host)
        probe.expect(probe.tab.count(host) == before[host], "%s reached the old port" % host)
    probe.expect(not {"first.test", "second.test"} & (probe.launch.hosts() | probe.domain.hosts()),
                 "a restored tab reached another proxy: %r" % sorted(probe.launch.hosts()))


def check_live_change(probe):
    """D7: a tab change ends the connections of that tab and reloads it. A
    domain change ends the connections to the domain and reloads nothing."""
    probe.start()
    moved = probe.open("http://moved.test/socket?host=movedsocket.test", "tab")["id"]
    kept = probe.open("http://kept.test/socket?host=keptsocket.test", "other")["id"]
    opened = "window.socket.readyState === 1"
    for tab in (moved, kept):
        probe.expect(wait_for(lambda: probe.value(tab, opened)), "%s has no open WebSocket" % tab)
    marks = {tab: probe.value(tab, "window.mark") for tab in (moved, kept)}
    later = probe.proxy("later")
    probe.client.call("setProxyRoutes", probe.routes(later=later.port))
    answer = probe.client.call("setTabProxy", {"tab": moved, "rule": "later"})["tab"]
    probe.expect(answer["proxyRule"] == "later", "setTabProxy gave %r" % answer)
    probe.expect(wait_for(lambda: later.count("movedsocket.test", "ws")), "the tab did not load again")
    probe.expect(wait_for(lambda: "movedsocket.test" not in probe.tab.open_websockets()),
                 "the WebSocket of the old route stayed open")
    probe.expect(probe.value(moved, "window.mark") != marks[moved], "the tab kept its old page")
    probe.expect(probe.value(kept, opened) and probe.value(kept, "window.mark") == marks[kept],
                 "the other tab lost its WebSocket or its page")
    routes = probe.routes(later=later.port)
    routes["domains"].append({"domain": "keptsocket.test", "rule": "domain"})
    probe.client.call("setProxyRoutes", routes)
    probe.expect(wait_for(lambda: probe.value(kept, "window.socket.readyState === 3")),
                 "the WebSocket to the new domain stayed open")
    probe.expect(probe.value(kept, "window.mark") == marks[kept], "a domain change reloaded a page")
    # A page that came from a form loads again with GET.
    form = probe.open("http://form.test/form", "tab")["id"]
    probe.value(form, "document.getElementById('form').submit(); 0")
    probe.loaded(form, "http://form.test/answer")
    probe.client.call("setTabProxy", {"tab": form, "rule": "other"})
    probe.expect(wait_for(lambda: probe.other.methods("form.test", "/answer") == ["GET"]),
                 "the form page came again with %r" % probe.other.methods("form.test", "/answer"))
    cleared = probe.client.call("setTabProxy", {"tab": form, "rule": None})["tab"]
    probe.expect("proxyRule" not in cleared and wait_for(lambda: probe.launch.count("form.test")),
                 "the cleared tab gave %r" % cleared)


def check_popup(probe):
    """D8: window.open, target=_blank and a ctrl click take the rule of their
    page. A tab that the person or an agent opens has none."""
    probe.start()
    tab = probe.open("http://opener.test/links", "tab", window=True)["id"]
    for point, host, pointer in (((200, 120), "blank.test", {}), ((200, 220), "control.test", {
            "modifiers": ["Control"]}), ((200, 320), "opened.test", {})):
        probe.click(tab, point, **pointer)
        opened = probe.tab_at("http://%s/plain" % host)
        probe.expect(opened and opened.get("proxyRule") == "tab", "%s opened as %r" % (host, opened))
        probe.only(probe.tab, host)
        probe.client.call("closeTab", {"tab": opened["id"]})
    probe.open("http://agent.test/plain")
    probe.only(probe.launch, "agent.test")


def check_webrtc(probe):
    """Spec 2.5: in a launch with no proxy, a page with a tab rule and a page on
    a ruled domain give no candidate and send no UDP. The plain page shows that
    the probe works."""
    stun = StunSocket()
    probe.closers.append(stun.close)
    script = CANDIDATES % stun.port
    probe.start(proxied=False)
    ruled = probe.open("http://call.test/plain", "tab")["id"]
    probe.expect(probe.value(ruled, script) == [], "a tab with a rule gave a candidate")
    domain = probe.open("http://call.ruled.test/plain")["id"]
    probe.expect(probe.value(domain, script) == [], "a ruled domain gave a candidate")
    probe.expect(stun.packets == 0, "%d UDP packets left a page with a rule" % stun.packets)
    plain = probe.client.call("newTab", {"window": False, "url": "http://127.0.0.1:%d/plain" % probe.other.port})
    plain = plain["tab"]["id"]
    time.sleep(0.5)
    probe.expect(probe.value(plain, script), "a plain page gives no candidate, so the probe proves nothing")
    packets = stun.packets
    # The same tab, on its way to a ruled domain and then back.
    probe.client.call("navigate", {"tab": plain, "url": "http://next.ruled.test/plain"})
    probe.expect(probe.value(plain, script) == [] and stun.packets == packets,
                 "the tab gave a candidate or sent UDP after its step to a ruled domain")
    probe.client.call("setTabProxy", {"tab": plain, "rule": "tab"})
    probe.client.call("setTabProxy", {"tab": plain, "rule": None})
    probe.client.call("navigate", {"tab": plain, "url": "http://127.0.0.1:%d/plain" % probe.other.port})
    probe.expect(probe.value(plain, script), "the plain page lost its candidates after the rule went")


def check_service_worker(probe):
    """Spec 2.5: a tab with a rule bypasses the service worker. The requests of
    the worker take the rule that all its tabs share, else the launch proxy."""
    probe.start()
    site = "http://work.localhost"
    read = "fetch('/from-worker').then(answer => answer.text())"
    tell = ("navigator.serviceWorker.getRegistration()"
            ".then(worker => worker.active.postMessage('http://%s/data')).then(() => 0)")
    plain = probe.open(site + "/service")["id"]
    probe.value(plain, "navigator.serviceWorker.register('/service.js').then(() => 0)")
    probe.expect(wait_for(lambda: probe.value(plain, "!!navigator.serviceWorker.controller")),
                 "the worker does not control the plain tab")
    probe.expect(probe.value(plain, read) == "worker", "the worker does not answer the plain tab")
    ruled = probe.open(site + "/service", "tab")["id"]
    probe.expect(probe.value(ruled, read) == "network" and
                 not probe.value(ruled, "!!navigator.serviceWorker.controller"),
                 "the worker answers a tab with a rule")
    ready = ("Promise.race([navigator.serviceWorker.ready.then(worker => worker.active.state),"
             "new Promise(resolve => setTimeout(resolve, 5000, 'none'))])")
    probe.expect(probe.value(ruled, ready) == "activated", "serviceWorker.ready does not resolve in a tab with a rule")
    probe.expect(probe.tab.count("work.localhost") >= 2, "the tab with a rule did not reach its proxy")
    probe.value(ruled, tell % "mixed.test")
    probe.only(probe.launch, "mixed.test")
    probe.client.call("closeTab", {"tab": plain})
    time.sleep(SETTLE_S)
    probe.value(ruled, tell % "shared.test")
    probe.only(probe.tab, "shared.test")


def check_preconnect(probe):
    """Spec 2.5: a preconnect and a prefetch take the route of their request."""
    probe.start()
    probe.open("http://hints.test/preconnect", "tab")
    probe.only(probe.tab, "hint.test", "prefetch.test")
    probe.only(probe.domain, "hint.ruled.test")
    time.sleep(SETTLE_S)
    wrong = (probe.launch.hosts() | probe.other.hosts()) & {
        "hints.test", "hint.test", "hint.ruled.test", "lookup.test", "prefetch.test"}
    probe.expect(not wrong, "another proxy got %r" % sorted(wrong))


def check_page_requests(probe):
    """D4: the browser process loads a payment manifest and a background fetch
    for a page, and both take the route of its tab."""
    probe.start()
    pay = probe.open("http://pay.localhost/plain", "tab")["id"]
    probe.value(pay, """new PaymentRequest([{supportedMethods: "https://manifest.test/unique"}],
        {total: {label: "t", amount: {currency: "USD", value: "1"}}}).canMakePayment().then(() => 0, () => 0)""")
    probe.only(probe.tab, "manifest.test")
    back = probe.open("http://back.localhost/service", "tab")["id"]
    probe.value(back, """navigator.serviceWorker.register("/service.js")
        .then(() => navigator.serviceWorker.ready)
        .then(worker => worker.backgroundFetch.fetch("one", ["http://fetched.localhost/data"])).then(() => 0)""")
    probe.only(probe.tab, "fetched.localhost")


def check_download(probe):
    """D6: a download that loses its connection resumes through the rule of its
    tab. The profile saves to a folder of the check."""
    profile = os.path.join(probe.work, "routes-" + probe.name, "Default")
    folder = os.path.join(probe.work, "downloads")
    os.makedirs(profile)
    os.makedirs(folder)
    with open(os.path.join(profile, "Preferences"), "w") as handle:
        json.dump({"download": {"default_directory": folder, "prompt_for_download": False}}, handle)
    probe.start()
    tab = probe.open("http://files.test/plain", "tab")["id"]
    probe.value(tab, "location.href = 'http://files.test%s'; 0" % CUT_PATH)
    again = wait_for(lambda: len(probe.tab.methods("files.test", CUT_PATH)) >= 2)
    probe.expect(again, "the download did not resume through the tab proxy, which saw %r"
                 % probe.tab.methods("files.test", CUT_PATH))
    probe.only(probe.tab, "files.test")


def check_certificate(probe):
    """D4: the server of a page with a rule names the place of its issuer
    certificate, and no proxy gets a request for it. The plain tab shows that
    the probe works."""
    if not shutil.which("openssl"):
        print("NOTE proxy_routes_certificate: no openssl on PATH, so the check did not run")
        return
    context = incomplete_chain(probe.work, "chain.test", "http://issuer.test/unique.crt")
    probe.tab.tls = context
    probe.start()
    load = "new Image().src = 'https://chain.test/image'; 0"
    probe.value(probe.open("http://secure.test/plain", "tab")["id"], load)
    probe.only(probe.tab, "chain.test")
    time.sleep(SETTLE_S)
    for proxy in (probe.launch, probe.tab, probe.other, probe.domain):
        probe.expect(not proxy.count("issuer.test"), "the %s proxy got a certificate request" % proxy.name)
    # Only now: the browser itself also opens tunnels through the launch proxy,
    # and each one would ask for the issuer.
    probe.launch.tls = context
    probe.value(probe.open("http://unruled.test/plain")["id"], load)
    probe.expect(wait_for(lambda: probe.launch.count("issuer.test")),
                 "a plain tab asks for no certificate, so the probe proves nothing")


def check_empty_popup(probe):
    """D4, D8: the page of window.open('') keeps the route of its own tab when
    its opener or the tab itself gets a rule."""
    probe.start()
    opener = probe.open("http://writer.test/empty", window=True)["id"]
    known = {tab["id"] for tab in probe.client.call("listTabs")["tabs"]}
    probe.click(opener, (200, 120))
    popup = wait_for(lambda: next(
        (tab["id"] for tab in probe.client.call("listTabs")["tabs"] if tab["id"] not in known), None))
    probe.expect(popup, "the click opened no tab")
    send = """opened.fetch("http://%s/data", {mode: "no-cors"});
        opened.navigator.sendBeacon("http://beacon%s/data", "x"); new opened.WebSocket("ws://socket%s/"); 0"""

    def hosts(name):
        return name, "beacon" + name, "socket" + name

    probe.client.call("setTabProxy", {"tab": popup, "rule": "tab"})
    probe.value(opener, send % (("popup.test",) * 3))
    probe.only(probe.tab, *hosts("popup.test"))
    probe.client.call("setTabProxy", {"tab": opener, "rule": "other", "reload": False})
    probe.value(opener, send % (("later.test",) * 3))
    probe.only(probe.tab, *hosts("later.test"))
    probe.expect(probe.value(popup, "document.title") == "written", "the popup lost the page that its opener wrote")


def check_shared_worker(probe):
    """Spec 2.5: a shared worker has the rule of its tab from its first request.
    One that outlives its page follows the tab that connects to it later."""
    probe.start()
    ruled = probe.open("http://blob.localhost/plain", "tab")["id"]
    probe.value(ruled, """new SharedWorker(URL.createObjectURL(new Blob(
        ["fetch('http://first.test/data', {mode: 'no-cors'})"], {type: "text/javascript"}))); 0""")
    probe.only(probe.tab, "first.test")
    connect = ("window.worker = new SharedWorker('/shared.js', {extendedLifetime: true});"
               "worker.port.postMessage('http://%s/data'); 0")
    tab = probe.open("http://share.localhost/plain")["id"]
    probe.value(tab, connect % "before.test")
    probe.only(probe.launch, "before.test")
    url = "http://share.localhost/service"
    probe.client.call("navigate", {"tab": tab, "url": url})
    probe.loaded(tab, url)
    probe.value(tab, "window.old = true")
    probe.client.call("setTabProxy", {"tab": tab, "rule": "tab"})
    probe.expect(wait_for(lambda: probe.value(tab, "!window.old && document.readyState === 'complete'")),
                 "the page did not load again with its rule")
    probe.value(tab, connect % "late.test")
    probe.only(probe.tab, "late.test")


def check_session(probe, headful):
    """D9: the rule stays with a tab that moves to another window, also through
    a restart, and comes back with a closed tab."""
    probe.start(extra=RESTORE, headful=headful)
    probe.open("http://stays.test/plain")
    person = probe.person()
    if person:
        # Keys close the tab, since closeTab leaves no entry to reopen.
        url = "http://closed.test/plain"
        closed = probe.open(url, "tab")["id"]
        seen = probe.tab.count("closed.test")
        person.keys("keydown Control_L", "key w", "keyup Control_L")
        probe.expect(wait_for(lambda: not probe.info(closed)), "Ctrl+W did not close the tab")
        person.keys("keydown Control_L", "keydown Shift_L", "key t", "keyup Shift_L", "keyup Control_L")
        again = probe.tab_at(url)
        probe.expect(again and again.get("proxyRule") == "tab", "the closed tab came back as %r" % again)
        probe.expect(wait_for(lambda: probe.tab.count("closed.test") > seen), "the closed tab did not load")
        probe.only(probe.tab, "closed.test")
    else:
        print("NOTE proxy_routes_session: no X display, so no closed tab was reopened")
    tab = probe.open("http://carried.test/plain", "tab")["id"]
    moved = probe.client.call("moveTab", {"tab": tab, "window": "new"})["tab"]
    probe.expect(moved.get("proxyRule") == "tab", "the moved tab reads %r" % moved)
    probe.stop(gently=True)
    seen = probe.tab.count("carried.test")
    probe.start(extra=RESTORE, headful=headful)
    back = probe.tab_at("http://carried.test/plain")
    probe.expect(back and back.get("proxyRule") == "tab", "the moved tab came back as %r" % back)
    probe.expect(wait_for(lambda: probe.tab.count("carried.test") > seen), "the moved tab did not load")
    probe.only(probe.tab, "carried.test")


def check_menu(probe, headful):
    """D12: the tab menu item reports its tab, and the read waits without
    holding another call."""
    probe.start(headful=headful)
    client = probe.client
    first = client.call("readTabProxyRequests", {"waitMs": 0})
    probe.expect(first["events"] == [], "the first read gave %r" % first)
    started = time.time()
    read = client.send("readTabProxyRequests", {"since": first["cursor"], "waitMs": 1000})
    client.call("listTabs")
    between = time.time() - started
    waited = client.wait(read)
    probe.expect(between < 0.5 and waited["events"] == [] and time.time() - started >= 0.9,
                 "a call answered %.2f s into the wait, and the wait gave %r" % (between, waited))
    person = probe.person()
    if not person:
        print("NOTE proxy_routes_menu: no X display, so no menu was opened")
        return
    tab = next(t for t in client.call("listTabs")["tabs"] if t["default"])
    # "Pin" comes first for the letter p, then "Proxy for this tab".
    person.tab_menu("key p", "sleep 1", "key p", "sleep 1", "key Return")
    found = client.call("readTabProxyRequests", {"since": first["cursor"], "waitMs": 5000})
    probe.expect([event["tab"] for event in found["events"]] == [tab["id"]] and
                 all(event["seq"] > 0 and event["at"] > 0 for event in found["events"]),
                 "the menu item gave %r" % found)


# The name of each check, its function and whether it needs a windowed engine: a
# headless engine restores no session on every platform and shows no menu.
ROUTE_CHECKS = [
    ("proxy_routes_order", check_order, False),
    ("proxy_routes_no_fallback", check_no_fallback, False),
    ("proxy_routes_first_request", check_first_request, True),
    ("proxy_routes_live_change", check_live_change, False),
    ("proxy_routes_popup", check_popup, False),
    ("proxy_routes_webrtc", check_webrtc, False),
    ("proxy_routes_service_worker", check_service_worker, False),
    ("proxy_routes_preconnect", check_preconnect, False),
    ("proxy_routes_page_requests", check_page_requests, False),
    ("proxy_routes_download", check_download, False),
    ("proxy_routes_certificate", check_certificate, False),
    ("proxy_routes_empty_popup", check_empty_popup, False),
    ("proxy_routes_shared_worker", check_shared_worker, False),
    ("proxy_routes_session", check_session, True),
    ("proxy_routes_menu", check_menu, True),
]


class RoutePerson:
    """A keyboard and a mouse on the engine window of a private X display.
    geometry() gives the box of that window, and activate() its focus."""

    def __init__(self, geometry, activate):
        self.geometry, self.activate = geometry, activate

    def keys(self, *strokes):
        self.activate()
        subprocess.run(["xte", *strokes], check=True)

    def tab_menu(self, *strokes):
        """Opens the menu of the first tab, then presses strokes."""
        left, top, _, _ = self.geometry()
        self.keys("mousemove %d %d" % (left + 120, top + 20), "mouseclick 3", "sleep 1", *strokes)
