#include "chrome/browser/antidetect/automation/file_drag_mac.h"

#include <optional>
#include <utility>

#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

gfx::PointF ToViewDip(content::WebContents* tab, gfx::PointF point) {
  const float scale = content::AntidetectViewportScales(tab).dip_per_css;
  return gfx::PointF(point.x() * scale, point.y() * scale);
}

}  // namespace

FileDrag::FileDrag(content::WebContents* tab,
                   std::vector<base::FilePath> paths)
    : tab_(tab->GetWeakPtr()), paths_(std::move(paths)) {}

FileDrag::~FileDrag() {
  Exit();
}

bool FileDrag::Over(bool enter,
                    gfx::PointF point,
                    content::WebContents* tab,
                    base::TimeTicks) {
  const gfx::PointF dip = ToViewDip(tab, point);
  const std::optional<uint32_t> operation =
      enter ? content::AntidetectMacDragEnter(tab, paths_, dip)
            : content::AntidetectMacDragOver(tab, dip);
  if (!operation) {
    return false;
  }
  entered_ = entered_ || enter;
  operation_ = *operation;
  return true;
}

void FileDrag::Drop(gfx::PointF point,
                    content::WebContents* tab,
                    AutomationResponder responder) {
  if (!entered_) {
    responder.Fail(kInternal, "the tab has no drop target");
    return;
  }
  // A page that does not take the drag would get the file as a navigation
  // on drop; the call refuses that as drop_rejected.
  if (operation_ == 0 || !content::AntidetectPageHandlesDrag(tab)) {
    Exit();
    responder.Fail(kDropRejected, "the drop target did not accept the drop");
    return;
  }
  entered_ = false;
  if (!content::AntidetectMacDrop(tab, ToViewDip(tab, point))) {
    responder.Fail(kDropRejected, "the drop target did not accept the drop");
    return;
  }
  responder.ReplyOk();
}

void FileDrag::Exit() {
  content::WebContents* tab = tab_.get();
  if (entered_ && tab) {
    content::AntidetectMacDragExit(tab);
  }
  entered_ = false;
}

}  // namespace antidetect
