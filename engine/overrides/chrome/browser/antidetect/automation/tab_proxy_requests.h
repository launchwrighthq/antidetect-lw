#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_PROXY_REQUESTS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_PROXY_REQUESTS_H_

class BrowserWindowInterface;

namespace content {
class WebContents;
}

namespace antidetect {

class ActivationEventRing;

// The tab menu item "Proxy for this tab" (tab-and-domain-proxy spec 2.10). It
// shows only in a browser that the core drives.
bool ShowsTabProxyMenuItem();

// True for a window whose tabs take a rule: a normal or a popup window (2.3).
bool TabsTakeProxyRule(const BrowserWindowInterface* window);

// Puts a click on the item in the ring of readTabProxyRequests.
void ReportTabProxyRequest(const content::WebContents* tab);

ActivationEventRing& TabProxyRequests();

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_PROXY_REQUESTS_H_
