"""Tab and domain proxies on FakeSession and on the fake engine (tab-and-domain-proxy spec 2.9).

The contract daemon has no proxy check service, so each set on a running profile is refused. A rule
that the core saved for a stopped profile covers the answers of a rule in use.
"""

from __future__ import annotations

import pytest

from antidetect_client_python import InvalidDomain, InvalidProxy, ProxyUnreachable

SECRET = "secret-value"
# Nothing listens on port 9 of 127.0.0.1.
DEAD_LINE = f"http://user:{SECRET}@127.0.0.1:9"
DEAD_LABEL = "HTTP 127.0.0.1:9"


@pytest.mark.scenario("proxy.a_fresh_profile_lists_no_proxy")
def test_a_fresh_profile_lists_no_proxy(session):
    assert session.list_proxies() == {"profile": None, "domainRules": [], "tabRules": []}
    tab = session.tab(session.tab_id)
    assert tab.proxy is None
    assert tab.clear_proxy().proxy is None
    assert session.clear_domain_proxy(["example.com"]) == []


@pytest.mark.scenario("proxy.a_dead_proxy_is_refused_and_changes_nothing")
def test_a_dead_proxy_is_refused_and_changes_nothing(backend, session):
    refusal = ProxyUnreachable("proxy_unreachable", "the proxy does not answer", 422)
    for tool in ("set_tab_proxy", "set_domain_proxy", "new_tab"):
        backend.script(session, tool, refusal)
    tab = session.tab(session.tab_id)
    for call in (
        lambda: tab.set_proxy(DEAD_LINE),
        lambda: session.set_domain_proxy(["example.com"], DEAD_LINE),
        lambda: session.new_tab(proxy=DEAD_LINE),
    ):
        with pytest.raises(ProxyUnreachable) as caught:
            call()
        assert (caught.value.code, caught.value.status) == ("proxy_unreachable", 422)
        assert SECRET not in str(caught.value)
    assert [t.proxy for t in session.tabs()] == [None]
    assert session.list_proxies() == {"profile": None, "domainRules": [], "tabRules": []}


@pytest.mark.scenario("proxy.a_bad_domain_and_a_bad_proxy_are_refused")
def test_a_bad_domain_and_a_bad_proxy_are_refused(session):
    with pytest.raises(InvalidDomain) as domain:
        session.set_domain_proxy(["example.com:8080"], DEAD_LINE)
    assert domain.value.code == "invalid_domain"
    with pytest.raises(InvalidProxy) as proxy:
        session.tab(session.tab_id).set_proxy(f"user:{SECRET}@127.0.0.1")
    assert proxy.value.code == "invalid_proxy"
    assert SECRET not in str(domain.value) + str(proxy.value)


@pytest.mark.scenario("proxy.a_saved_domain_rule_is_listed_and_cleared")
def test_a_saved_domain_rule_is_listed_and_cleared(backend):
    profile_id = backend.client.create_profile(backend.device_id, name="contract-domain-rule")
    try:
        backend.save_domain_rule(profile_id, ["Example.com", "*.example.org"], DEAD_LINE)
        with backend.client.open(profile_id) as session:
            backend.fake_only(
                session,
                lambda fake: fake.set_domain_proxy(["Example.com", "*.example.org"], DEAD_LINE),
            )
            rules = session.list_proxies()
            [rule] = rules["domainRules"]
            assert (rule["kind"], rule["tabs"], rules["tabRules"]) == ("domain", [], [])
            assert sorted(rule["domains"]) == ["example.com", "example.org"]
            assert (rule["proxy"]["label"], rule["proxy"]["hasLogin"]) == (DEAD_LABEL, True)
            assert SECRET not in str(rules)
            assert session.clear_domain_proxy(["example.org"]) == ["example.org"]
            assert session.list_proxies()["domainRules"][0]["domains"] == ["example.com"]
            assert session.clear_domain_proxy(["example.com"]) == ["example.com"]
            assert session.list_proxies()["domainRules"] == []
    finally:
        backend.client.delete_profile(profile_id)
