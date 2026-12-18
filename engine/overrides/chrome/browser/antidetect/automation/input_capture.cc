#include "chrome/browser/antidetect/automation/input_capture.h"

#include <algorithm>
#include <optional>
#include <string_view>
#include <utility>
#include <vector>

#include "base/check_op.h"
#include "base/containers/circular_deque.h"
#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/antidetect/automation/target_probe.h"
#include "chrome/browser/tab_list/tab_removed_reason.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/antidetect_input_capture.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_observer.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "third_party/blink/public/common/input/web_keyboard_event.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "third_party/blink/public/common/input/web_touch_event.h"
#include "ui/base/page_transition_types.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/dom/keycode_converter.h"
#include "ui/gfx/geometry/point_f.h"

namespace antidetect {

namespace {

using blink::WebInputEvent;

InputCapture* g_capture = nullptr;

// Spec 2.3: a move at most once per 50 ms, wheel deltas summed per 50 ms, a
// rest after 100 ms with no move.
constexpr base::TimeDelta kMoveEvery = base::Milliseconds(50);
constexpr base::TimeDelta kWheelWindow = base::Milliseconds(50);
constexpr base::TimeDelta kRestAfter = base::Milliseconds(100);
// The Char event of a key follows its RawKeyDown in the same task burst.
constexpr base::TimeDelta kCharWait = base::Milliseconds(30);
constexpr base::TimeDelta kHeldLimit = base::Seconds(2);
constexpr base::TimeDelta kOwnerCheck = base::Milliseconds(500);
// A down within this many CSS pixels of the rest point takes its probe.
constexpr float kRestPointSlop = 1.0f;

// True when the focused element of the frame, through open shadow roots, is
// a password input.
constexpr char16_t kPasswordFocusScript[] = uR"JS((() => {
  let element = document.activeElement;
  while (element && element.shadowRoot && element.shadowRoot.activeElement) {
    element = element.shadowRoot.activeElement;
  }
  return !!element && element.localName === "input" &&
      element.type === "password";
})())JS";

double EpochMs(base::TimeTicks stamp) {
  const base::TimeTicks now = base::TimeTicks::Now();
  const base::Time at =
      stamp.is_null() ? base::Time::Now() : base::Time::Now() - (now - stamp);
  return at.InMillisecondsFSinceUnixEpoch();
}

base::ListValue ModifierList(int modifiers) {
  base::ListValue out;
  if (modifiers & WebInputEvent::kControlKey) {
    out.Append("Control");
  }
  if (modifiers & WebInputEvent::kAltKey) {
    out.Append("Alt");
  }
  if (modifiers & WebInputEvent::kMetaKey) {
    out.Append("Meta");
  }
  if (modifiers & WebInputEvent::kShiftKey) {
    out.Append("Shift");
  }
  return out;
}

// The DOM buttons mask of the contract (left 1, right 2, middle 4).
int ButtonsMask(int modifiers) {
  return ((modifiers & WebInputEvent::kLeftButtonDown) ? 1 : 0) |
         ((modifiers & WebInputEvent::kRightButtonDown) ? 2 : 0) |
         ((modifiers & WebInputEvent::kMiddleButtonDown) ? 4 : 0);
}

// PointerButton of the contract, or null for a back or forward button, which
// the capture does not report.
const char* ButtonName(blink::WebPointerProperties::Button button,
                       int buttons) {
  using Button = blink::WebPointerProperties::Button;
  switch (button) {
    case Button::kLeft:
      return "left";
    case Button::kRight:
      return "right";
    case Button::kMiddle:
      return "middle";
    case Button::kNoButton:
      return (buttons & 2) ? "right" : (buttons & 4) ? "middle" : "left";
    default:
      return nullptr;
  }
}

std::string PrintableText(const blink::WebKeyboardEvent& key) {
  std::u16string text;
  for (char16_t c : key.text) {
    if (c == 0) {
      break;
    }
    if (c < 0x20 || c == 0x7f) {
      return std::string();
    }
    text.push_back(c);
  }
  return base::UTF16ToUTF8(text);
}

float CssPerDip(content::WebContents* tab) {
  const float scale = content::AntidetectViewportScales(tab).dip_per_css;
  return scale > 0 ? 1 / scale : 1;
}

// True when the replay of `tab` sent the event (tab_driver.h ReplayMark).
bool ReplaySent(content::WebContents* tab, base::TimeTicks stamp) {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  AutomationSession* session = endpoint ? endpoint->session() : nullptr;
  TabDriver* driver = session ? session->FindDriver(tab) : nullptr;
  return driver && driver->replay_mark.Covers(stamp);
}

bool OwnerAttached(uint64_t owner) {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  AutomationSession* session = endpoint ? endpoint->session() : nullptr;
  return session && session->client_id == owner;
}

bool ReplayRecent(content::WebContents* tab) {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  AutomationSession* session = endpoint ? endpoint->session() : nullptr;
  TabDriver* driver = session ? session->FindDriver(tab) : nullptr;
  return driver && (driver->replay || driver->replay_mark.Recent());
}

BrowserWindowInterface* BrowserOf(TabStripModel* model) {
  BrowserWindowInterface* found = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (browser->GetTabStripModel() == model) {
          found = browser;
        }
        return !found;
      });
  return found;
}

const char* TransitionName(content::NavigationHandle* handle) {
  const ui::PageTransition transition = handle->GetPageTransition();
  if (transition & ui::PAGE_TRANSITION_FORWARD_BACK) {
    return handle->GetNavigationEntryOffset() < 0 ? "back" : "forward";
  }
  if (ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_RELOAD)) {
    return "reload";
  }
  // A typed address or an omnibox search; a bookmark stays "other" (spec 1.5).
  if (ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_TYPED) ||
      ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_GENERATED) ||
      ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_KEYWORD)) {
    return "typed";
  }
  if (ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_LINK)) {
    return "link";
  }
  if (ui::PageTransitionCoreTypeIs(transition,
                                   ui::PAGE_TRANSITION_FORM_SUBMIT)) {
    return "form";
  }
  return "other";
}

// A tab that a page opened: it has an opener, or its first entry is a link
// or a form, as for target=_blank, window.open or a middle click.
bool PageOpened(content::WebContents* tab) {
  if (tab->HasOpener()) {
    return true;
  }
  content::NavigationController& controller = tab->GetController();
  content::NavigationEntry* entry = controller.GetPendingEntry();
  if (!entry) {
    entry = controller.GetLastCommittedEntry();
  }
  if (!entry) {
    return false;
  }
  const ui::PageTransition transition = entry->GetTransitionType();
  return ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_LINK) ||
         ui::PageTransitionCoreTypeIs(transition,
                                      ui::PAGE_TRANSITION_FORM_SUBMIT);
}

base::Value OpenerTab(TabStripModel* model,
                      content::WebContents* tab,
                      int index) {
  content::RenderFrameHost* opener = tab->GetOpener();
  if (content::WebContents* contents =
          opener ? content::WebContents::FromRenderFrameHost(opener)
                 : nullptr) {
    return base::Value(TabIdOf(contents));
  }
  tabs::TabInterface* opener_tab =
      index >= 0 ? model->GetOpenerOfTabAt(index) : nullptr;
  return opener_tab ? base::Value(TabIdOf(opener_tab->GetContents()))
                    : base::Value();
}

bool IsLocalRoot(content::RenderFrameHost* frame) {
  content::RenderFrameHost* parent = frame->GetParent();
  return !parent ||
         parent->GetRenderWidgetHost() != frame->GetRenderWidgetHost();
}

}  // namespace

// Observes one local root widget for its tab, read only.
class WidgetTap : public content::RenderWidgetHost::InputEventObserver,
                  public content::RenderWidgetHostObserver {
 public:
  WidgetTap(CaptureTab* tab,
            content::RenderWidgetHost* widget,
            content::FrameTreeNodeId frame)
      : tab_(tab), widget_(widget), frame_(frame) {
    widget_->AddInputEventObserver(this);
    observation_.Observe(widget_);
  }
  WidgetTap(const WidgetTap&) = delete;
  WidgetTap& operator=(const WidgetTap&) = delete;
  ~WidgetTap() override { widget_->RemoveInputEventObserver(this); }

  // content::RenderWidgetHost::InputEventObserver:
  void OnInputEvent(const content::RenderWidgetHost& widget,
                    const WebInputEvent& event,
                    InputEventSource source) override;
  void OnInputEventAck(const content::RenderWidgetHost& widget,
                       blink::mojom::InputEventResultSource source,
                       blink::mojom::InputEventResultState state,
                       const WebInputEvent& event) override;
  // content::RenderWidgetHostObserver:
  void RenderWidgetHostDestroyed(content::RenderWidgetHost* widget) override;

 private:
  raw_ptr<CaptureTab> tab_;
  raw_ptr<content::RenderWidgetHost> widget_;
  const content::FrameTreeNodeId frame_;
  base::ScopedObservation<content::RenderWidgetHost,
                          content::RenderWidgetHostObserver>
      observation_{this};
};

// The capture of one tab: its widget taps, its pointer, wheel and key state,
// and its navigations.
class CaptureTab : public content::WebContentsObserver {
 public:
  CaptureTab(InputCapture* capture, content::WebContents* tab)
      : content::WebContentsObserver(tab),
        capture_(capture),
        key_(TabKeyOf(tab)) {
    tab->ForEachRenderFrameHost(
        [this](content::RenderFrameHost* frame) { AddTap(frame); });
  }
  CaptureTab(const CaptureTab&) = delete;
  CaptureTab& operator=(const CaptureTab&) = delete;
  ~CaptureTab() override = default;

  bool Owns(content::RenderWidgetHost* widget) const {
    return taps_.contains(widget);
  }
  // The undecided keys of the widget stay redacted (InputCapture::Flush).
  void ForgetWidget(content::RenderWidgetHost* widget) {
    base::EraseIf(key_acks_, [widget](const KeyAck& entry) {
      return entry.widget == widget;
    });
    taps_.erase(widget);
  }

  void OnInput(content::RenderWidgetHost& widget,
               content::FrameTreeNodeId frame,
               const WebInputEvent& event);
  void OnKeyAck(content::RenderWidgetHost& widget, const WebInputEvent& event);
  void OnImeCommit(const std::u16string& text);

  base::DictValue NewEvent(const char* kind, base::TimeTicks stamp) const {
    return base::DictValue()
        .Set("kind", kind)
        .Set("at", EpochMs(stamp))
        .Set("tab", TabIdOf(web_contents()));
  }

  // content::WebContentsObserver:
  void RenderFrameCreated(content::RenderFrameHost* frame) override {
    AddTap(frame);
  }
  void DidFinishNavigation(content::NavigationHandle* handle) override;
  void WebContentsDestroyed() override;

 private:
  struct Sample {
    const char* type;
    gfx::PointF widget_point;
    gfx::PointF css;
    const char* button;
    int buttons;
    int click_count;
    int modifiers;
    const char* pointer_type;
    content::FrameTreeNodeId frame;
    base::TimeTicks stamp;
  };
  // A key event sent to a widget, waiting for the renderer's ack. ticket is
  // its held slot, 0 for a Char, which has none.
  struct KeyAck {
    raw_ptr<content::RenderWidgetHost> widget;
    base::TimeTicks stamp;
    WebInputEvent::Type type;
    uint64_t ticket;
  };
  // The probe of the last rest point. A down there takes its target.
  struct Kept {
    gfx::PointF css;
    uint64_t generation = 0;
    bool done = false;
    std::optional<base::DictValue> target;
  };

  void AddTap(content::RenderFrameHost* frame) {
    if (!frame->IsRenderFrameLive() || !IsLocalRoot(frame)) {
      return;
    }
    content::RenderWidgetHost* widget = frame->GetRenderWidgetHost();
    if (widget && !taps_.contains(widget)) {
      taps_[widget] = std::make_unique<WidgetTap>(
          this, widget, frame->GetFrameTreeNodeId());
    }
  }

  void OnPointer(const Sample& sample);
  void OnWheel(content::RenderWidgetHost& widget,
               content::FrameTreeNodeId frame,
               const blink::WebMouseWheelEvent& wheel);
  void OnKey(content::RenderWidgetHost& widget,
             const blink::WebKeyboardEvent& key);
  void DecideKeys(const std::vector<uint64_t>& tickets, bool password);
  void OnRest();
  void CloseWheel();
  void FlushKey();
  base::DictValue PointerEvent(const Sample& sample) const;
  gfx::PointF RootCss(content::RenderWidgetHost& widget,
                      gfx::PointF point) const;
  void Probe(content::FrameTreeNodeId frame,
             gfx::PointF widget_point,
             base::OnceCallback<void(std::optional<base::DictValue>)> done);
  void FillTarget(uint64_t ticket,
                  const std::optional<base::DictValue>& target);
  void OnRestProbed(uint64_t generation,
                    uint64_t ticket,
                    std::optional<base::DictValue> target);

  raw_ptr<InputCapture> capture_;
  // The tab key of tab_target.h, read while the session tab helper lives.
  const int32_t key_;
  std::map<content::RenderWidgetHost*, std::unique_ptr<WidgetTap>> taps_;

  gfx::PointF last_css_;
  gfx::PointF last_widget_point_;
  content::FrameTreeNodeId last_frame_;
  base::TimeTicks last_move_report_;
  std::unique_ptr<Kept> kept_;
  uint64_t generation_ = 0;
  // The downs that wait for the rest probe of a generation. They outlive a
  // move that drops kept_.
  std::map<uint64_t, std::vector<uint64_t>> waiting_;
  base::OneShotTimer rest_timer_;
  bool wheel_needs_target_ = true;
  uint64_t wheel_ticket_ = 0;
  base::OneShotTimer wheel_timer_;
  uint64_t pending_key_ = 0;
  base::OneShotTimer key_timer_;
  base::circular_deque<KeyAck> key_acks_;
  base::WeakPtrFactory<CaptureTab> weak_factory_{this};
};

void WidgetTap::OnInputEvent(const content::RenderWidgetHost& widget,
                             const WebInputEvent& event,
                             InputEventSource source) {
  tab_->OnInput(*widget_, frame_, event);
}

void WidgetTap::OnInputEventAck(const content::RenderWidgetHost& widget,
                                blink::mojom::InputEventResultSource source,
                                blink::mojom::InputEventResultState state,
                                const WebInputEvent& event) {
  if (WebInputEvent::IsKeyboardEventType(event.GetType())) {
    tab_->OnKeyAck(*widget_, event);
  }
}

void WidgetTap::RenderWidgetHostDestroyed(content::RenderWidgetHost* widget) {
  // Deletes this object.
  tab_->ForgetWidget(widget);
}

void CaptureTab::OnInput(content::RenderWidgetHost& widget,
                         content::FrameTreeNodeId frame,
                         const WebInputEvent& event) {
  if (!capture_->Active() || ReplaySent(web_contents(), event.TimeStamp())) {
    return;
  }
  const WebInputEvent::Type type = event.GetType();
  if (WebInputEvent::IsKeyboardEventType(type)) {
    OnKey(widget, static_cast<const blink::WebKeyboardEvent&>(event));
    return;
  }
  if (type == WebInputEvent::Type::kMouseWheel) {
    OnWheel(widget, frame,
            static_cast<const blink::WebMouseWheelEvent&>(event));
    return;
  }
  if (type == WebInputEvent::Type::kMouseDown ||
      type == WebInputEvent::Type::kMouseUp ||
      type == WebInputEvent::Type::kMouseMove) {
    const auto& mouse = static_cast<const blink::WebMouseEvent&>(event);
    const int buttons = ButtonsMask(mouse.GetModifiers());
    const char* button = ButtonName(mouse.button, buttons);
    if (!button) {
      return;
    }
    const char* kind = type == WebInputEvent::Type::kMouseDown ? "down"
                       : type == WebInputEvent::Type::kMouseUp ? "up"
                                                                : "move";
    OnPointer({kind, mouse.PositionInWidget(),
               RootCss(widget, mouse.PositionInWidget()), button, buttons,
               mouse.click_count, mouse.GetModifiers(), "mouse", frame,
               event.TimeStamp()});
    return;
  }
  if (WebInputEvent::IsTouchEventType(type)) {
    const auto& touch = static_cast<const blink::WebTouchEvent&>(event);
    if (touch.touches_length != 1) {
      return;
    }
    const bool start = type == WebInputEvent::Type::kTouchStart;
    const bool end = type == WebInputEvent::Type::kTouchEnd ||
                     type == WebInputEvent::Type::kTouchCancel;
    if (!start && !end && type != WebInputEvent::Type::kTouchMove) {
      return;
    }
    const gfx::PointF point = touch.touches[0].PositionInWidget();
    OnPointer({start ? "down" : end ? "up" : "move", point,
               RootCss(widget, point), "left", end ? 0 : 1, 1,
               touch.GetModifiers(), "touch", frame, event.TimeStamp()});
  }
}

gfx::PointF CaptureTab::RootCss(content::RenderWidgetHost& widget,
                                gfx::PointF point) const {
  content::RenderWidgetHostView* view = widget.GetView();
  const gfx::PointF root =
      view ? view->TransformPointToRootCoordSpaceF(point) : point;
  const float css_per_dip = CssPerDip(web_contents());
  return gfx::PointF(root.x() * css_per_dip, root.y() * css_per_dip);
}

base::DictValue CaptureTab::PointerEvent(const Sample& sample) const {
  return NewEvent("pointer", sample.stamp)
      .Set("type", sample.type)
      .Set("x", sample.css.x())
      .Set("y", sample.css.y())
      .Set("button", sample.button)
      .Set("buttons", sample.buttons)
      .Set("clickCount", sample.click_count)
      .Set("modifiers", ModifierList(sample.modifiers))
      .Set("pointerType", sample.pointer_type)
      .Set("frameId", FrameIdOf(sample.frame));
}

void CaptureTab::OnPointer(const Sample& sample) {
  const bool moved = (sample.css - last_css_).Length() > 0.01f;
  last_css_ = sample.css;
  last_widget_point_ = sample.widget_point;
  last_frame_ = sample.frame;
  const std::string_view type = sample.type;
  if (type == "move") {
    if (moved) {
      kept_.reset();
      wheel_needs_target_ = true;
    }
    if (sample.buttons == 0) {
      if (moved) {
        rest_timer_.Start(FROM_HERE, kRestAfter,
                          base::BindOnce(&CaptureTab::OnRest,
                                         base::Unretained(this)));
      }
      return;
    }
    rest_timer_.Stop();
    if (last_move_report_.is_null() ||
        sample.stamp - last_move_report_ >= kMoveEvery) {
      last_move_report_ = sample.stamp;
      capture_->Emit(PointerEvent(sample));
    }
    return;
  }
  rest_timer_.Stop();
  if (type == "up") {
    capture_->Emit(PointerEvent(sample));
    return;
  }
  // A down: the probe of the rest point shows the page before the press.
  last_move_report_ = sample.stamp;
  if (kept_ && (kept_->css - sample.css).Length() <= kRestPointSlop) {
    if (kept_->done) {
      base::DictValue event = PointerEvent(sample);
      event.Set("target", kept_->target ? base::Value(kept_->target->Clone())
                                        : base::Value());
      capture_->Emit(std::move(event));
    } else {
      waiting_[kept_->generation].push_back(
          capture_->Hold(PointerEvent(sample), 1, true));
    }
    return;
  }
  const uint64_t ticket = capture_->Hold(PointerEvent(sample), 1, true);
  Probe(sample.frame, sample.widget_point,
        base::BindOnce(
            [](base::WeakPtr<CaptureTab> self, uint64_t ticket,
               std::optional<base::DictValue> target) {
              if (self) {
                self->FillTarget(ticket, target);
              }
            },
            weak_factory_.GetWeakPtr(), ticket));
}

void CaptureTab::OnRest() {
  if (!capture_->Active()) {
    return;
  }
  const uint64_t ticket = capture_->Hold(
      NewEvent("rest", base::TimeTicks::Now())
          .Set("x", last_css_.x())
          .Set("y", last_css_.y())
          .Set("frameId", FrameIdOf(last_frame_)),
      1, true);
  kept_ = std::make_unique<Kept>();
  kept_->css = last_css_;
  kept_->generation = ++generation_;
  Probe(last_frame_, last_widget_point_,
        base::BindOnce(&CaptureTab::OnRestProbed, weak_factory_.GetWeakPtr(),
                       kept_->generation, ticket));
}

void CaptureTab::OnRestProbed(uint64_t generation,
                              uint64_t ticket,
                              std::optional<base::DictValue> target) {
  FillTarget(ticket, target);
  auto waiting = waiting_.find(generation);
  if (waiting != waiting_.end()) {
    for (uint64_t down : waiting->second) {
      FillTarget(down, target);
    }
    waiting_.erase(waiting);
  }
  if (kept_ && kept_->generation == generation) {
    kept_->done = true;
    kept_->target = std::move(target);
  }
}

void CaptureTab::Probe(
    content::FrameTreeNodeId frame_id,
    gfx::PointF widget_point,
    base::OnceCallback<void(std::optional<base::DictValue>)> done) {
  content::RenderFrameHost* frame =
      FindFrame(web_contents(), FrameIdOf(frame_id));
  content::RenderWidgetHostView* view =
      frame ? frame->GetRenderWidgetHost()->GetView() : nullptr;
  if (!view) {
    std::move(done).Run(std::nullopt);
    return;
  }
  const float css_per_dip = CssPerDip(web_contents());
  const gfx::PointF origin =
      view->TransformPointToRootCoordSpaceF(gfx::PointF());
  ProbeTarget(frame,
              gfx::PointF(widget_point.x() * css_per_dip,
                          widget_point.y() * css_per_dip),
              gfx::Vector2dF(origin.x() * css_per_dip,
                             origin.y() * css_per_dip),
              std::move(done));
}

void CaptureTab::FillTarget(uint64_t ticket,
                            const std::optional<base::DictValue>& target) {
  if (base::DictValue* event = capture_->Held(ticket)) {
    event->Set("target",
               target ? base::Value(target->Clone()) : base::Value());
  }
  capture_->Release(ticket);
}

void CaptureTab::OnWheel(content::RenderWidgetHost& widget,
                         content::FrameTreeNodeId frame,
                         const blink::WebMouseWheelEvent& wheel) {
  if (wheel.delta_x == 0 && wheel.delta_y == 0) {
    return;
  }
  const float css_per_dip = CssPerDip(web_contents());
  if (!wheel_ticket_) {
    const gfx::PointF css = RootCss(widget, wheel.PositionInWidget());
    const bool needs_target = wheel_needs_target_;
    wheel_needs_target_ = false;
    wheel_ticket_ = capture_->Hold(NewEvent("wheel", wheel.TimeStamp())
                                       .Set("x", css.x())
                                       .Set("y", css.y())
                                       .Set("deltaX", 0.0)
                                       .Set("deltaY", 0.0)
                                       .Set("frameId", FrameIdOf(frame)),
                                   needs_target ? 2 : 1, needs_target);
    if (needs_target) {
      Probe(frame, wheel.PositionInWidget(),
            base::BindOnce(
                [](base::WeakPtr<CaptureTab> self, uint64_t ticket,
                   std::optional<base::DictValue> target) {
                  if (self) {
                    self->FillTarget(ticket, target);
                  }
                },
                weak_factory_.GetWeakPtr(), wheel_ticket_));
    }
    wheel_timer_.Start(
        FROM_HERE, kWheelWindow,
        base::BindOnce(&CaptureTab::CloseWheel, base::Unretained(this)));
  }
  // A positive Blink delta scrolls up; DOM deltaY is positive down.
  if (base::DictValue* event = capture_->Held(wheel_ticket_)) {
    event->Set("deltaX", event->FindDouble("deltaX").value_or(0) -
                             wheel.delta_x * css_per_dip);
    event->Set("deltaY", event->FindDouble("deltaY").value_or(0) -
                             wheel.delta_y * css_per_dip);
  }
}

void CaptureTab::CloseWheel() {
  const uint64_t ticket = std::exchange(wheel_ticket_, 0);
  if (ticket) {
    capture_->Release(ticket);
  }
}

// D11: whether a key went to a password field is known at its ack at the
// earliest. The renderer sends the text input state of a clicked field when
// it handles the mouse up, which can be after the browser sent the next keys.
// So every key waits in its slot for the ack (OnKeyAck).
void CaptureTab::OnKey(content::RenderWidgetHost& widget,
                       const blink::WebKeyboardEvent& key) {
  const WebInputEvent::Type type = key.GetType();
  const bool down = type == WebInputEvent::Type::kRawKeyDown ||
                    type == WebInputEvent::Type::kKeyDown;
  if (type == WebInputEvent::Type::kChar) {
    base::DictValue* event =
        pending_key_ ? capture_->Held(pending_key_) : nullptr;
    const std::string* text = event ? event->FindString("text") : nullptr;
    if (text && text->empty()) {
      event->Set("text", PrintableText(key));
    }
    FlushKey();
    key_acks_.push_back({&widget, key.TimeStamp(), type, 0});
    return;
  }
  FlushKey();
  base::DictValue event =
      NewEvent("key", key.TimeStamp())
          .Set("type", down ? "down" : "up")
          .Set("key", ui::KeycodeConverter::DomKeyToKeyString(
                          ui::DomKey(key.dom_key)))
          .Set("code", ui::KeycodeConverter::DomCodeToCodeString(
                           static_cast<ui::DomCode>(key.dom_code)))
          .Set("modifiers", ModifierList(key.GetModifiers()))
          .Set("text", down ? PrintableText(key) : std::string());
  // One hold for the ack. The character of a RawKeyDown comes in the Char
  // event after it, which takes a second hold.
  const bool raw = type == WebInputEvent::Type::kRawKeyDown;
  const uint64_t ticket =
      capture_->HoldKey(std::move(event), down, raw ? 2 : 1);
  key_acks_.push_back({&widget, key.TimeStamp(), type, ticket});
  if (!raw) {
    return;
  }
  pending_key_ = ticket;
  key_timer_.Start(FROM_HERE, kCharWait,
                   base::BindOnce(&CaptureTab::FlushKey,
                                  base::Unretained(this)));
}

void CaptureTab::OnKeyAck(content::RenderWidgetHost& widget,
                          const WebInputEvent& event) {
  // An ack of a replayed key, or of a key sent before the capture, has no
  // entry. Keys to one widget are acked in send order.
  auto match = std::find_if(
      key_acks_.begin(), key_acks_.end(), [&](const KeyAck& entry) {
        return entry.widget == &widget && entry.stamp == event.TimeStamp() &&
               entry.type == event.GetType();
      });
  if (match == key_acks_.end()) {
    return;
  }
  const size_t end = static_cast<size_t>(match - key_acks_.begin()) + 1;
  std::vector<uint64_t> decided;
  base::circular_deque<KeyAck> kept;
  for (size_t i = 0; i < key_acks_.size(); ++i) {
    if (i < end && key_acks_[i].widget == &widget) {
      if (key_acks_[i].ticket) {
        decided.push_back(key_acks_[i].ticket);
      }
    } else {
      kept.push_back(key_acks_[i]);
    }
  }
  key_acks_ = std::move(kept);
  if (decided.empty()) {
    return;
  }
  // The text input state can still lag the ack, so the renderer, which
  // handled the key, answers too. Either one saying password redacts.
  content::RenderFrameHost* frame = web_contents()->GetFocusedFrame();
  if (content::AntidetectFocusedFieldIsPassword(web_contents()) || !frame ||
      !frame->IsRenderFrameLive()) {
    DecideKeys(decided, true);
    return;
  }
  content::AntidetectRunScript(
      frame, kPasswordFocusScript,
      static_cast<int32_t>(ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION),
      base::BindOnce(
          [](base::WeakPtr<CaptureTab> self, std::vector<uint64_t> tickets,
             content::AntidetectScriptResult result) {
            // Only a clear false lets the keys out as typed.
            if (self) {
              self->DecideKeys(tickets, !(result.ok && result.value.is_bool() &&
                                         !result.value.GetBool()));
            }
          },
          weak_factory_.GetWeakPtr(), std::move(decided)));
}

void CaptureTab::DecideKeys(const std::vector<uint64_t>& tickets,
                            bool password) {
  for (uint64_t ticket : tickets) {
    capture_->DecideKey(ticket, password);
  }
}

void CaptureTab::FlushKey() {
  key_timer_.Stop();
  const uint64_t ticket = std::exchange(pending_key_, 0);
  if (ticket) {
    capture_->Release(ticket);
  }
}

void CaptureTab::OnImeCommit(const std::u16string& text) {
  if (text.empty()) {
    return;
  }
  FlushKey();
  if (content::AntidetectFocusedFieldIsPassword(web_contents())) {
    capture_->Emit(NewEvent("redacted", base::TimeTicks()));
    return;
  }
  capture_->Emit(
      NewEvent("text", base::TimeTicks()).Set("text", base::UTF16ToUTF8(text)));
}

void CaptureTab::DidFinishNavigation(content::NavigationHandle* handle) {
  if (!capture_->Active() || !handle->IsInPrimaryMainFrame() ||
      !handle->HasCommitted()) {
    return;
  }
  capture_->Emit(NewEvent("navigation", base::TimeTicks())
                     .Set("url", handle->GetURL().spec())
                     .Set("transition", TransitionName(handle))
                     .Set("initiator",
                          handle->IsRendererInitiated() ? "page" : "browser"));
}

void CaptureTab::WebContentsDestroyed() {
  // Deletes this object.
  capture_->ForgetTab(key_);
}

struct InputCapture::Slot {
  // A password down keeps only kind, at and tab. A password up is dropped.
  void SettleKey(bool password) {
    undecided_key = false;
    if (!password) {
      return;
    }
    if (!key_down) {
      drop = true;
      return;
    }
    base::DictValue redacted;
    redacted.Set("kind", "redacted");
    for (const char* field : {"at", "tab"}) {
      if (const base::Value* value = event.Find(field)) {
        redacted.Set(field, value->Clone());
      }
    }
    event = std::move(redacted);
  }

  uint64_t ticket = 0;
  base::DictValue event;
  int holds = 0;
  bool wants_target = false;
  base::TimeTicks held_at;
  // A key whose ack has not come (HoldKey), and whether it is a down.
  bool undecided_key = false;
  bool key_down = false;
  // A password key up: it never enters the ring.
  bool drop = false;
};

struct InputCapture::Waiter {
  double since = 0;
  size_t limit = 0;
  std::optional<AutomationResponder> responder;
  base::OneShotTimer deadline;
};

// static
InputCapture* InputCapture::Get() {
  return g_capture;
}

// static
InputCapture& InputCapture::GetOrCreate() {
  if (!g_capture) {
    // Lives for the browser process, as the endpoint does.
    g_capture = new InputCapture();
  }
  return *g_capture;
}

InputCapture::InputCapture() = default;
InputCapture::~InputCapture() = default;

double InputCapture::Start(uint64_t client_id) {
  Stop();
  ring_.Clear();
  capturing_ = true;
  started_ = true;
  owner_ = client_id;
  GlobalBrowserCollection* browsers = GlobalBrowserCollection::GetInstance();
  browsers_.Observe(browsers);
  browsers->ForEach([this](BrowserWindowInterface* browser) {
    browser->GetTabStripModel()->AddObserver(this);
    return true;
  });
  ForEachTab(
      [this](BrowserWindowInterface*, int, content::WebContents* tab) {
        AttachTab(tab);
      });
  // Unretained: the capture lives for the process.
  content::SetAntidetectImeCommitHook(base::BindRepeating(
      &InputCapture::OnImeCommit, base::Unretained(this)));
  content::SetAntidetectDropHook(
      base::BindRepeating(&InputCapture::OnDrop, base::Unretained(this)));
  owner_watch_.Start(FROM_HERE, kOwnerCheck,
                     base::BindRepeating(&InputCapture::CheckOwner,
                                         base::Unretained(this)));
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

void InputCapture::Stop() {
  if (!capturing_) {
    return;
  }
  capturing_ = false;
  content::SetAntidetectImeCommitHook(content::AntidetectImeCommitHook());
  content::SetAntidetectDropHook(content::AntidetectDropHook());
  browsers_.Reset();
  TabStripModelObserver::StopObservingAll(this);
  DetachAll();
  // Every held event enters the ring as it stands.
  for (const std::unique_ptr<Slot>& slot : slots_) {
    slot->holds = 0;
    if (slot->wants_target && !slot->event.Find("target")) {
      slot->event.Set("target", base::Value());
    }
  }
  Flush();
  while (!waiters_.empty()) {
    Answer(waiters_.front().get());
  }
}

bool InputCapture::StartedBy(uint64_t client_id) const {
  return started_ && owner_ == client_id;
}

bool InputCapture::Active() const {
  return capturing_ && OwnerAttached(owner_);
}

void InputCapture::CheckOwner() {
  if (!started_) {
    return;
  }
  if (OwnerAttached(owner_)) {
    // Lets a held event whose probe never answered enter the ring.
    Flush();
    return;
  }
  Stop();
  ring_.Clear();
  slots_.clear();
  started_ = false;
  owner_watch_.Stop();
}

void InputCapture::Read(double since,
                        size_t limit,
                        base::TimeDelta wait,
                        AutomationResponder responder) {
  if (wait.is_zero() || !capturing_ || HasAbove(since)) {
    responder.Reply(base::Value(Result(since, limit)));
    return;
  }
  auto waiter = std::make_unique<Waiter>();
  waiter->since = since;
  waiter->limit = limit;
  waiter->responder.emplace(std::move(responder));
  Waiter* raw = waiter.get();
  waiters_.push_back(std::move(waiter));
  raw->deadline.Start(FROM_HERE, wait,
                      base::BindOnce(&InputCapture::Answer,
                                     base::Unretained(this), raw));
}

void InputCapture::Answer(Waiter* waiter) {
  for (auto it = waiters_.begin(); it != waiters_.end(); ++it) {
    if (it->get() != waiter) {
      continue;
    }
    std::unique_ptr<Waiter> own = std::move(*it);
    waiters_.erase(it);
    own->deadline.Stop();
    own->responder->Reply(base::Value(Result(own->since, own->limit)));
    return;
  }
}

void InputCapture::WakeWaiters() {
  std::vector<Waiter*> ready;
  for (const std::unique_ptr<Waiter>& waiter : waiters_) {
    if (HasAbove(waiter->since)) {
      ready.push_back(waiter.get());
    }
  }
  for (Waiter* waiter : ready) {
    Answer(waiter);
  }
}

base::DictValue InputCapture::Result(double since, size_t limit) const {
  base::DictValue out = ring_.Read("events", since, limit);
  out.Set("capturing", capturing_);
  return out;
}

bool InputCapture::HasAbove(double since) const {
  // `found` owns the list, so it must outlive `events`.
  const base::DictValue found = ring_.Read("events", since, 1);
  const base::ListValue* events = found.FindList("events");
  return events && !events->empty();
}

uint64_t InputCapture::Hold(base::DictValue event,
                            int holds,
                            bool wants_target) {
  auto slot = std::make_unique<Slot>();
  slot->ticket = ++next_ticket_;
  slot->event = std::move(event);
  slot->holds = holds;
  slot->wants_target = wants_target;
  slot->held_at = base::TimeTicks::Now();
  const uint64_t ticket = slot->ticket;
  slots_.push_back(std::move(slot));
  Flush();
  return ticket;
}

uint64_t InputCapture::HoldKey(base::DictValue event, bool down, int holds) {
  CHECK_GT(holds, 0);
  const uint64_t ticket = Hold(std::move(event), holds, false);
  // A held slot stays queued, so the new slot is still the last one.
  Slot& slot = *slots_.back();
  slot.undecided_key = true;
  slot.key_down = down;
  return ticket;
}

void InputCapture::DecideKey(uint64_t ticket, bool password) {
  for (const std::unique_ptr<Slot>& slot : slots_) {
    if (slot->ticket == ticket) {
      slot->SettleKey(password);
      break;
    }
  }
  Release(ticket);
}

base::DictValue* InputCapture::Held(uint64_t ticket) {
  for (const std::unique_ptr<Slot>& slot : slots_) {
    if (slot->ticket == ticket) {
      return &slot->event;
    }
  }
  return nullptr;
}

void InputCapture::Release(uint64_t ticket) {
  for (const std::unique_ptr<Slot>& slot : slots_) {
    if (slot->ticket == ticket && slot->holds > 0) {
      --slot->holds;
      break;
    }
  }
  Flush();
}

void InputCapture::Emit(base::DictValue event) {
  Hold(std::move(event), 0, false);
}

void InputCapture::Flush() {
  bool pushed = false;
  const base::TimeTicks now = base::TimeTicks::Now();
  while (!slots_.empty()) {
    Slot& front = *slots_.front();
    if (front.holds > 0 && now - front.held_at < kHeldLimit) {
      break;
    }
    if (front.wants_target && !front.event.Find("target")) {
      front.event.Set("target", base::Value());
    }
    if (front.undecided_key) {
      // No ack in time: the key may have gone to a password field.
      front.SettleKey(true);
    }
    if (!front.drop) {
      ring_.Push(std::move(front.event));
      pushed = true;
    }
    slots_.pop_front();
  }
  if (pushed) {
    WakeWaiters();
  }
}

void InputCapture::AttachTab(content::WebContents* tab) {
  const int32_t key = TabKeyOf(tab);
  if (key > 0 && !tabs_.contains(key)) {
    tabs_[key] = std::make_unique<CaptureTab>(this, tab);
  }
}

void InputCapture::DetachAll() {
  tabs_.clear();
}

void InputCapture::ForgetTab(int32_t key) {
  tabs_.erase(key);
}

CaptureTab* InputCapture::TabOfWidget(content::RenderWidgetHost* widget) {
  for (auto& [key, tab] : tabs_) {
    if (tab->Owns(widget)) {
      return tab.get();
    }
  }
  return nullptr;
}

void InputCapture::OnImeCommit(content::RenderWidgetHost* widget,
                               const std::u16string& text) {
  CaptureTab* tab = Active() ? TabOfWidget(widget) : nullptr;
  if (tab && !ReplaySent(tab->web_contents(), base::TimeTicks())) {
    tab->OnImeCommit(text);
  }
}

void InputCapture::OnDrop(content::WebContents* tab) {
  // A dropFiles replay ends its drop after its last step (drop_method.cc).
  if (Active() && tabs_.contains(TabKeyOf(tab)) && !ReplayRecent(tab)) {
    Emit(tabs_[TabKeyOf(tab)]->NewEvent("drop", base::TimeTicks()));
  }
}

void InputCapture::OnFileChooser(content::WebContents* tab) {
  if (Active() && tabs_.contains(TabKeyOf(tab))) {
    Emit(tabs_[TabKeyOf(tab)]->NewEvent("fileChooser", base::TimeTicks()));
  }
}

void InputCapture::EmitTab(TabStripModel* model,
                           content::WebContents* tab,
                           const char* type,
                           int index) {
  BrowserWindowInterface* browser = BrowserOf(model);
  base::DictValue event =
      base::DictValue()
          .Set("kind", "tab")
          .Set("at", EpochMs(base::TimeTicks()))
          .Set("tab", TabIdOf(tab))
          .Set("type", type)
          .Set("windowId", browser ? WindowIdOf(browser) : std::string())
          .Set("openerTab", OpenerTab(model, tab, index))
          .Set("cause", std::string_view(type) == "opened" && PageOpened(tab)
                            ? "page"
                            : "user");
  Emit(std::move(event));
}

void InputCapture::OnTabStripModelChanged(
    TabStripModel* model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  if (!Active()) {
    return;
  }
  if (change.type() == TabStripModelChange::kInserted) {
    for (const auto& inserted : change.GetInsert()->contents) {
      content::WebContents* tab = inserted.contents;
      // A tab that moves between windows keeps its capture.
      if (tabs_.contains(TabKeyOf(tab))) {
        continue;
      }
      AttachTab(tab);
      EmitTab(model, tab, "opened", inserted.index);
    }
  }
  if (change.type() == TabStripModelChange::kRemoved) {
    for (const auto& removed : change.GetRemove()->contents) {
      if (TabRemoveReasonUtils::WillDeleteTab(removed.remove_reason)) {
        EmitTab(model, removed.contents, "closed", -1);
      }
    }
  }
  if (selection.active_tab_changed() && selection.new_contents) {
    EmitTab(model, selection.new_contents, "activated",
            model->GetIndexOfWebContents(selection.new_contents));
  }
}

void InputCapture::OnBrowserCreated(BrowserWindowInterface* browser) {
  browser->GetTabStripModel()->AddObserver(this);
}

void NotifyPersonFileChooser(content::WebContents* tab) {
  if (InputCapture* capture = InputCapture::Get(); capture && tab) {
    capture->OnFileChooser(tab);
  }
}

}  // namespace antidetect
