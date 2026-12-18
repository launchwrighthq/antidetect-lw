#include "chrome/browser/antidetect/one_window/profile_bar_host.h"

#include <utility>

#include "chrome/browser/antidetect/one_window/one_window_controller.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "ui/base/metadata/metadata_impl_macros.h"

namespace antidetect {

namespace {

// PROFILE_BAR_HEIGHT and PROFILE_BAR_SIDE_WIDTH of
// contracts/src/profileBar.ts, in DIP.
constexpr int kBarHeight = 40;
constexpr int kBarSideWidth = 200;

}  // namespace

ProfileBarHost::ProfileBarHost() {
  SetUseDefaultFillLayout(true);
  SetVisible(false);
}

ProfileBarHost::~ProfileBarHost() = default;

void ProfileBarHost::Start(BrowserView* browser_view) {
  controller_ = std::make_unique<OneWindowController>(browser_view, this);
}

void ProfileBarHost::SetDock(std::optional<BarDock> dock) {
  if (dock == dock_) {
    return;
  }
  dock_ = dock;
  SetVisible(dock_.has_value());
  InvalidateLayout();
}

gfx::Insets ProfileBarHost::BarInsets() const {
  if (!dock_ || !GetVisible()) {
    return gfx::Insets();
  }
  switch (*dock_) {
    case BarDock::kBottom:
      return gfx::Insets::TLBR(0, 0, kBarHeight, 0);
    case BarDock::kTop:
      return gfx::Insets::TLBR(kBarHeight, 0, 0, 0);
    case BarDock::kLeft:
      return gfx::Insets::TLBR(0, kBarSideWidth, 0, 0);
    case BarDock::kRight:
      return gfx::Insets::TLBR(0, 0, 0, kBarSideWidth);
  }
}

void ProfileBarHost::OnBoundsChanged(const gfx::Rect& previous_bounds) {
  if (controller_) {
    controller_->OnBarBoundsChanged();
  }
}

BEGIN_METADATA(ProfileBarHost)
END_METADATA

views::View* AddProfileBarHost(BrowserView* browser_view) {
  if (browser_view->browser()->GetType() !=
      BrowserWindowInterface::Type::TYPE_NORMAL) {
    return nullptr;
  }
  ProfileBarHost* host =
      browser_view->AddChildView(std::make_unique<ProfileBarHost>());
  host->Start(browser_view);
  return host;
}

gfx::Insets ProfileBarInsets(const views::View* host) {
  return host ? static_cast<const ProfileBarHost*>(host)->BarInsets()
              : gfx::Insets();
}

gfx::Rect ProfileBarBounds(const gfx::Rect& area, const gfx::Insets& insets) {
  if (insets.bottom() > 0) {
    return gfx::Rect(area.x(), area.bottom() - insets.bottom(), area.width(),
                     insets.bottom());
  }
  if (insets.top() > 0) {
    return gfx::Rect(area.x(), area.y(), area.width(), insets.top());
  }
  if (insets.left() > 0) {
    return gfx::Rect(area.x(), area.y(), insets.left(), area.height());
  }
  if (insets.right() > 0) {
    return gfx::Rect(area.right() - insets.right(), area.y(), insets.right(),
                     area.height());
  }
  return gfx::Rect();
}

}  // namespace antidetect
