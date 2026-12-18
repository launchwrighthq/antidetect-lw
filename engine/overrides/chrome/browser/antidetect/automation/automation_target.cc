#include "chrome/browser/antidetect/automation/automation_target.h"

#include "build/build_config.h"

#if !BUILDFLAG(IS_ANDROID)

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/desktop_browser_window_capabilities.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/page.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"

namespace antidetect {

namespace {

// extensions::kExtensionScheme.
constexpr char kExtensionScheme[] = "chrome-extension";

content::WebContents* ActiveTabOf(BrowserWindowInterface* browser, bool popup) {
  if (browser->GetType() != (popup ? BrowserWindowInterface::TYPE_POPUP
                                   : BrowserWindowInterface::TYPE_NORMAL) ||
      browser->capabilities()->IsAttemptingToCloseBrowser()) {
    return nullptr;
  }
  content::WebContents* tab =
      browser->GetTabStripModel()->GetActiveWebContents();
  return tab && !ShowsExtensionPage(tab) ? tab : nullptr;
}

// The activation order holds every window: one that never took activation
// sits after the activated ones, in the order the windows opened.
content::WebContents* LastActiveTab(bool popup) {
  content::WebContents* found = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        found = ActiveTabOf(browser, popup);
        return !found;
      },
      BrowserCollection::Order::kActivation);
  return found;
}

}  // namespace

bool ShowsExtensionPage(content::WebContents* tab) {
  return tab->GetLastCommittedURL().SchemeIs(kExtensionScheme) ||
         tab->GetVisibleURL().SchemeIs(kExtensionScheme);
}

content::WebContents* DrivenTab() {
  content::WebContents* tab = LastActiveTab(/*popup=*/false);
  return tab ? tab : LastActiveTab(/*popup=*/true);
}

std::string FrameIdOf(content::FrameTreeNodeId id) {
  return base::StrCat({"f", base::NumberToString(id.value())});
}

content::RenderFrameHost* FindFrame(content::WebContents* tab,
                                    std::string_view frame_id) {
  int value = 0;
  if (!base::StartsWith(frame_id, "f") ||
      !base::StringToInt(frame_id.substr(1), &value) || value <= 0) {
    return nullptr;
  }
  content::RenderFrameHost* frame =
      tab->UnsafeFindFrameByFrameTreeNodeId(content::FrameTreeNodeId(value));
  if (!frame || !InPrimaryPage(frame) || !frame->IsRenderFrameLive()) {
    return nullptr;
  }
  return frame;
}

bool InPrimaryPage(content::RenderFrameHost* frame) {
  return frame->IsActive() && frame->GetPage().IsPrimary() &&
         frame->GetMainFrame() == frame->GetOutermostMainFrame();
}

gfx::SizeF ViewportCss(content::WebContents* tab) {
  content::RenderWidgetHostView* view = tab->GetRenderWidgetHostView();
  const float scale = content::AntidetectViewportScales(tab).dip_per_css;
  if (!view || scale <= 0) {
    return gfx::SizeF();
  }
  gfx::SizeF size(view->GetViewBounds().size());
  size.Scale(1 / scale);
  return size;
}

}  // namespace antidetect

#endif  // !BUILDFLAG(IS_ANDROID)
