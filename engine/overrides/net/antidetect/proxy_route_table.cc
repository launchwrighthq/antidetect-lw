#include "net/antidetect/proxy_route_table.h"

#include <cstddef>
#include <utility>

namespace net::antidetect {

namespace {

// The lower-case host with no brackets and no trailing dot.
std::string CanonicalHost(std::string_view host) {
  if (!host.empty() && host.front() == '[') {
    host.remove_prefix(1);
  }
  if (!host.empty() && host.back() == ']') {
    host.remove_suffix(1);
  }
  if (!host.empty() && host.back() == '.') {
    host.remove_suffix(1);
  }
  std::string out(host);
  for (char& letter : out) {
    if (letter >= 'A' && letter <= 'Z') {
      letter = static_cast<char>(letter - 'A' + 'a');
    }
  }
  return out;
}

// The form of isIpLiteral in contracts/src/proxyRuleDomain.ts: a colon, or
// four groups of one to three digits.
bool IsIpLiteral(std::string_view host) {
  if (host.find(':') != std::string_view::npos) {
    return true;
  }
  int groups = 1;
  int digits = 0;
  for (char letter : host) {
    if (letter >= '0' && letter <= '9') {
      if (++digits > 3) {
        return false;
      }
    } else if (letter == '.' && digits > 0) {
      ++groups;
      digits = 0;
    } else {
      return false;
    }
  }
  return groups == 4 && digits > 0;
}

// True when `name` is below `domain`.
bool IsSubdomain(std::string_view name, std::string_view domain) {
  return name.size() > domain.size() + 1 && name.ends_with(domain) &&
         name[name.size() - domain.size() - 1] == '.';
}

}  // namespace

ProxyRouteTable::ProxyRouteTable() = default;
ProxyRouteTable::ProxyRouteTable(const ProxyRouteTable&) = default;
ProxyRouteTable::ProxyRouteTable(ProxyRouteTable&&) = default;
ProxyRouteTable& ProxyRouteTable::operator=(const ProxyRouteTable&) = default;
ProxyRouteTable& ProxyRouteTable::operator=(ProxyRouteTable&&) = default;
ProxyRouteTable::~ProxyRouteTable() = default;

void ProxyRouteTable::SetPort(uint32_t rule, uint16_t port) {
  ports_[rule] = port;
}

void ProxyRouteTable::AddDomain(std::string domain, uint32_t rule) {
  domains_.push_back({std::move(domain), rule});
}

void ProxyRouteTable::SetKey(int32_t id, KeyRule rule) {
  keys_[id] = rule;
}

uint32_t ProxyRouteTable::DomainRuleOf(std::string_view host) const {
  if (domains_.empty()) {
    return 0;
  }
  const std::string name = CanonicalHost(host);
  const bool literal = IsIpLiteral(name);
  size_t length = 0;
  uint32_t rule = 0;
  for (const DomainRule& entry : domains_) {
    const bool hit = name == entry.domain ||
                     (!literal && IsSubdomain(name, entry.domain));
    if (hit && entry.domain.size() > length) {
      length = entry.domain.size();
      rule = entry.rule;
    }
  }
  return rule;
}

uint32_t ProxyRouteTable::KeyRuleOf(const RouteKey& key) const {
  if (key.id == 0) {
    return 0;
  }
  const auto it = keys_.find(key.id);
  return it != keys_.end() && it->second.epoch >= key.epoch ? it->second.rule
                                                            : key.rule;
}

ProxyRoute ProxyRouteTable::Resolve(std::string_view host,
                                    const RouteKey& key) const {
  ProxyRoute route;
  route.rule = DomainRuleOf(host);
  if (route.rule == 0) {
    route.rule = KeyRuleOf(key);
  }
  if (route.rule != 0) {
    const auto port = ports_.find(route.rule);
    route.port = port != ports_.end() ? port->second : 0;
  }
  return route;
}

bool ProxyRouteTable::AnyOpenKeyRule() const {
  for (const auto& [id, key] : keys_) {
    if (key.open && key.rule != 0) {
      return true;
    }
  }
  return false;
}

}  // namespace net::antidetect
