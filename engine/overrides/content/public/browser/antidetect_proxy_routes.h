#ifndef CONTENT_PUBLIC_BROWSER_ANTIDETECT_PROXY_ROUTES_H_
#define CONTENT_PUBLIC_BROWSER_ANTIDETECT_PROXY_ROUTES_H_

#include <cstdint>
#include <map>
#include <string>

#include "base/functional/callback_forward.h"
#include "base/memory/scoped_refptr.h"
#include "content/common/content_export.h"

namespace download {
class DownloadItem;
}

namespace network {
class SharedURLLoaderFactory;
}

namespace content {

class RenderFrameHost;
class WebContents;

// The route table of tab-and-domain-proxy spec 2.4, by rule id. UI thread
// only. Content gives each tab a route key, stamps the key on each request of
// the tab, and sends the table and the rule of each tab to the network
// service, again after a crash of that service.
struct CONTENT_EXPORT AntidetectProxyTable {
  AntidetectProxyTable();
  AntidetectProxyTable(AntidetectProxyTable&&);
  AntidetectProxyTable& operator=(AntidetectProxyTable&&);
  ~AntidetectProxyTable();

  // The local relay port of each rule.
  std::map<std::string, uint16_t> ports;
  // The rule of each domain, in the form of normalizeRuleDomain.
  std::map<std::string, std::string> domains;
};

// Sets the table before the network service starts, so the first request of a
// restored tab meets it.
CONTENT_EXPORT void StartWithAntidetectProxyTable(AntidetectProxyTable table);

// Replaces the table of a running browser. `done` runs once the network
// service ended the connections whose route changed.
CONTENT_EXPORT void SetAntidetectProxyTable(AntidetectProxyTable table,
                                            base::OnceClosure done);

// Sets the rule of `tab`, or clears it with "". The change covers each open
// request of the tab and drops its back-forward cache. It reloads nothing.
CONTENT_EXPORT void SetAntidetectTabRule(WebContents* tab,
                                         const std::string& rule,
                                         base::OnceClosure done);

// The rule of the tab that holds `contents`, or "".
CONTENT_EXPORT std::string AntidetectTabRuleOf(WebContents* contents);

// Gives `tab` the rule of the tab of `source`, before the first request of
// `tab`. A source with no rule changes nothing.
CONTENT_EXPORT void InheritAntidetectTabRule(WebContents* tab,
                                             RenderFrameHost* source);

// A factory for the requests that the browser process makes for the page of
// `frame`, such as FedCM and a payment manifest. While no rule exists, it is
// the factory of the browser process.
CONTENT_EXPORT scoped_refptr<network::SharedURLLoaderFactory>
AntidetectPageRequestFactory(RenderFrameHost* frame);

// The rule of the tab that started `item`, or "". A resume and a retry take it,
// also after the tab closed.
CONTENT_EXPORT std::string AntidetectDownloadRuleOf(
    const download::DownloadItem& item);

// Gives `item` the rule in `embedder_download_data`, for an item that comes
// from a row of the download history.
CONTENT_EXPORT void RestoreAntidetectDownloadRule(
    download::DownloadItem* item,
    const std::string& embedder_download_data);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_ANTIDETECT_PROXY_ROUTES_H_
