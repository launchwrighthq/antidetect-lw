#ifndef NET_ANTIDETECT_PROXY_ROUTES_H_
#define NET_ANTIDETECT_PROXY_ROUTES_H_

#include <optional>
#include <set>
#include <string_view>

#include "base/no_destructor.h"
#include "base/unguessable_token.h"
#include "net/antidetect/proxy_route_table.h"
#include "net/base/net_errors.h"
#include "net/base/net_export.h"

namespace net {

class ProxyInfo;

namespace antidetect {

// Puts `key` in a network restrictions id. Frames, workers, WebSockets,
// WebTransport, preconnects and host lookups all carry such an id from the
// browser process to the network service, and no renderer gets it. Each token
// is unique, so it still names one document for Connection-Allowlists.
NET_EXPORT base::UnguessableToken MakeRouteToken(const RouteKey& key);

// The key in `token`, or a key of no tab for any other token.
NET_EXPORT RouteKey
RouteKeyOf(const std::optional<base::UnguessableToken>& token);

// The route table of the network service process (tab-and-domain-proxy spec
// 2.4). Every network context of the process reads it. Network sequence only.
class NET_EXPORT ProxyRoutes {
 public:
  static ProxyRoutes& Get();

  ProxyRoutes(const ProxyRoutes&) = delete;
  ProxyRoutes& operator=(const ProxyRoutes&) = delete;

  // Replaces the whole state. `muted_sources` are the reporting sources of the
  // pages in a tab with a rule.
  void Replace(ProxyRouteTable table,
               std::set<base::UnguessableToken> muted_sources);
  const ProxyRouteTable& table() const { return table_; }

  // Replaces the proxy of a request. Nullopt: no rule takes the request. OK:
  // `result` holds the port of the rule and nothing else.
  // ERR_PROXY_CONNECTION_FAILED: the rule is missing (D6), or the request is a
  // `prefetch` of no tab while a tab has a rule.
  std::optional<Error> Apply(std::string_view host,
                             const RouteKey& key,
                             bool prefetch,
                             ProxyInfo* result) const;

  // False for a preconnect or a DNS prefetch that must not start: its rule is
  // missing, or its tab is unknown while a tab has a rule.
  bool AllowsSpeculative(std::string_view host, const RouteKey& key) const;

  // True for a report of a page or a worker of a tab with a rule.
  bool MutesReport(const std::optional<base::UnguessableToken>& source) const;

 private:
  friend class base::NoDestructor<ProxyRoutes>;
  ProxyRoutes();
  ~ProxyRoutes();

  ProxyRouteTable table_;
  std::set<base::UnguessableToken> muted_sources_;
};

}  // namespace antidetect
}  // namespace net

#endif  // NET_ANTIDETECT_PROXY_ROUTES_H_
