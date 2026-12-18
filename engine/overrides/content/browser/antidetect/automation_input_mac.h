#ifndef CONTENT_BROWSER_ANTIDETECT_AUTOMATION_INPUT_MAC_H_
#define CONTENT_BROWSER_ANTIDETECT_AUTOMATION_INPUT_MAC_H_

#include <cstdint>
#include <optional>

#include "content/public/browser/antidetect_automation.h"
#include "ui/gfx/geometry/point_f.h"

namespace content {

class WebContents;
struct DropData;

// The macOS halves of the page focus hold in automation_input.cc
// (agent-control spec 2.5, D7).

// True when the window of the tab's view is the key window, the macOS form of
// OS focus.
bool AntidetectMacWindowIsKey(WebContents* web_contents);

// Applies a change of the hold to the visibility of a covered tab, at once
// also for a tab whose window turned occluded less than 1 s ago.
void AntidetectMacUpdateHeldVisibility(WebContents* web_contents);

// True when the hold keeps an occluded tab visible: the tab is held, its
// window is not minimized and the displays are awake.
bool AntidetectMacHoldKeepsVisible(WebContents* web_contents);

// The drop target calls of a drag on macOS (agent-control and input-gaps spec
// 2.11), as WebContentsViewCocoa makes them for an OS drag that offers
// `operations` (ui::DragDropTypes bits), with `point` in DIP of the tab's view.
// With `enter`, the drop data is set and a drag enter goes first. The result
// is the operation that the page chose, or nullopt when the tab has no view.
std::optional<uint32_t> AntidetectMacDragUpdate(WebContents* web_contents,
                                                const DropData* enter,
                                                const gfx::PointF& point,
                                                uint32_t operations);
// False when the view took no drop.
bool AntidetectMacDropAt(WebContents* web_contents,
                         const gfx::PointF& point,
                         uint32_t operations);
// `point` in DIP of the tab's view as a screen point, origin at the top left.
gfx::PointF AntidetectMacScreenPoint(WebContents* web_contents,
                                     const gfx::PointF& point);

}  // namespace content

#endif  // CONTENT_BROWSER_ANTIDETECT_AUTOMATION_INPUT_MAC_H_
