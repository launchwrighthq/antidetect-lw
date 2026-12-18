#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_TARGET_PROBE_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_TARGET_PROBE_H_

#include <optional>

#include "base/functional/callback.h"
#include "base/values.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/vector2d_f.h"

namespace content {
class RenderFrameHost;
}

namespace antidetect {

// Reads the TargetDescriptor of window-synchronizer spec 2.3 for the element
// under `point`, in CSS pixels of the local root `frame`. A script in the
// reserved isolated world finds the element, descends into same-origin child
// frames and computes role and name as app/mcp/src/locator/selectorScript.ts
// does. `frame_origin` is the top-left of `frame` in top-level viewport CSS
// pixels, so `box` comes out in those pixels. The callback gets nullopt when
// the frame went away or the script failed.
void ProbeTarget(
    content::RenderFrameHost* frame,
    gfx::PointF point,
    gfx::Vector2dF frame_origin,
    base::OnceCallback<void(std::optional<base::DictValue>)> callback);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_TARGET_PROBE_H_
