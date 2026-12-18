#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_COOKIE_PARTITION_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_COOKIE_PARTITION_H_

#include <optional>

#include "base/values.h"
#include "net/cookies/cookie_partition_key.h"

namespace antidetect {

// The CHIPS key of cookie-import-export spec 2.4, as the IPC dict
// { topLevelSite: string, hasCrossSiteAncestor: bool }.

// The key that `dict` names, or nullopt for a dict that misses a field or a
// site that Chromium refuses.
std::optional<net::CookiePartitionKey> PartitionKeyFromDict(
    const base::DictValue& dict);

// The dict of `key`, or nullopt for a key with no serialized form (a nonce
// key of an anonymous frame).
std::optional<base::DictValue> PartitionKeyToDict(
    const net::CookiePartitionKey& key);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_COOKIE_PARTITION_H_
