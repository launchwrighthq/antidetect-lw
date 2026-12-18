#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_POP_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_POP_H_

#include <memory>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/antidetect/one_window/profile_bar_web_view.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/bubble/bubble_border.h"
#include "ui/views/widget/widget.h"
#include "url/gurl.h"

class Profile;

namespace views {
class BubbleDialogDelegate;
class View;
}  // namespace views

namespace antidetect {

// A menu or the hover card of the bar, in a bubble anchored to a rect of the
// bar view (one-window-in-engine spec 2.8, D8). The bubble takes the size of
// its page up to 480 by 640 DIP, and closes on Escape and on deactivation.
// A card shows with no activation and no focus change.
class ProfileBarPop {
 public:
  struct Params {
    raw_ptr<views::View> bar;
    // In DIP of `bar`.
    gfx::Rect anchor;
    views::BubbleBorder::Arrow arrow;
    GURL page;
    raw_ptr<Profile> bar_profile;
    raw_ptr<ProfileBarWebView::Delegate> requests;
    bool takes_focus;
  };

  // `closed` runs in a later task after the bubble closed by itself. The
  // owner then deletes this.
  ProfileBarPop(Params params, base::OnceClosure closed);
  ProfileBarPop(const ProfileBarPop&) = delete;
  ProfileBarPop& operator=(const ProfileBarPop&) = delete;
  ~ProfileBarPop();

 private:
  void OnWidgetClosed(views::Widget::ClosedReason reason);

  std::unique_ptr<views::BubbleDialogDelegate> delegate_;
  std::unique_ptr<views::Widget> widget_;
  base::OnceClosure closed_;
  base::WeakPtrFactory<ProfileBarPop> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_POP_H_
