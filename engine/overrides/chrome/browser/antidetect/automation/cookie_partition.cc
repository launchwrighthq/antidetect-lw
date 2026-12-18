#include "chrome/browser/antidetect/automation/cookie_partition.h"

#include <string>
#include <utility>

#include "base/types/expected.h"

namespace antidetect {

std::optional<net::CookiePartitionKey> PartitionKeyFromDict(
    const base::DictValue& dict) {
  const std::string* site = dict.FindString("topLevelSite");
  const std::optional<bool> cross_site = dict.FindBool("hasCrossSiteAncestor");
  if (!site || !cross_site) {
    return std::nullopt;
  }
  // Refuses an empty or opaque site; the value comes from a cookie file.
  base::expected<net::CookiePartitionKey, std::string> key =
      net::CookiePartitionKey::FromUntrustedInput(*site, *cross_site);
  if (!key.has_value()) {
    return std::nullopt;
  }
  return std::move(key).value();
}

std::optional<base::DictValue> PartitionKeyToDict(
    const net::CookiePartitionKey& key) {
  auto serialized = net::CookiePartitionKey::Serialize(key);
  if (!serialized.has_value()) {
    return std::nullopt;
  }
  return base::DictValue()
      .Set("topLevelSite", serialized->TopLevelSite())
      .Set("hasCrossSiteAncestor", serialized->has_cross_site_ancestor());
}

}  // namespace antidetect
