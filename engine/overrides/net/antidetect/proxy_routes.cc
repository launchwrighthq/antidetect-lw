#include "net/antidetect/proxy_routes.h"

#include <atomic>
#include <cstdint>
#include <utility>

#include "net/base/host_port_pair.h"
#include "net/base/proxy_chain.h"
#include "net/base/proxy_server.h"
#include "net/proxy_resolution/proxy_info.h"
#include "net/traffic_annotation/network_traffic_annotation.h"

namespace net::antidetect {

namespace {

// The layout of a route token. High half: the mark, then the key id. Low half:
// 16 bits of epoch, 20 bits of rule, 28 bits of a count that makes it unique.
constexpr uint64_t kMark = 0x414c5750;
constexpr int kEpochShift = 48;
constexpr int kRuleShift = 28;
constexpr uint64_t kEpochMask = (uint64_t{1} << 16) - 1;
constexpr uint64_t kRuleMask = (uint64_t{1} << 20) - 1;
constexpr uint64_t kCountMask = (uint64_t{1} << kRuleShift) - 1;

constexpr NetworkTrafficAnnotationTag kTrafficAnnotation =
    DefineNetworkTrafficAnnotation("antidetect_proxy_routes", R"(
      semantics {
        sender: "Antidetect LW proxy rules"
        description: "Sends a request through the local relay of its rule."
        trigger: "A request of a tab or a domain with a proxy rule."
        data: "The request."
        destination: WEBSITE
      }
      policy {
        cookies_allowed: NO
        setting: "The proxy rules of the profile."
        policy_exception_justification: "Not a Chrome feature."
      })");

}  // namespace

base::UnguessableToken MakeRouteToken(const RouteKey& key) {
  static std::atomic<uint64_t> count{0};
  const uint64_t high =
      (kMark << 32) | static_cast<uint64_t>(static_cast<uint32_t>(key.id));
  const uint64_t low = ((key.epoch & kEpochMask) << kEpochShift) |
                       ((key.rule & kRuleMask) << kRuleShift) |
                       (count.fetch_add(1, std::memory_order_relaxed) &
                        kCountMask);
  // The mark is never zero, so the token is valid.
  return base::UnguessableToken::Deserialize(high, low).value();
}

RouteKey RouteKeyOf(const std::optional<base::UnguessableToken>& token) {
  RouteKey key;
  if (!token || token->is_empty()) {
    return key;
  }
  const uint64_t high = token->GetHighForSerialization();
  if (high >> 32 != kMark) {
    return key;
  }
  const uint64_t low = token->GetLowForSerialization();
  key.id = static_cast<int32_t>(static_cast<uint32_t>(high));
  key.epoch = static_cast<uint32_t>((low >> kEpochShift) & kEpochMask);
  key.rule = static_cast<uint32_t>((low >> kRuleShift) & kRuleMask);
  return key;
}

// static
ProxyRoutes& ProxyRoutes::Get() {
  static base::NoDestructor<ProxyRoutes> routes;
  return *routes;
}

ProxyRoutes::ProxyRoutes() = default;
ProxyRoutes::~ProxyRoutes() = default;

void ProxyRoutes::Replace(ProxyRouteTable table,
                          std::set<base::UnguessableToken> muted_sources) {
  table_ = std::move(table);
  muted_sources_ = std::move(muted_sources);
}

std::optional<Error> ProxyRoutes::Apply(std::string_view host,
                                        const RouteKey& key,
                                        bool prefetch,
                                        ProxyInfo* result) const {
  const ProxyRoute route = table_.Resolve(host, key);
  if (!route.routed()) {
    if (prefetch && key.id == 0 && table_.AnyOpenKeyRule()) {
      return ERR_PROXY_CONNECTION_FAILED;
    }
    return std::nullopt;
  }
  if (route.port == 0) {
    return ERR_PROXY_CONNECTION_FAILED;
  }
  result->UseProxyChain(ProxyChain(ProxyServer::SCHEME_HTTP,
                                   HostPortPair("127.0.0.1", route.port)));
  result->set_traffic_annotation(
      MutableNetworkTrafficAnnotationTag(kTrafficAnnotation));
  return OK;
}

bool ProxyRoutes::AllowsSpeculative(std::string_view host,
                                    const RouteKey& key) const {
  const ProxyRoute route = table_.Resolve(host, key);
  if (route.routed()) {
    return route.port != 0;
  }
  return key.id != 0 || !table_.AnyOpenKeyRule();
}

bool ProxyRoutes::MutesReport(
    const std::optional<base::UnguessableToken>& source) const {
  return source && (muted_sources_.contains(*source) ||
                    table_.KeyRuleOf(RouteKeyOf(source)) != 0);
}

}  // namespace net::antidetect
