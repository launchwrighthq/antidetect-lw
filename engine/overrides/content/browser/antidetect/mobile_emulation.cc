#include "content/browser/antidetect/mobile_emulation.h"

#include <algorithm>
#include <optional>
#include <string>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "base/values.h"
#include "content/browser/renderer_host/input/touch_emulator_impl.h"
#include "content/browser/renderer_host/render_frame_host_impl.h"
#include "content/browser/renderer_host/render_widget_host_impl.h"
#include "content/browser/renderer_host/render_widget_host_view_base.h"
#include "content/browser/web_contents/web_contents_impl.h"
#include "content/public/browser/antidetect_mobile_emulation.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/page.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "third_party/blink/public/common/antidetect/device_config.h"
#include "third_party/blink/public/common/widget/device_emulation_params.h"
#include "ui/base/antidetect/desktop_presence.h"
#include "ui/events/gesture_detection/gesture_configuration.h"
#include "ui/events/gesture_detection/gesture_provider_config_helper.h"
#include "ui/gfx/geometry/insets.h"

namespace content {
namespace antidetect {
namespace {

// The time after a move to the desktop in which a resize is the placement of
// the window by the desktop, not a resize by the person (agent-display spec
// 2.6).
constexpr base::TimeDelta kPlacementAfterMove = base::Seconds(2);

display::mojom::ScreenOrientation ParseOrientation(const std::string* type) {
  if (!type) {
    return display::mojom::ScreenOrientation::kUndefined;
  }
  if (*type == "portrait-primary") {
    return display::mojom::ScreenOrientation::kPortraitPrimary;
  }
  if (*type == "portrait-secondary") {
    return display::mojom::ScreenOrientation::kPortraitSecondary;
  }
  if (*type == "landscape-primary") {
    return display::mojom::ScreenOrientation::kLandscapePrimary;
  }
  if (*type == "landscape-secondary") {
    return display::mojom::ScreenOrientation::kLandscapeSecondary;
  }
  return display::mojom::ScreenOrientation::kUndefined;
}

// The parsed --antidetect-device-config, or null without a usable one.
const base::DictValue* ConfigDict() {
  static const base::NoDestructor<std::optional<base::DictValue>> parsed(
      blink::antidetect::ReadDeviceConfig(
          *base::CommandLine::ForCurrentProcess()));
  return parsed->has_value() ? &parsed->value() : nullptr;
}

bool IsMobileConfig(const base::DictValue& config) {
  return config.FindBoolByDottedPath("navigator.userAgentData.mobile")
      .value_or(false);
}

std::optional<MobileProfile> ParseMobileProfile() {
  const base::DictValue* config = ConfigDict();
  if (!config || !IsMobileConfig(*config)) {
    return std::nullopt;
  }
  std::optional<int> width = config->FindIntByDottedPath("screen.width");
  std::optional<int> height = config->FindIntByDottedPath("screen.height");
  std::optional<int> avail_height =
      config->FindIntByDottedPath("screen.availHeight");
  std::optional<double> dpr =
      config->FindDoubleByDottedPath("screen.devicePixelRatio");
  std::optional<int> max_touch_points =
      config->FindIntByDottedPath("navigator.maxTouchPoints");
  if (!width || !height || !avail_height || !dpr || !max_touch_points ||
      *width <= 0 || *height <= 0 || *avail_height <= kMobileToolbarHeight ||
      *dpr <= 0) {
    LOG(ERROR) << "antidetect: a mobile device config needs screen.width, "
                  "screen.height, screen.availHeight above "
               << kMobileToolbarHeight
               << ", screen.devicePixelRatio and navigator.maxTouchPoints, "
                  "mobile emulation is off";
    return std::nullopt;
  }
  MobileProfile profile;
  profile.screen_size = gfx::Size(*width, *height);
  profile.viewport_size = gfx::Size(*width, *avail_height - kMobileToolbarHeight);
  profile.device_scale_factor = static_cast<float>(*dpr);
  profile.orientation_type = ParseOrientation(
      config->FindStringByDottedPath("screen.orientation.type"));
  profile.orientation_angle =
      config->FindIntByDottedPath("screen.orientation.angle").value_or(0);
  profile.max_touch_points = *max_touch_points;
  return profile;
}

std::optional<DesktopProfile> ParseDesktopProfile() {
  const base::DictValue* config = ConfigDict();
  if (!config || IsMobileConfig(*config) || !config->FindDict("screen")) {
    return std::nullopt;
  }
  std::optional<int> width = config->FindIntByDottedPath("screen.width");
  std::optional<int> height = config->FindIntByDottedPath("screen.height");
  std::optional<int> avail_width =
      config->FindIntByDottedPath("screen.availWidth");
  std::optional<int> avail_height =
      config->FindIntByDottedPath("screen.availHeight");
  std::optional<double> dpr =
      config->FindDoubleByDottedPath("screen.devicePixelRatio");
  if (!width || !height || !avail_width || !avail_height || !dpr ||
      *width <= 0 || *height <= 0 || *avail_width <= 0 || *avail_height <= 0 ||
      *dpr <= 0) {
    LOG(ERROR) << "antidetect: a desktop device config needs screen.width, "
                  "screen.height, screen.availWidth, screen.availHeight and "
                  "screen.devicePixelRatio, desktop emulation is off";
    return std::nullopt;
  }
  DesktopProfile profile;
  profile.screen_size = gfx::Size(*width, *height);
  profile.available_size = gfx::Size(*avail_width, *avail_height);
  profile.device_scale_factor = static_cast<float>(*dpr);
  profile.orientation_type = ParseOrientation(
      config->FindStringByDottedPath("screen.orientation.type"));
  profile.orientation_angle =
      config->FindIntByDottedPath("screen.orientation.angle").value_or(0);
  return profile;
}

// The room that the profile bar of one-window mode takes of the window of a
// tab (one-window-in-engine spec 2.9, D9). The page reads the window less it.
class PageWindowInsets : public WebContentsUserData<PageWindowInsets> {
 public:
  ~PageWindowInsets() override = default;

  const gfx::Insets& insets() const { return insets_; }
  void set_insets(const gfx::Insets& insets) { insets_ = insets; }

 private:
  friend class WebContentsUserData<PageWindowInsets>;
  explicit PageWindowInsets(WebContents* web_contents)
      : WebContentsUserData<PageWindowInsets>(*web_contents) {}

  gfx::Insets insets_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(PageWindowInsets);

gfx::Insets PageInsetsOf(WebContents* tab) {
  const PageWindowInsets* data =
      tab ? PageWindowInsets::FromWebContents(tab) : nullptr;
  return data ? data->insets() : gfx::Insets();
}

// Keeps one tab at the claimed screen. A phone tab lays the page out at the
// phone viewport and draws it scaled by `scale` from the top-left corner, so a
// window resize changes only the scale. A desktop tab lays the page out at the
// real page area while it fits the claimed available screen, and at the cap
// scaled to fit when it does not. After a move on or off the desktop a desktop
// tab holds its page area, drawn scaled, until a resize after the placement.
// The renderer keeps the window rect inside the claimed screen. It talks to
// the frame widget directly and attaches no DevTools session.
class MobileEmulationController
    : public WebContentsObserver,
      public WebContentsUserData<MobileEmulationController> {
 public:
  ~MobileEmulationController() override = default;

  void ApplyToPrimaryPage() {
    RenderWidgetHostImpl* widget = static_cast<RenderFrameHostImpl*>(
                                       web_contents()->GetPrimaryMainFrame())
                                       ->GetRenderWidgetHost();
    ApplyToWidget(widget);
    if (!mobile_) {
      return;
    }
    // Chrome Android and the touch emulator send no two-finger tap. Aura does,
    // as a contextmenu, when two fingers lift inside the touch slop. The
    // automation's two-finger touch goes to the aura gesture recognizer, which
    // reads this flag when it makes the gesture provider of a window.
    ui::GestureConfiguration::GetInstance()->set_two_finger_tap_enabled(false);
    if (TouchEmulatorImpl* touch_emulator =
            widget->GetTouchEmulator(/*create_if_necessary=*/true)) {
      touch_emulator->Enable(
          input::TouchEmulator::Mode::kEmulatingTouchFromMouse,
          ui::GestureProviderConfigType::GENERIC_MOBILE);
    }
    static_cast<WebContentsImpl*>(web_contents())
        ->SetForceDisableOverscrollContent(true);
  }

  float desktop_scale() const { return last_scale_; }

  gfx::Rect WindowRect(const gfx::Rect& window) {
    if (!held_frame_) {
      return window;
    }
    gfx::Size size = RealViewSize();
    size.Enlarge(held_frame_->width(), held_frame_->height());
    return gfx::Rect(window.origin(), size);
  }

  // Sends the emulation before the commit, so the first script of a new
  // document in a new widget already reads the claimed screen.
  void ReadyToCommitNavigation(NavigationHandle* handle) override {
    if (!handle->IsInPrimaryMainFrame()) {
      return;
    }
    ApplyToWidget(static_cast<RenderFrameHostImpl*>(
                      handle->GetRenderFrameHost())
                      ->GetRenderWidgetHost());
  }

  void PrimaryPageChanged(Page& page) override { ApplyToPrimaryPage(); }

  // Runs at each sync of the visual properties, also with the same size.
  void PrimaryMainFrameWasResized(bool width_changed) override {
    const gfx::Size real = RealViewSize();
    if (held_view_size_ && real != placed_size_ &&
        base::TimeTicks::Now() > placement_end_) {
      EndHold();
      return;
    }
    placed_size_ = real;
    ApplyToWidget(MainWidget());
  }

  // The page changes its size itself, so the size that a move holds ends.
  void DidToggleFullscreenModeForTab(bool entered_fullscreen,
                                     bool will_cause_resize) override {
    if (held_view_size_) {
      EndHold();
    }
  }

 private:
  friend class WebContentsUserData<MobileEmulationController>;

  MobileEmulationController(WebContents* web_contents,
                            const MobileProfile* mobile,
                            const DesktopProfile* desktop)
      : WebContentsObserver(web_contents),
        WebContentsUserData<MobileEmulationController>(*web_contents),
        mobile_(mobile),
        desktop_(desktop) {
    if (desktop_) {
      presence_ = ui::antidetect::AddBeforeMoveCallback(
          base::BindRepeating(&MobileEmulationController::OnBeforeMove,
                              base::Unretained(this)));
    }
  }

  RenderWidgetHostImpl* MainWidget() {
    return static_cast<RenderFrameHostImpl*>(
               web_contents()->GetPrimaryMainFrame())
        ->GetRenderWidgetHost();
  }

  // The page reads the real size of its window again.
  void EndHold() {
    held_view_size_.reset();
    held_frame_.reset();
    RenderWidgetHostImpl* widget = MainWidget();
    widget->SendScreenRects();
    ApplyToWidget(widget);
  }

  void OnBeforeMove() {
    placed_size_ = RealViewSize();
    if (!last_view_size_.IsEmpty()) {
      held_view_size_ = last_view_size_;
      held_frame_ = Frame(placed_size_);
      max_held_scale_ = std::max(1.0f, last_scale_);
    }
    // The desktop places a window only at a move to it. Off the desktop each
    // resize comes from the page or the agent.
    placement_end_ = ui::antidetect::IsOffDesktop()
                         ? base::TimeTicks::Now() + kPlacementAfterMove
                         : base::TimeTicks();
  }

  // The real page area in DIP.
  gfx::Size RealViewSize() {
    gfx::Size real;
    if (RenderWidgetHostView* view = web_contents()->GetRenderWidgetHostView()) {
      real = view->GetViewBounds().size();
    }
    if (real.IsEmpty()) {
      real = web_contents()->GetContainerBounds().size();
    }
    return real;
  }

  // The window size less the page area, or the one that a move holds.
  gfx::Size Frame(const gfx::Size& real) {
    RenderWidgetHostView* view = web_contents()->GetRenderWidgetHostView();
    if (held_frame_ || !view) {
      return held_frame_.value_or(gfx::Size());
    }
    gfx::Size window = static_cast<RenderWidgetHostViewBase*>(view)
                           ->GetBoundsInScreen()
                           .size();
    const gfx::Insets bar = PageInsetsOf(web_contents());
    window.Enlarge(-bar.width(), -bar.height());
    return gfx::Size(std::max(0, window.width() - real.width()),
                     std::max(0, window.height() - real.height()));
  }

  // The largest scale at which the whole `view_size` fits the real view.
  float FitScale(const gfx::Size& view_size) {
    const gfx::Size real = RealViewSize();
    if (real.IsEmpty() || view_size.IsEmpty()) {
      return 1;
    }
    const float scale =
        std::min(static_cast<float>(real.width()) / view_size.width(),
                 static_cast<float>(real.height()) / view_size.height());
    return std::clamp(scale, 0.1f, 10.0f);
  }

  blink::DeviceEmulationParams MobileParams() {
    blink::DeviceEmulationParams params;
    params.screen_type = blink::mojom::EmulatedScreenType::kMobile;
    params.screen_size = mobile_->screen_size;
    params.view_size = mobile_->viewport_size;
    params.device_scale_factor = mobile_->device_scale_factor;
    params.scale = FitScale(mobile_->viewport_size);
    params.screen_orientation_type = mobile_->orientation_type;
    params.screen_orientation_angle = mobile_->orientation_angle;
    // DevTools sets these three for a mobile device too. Without the
    // viewport meta a width=device-width page lays out at 980 px.
    params.force_android_overlay_scrollbar = true;
    params.force_viewport_meta = true;
    params.force_text_size_adjust = true;
    return params;
  }

  // The page area is the real one, capped at the claimed available screen
  // minus the browser frame. Only a capped area draws scaled.
  blink::DeviceEmulationParams DesktopParams() {
    gfx::Size real = RealViewSize();
    const gfx::Size frame = Frame(real);
    const gfx::Size cap(
        std::max(1, desktop_->available_size.width() - frame.width()),
        std::max(1, desktop_->available_size.height() - frame.height()));
    if (real.IsEmpty()) {
      real = cap;
    }
    gfx::Size view_size = held_view_size_.value_or(real);
    view_size.SetToMin(cap);
    last_view_size_ = view_size;
    blink::DeviceEmulationParams params;
    params.screen_type = blink::mojom::EmulatedScreenType::kDesktop;
    params.screen_size = desktop_->screen_size;
    params.view_size = view_size;
    params.device_scale_factor = desktop_->device_scale_factor;
    params.scale = view_size == real ? 1 : FitScale(view_size);
    if (held_view_size_) {
      // The desktop can give the window more room than the page holds. The
      // page then stays as large as the person saw it last.
      params.scale = std::min(params.scale, max_held_scale_);
    }
    last_scale_ = params.scale;
    params.screen_orientation_type = desktop_->orientation_type;
    params.screen_orientation_angle = desktop_->orientation_angle;
    return params;
  }

  void ApplyToWidget(RenderWidgetHostImpl* widget) {
    if (!widget || widget->auto_resize_enabled()) {
      return;
    }
    auto& frame_widget = widget->GetAssociatedFrameWidget();
    if (!frame_widget) {
      return;
    }
    frame_widget->EnableDeviceEmulation(
        mobile_ ? MobileParams() : DesktopParams(),
        blink::mojom::DeviceEmulationCacheBehavior::kClearCache);
  }

  // Exactly one of the two is set. Both point at process-lifetime statics.
  const raw_ptr<const MobileProfile> mobile_;
  const raw_ptr<const DesktopProfile> desktop_;

  // The page area and the scale of the last desktop emulation, and the ones
  // that a move holds.
  gfx::Size last_view_size_;
  float last_scale_ = 1;
  std::optional<gfx::Size> held_view_size_;
  std::optional<gfx::Size> held_frame_;
  float max_held_scale_ = 1;
  // The real page area at the move or at the end of the placement. Another
  // size after that is a resize by the person.
  gfx::Size placed_size_;
  base::TimeTicks placement_end_;
  base::CallbackListSubscription presence_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(MobileEmulationController);

}  // namespace

const MobileProfile* GetMobileProfile() {
  static const std::optional<MobileProfile> profile = ParseMobileProfile();
  return profile.has_value() ? &profile.value() : nullptr;
}

const DesktopProfile* GetDesktopProfile() {
  static const std::optional<DesktopProfile> profile = ParseDesktopProfile();
  return profile.has_value() ? &profile.value() : nullptr;
}

std::optional<int> GetDesktopMaxTouchPoints() {
  const base::DictValue* config = ConfigDict();
  if (!config || IsMobileConfig(*config)) {
    return std::nullopt;
  }
  std::optional<int> max_touch_points =
      config->FindIntByDottedPath("navigator.maxTouchPoints");
  if (!max_touch_points || *max_touch_points < 0) {
    return std::nullopt;
  }
  return max_touch_points;
}

std::optional<double> GetConfigDevicePixelRatio() {
  const base::DictValue* config = ConfigDict();
  std::optional<double> dpr =
      config ? config->FindDoubleByDottedPath("screen.devicePixelRatio")
             : std::nullopt;
  if (dpr && *dpr > 0) {
    return dpr;
  }
  return std::nullopt;
}

std::optional<bool> GetConfigPrefersReducedMotion() {
  const base::DictValue* config = ConfigDict();
  if (!config) {
    return std::nullopt;
  }
  return config->FindBoolByDottedPath("media.prefersReducedMotion")
      .value_or(false);
}

gfx::Rect PageWindowRect(RenderWidgetHostImpl* widget, const gfx::Rect& window) {
  WebContents* tab = WebContentsImpl::FromRenderWidgetHostImpl(widget);
  gfx::Rect rect = window;
  rect.Inset(PageInsetsOf(tab));
  MobileEmulationController* controller =
      tab ? MobileEmulationController::FromWebContents(tab) : nullptr;
  return controller ? controller->WindowRect(rect) : rect;
}

float DesktopPageScale(WebContents* web_contents) {
  MobileEmulationController* controller =
      web_contents ? MobileEmulationController::FromWebContents(web_contents)
                   : nullptr;
  return controller ? controller->desktop_scale() : 1;
}

}  // namespace antidetect

void SetAntidetectPageWindowInsets(WebContents* web_contents,
                                   const gfx::Insets& insets) {
  antidetect::PageWindowInsets::CreateForWebContents(web_contents);
  antidetect::PageWindowInsets* data =
      antidetect::PageWindowInsets::FromWebContents(web_contents);
  if (data->insets() == insets) {
    return;
  }
  data->set_insets(insets);
  static_cast<RenderFrameHostImpl*>(web_contents->GetPrimaryMainFrame())
      ->GetRenderWidgetHost()
      ->SendScreenRects();
}

void AttachAntidetectMobileEmulation(WebContents* web_contents) {
  const antidetect::MobileProfile* mobile = antidetect::GetMobileProfile();
  const antidetect::DesktopProfile* desktop = antidetect::GetDesktopProfile();
  if ((!mobile && !desktop) ||
      antidetect::MobileEmulationController::FromWebContents(web_contents)) {
    return;
  }
  antidetect::MobileEmulationController::CreateForWebContents(web_contents,
                                                              mobile, desktop);
  antidetect::MobileEmulationController::FromWebContents(web_contents)
      ->ApplyToPrimaryPage();
}

}  // namespace content
