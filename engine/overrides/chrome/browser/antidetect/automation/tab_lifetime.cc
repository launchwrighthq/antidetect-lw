#include "chrome/browser/antidetect/automation/tab_lifetime.h"

#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/capture_hub.h"
#include "chrome/browser/antidetect/automation/dialog_manager.h"
#include "chrome/browser/antidetect/automation/download_hub.h"
#include "chrome/browser/antidetect/automation/tab_target.h"

namespace antidetect {

TabLifetime::TabLifetime(content::WebContents* web_contents)
    : content::WebContentsObserver(web_contents),
      content::WebContentsUserData<TabLifetime>(*web_contents),
      key_(TabKeyOf(web_contents)) {}

TabLifetime::~TabLifetime() = default;

void TabLifetime::WebContentsDestroyed() {
  if (key_ <= 0) {
    return;
  }
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  if (AutomationSession* session = endpoint ? endpoint->session() : nullptr) {
    session->ForgetTab(key_);
  }
  ForgetNetworkCapture(key_);
  ForgetDialogs(key_);
  ForgetDownloads(key_);
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(TabLifetime);

}  // namespace antidetect
