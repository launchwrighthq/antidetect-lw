"""The tab and domain proxies against the stub daemon and the fakes (tab-and-domain-proxy 2.9)."""

from __future__ import annotations

import pytest

from antidetect_client_python import (
    Client,
    DomainTaken,
    EngineLacksProxyRules,
    InvalidDomain,
    InvalidProxy,
    ProviderProxy,
    Proxy,
    ProxyRuleError,
    ProxyUnreachable,
    ScriptProxy,
    TooManyRules,
)
from antidetect_client_python.testing import FakeClient, FakeSession

SECRET = "secret-value"
LINE = f"socks5://user:{SECRET}@198.51.100.7:1080"
TAB = {"id": "tab-1", "url": "about:blank", "title": "", "windowId": "window-1", "active": True,
       "default": True}
RULE = {
    "id": "r1", "kind": "tab", "domains": [], "tabs": ["tab-1"],
    "proxy": {"source": "static", "label": "SOCKS5 198.51.100.7:1080", "type": "SOCKS5",
              "host": "198.51.100.7", "port": 1080, "hasLogin": True},
    "state": "ok", "reason": None, "exitIp": "203.0.113.4", "exitCountry": "DE",
}
SET_RESULT = {"rule": RULE, "exitIp": "203.0.113.4", "exitCountry": "DE",
              "warnings": ["timezone_mismatch"]}
ROUTED_TAB = {**TAB, "proxyRule": "r1", "proxy": "SOCKS5 198.51.100.7:1080"}


@pytest.fixture
def session(stub):
    stub.route("GET", "/api/profiles", body=[{"id": "p1", "tileStatus": "running"}])
    stub.pinned_tab("p1")
    stub.tool("p1", "set_dialog_policy", body={"ok": True})
    with Client(stub.url) as client:
        yield client.open("p1")


def bodies(stub, tool):
    return stub.bodies("POST", f"/api/profiles/p1/tools/{tool}")


def test_a_tab_sets_and_clears_its_proxy(stub, session):
    stub.tool("p1", "set_tab_proxy", body={"tab": ROUTED_TAB, **SET_RESULT})
    stub.tool("p1", "clear_tab_proxy", body={"tab": TAB})
    tab = session.tab("tab-1")
    result = tab.set_proxy(LINE)
    assert (tab.proxy, result["tab"].proxy) == (None, "SOCKS5 198.51.100.7:1080")
    assert {**result, "tab": None} == {**SET_RESULT, "tab": None}
    assert result["tab"].clear_proxy().proxy is None
    assert bodies(stub, "set_tab_proxy") == [{"tab": "tab-1", "proxy": LINE}]
    assert bodies(stub, "clear_tab_proxy") == [{"tab": "tab-1"}]


@pytest.mark.parametrize(("proxy", "sent"), [
    (LINE, LINE),
    (Proxy("HTTP", "198.51.100.7", 8080, "user", SECRET),
     {"type": "HTTP", "host": "198.51.100.7", "port": 8080, "username": "user",
      "password": SECRET}),
    (ProviderProxy("iproyal", "DE"),
     {"source": "provider", "provider": "iproyal", "country": "DE"}),
    (ProviderProxy("webshare", "US", account="second", lifetime_minutes=30),
     {"source": "provider", "provider": "webshare", "country": "US", "account": "second",
      "lifetimeMinutes": 30}),
    (ScriptProxy("s1"), {"source": "script", "scriptId": "s1"}),
    (ScriptProxy("s1", country="US", params={"key": SECRET}),
     {"source": "script", "scriptId": "s1", "country": "US", "params": {"key": SECRET}}),
])
def test_each_proxy_form_reaches_the_three_tools_that_take_one(stub, session, proxy, sent):
    stub.tool("p1", "set_tab_proxy", body={"tab": ROUTED_TAB, **SET_RESULT})
    stub.tool("p1", "set_domain_proxy", body=SET_RESULT)
    stub.tool("p1", "new_tab", body={"tab": ROUTED_TAB})
    session.tab("tab-1").set_proxy(proxy)
    session.set_domain_proxy(["example.com"], proxy)
    assert session.new_tab(window=False, proxy=proxy).proxy == "SOCKS5 198.51.100.7:1080"
    assert bodies(stub, "set_tab_proxy") == [{"tab": "tab-1", "proxy": sent}]
    assert bodies(stub, "set_domain_proxy") == [{"domains": ["example.com"], "proxy": sent}]
    assert bodies(stub, "new_tab") == [{"window": False, "proxy": sent}]
    if not isinstance(proxy, str):
        assert SECRET not in repr(proxy)


def test_new_tab_with_no_proxy_sends_no_proxy(stub, session):
    stub.tool("p1", "new_tab", body={"tab": TAB})
    assert session.new_tab().proxy is None
    assert bodies(stub, "new_tab") == [{"window": True}]


def test_the_session_sets_clears_and_lists_domain_proxies(stub, session):
    rules = {"profile": None, "domainRules": [{**RULE, "kind": "domain", "tabs": [],
                                               "domains": ["example.com"]}], "tabRules": []}
    stub.tool("p1", "set_domain_proxy", body=SET_RESULT)
    stub.tool("p1", "clear_domain_proxy", body={"removed": ["example.com"]})
    stub.tool("p1", "list_proxies", body=rules)
    assert session.set_domain_proxy(("example.com",), LINE)["warnings"] == ["timezone_mismatch"]
    assert session.clear_domain_proxy(["example.com", "example.org"]) == ["example.com"]
    assert session.list_proxies() == rules
    assert bodies(stub, "clear_domain_proxy") == [{"domains": ["example.com", "example.org"]}]
    assert bodies(stub, "list_proxies") == [{}]


def test_a_bad_argument_raises_before_any_call_and_shows_no_value(stub, session):
    with pytest.raises(TypeError) as caught:
        session.tab("tab-1").set_proxy({"host": "h", "password": SECRET})
    assert str(caught.value).endswith("not dict")
    with pytest.raises(TypeError, match="list of names"):
        session.set_domain_proxy("example.com", LINE)
    with pytest.raises(ValueError, match="at least one"):
        session.clear_domain_proxy([])
    assert bodies(stub, "set_tab_proxy") + bodies(stub, "set_domain_proxy") == []


@pytest.mark.parametrize(("code", "error_class"), [
    ("proxy_unreachable", ProxyUnreachable),
    ("invalid_proxy", InvalidProxy),
    ("invalid_domain", InvalidDomain),
    ("domain_taken", DomainTaken),
    ("too_many_rules", TooManyRules),
    ("engine_lacks_proxy_rules", EngineLacksProxyRules),
])
def test_each_proxy_code_has_its_class(stub, session, code, error_class):
    stub.tool("p1", "set_domain_proxy", 422, {"code": code, "message": "refused"})
    with pytest.raises(ProxyRuleError) as caught:
        session.set_domain_proxy(["example.com"], LINE)
    assert type(caught.value) is error_class
    assert (caught.value.code, caught.value.status) == (code, 422)
    assert SECRET not in str(caught.value)


def test_a_set_waits_longer_than_the_client_timeout(session, monkeypatch):
    waits = {}

    def request(method, path, body=None, timeout_s=None):
        waits[path.rpartition("/")[2]] = timeout_s
        return {"tab": ROUTED_TAB, **SET_RESULT}

    tab = session.tab("tab-1")
    monkeypatch.setattr(session._transport, "request", request)
    tab.set_proxy(LINE)
    session.set_domain_proxy(["example.com"], LINE)
    session.new_tab(proxy=LINE)
    assert waits == {"set_tab_proxy": 130, "set_domain_proxy": 130, "new_tab": 130}


def test_the_fake_sets_a_tab_proxy_reloads_the_tab_and_clears_it():
    fake = FakeSession()
    tab = fake.tab(fake.tab_id)
    tab.navigate("https://example.com/")
    result = tab.set_proxy(LINE)
    assert result["tab"].proxy == "SOCKS5 198.51.100.7:1080"
    assert (result["rule"]["tabs"], result["rule"]["state"]) == (["tab-1"], "ok")
    assert (tab.url, tab.load_state()["navigationCount"]) == ("https://example.com/", 2)
    assert fake.list_proxies()["tabRules"] == [result["rule"]]
    assert SECRET not in str(fake.list_proxies())
    assert tab.clear_proxy().proxy is None
    assert tab.clear_proxy().proxy is None
    assert tab.load_state()["navigationCount"] == 3
    assert fake.list_proxies()["tabRules"] == []


def test_the_fake_popup_shares_the_rule_until_one_tab_changes():
    fake = FakeSession()
    opener = fake.new_tab(proxy=LINE)
    popup = opener.open_popup("https://example.com/popup")
    assert popup.proxy == opener.proxy
    assert fake.list_proxies()["tabRules"][0]["tabs"] == [opener.id, popup.id]
    popup.set_proxy("198.51.100.8:3128:user:pass")
    assert [(rule["tabs"], rule["proxy"]["label"]) for rule in fake.list_proxies()["tabRules"]] == [
        ([opener.id], "SOCKS5 198.51.100.7:1080"), ([popup.id], "HTTP 198.51.100.8:3128"),
    ]
    popup.close()
    assert len(fake.list_proxies()["tabRules"]) == 1


def test_the_fake_keeps_one_rule_per_set_of_domains():
    fake = FakeSession()
    names = ["*.Example.com", "https://www.b\u00fccher.example/a"]
    first = fake.set_domain_proxy(names, ProviderProxy("iproyal", "de"))
    assert first["rule"]["domains"] == ["example.com", "www.xn--bcher-kva.example"]
    assert (first["rule"]["proxy"]["label"], first["exitCountry"]) == ("iproyal DE", "DE")
    again = fake.set_domain_proxy(first["rule"]["domains"][::-1], ScriptProxy("s1"))
    assert again["rule"]["id"] == first["rule"]["id"]
    assert [r["proxy"]["label"] for r in fake.list_proxies()["domainRules"]] == ["s1"]
    with pytest.raises(DomainTaken):
        fake.set_domain_proxy(["example.com"], LINE)
    assert fake.clear_domain_proxy(["example.com", "example.org"]) == ["example.com"]
    assert fake.clear_domain_proxy(["www.b\u00fccher.example"]) == ["www.xn--bcher-kva.example"]
    assert fake.list_proxies() == {"profile": None, "domainRules": [], "tabRules": []}


def test_the_fake_refuses_what_the_core_refuses():
    fake = FakeSession()
    for name in ("example.com:8080", "a b.example", "example.com/a", "-", ""):
        with pytest.raises(InvalidDomain):
            fake.set_domain_proxy([name], LINE)
    for line in ("198.51.100.7", f"user:{SECRET}@198.51.100.7", "ftp://198.51.100.7:21",
                 "198.51.100.7:70000"):
        with pytest.raises(InvalidProxy) as caught:
            fake.new_tab(proxy=line)
        assert SECRET not in str(caught.value)
    assert len(fake.tabs()) == 1
    for number in range(50):
        fake.set_domain_proxy([f"a{number}.example"], LINE)
    with pytest.raises(TooManyRules):
        fake.set_domain_proxy(["example.com"], LINE)


def test_a_scripted_refusal_changes_nothing_in_the_fake():
    fake = FakeSession()
    fake.answer("set_tab_proxy", ProxyUnreachable("proxy_unreachable", "no answer", 422))
    tab = fake.tab(fake.tab_id)
    with pytest.raises(ProxyUnreachable):
        tab.set_proxy(LINE)
    assert fake.tab(fake.tab_id).proxy is None


def test_the_fake_client_lists_the_profile_proxy():
    client = FakeClient()
    proxy = Proxy("HTTP", "198.51.100.9", 8080, "user", SECRET)
    expected = {"label": "HTTP 198.51.100.9:8080", "exitIp": None, "exitCountry": None}
    ephemeral = client.open_ephemeral(device_id="dev-1", proxy=proxy)
    saved = client.open(client.create_profile("dev-1", proxy=proxy))
    assert ephemeral.list_proxies()["profile"] == saved.list_proxies()["profile"] == expected
    assert client.open("other").list_proxies()["profile"] is None
