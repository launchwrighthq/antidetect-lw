#include "chrome/browser/antidetect/one_window/one_window_controller.h"

#include <optional>
#include <utility>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/task/sequenced_task_runner.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/antidetect/automation/profile_bar_keys.h"
#include "chrome/browser/antidetect/one_window/one_window_state.h"
#include "chrome/browser/antidetect/one_window/profile_bar_host.h"
#include "chrome/browser/antidetect/one_window/profile_bar_pop.h"
#include "chrome/browser/antidetect/one_window/profile_bar_profile.h"
#include "chrome/browser/antidetect/one_window/profile_bar_request.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/browser_widget.h"
#include "content/public/browser/antidetect_mobile_emulation.h"
#include "content/public/browser/web_contents.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"
#include "ui/views/bubble/bubble_border.h"

namespace antidetect {

namespace {

// The one placement of every pop of the bar. The bubble opens away from the
// dock side, into the page, and along the bar toward its larger part: a pop
// of the right half of a bottom or top bar opens leftward, and a pop of the
// lower half of a left or right bar opens upward. So the bubble stays over the
// window, also for the bar menu at the far end of a side bar.
views::BubbleBorder::Arrow ArrowFor(BarDock dock,
                                    const gfx::Rect& anchor,
                                    const gfx::Size& bar) {
  const bool right_half = anchor.CenterPoint().x() * 2 > bar.width();
  const bool lower_half = anchor.CenterPoint().y() * 2 > bar.height();
  switch (dock) {
    case BarDock::kBottom:
      return right_half ? views::BubbleBorder::BOTTOM_RIGHT
                        : views::BubbleBorder::BOTTOM_LEFT;
    case BarDock::kTop:
      return right_half ? views::BubbleBorder::TOP_RIGHT
                        : views::BubbleBorder::TOP_LEFT;
    case BarDock::kLeft:
      return lower_half ? views::BubbleBorder::LEFT_BOTTOM
                        : views::BubbleBorder::LEFT_TOP;
    case BarDock::kRight:
      return lower_half ? views::BubbleBorder::RIGHT_BOTTOM
                        : views::BubbleBorder::RIGHT_TOP;
  }
}

}  // namespace

OneWindowController::OneWindowController(BrowserView* browser_view,
                                         ProfileBarHost* host)
    : browser_view_(browser_view),
      host_(host),
      frame_pinned_(OneWindowEnabled()) {
  browser_view_->browser()->GetTabStripModel()->AddObserver(this);
  // Unretained: the subscription is a member.
  settings_subscription_ = AddOneWindowCallback(base::BindRepeating(
      &OneWindowController::Apply, base::Unretained(this)));
  Apply();
}

OneWindowController::~OneWindowController() = default;

// The page window rect follows the laid-out bar only, so a dock change sends
// no rect of the old side with the new dock.
void OneWindowController::OnBarBoundsChanged() {
  SetPageInsets();
}

void OneWindowController::OnWindowOpen(const GURL& target) {
  std::optional<EngineRequest> request = ParseEngineRequest(target, bar_url_);
  if (!request) {
    return;
  }
  if (request->kind == EngineRequest::Kind::kShowMain) {
    ProfileBarKeys::Get().Report(base::DictValue().Set("action", "showMain"));
    return;
  }
  // The request comes from inside the web contents of a bar or a bubble,
  // which a pop change can delete.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&OneWindowController::HandleWindowOpen,
                                weak_factory_.GetWeakPtr(), target));
}

void OneWindowController::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  if (change.type() == TabStripModelChange::kInserted ||
      change.type() == TabStripModelChange::kReplaced) {
    SetPageInsets();
  }
}

void OneWindowController::Apply() {
  if (OneWindowEnabled()) {
    ShowBar();
  } else {
    RemoveBar();
  }
  RefreshFrame();
}

void OneWindowController::ShowBar() {
  const OneWindowSettings& settings = OneWindowState::Get().settings();
  if (!bar_ || bar_url_ != settings.bar_url) {
    RemoveBar();
    Profile* bar_profile = ProfileBarProfileFor(browser_view_->GetProfile());
    PinProfileBarZoom(bar_profile, settings.bar_url);
    bar_ = host_->AddChildView(
        std::make_unique<ProfileBarWebView>(bar_profile, this));
    bar_url_ = settings.bar_url;
    bar_->LoadInitialURL(bar_url_);
  }
  if (host_->dock() != settings.dock) {
    ClosePop();
  }
  host_->SetDock(settings.dock);
}

void OneWindowController::RemoveBar() {
  ClosePop();
  host_->SetDock(std::nullopt);
  if (!bar_) {
    return;
  }
  ProfileBarWebView* bar = bar_.get();
  bar_ = nullptr;
  bar_url_ = GURL();
  host_->RemoveChildViewT(bar);
}

// D7: the frame and the theme of the window follow the mode at once.
void OneWindowController::RefreshFrame() {
#if BUILDFLAG(IS_LINUX)
  const bool pinned = OneWindowEnabled();
  if (pinned == frame_pinned_) {
    return;
  }
  frame_pinned_ = pinned;
  if (BrowserWidget* widget = browser_view_->browser_widget()) {
    widget->UserChangedTheme(BrowserThemeChangeType::kBrowserTheme);
  }
#endif
}

gfx::Insets OneWindowController::PageInsets() const {
  const gfx::Insets bar = host_->BarInsets();
  if (bar.IsEmpty() || host_->bounds().IsEmpty()) {
    return gfx::Insets();
  }
  const int height = host_->height();
  const int width = host_->width();
  return gfx::Insets::TLBR(bar.top() ? height : 0, bar.left() ? width : 0,
                           bar.bottom() ? height : 0,
                           bar.right() ? width : 0);
}

void OneWindowController::SetPageInsets() {
  const gfx::Insets insets = PageInsets();
  TabStripModel* tabs = browser_view_->browser()->GetTabStripModel();
  for (int index = 0; index < tabs->count(); ++index) {
    content::SetAntidetectPageWindowInsets(tabs->GetWebContentsAt(index),
                                           insets);
  }
}

void OneWindowController::HandleWindowOpen(const GURL& target) {
  std::optional<EngineRequest> request = ParseEngineRequest(target, bar_url_);
  if (!request || !bar_) {
    return;
  }
  if (request->kind == EngineRequest::Kind::kPop) {
    OpenPop(request->pop);
  } else {
    ClosePop();
  }
}

void OneWindowController::OpenPop(const PopRequest& pop) {
  ClosePop();
  const std::optional<BarDock> dock = host_->dock();
  if (!dock || !bar_) {
    return;
  }
  ProfileBarPop::Params params{
      .bar = bar_.get(),
      .anchor = pop.anchor,
      .arrow = ArrowFor(*dock, pop.anchor, bar_->size()),
      .page = PopPageUrl(bar_url_, pop),
      .bar_profile = ProfileBarProfileFor(browser_view_->GetProfile()),
      .requests = this,
      .takes_focus = pop.kind != "card",
  };
  pop_ = std::make_unique<ProfileBarPop>(
      std::move(params), base::BindOnce(&OneWindowController::OnPopClosed,
                                        weak_factory_.GetWeakPtr()));
}

void OneWindowController::ClosePop() {
  pop_.reset();
}

void OneWindowController::OnPopClosed() {
  ClosePop();
}

}  // namespace antidetect
