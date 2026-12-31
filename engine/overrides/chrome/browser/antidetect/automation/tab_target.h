#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_TARGET_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_TARGET_H_

#include <cstdint>
#include <string>
#include <string_view>

#include "base/functional/function_ref.h"
#include "base/memory/raw_ptr.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/extension_surfaces.h"

class BrowserWindowInterface;
class GURL;
class Profile;

namespace content {
class WebContents;
}

namespace antidetect {

// The tabs of agent-control spec 2.13 (D15). A tab id is "tab-<n>", n the
// SessionID of the tab: it stays the same for the life of the tab, and the
// browser process never gives it to another tab. A toolbar popup and a side
// panel have the ids of extension_surfaces.h (extension-automation spec 2.3).

// The SessionID value of `tab`, the key of an extension view, or -1 for
// other web contents.
int32_t TabKeyOf(const content::WebContents* tab);
std::string TabIdOf(const content::WebContents* tab);
std::string WindowIdOf(const BrowserWindowInterface* browser);

// Visits every window that is not closing, in the order the windows opened.
void ForEachWindow(base::FunctionRef<void(BrowserWindowInterface*)> visit);

// The open window that `id` (TabInfo.windowId) names, or null.
BrowserWindowInterface* FindWindow(std::string_view id);

// The last active normal window that is not closing, or null.
BrowserWindowInterface* LastActiveNormalWindow();

// The window of a call that needs a window or the profile and drives no page:
// LastActiveNormalWindow, else the window of the default tab (a popup), or
// null. The active tab can show an extension page, which DrivenTab refuses.
BrowserWindowInterface* LastActiveWebWindow();

// Visits every tab of every normal and popup window that is not closing, in
// the order the windows opened, each window in tab strip order. With
// extension automation off, a tab that shows an extension page is left out
// (ShowsExtensionPage). With it on, the tabs of the windows that an
// extension opened (TYPE_APP_POPUP) count too.
void ForEachTab(
    base::FunctionRef<void(BrowserWindowInterface*,
                           int index,
                           content::WebContents*)> visit);

// The kind of a tab strip tab. `extension_id` gets the extension of an
// extension page or an extension window.
SurfaceKind TabKindOf(BrowserWindowInterface* browser,
                      content::WebContents* tab,
                      std::string* extension_id);

// One entry of listTabs: a tab strip tab or an extension view.
struct Target {
  raw_ptr<BrowserWindowInterface> window;
  raw_ptr<content::WebContents> contents;
  SurfaceKind kind;
  std::string extension_id;
  bool active;
  // The place in the tab strip of `window`, or -1 for an extension view.
  int index;
};

// Visits the targets of listTabs. With extension automation off, the tabs of
// ForEachTab. With it on, by window activation order: the tab strip, then
// the popup, then the side panel of each window.
void ForEachTarget(base::FunctionRef<void(const Target&)> visit);

// The tab of a tab-scoped method: the tab its "tab" param names, else the
// default tab (DrivenTab). Null after it failed the responder with
// invalid_params, no_such_tab, no_tab or extension_automation_off.
content::WebContents* ResolveTab(const base::DictValue& params,
                                 AutomationResponder& responder);

// A new normal window of `profile` with one tab at `url`. It shows inactive,
// so the person keeps the OS focus, and becomes the last active window.
// Null when the profile cannot open a window.
content::WebContents* OpenTabWindow(Profile* profile, const GURL& url);

// The two steps of OpenTabWindow, for a caller that puts its own tab in the
// window. CreateTabWindow gives null when the profile cannot open a window.
BrowserWindowInterface* CreateTabWindow(Profile* profile);
void ShowTabWindow(BrowserWindowInterface* browser);

// Makes `tab` the active tab of its window, as a click on the tab strip. No
// OS window takes activation (spec D17). True when it changed the active tab.
bool ActivateInTabStrip(content::WebContents* tab);

// True when `tab` is the active tab of its window, or an extension view that
// shows. Another tab hides it (tab_hidden of spec 2.13).
bool IsActiveInWindow(content::WebContents* tab);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_TARGET_H_
