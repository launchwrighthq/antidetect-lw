#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_FRAME_LAYOUT_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_FRAME_LAYOUT_H_

#include <optional>
#include <vector>

#include "base/functional/callback.h"
#include "content/public/browser/frame_tree_node_id.h"
#include "ui/gfx/geometry/rect_f.h"

namespace content {
class WebContents;
}

namespace antidetect {

// The place of one frame of a tab (browser-client spec 2.5). `box` is the
// content box of the frame in top-level viewport CSS pixels.
struct FrameLayout {
  content::FrameTreeNodeId id;
  std::optional<content::FrameTreeNodeId> parent;
  std::optional<gfx::RectF> box;
  bool visible = false;
};

// Reads the layout of every frame of the primary page of `tab`: the main
// frame first, then each child in document order, depth first. An
// out-of-process frame takes the place of its view in the root view. Each
// parent frame also runs one isolated-world script that gives the content box
// and the visibility of each frame owner element. Empty when the tab closed.
void ReadFrameLayouts(
    content::WebContents* tab,
    base::OnceCallback<void(std::vector<FrameLayout>)> callback);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_FRAME_LAYOUT_H_
