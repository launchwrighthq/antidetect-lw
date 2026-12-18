#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_HOST_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_HOST_H_

#include <memory>
#include <optional>

#include "chrome/browser/antidetect/one_window/one_window_state.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/gfx/geometry/insets.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/view.h"

class BrowserView;

namespace antidetect {

class OneWindowController;

// The view of a normal browser window that holds the profile bar view
// (one-window-in-engine spec 2.2, D1). BrowserViewTabbedLayoutImpl gives it
// the dock side of the page area. It is hidden while one-window mode is off.
class ProfileBarHost : public views::View {
  METADATA_HEADER(ProfileBarHost, views::View)

 public:
  ProfileBarHost();
  ProfileBarHost(const ProfileBarHost&) = delete;
  ProfileBarHost& operator=(const ProfileBarHost&) = delete;
  ~ProfileBarHost() override;

  void Start(BrowserView* browser_view);

  // Shows the host on `dock`, or hides it for nullopt.
  void SetDock(std::optional<BarDock> dock);
  std::optional<BarDock> dock() const { return dock_; }

  // The side and thickness of the bar, or none while it is hidden.
  gfx::Insets BarInsets() const;

  // views::View:
  void OnBoundsChanged(const gfx::Rect& previous_bounds) override;

 private:
  std::optional<BarDock> dock_;
  std::unique_ptr<OneWindowController> controller_;
};

// Adds the host to `browser_view` of a normal window and returns it, or
// returns null for any other window.
views::View* AddProfileBarHost(BrowserView* browser_view);

// The insets of ProfileBarHost::BarInsets for the layout, none for null.
gfx::Insets ProfileBarInsets(const views::View* host);

// The rect of the bar on the side of `area` that `insets` name.
gfx::Rect ProfileBarBounds(const gfx::Rect& area, const gfx::Insets& insets);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_HOST_H_
