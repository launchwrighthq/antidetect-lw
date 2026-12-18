#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_TARGET_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_TARGET_H_

#include <string>
#include <string_view>

#include "content/public/browser/frame_tree_node_id.h"
#include "ui/gfx/geometry/size_f.h"

namespace content {
class RenderFrameHost;
class WebContents;
}

namespace antidetect {

// The default tab (agent-control spec D3, 2.13), which a call with no tab
// param drives: the active tab of the profile's
// last active normal window. A window that never took OS activation counts
// when no window did, as in a headless run. With no normal window, a popup
// window counts the same way. A window whose active tab shows an extension
// page never counts, nor a window that an extension opened, a toolbar popup
// or a side panel. Null when no window has a tab.
content::WebContents* DrivenTab();

// True when `tab` shows a chrome-extension page. Automation lists and drives
// one only with extension automation on (extension-automation spec D3), and
// it is never the default tab (D4).
bool ShowsExtensionPage(content::WebContents* tab);

// "f<FrameTreeNodeId>", the frame id of browser-client spec 2.5.
std::string FrameIdOf(content::FrameTreeNodeId id);

// The live frame of the primary page of `tab` that `frame_id` names, or null.
content::RenderFrameHost* FindFrame(content::WebContents* tab,
                                    std::string_view frame_id);

// True for a frame of the primary page of its tab, inner trees excluded.
bool InPrimaryPage(content::RenderFrameHost* frame);

// The viewport of `tab` in CSS pixels, or an empty size with no view.
gfx::SizeF ViewportCss(content::WebContents* tab);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_TARGET_H_
