#include <optional>
#include <set>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "base/barrier_callback.h"
#include "base/functional/bind.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/cookie_partition.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "content/public/browser/storage_partition.h"
#include "net/cookies/canonical_cookie.h"
#include "net/cookies/cookie_access_result.h"
#include "net/cookies/cookie_constants.h"
#include "net/cookies/cookie_options.h"
#include "net/cookies/cookie_partition_key.h"
#include "net/cookies/cookie_partition_key_collection.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"
#include "url/gurl.h"

namespace antidetect {

namespace {

const char* SameSiteName(net::CookieSameSite same_site) {
  switch (same_site) {
    case net::CookieSameSite::STRICT_MODE:
      return "Strict";
    case net::CookieSameSite::LAX_MODE:
      return "Lax";
    case net::CookieSameSite::NO_RESTRICTION:
      return "None";
    case net::CookieSameSite::UNSPECIFIED:
      return "Unspecified";
  }
  return "Unspecified";
}

// A partitioned cookie carries partitionKey (cookie-import-export spec 2.4).
base::DictValue CookieJson(const net::CanonicalCookie& cookie) {
  base::DictValue out = base::DictValue()
      .Set("name", cookie.Name())
      .Set("value", cookie.Value())
      .Set("domain", cookie.Domain())
      .Set("path", cookie.Path())
      .Set("expires", cookie.IsPersistent()
                          ? cookie.ExpiryDate().InSecondsFSinceUnixEpoch()
                          : -1.0)
      .Set("httpOnly", cookie.IsHttpOnly())
      .Set("secure", cookie.SecureAttribute())
      .Set("sameSite", SameSiteName(cookie.SameSite()));
  if (cookie.PartitionKey()) {
    if (std::optional<base::DictValue> key =
            PartitionKeyToDict(*cookie.PartitionKey())) {
      out.Set("partitionKey", std::move(*key));
    }
  }
  return out;
}

void ReplyCookies(AutomationResponder responder,
                  const std::vector<net::CanonicalCookie>& cookies) {
  base::ListValue out;
  for (const net::CanonicalCookie& cookie : cookies) {
    out.Append(CookieJson(cookie));
  }
  responder.Reply(
      base::Value(base::DictValue().Set("cookies", std::move(out))));
}

// The cookies of every URL, each cookie once. The store keys a cookie on
// name, domain, path and partition key, so one name in two partitions stays
// two cookies.
void ReplyUrlCookies(AutomationResponder responder,
                     std::vector<net::CookieAccessResultList> per_url) {
  std::set<std::tuple<std::string, std::string, std::string,
                      std::optional<net::CookiePartitionKey>>>
      seen;
  std::vector<net::CanonicalCookie> cookies;
  for (const net::CookieAccessResultList& list : per_url) {
    for (const net::CookieWithAccessResult& entry : list) {
      const net::CanonicalCookie& cookie = entry.cookie;
      if (seen.emplace(cookie.Name(), cookie.Domain(), cookie.Path(),
                       cookie.PartitionKey())
              .second) {
        cookies.push_back(cookie);
      }
    }
  }
  ReplyCookies(std::move(responder), cookies);
}

}  // namespace

// agent-control spec 2.12: the profile's cookie store through the browser
// process cookie manager, httpOnly cookies included. No script runs and no
// request goes out. With urls, each URL gets the cookies a request to it would
// send: the scheme decides on Secure cookies, and the all-inclusive options
// keep httpOnly cookies and every SameSite value.
void GetCookies(const base::DictValue& params,
                AutomationResponder responder) {
  std::vector<GURL> urls;
  if (const base::ListValue* list = params.FindList("urls")) {
    for (const base::Value& item : *list) {
      GURL url = item.is_string() ? GURL(item.GetString()) : GURL();
      if (!url.is_valid()) {
        responder.Fail(kInvalidParams, "every entry of urls is a valid URL");
        return;
      }
      urls.push_back(std::move(url));
    }
  }
  BrowserWindowInterface* window = LastActiveWebWindow();
  if (!window) {
    responder.Fail(kNoTab, "no browser window is open");
    return;
  }
  network::mojom::CookieManager* cookies =
      window->GetProfile()
          ->GetDefaultStoragePartition()
          ->GetCookieManagerForBrowserProcess();
  if (urls.empty()) {
    cookies->GetAllCookies(base::BindOnce(&ReplyCookies, std::move(responder)));
    return;
  }
  auto collect = base::BarrierCallback<net::CookieAccessResultList>(
      urls.size(), base::BindOnce(&ReplyUrlCookies, std::move(responder)));
  for (const GURL& url : urls) {
    cookies->GetCookieList(
        url, net::CookieOptions::MakeAllInclusive(),
        net::CookiePartitionKeyCollection::ContainsAll(),
        base::BindOnce(
            [](base::RepeatingCallback<void(net::CookieAccessResultList)>
                   collect,
               const net::CookieAccessResultList& included,
               const net::CookieAccessResultList& excluded) {
              collect.Run(included);
            },
            collect));
  }
}

}  // namespace antidetect
