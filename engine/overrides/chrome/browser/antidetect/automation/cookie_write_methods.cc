#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/barrier_callback.h"
#include "base/functional/bind.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/cookie_partition.h"
#include "chrome/browser/antidetect/automation/cookie_startup_import.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "content/public/browser/storage_partition.h"
#include "net/cookies/canonical_cookie.h"
#include "net/cookies/cookie_access_result.h"
#include "net/cookies/cookie_constants.h"
#include "net/cookies/cookie_inclusion_status.h"
#include "net/cookies/cookie_options.h"
#include "net/cookies/cookie_partition_key.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"
#include "url/gurl.h"

// setCookies and clearCookies of browser-client spec 2.7 (D7): the profile's
// cookie store through the browser-process cookie manager. No script runs and
// no request goes out. The startup cookie import writes through the same
// WriteCookieInputs (cookie-import-export spec 2.5).

namespace antidetect {

namespace {

// One SetCookieResult of contracts/src/engineIpc.ts, in input order.
struct CookieOutcome {
  size_t index = 0;
  base::DictValue result;
};

network::mojom::CookieManager* CookieManagerOf(
    BrowserWindowInterface* window) {
  return window->GetProfile()
      ->GetDefaultStoragePartition()
      ->GetCookieManagerForBrowserProcess();
}

// The EXCLUDE_* names of a refused cookie, joined by commas.
std::string ExclusionNames(const net::CookieInclusionStatus& status) {
  std::vector<std::string> names;
  for (const std::string& part :
       base::SplitString(status.GetDebugString(), ",", base::TRIM_WHITESPACE,
                         base::SPLIT_WANT_NONEMPTY)) {
    if (base::StartsWith(part, "EXCLUDE_")) {
      names.push_back(part);
    }
  }
  return names.empty() ? "EXCLUDE_UNKNOWN_ERROR" : base::JoinString(names, ",");
}

base::DictValue Refused(const std::string& name,
                          const std::string& domain,
                          const std::string& path,
                          const std::string& reason) {
  return base::DictValue()
      .Set("name", name)
      .Set("domain", domain)
      .Set("path", path)
      .Set("ok", false)
      .Set("reason", reason);
}

std::optional<net::CookieSameSite> SameSiteOf(const std::string& name) {
  if (name == "Strict") {
    return net::CookieSameSite::STRICT_MODE;
  }
  if (name == "Lax") {
    return net::CookieSameSite::LAX_MODE;
  }
  if (name == "None") {
    return net::CookieSameSite::NO_RESTRICTION;
  }
  if (name == "Unspecified") {
    return net::CookieSameSite::UNSPECIFIED;
  }
  return std::nullopt;
}

// The partition of a CookieInput: nullopt in `key` for an unpartitioned
// cookie. False for a partitionKey that Chromium refuses.
bool PartitionOf(const base::DictValue& input,
                 std::optional<net::CookiePartitionKey>* key) {
  const base::Value* raw = input.Find("partitionKey");
  if (!raw || raw->is_none()) {
    return true;
  }
  if (raw->is_dict()) {
    *key = PartitionKeyFromDict(raw->GetDict());
  }
  return key->has_value();
}

// Builds the cookie of one CookieInput. With no url, the url comes from the
// domain without its leading dot, the path, and https for a secure cookie. A
// domain with a leading dot makes a domain cookie, any other a host cookie.
std::unique_ptr<net::CanonicalCookie> BuildCookie(
    const base::DictValue& input,
    GURL* url,
    std::string* reason) {
  const std::string* name = input.FindString("name");
  const std::string* value = input.FindString("value");
  const std::string* url_text = input.FindString("url");
  const std::string* domain = input.FindString("domain");
  const std::string path = input.FindString("path") ? *input.FindString("path")
                                                    : std::string();
  const bool secure = input.FindBool("secure").value_or(false);
  const std::string* same_site_name = input.FindString("sameSite");
  const std::optional<net::CookieSameSite> same_site =
      same_site_name ? SameSiteOf(*same_site_name)
                     : net::CookieSameSite::UNSPECIFIED;
  if (!name || !value || (!url_text && !domain) || !same_site) {
    *reason = "INVALID_INPUT: a cookie needs name, value, url or domain, and "
              "a sameSite of Strict, Lax, None or Unspecified";
    return nullptr;
  }
  const bool domain_cookie = domain && base::StartsWith(*domain, ".");
  const std::string host =
      domain ? (domain_cookie ? domain->substr(1) : *domain) : std::string();
  *url = url_text ? GURL(*url_text)
                  : GURL((secure ? "https://" : "http://") + host +
                         (path.empty() ? "/" : path));
  if (!url->is_valid()) {
    *reason = "INVALID_INPUT: the cookie url is not valid";
    return nullptr;
  }
  if (domain && !domain_cookie && url->host() != host) {
    *reason = "EXCLUDE_INVALID_DOMAIN";
    return nullptr;
  }
  std::optional<net::CookiePartitionKey> partition_key;
  if (!PartitionOf(input, &partition_key)) {
    *reason = "INVALID_INPUT: partitionKey";
    return nullptr;
  }
  const double expires = input.FindDouble("expires").value_or(-1);
  const base::Time now = base::Time::Now();
  net::CookieInclusionStatus status;
  std::unique_ptr<net::CanonicalCookie> cookie =
      net::CanonicalCookie::CreateSanitizedCookie(
          *url, *name, *value, domain_cookie ? *domain : std::string(), path,
          now,
          expires < 0 ? base::Time() : base::Time::FromSecondsSinceUnixEpoch(
                                           expires),
          now, secure, input.FindBool("httpOnly").value_or(false), *same_site,
          net::COOKIE_PRIORITY_DEFAULT, std::move(partition_key), &status);
  if (!cookie) {
    *reason = ExclusionNames(status);
  }
  return cookie;
}

void InInputOrder(base::OnceCallback<void(base::ListValue)> done,
                  std::vector<CookieOutcome> outcomes) {
  std::sort(outcomes.begin(), outcomes.end(),
            [](const CookieOutcome& a, const CookieOutcome& b) {
              return a.index < b.index;
            });
  base::ListValue results;
  for (CookieOutcome& outcome : outcomes) {
    results.Append(std::move(outcome.result));
  }
  std::move(done).Run(std::move(results));
}

void DeleteMatching(network::mojom::CookieManager* manager,
                    std::optional<std::string> domain,
                    std::optional<std::string> name,
                    AutomationResponder responder,
                    const std::vector<net::CanonicalCookie>& cookies) {
  std::vector<const net::CanonicalCookie*> matched;
  for (const net::CanonicalCookie& cookie : cookies) {
    const std::string host = cookie.DomainWithoutDot();
    if ((domain && host != *domain && !base::EndsWith(host, "." + *domain)) ||
        (name && cookie.Name() != *name)) {
      continue;
    }
    matched.push_back(&cookie);
  }
  auto done = base::BarrierCallback<bool>(
      matched.size(),
      base::BindOnce(
          [](AutomationResponder responder, std::vector<bool> deleted) {
            const int removed = static_cast<int>(
                std::count(deleted.begin(), deleted.end(), true));
            responder.Reply(
                base::Value(base::DictValue().Set("removed", removed)));
          },
          std::move(responder)));
  for (const net::CanonicalCookie* cookie : matched) {
    manager->DeleteCanonicalCookie(*cookie, done);
  }
}

}  // namespace

void WriteCookieInputs(network::mojom::CookieManager* manager,
                       const base::ListValue& cookies,
                       base::OnceCallback<void(base::ListValue)> done) {
  auto collect = base::BarrierCallback<CookieOutcome>(
      cookies.size(), base::BindOnce(&InInputOrder, std::move(done)));
  net::CookieOptions options;
  options.set_include_httponly();
  options.set_same_site_cookie_context(
      net::CookieOptions::SameSiteCookieContext::MakeInclusive());
  for (size_t index = 0; index < cookies.size(); ++index) {
    const base::DictValue* input = cookies[index].GetIfDict();
    const std::string* name = input ? input->FindString("name") : nullptr;
    const std::string* domain = input ? input->FindString("domain") : nullptr;
    const std::string* path = input ? input->FindString("path") : nullptr;
    GURL url;
    std::string reason = "INVALID_INPUT: a cookie is an object";
    std::unique_ptr<net::CanonicalCookie> cookie =
        input ? BuildCookie(*input, &url, &reason) : nullptr;
    if (!cookie) {
      collect.Run(CookieOutcome{
          index, Refused(name ? *name : "", domain ? *domain : "",
                         path ? *path : "", reason)});
      continue;
    }
    base::DictValue result = base::DictValue()
                                   .Set("name", cookie->Name())
                                   .Set("domain", cookie->Domain())
                                   .Set("path", cookie->Path());
    manager->SetCanonicalCookie(
        *cookie, url, options,
        base::BindOnce(
            [](base::RepeatingCallback<void(CookieOutcome)> collect,
               size_t index, base::DictValue result,
               net::CookieAccessResult access) {
              const bool ok = access.status.IsInclude();
              result.Set("ok", ok);
              if (!ok) {
                result.Set("reason", ExclusionNames(access.status));
              }
              collect.Run(CookieOutcome{index, std::move(result)});
            },
            collect, index, std::move(result)));
  }
}

void SetCookies(const base::DictValue& params,
                AutomationResponder responder) {
  const base::ListValue* cookies = params.FindList("cookies");
  if (!cookies) {
    responder.Fail(kInvalidParams, "setCookies needs a cookies list");
    return;
  }
  BrowserWindowInterface* window = LastActiveWebWindow();
  if (!window) {
    responder.Fail(kNoTab, "no browser window is open");
    return;
  }
  WriteCookieInputs(
      CookieManagerOf(window), *cookies,
      base::BindOnce(
          [](AutomationResponder responder, base::ListValue results) {
            responder.Reply(base::Value(
                base::DictValue().Set("results", std::move(results))));
          },
          std::move(responder)));
}

void ClearCookies(const base::DictValue& params,
                  AutomationResponder responder) {
  std::optional<std::string> domain;
  std::optional<std::string> name;
  if (const std::string* value = params.FindString("domain")) {
    domain = std::string(base::TrimString(*value, ".", base::TRIM_LEADING));
  }
  if (const std::string* value = params.FindString("name")) {
    name = *value;
  }
  BrowserWindowInterface* window = LastActiveWebWindow();
  if (!window) {
    responder.Fail(kNoTab, "no browser window is open");
    return;
  }
  // The manager belongs to the profile, which outlives the call.
  network::mojom::CookieManager* manager = CookieManagerOf(window);
  manager->GetAllCookies(base::BindOnce(&DeleteMatching,
                                        base::Unretained(manager), domain,
                                        name, std::move(responder)));
}

}  // namespace antidetect
