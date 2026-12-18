#include "chrome/browser/antidetect/automation/tab_proxy_requests.h"

#include "base/no_destructor.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/activation_event_ring.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"

namespace antidetect {

bool ShowsTabProxyMenuItem() {
  return AutomationEndpoint::Get() != nullptr;
}

bool TabsTakeProxyRule(const BrowserWindowInterface* window) {
  return window && (window->GetType() == BrowserWindowInterface::TYPE_NORMAL ||
                    window->GetType() == BrowserWindowInterface::TYPE_POPUP);
}

void ReportTabProxyRequest(const content::WebContents* tab) {
  TabProxyRequests().Report(base::DictValue().Set("tab", TabIdOf(tab)));
}

ActivationEventRing& TabProxyRequests() {
  static base::NoDestructor<ActivationEventRing> requests;
  return *requests;
}

}  // namespace antidetect
