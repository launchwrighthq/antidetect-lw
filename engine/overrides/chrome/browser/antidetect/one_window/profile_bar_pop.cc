#include "chrome/browser/antidetect/one_window/profile_bar_pop.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/gfx/geometry/insets.h"
#include "ui/gfx/geometry/size.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"
#include "ui/views/view.h"

namespace antidetect {

namespace {

// PROFILE_BAR_POP_MAX_WIDTH and PROFILE_BAR_POP_MAX_HEIGHT of
// contracts/src/profileBar.ts.
constexpr gfx::Size kPopMinSize(1, 1);
constexpr gfx::Size kPopMaxSize(480, 640);

// Anchored to a rect of the bar view, so the bubble follows the window.
class PopDelegate : public views::BubbleDialogDelegate {
 public:
  PopDelegate(views::View* bar,
              views::BubbleBorder::Arrow arrow,
              const gfx::Rect& anchor)
      : views::BubbleDialogDelegate(bar,
                                    arrow,
                                    views::BubbleBorder::DIALOG_SHADOW,
                                    /*autosize=*/true),
        anchor_(anchor) {}

  gfx::Rect GetAnchorRect() const override {
    const views::View* bar = GetAnchorView();
    if (!bar) {
      return views::BubbleDialogDelegate::GetAnchorRect();
    }
    gfx::Rect rect = anchor_;
    views::View::ConvertRectToScreen(bar, &rect);
    return rect;
  }

 private:
  const gfx::Rect anchor_;
};

}  // namespace

ProfileBarPop::ProfileBarPop(Params params, base::OnceClosure closed)
    : closed_(std::move(closed)) {
  auto delegate =
      std::make_unique<PopDelegate>(params.bar, params.arrow, params.anchor);
  delegate->SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
  delegate->set_margins(gfx::Insets());
  delegate->SetCanActivate(params.takes_focus);
  ProfileBarWebView* web_view =
      delegate->SetContentsView(std::make_unique<ProfileBarWebView>(
          params.bar_profile, params.requests));
  web_view->LoadInitialURL(params.page);
  web_view->EnableSizingFromWebContents(kPopMinSize, kPopMaxSize);
  if (params.takes_focus) {
    delegate->SetInitiallyFocusedView(web_view);
  }
  delegate_ = std::move(delegate);
  widget_ = views::BubbleDialogDelegate::CreateBubble(
      delegate_.get(), base::BindOnce(&ProfileBarPop::OnWidgetClosed,
                                      weak_factory_.GetWeakPtr()));
  if (params.takes_focus) {
    widget_->Show();
  } else {
    widget_->ShowInactive();
  }
}

ProfileBarPop::~ProfileBarPop() = default;

// The close may come from a key event of the page in the bubble, so the
// owner deletes the web view in a later task.
void ProfileBarPop::OnWidgetClosed(views::Widget::ClosedReason reason) {
  widget_->Hide();
  if (closed_) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, std::move(closed_));
  }
}

}  // namespace antidetect
