#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_SURFACES_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_SURFACES_H_

#include <cstdint>
#include <string>
#include <string_view>

#include "base/functional/callback.h"
#include "base/functional/function_ref.h"
#include "base/memory/raw_ptr.h"
#include "base/time/time.h"

class BrowserWindowInterface;
class Profile;

namespace content {
class WebContents;
}

namespace antidetect {

// The kinds of TabInfo.kind (extension-automation spec 2.3).
enum class SurfaceKind {
  kTab,
  kExtensionPage,
  kExtensionWindow,
  kExtensionPopup,
  kSidePanel,
};

std::string_view SurfaceKindName(SurfaceKind kind);

// A toolbar popup or a side panel: an ExtensionViewHost outside a tab strip.
// Its id is "popup-<n>" or "panel-<n>". n is a SessionID that no tab, window
// or other view gets in the life of the process.
struct ExtensionView {
  raw_ptr<BrowserWindowInterface> window;
  SurfaceKind kind;
  raw_ptr<content::WebContents> contents;
  std::string extension_id;
};

// Visits each popup and side panel of `window`, popups first, each kind in
// the order the views opened. A visit gives the view its key.
void ForEachExtensionView(BrowserWindowInterface* window,
                          base::FunctionRef<void(const ExtensionView&)> visit);

// The key of an extension view, or -1 for other contents.
int32_t ExtensionViewKeyOf(const content::WebContents* contents);

// "popup-<n>" or "panel-<n>", or "" for other contents.
std::string ExtensionViewIdOf(const content::WebContents* contents);

// True for an id of the "popup-" or the "panel-" form.
bool IsExtensionViewId(std::string_view id);

// The open view that `id` names, in any window, or null.
content::WebContents* FindExtensionView(std::string_view id);

// Closes the view as its own window.close() does. The contents go soon after.
void CloseExtensionView(content::WebContents* contents);

// A popup that an agent opened ignores the loss of focus (spec D6).
// extension_popup.cc asks AgentKeepsPopupOpen before it closes on focus loss.
void KeepPopupOpen(content::WebContents* contents);
bool AgentKeepsPopupOpen(content::WebContents* contents);

// Gives each new view of `profile` its key and the automation recorders when
// its renderer is ready, before its page commits. A second call does nothing.
void WatchExtensionViews(Profile* profile);

// Runs `done` with the first view of `kind` and `extension_id` in the window
// `window_id` (TabInfo.windowId) whose extension page has committed, or with
// null after `deadline`. UI thread only.
using ExtensionViewCallback = base::OnceCallback<void(content::WebContents*)>;
void WaitForExtensionView(std::string window_id,
                          SurfaceKind kind,
                          std::string extension_id,
                          base::TimeDelta deadline,
                          ExtensionViewCallback done);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_SURFACES_H_
