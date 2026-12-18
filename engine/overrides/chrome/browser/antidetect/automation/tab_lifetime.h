#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_LIFETIME_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_LIFETIME_H_

#include <cstdint>

#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"

namespace antidetect {

// Drops the agent state of a tab when the tab goes, as when the person closes
// it (agent-control spec 2.13): its driver, its network capture and its
// dialog history. AttachAutomationRecorder attaches it to every tab.
class TabLifetime : public content::WebContentsObserver,
                    public content::WebContentsUserData<TabLifetime> {
 public:
  ~TabLifetime() override;

  // content::WebContentsObserver:
  void WebContentsDestroyed() override;

 private:
  friend class content::WebContentsUserData<TabLifetime>;
  explicit TabLifetime(content::WebContents* web_contents);

  // The tab key of tab_target.h, read while the session tab helper lives.
  const int32_t key_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_LIFETIME_H_
