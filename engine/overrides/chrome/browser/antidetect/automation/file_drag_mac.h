#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_DRAG_MAC_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_DRAG_MAC_H_

#include <cstdint>
#include <vector>

#include "base/files/file_path.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "ui/gfx/geometry/point_f.h"

namespace content {
class WebContents;
}

namespace antidetect {

// The drag of one dropFiles call on macOS (agent-control spec 2.11). It hands
// the tab's WebContentsViewMac the drag that WebContentsViewCocoa hands it for
// an OS drag of files. A drag that does not reach its drop exits when the
// replay goes away, so the page sees dragleave as with a person.
class FileDrag : public base::RefCounted<FileDrag> {
 public:
  FileDrag(content::WebContents* tab, std::vector<base::FilePath> paths);
  FileDrag(const FileDrag&) = delete;
  FileDrag& operator=(const FileDrag&) = delete;

  // A drag enter and a drag over at `point`, in viewport CSS pixels, when
  // `enter`; else a drag over. False when the tab has no view.
  bool Over(bool enter,
            gfx::PointF point,
            content::WebContents* tab,
            base::TimeTicks time);
  // The drop at `point` when the page took the drag. Else the drag exits and
  // the call fails with drop_rejected.
  void Drop(gfx::PointF point,
            content::WebContents* tab,
            AutomationResponder responder);

 private:
  friend class base::RefCounted<FileDrag>;
  ~FileDrag();

  void Exit();

  base::WeakPtr<content::WebContents> tab_;
  const std::vector<base::FilePath> paths_;
  bool entered_ = false;
  // The operation the page chose last; 0 is none.
  uint32_t operation_ = 0;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_DRAG_MAC_H_
