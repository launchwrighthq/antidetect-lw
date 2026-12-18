#ifndef NET_ANTIDETECT_PROXY_ROUTE_TABLE_H_
#define NET_ANTIDETECT_PROXY_ROUTE_TABLE_H_

#include <cstdint>
#include <map>
#include <string>
#include <string_view>
#include <vector>

#include "net/base/net_export.h"

namespace net::antidetect {

// The tab or the worker that a request belongs to (tab-and-domain-proxy spec
// 2.4). The browser process gives each tab and each worker group one id. A
// key also carries the rule that its tab had when the key was made, and the
// count of rule changes of that tab, so a request that overtakes the message
// about a change still takes the right route.
struct RouteKey {
  // 0 for a request of no tab.
  int32_t id = 0;
  uint32_t epoch = 0;
  // 0 for no rule.
  uint32_t rule = 0;

  friend bool operator==(const RouteKey&, const RouteKey&) = default;
};

// The route of one request. A rule with port 0 is missing: the request fails
// and takes no other route (D6).
struct ProxyRoute {
  // 0 for the proxy of the launch.
  uint32_t rule = 0;
  uint16_t port = 0;

  bool routed() const { return rule != 0; }

  friend bool operator==(const ProxyRoute&, const ProxyRoute&) = default;
};

// The order of spec D1 and the domain match of spec D3. It uses the standard
// library only, so engine/build/tests compiles it alone and runs
// contracts/conformance/proxy-domain-match.json.
class NET_EXPORT ProxyRouteTable {
 public:
  struct DomainRule {
    // In the form of normalizeRuleDomain: lower case, punycode, no brackets.
    std::string domain;
    uint32_t rule = 0;
  };
  struct KeyRule {
    uint32_t epoch = 0;
    uint32_t rule = 0;
    // False once the tab closed. Its late requests keep the rule.
    bool open = true;
  };

  ProxyRouteTable();
  ProxyRouteTable(const ProxyRouteTable&);
  ProxyRouteTable(ProxyRouteTable&&);
  ProxyRouteTable& operator=(const ProxyRouteTable&);
  ProxyRouteTable& operator=(ProxyRouteTable&&);
  ~ProxyRouteTable();

  void SetPort(uint32_t rule, uint16_t port);
  void AddDomain(std::string domain, uint32_t rule);
  void SetKey(int32_t id, KeyRule rule);

  // The rule of the longest domain that covers `host`, or 0. `host` comes from
  // a parsed URL, so it is in punycode, and an IPv6 address can have brackets.
  uint32_t DomainRuleOf(std::string_view host) const;
  // The rule of the tab of `key`, or 0.
  uint32_t KeyRuleOf(const RouteKey& key) const;
  // The domain, then the tab.
  ProxyRoute Resolve(std::string_view host, const RouteKey& key) const;

  // True while an open tab or a worker of open tabs has a rule.
  bool AnyOpenKeyRule() const;
  // True while a domain or an open tab has a rule.
  bool AnyRule() const { return !domains_.empty() || AnyOpenKeyRule(); }

 private:
  std::map<uint32_t, uint16_t> ports_;
  std::vector<DomainRule> domains_;
  std::map<int32_t, KeyRule> keys_;
};

}  // namespace net::antidetect

#endif  // NET_ANTIDETECT_PROXY_ROUTE_TABLE_H_
