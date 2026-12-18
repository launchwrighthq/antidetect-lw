#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CONTROLLER_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CONTROLLER_H_

#include <memory>

#include "base/callback_list.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/antidetect/one_window/profile_bar_web_view.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "ui/gfx/geometry/insets.h"
#include "url/gurl.h"

class BrowserView;

namespace antidetect {

class ProfileBarHost;
class ProfileBarPop;
struct PopRequest;

// One-window mode in one normal browser window (one-window-in-engine spec
// 2.2, 2.7 to 2.9): the bar view in the host, its bubble, the window rect
// that the pages of the tabs read, and on Linux the frame and theme.
class OneWindowController : public ProfileBarWebView::Delegate,
                            public TabStripModelObserver {
 public:
  OneWindowController(BrowserView* browser_view, ProfileBarHost* host);
  OneWindowController(const OneWindowController&) = delete;
  OneWindowController& operator=(const OneWindowController&) = delete;
  ~OneWindowController() override;

  // The layout moved or resized the host.
  void OnBarBoundsChanged();

  // ProfileBarWebView::Delegate:
  void OnWindowOpen(const GURL& target) override;

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;

 private:
  void Apply();
  void ShowBar();
  void RemoveBar();
  void RefreshFrame();

  // Insets of the bar, and none while the layout gives it no room, as in
  // fullscreen (D9).
  gfx::Insets PageInsets() const;
  void SetPageInsets();

  void HandleWindowOpen(const GURL& target);
  void OpenPop(const PopRequest& pop);
  void ClosePop();
  void OnPopClosed();

  const raw_ptr<BrowserView> browser_view_;
  const raw_ptr<ProfileBarHost> host_;
  raw_ptr<ProfileBarWebView> bar_ = nullptr;
  GURL bar_url_;
  // Read only on Linux, where the frame and the theme follow the mode.
  [[maybe_unused]] bool frame_pinned_ = false;
  std::unique_ptr<ProfileBarPop> pop_;
  base::CallbackListSubscription settings_subscription_;
  base::WeakPtrFactory<OneWindowController> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CONTROLLER_H_
