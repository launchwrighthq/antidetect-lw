#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_AX_SNAPSHOT_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_AX_SNAPSHOT_H_

#include <map>
#include <optional>
#include <string>

#include "base/functional/callback.h"
#include "base/values.h"
#include "ui/gfx/geometry/rect_f.h"

namespace content {
class WebContents;
}

namespace antidetect {

// One accessibility snapshot of a tab (agent-control spec 2.3). A ref is
// "f<frame tree node id>n<accessibility node id>". A node that a DOM node
// backs keeps its id while the page keeps the node, so its ref is stable.
struct PageSnapshot {
  PageSnapshot();
  PageSnapshot(PageSnapshot&&);
  PageSnapshot& operator=(PageSnapshot&&);
  ~PageSnapshot();

  // The Snapshot shape of contracts/src/engineIpc.ts.
  base::DictValue json;
  // Every ref of the tree with its box in viewport CSS pixels.
  std::map<std::string, gfx::RectF> boxes;
};

// Runs `callback` with the snapshot of the tab's primary page, or nullopt
// when the main frame did not answer.
void TakePageSnapshot(
    content::WebContents* web_contents,
    base::OnceCallback<void(std::optional<PageSnapshot>)> callback);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_AX_SNAPSHOT_H_
