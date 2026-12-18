#include <string>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "build/build_config.h"
#include "components/input/render_widget_host_input_event_router.h"
#include "content/browser/antidetect/mobile_emulation.h"
#include "content/browser/renderer_host/render_widget_host_delegate.h"
#include "content/browser/renderer_host/render_widget_host_impl.h"
#include "content/browser/web_contents/web_contents_impl.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/render_widget_host_view.h"
#include "ui/display/screen.h"
#include "ui/events/event.h"

#if defined(USE_AURA)
#include "content/browser/antidetect/automation_page_drag.h"
#include "content/browser/renderer_host/render_widget_host_view_aura.h"
#include "content/browser/web_contents/web_contents_view_aura.h"
#include "ui/aura/client/focus_client.h"
#include "ui/aura/client/screen_position_client.h"
#include "ui/aura/window.h"
#include "ui/base/ime/text_input_type.h"
#include "ui/wm/public/activation_client.h"
#endif

#if BUILDFLAG(IS_MAC)
#include "content/browser/antidetect/automation_input_mac.h"
#endif

namespace content {

namespace {

// The tabs that a page focus hold keeps, one per driven tab (spec D17).
std::vector<base::WeakPtr<WebContents>>& HeldTabs() {
  static base::NoDestructor<std::vector<base::WeakPtr<WebContents>>> held;
  std::erase_if(*held, [](const base::WeakPtr<WebContents>& tab) {
    return !tab;
  });
  return *held;
}

bool IsHeld(const WebContents* web_contents) {
  for (const base::WeakPtr<WebContents>& tab : HeldTabs()) {
    if (tab.get() == web_contents) {
      return true;
    }
  }
  return false;
}

// The mark of one tab's replayed file drag. It lives while the replay plays
// or its drop is pending, whichever ends last. Each tab has its own, so drops
// in two windows run at the same time (spec 2.13).
struct AutomationDrag {
  base::WeakPtr<WebContents> tab;
  bool replaying = false;
  bool drop_pending = false;
};

std::vector<AutomationDrag>& DragStates() {
  static base::NoDestructor<std::vector<AutomationDrag>> drags;
  std::erase_if(*drags, [](const AutomationDrag& drag) {
    return !drag.tab || (!drag.replaying && !drag.drop_pending);
  });
  return *drags;
}

// The drag mark of `web_contents`, or null.
AutomationDrag* DragOf(const WebContents* web_contents) {
  for (AutomationDrag& drag : DragStates()) {
    if (drag.tab.get() == web_contents) {
      return &drag;
    }
  }
  return nullptr;
}

RenderWidgetHostImpl* MainWidget(WebContents* web_contents) {
  return static_cast<RenderWidgetHostImpl*>(
      web_contents->GetPrimaryMainFrame()->GetRenderWidgetHost());
}

// The same path as RenderWidgetHostViewBase::UpdateActiveState.
void SendActiveState(RenderWidgetHostImpl* widget, bool active) {
  if (widget->delegate()) {
    widget->delegate()->SendActiveState(active);
  } else {
    widget->SetActive(active);
  }
}

#if defined(USE_AURA)
RenderWidgetHostViewAura* ViewOf(WebContents* web_contents) {
  RenderWidgetHostView* view = web_contents->GetRenderWidgetHostView();
  return view ? static_cast<RenderWidgetHostViewAura*>(view) : nullptr;
}

// The window event processing gives the handler an event whose target is
// the view's window. The target turns the location into screen coordinates.
void Target(RenderWidgetHostViewAura* view, ui::Event& event) {
  aura::Window* window = view->GetNativeView();
  if (event.IsLocatedEvent() && window->GetRootWindow()) {
    gfx::PointF root = event.AsLocatedEvent()->location_f();
    aura::Window::ConvertPointToTarget(window, window->GetRootWindow(), &root);
    event.AsLocatedEvent()->set_root_location_f(root);
  }
  ui::Event::DispatcherApi dispatcher(&event);
  dispatcher.set_target(window);
  dispatcher.set_phase(ui::EP_TARGET);
}

// True when the toplevel window of `window` has OS focus. The desktop widget
// deactivates its aura window when the OS window loses focus.
bool HasOsFocus(aura::Window* window) {
  aura::Window* root = window->GetRootWindow();
  wm::ActivationClient* activation =
      root ? wm::GetActivationClient(root) : nullptr;
  aura::Window* active = activation ? activation->GetActiveWindow() : nullptr;
  return active && active->Contains(window);
}

// The step of wm::FocusController::OnMouseEvent for a press, which runs before
// the view's handler. In a window with no OS focus that step activates the OS
// window, so the replay skips it there and the page focus hold keeps the page
// focused (spec D7).
void FocusForPress(RenderWidgetHostViewAura* view) {
  aura::Window* window = view->GetNativeView();
  if (!HasOsFocus(window)) {
    return;
  }
  if (aura::client::FocusClient* focus = aura::client::GetFocusClient(window)) {
    focus->FocusWindow(window);
  }
}
#endif  // defined(USE_AURA)

bool WindowHasOsFocus(WebContents* web_contents) {
#if defined(USE_AURA)
  RenderWidgetHostView* view = web_contents->GetRenderWidgetHostView();
  return view && HasOsFocus(view->GetNativeView());
#elif BUILDFLAG(IS_MAC)
  return AntidetectMacWindowIsKey(web_contents);
#else
  return false;
#endif
}

// True when the page's view holds the focus of a window with OS focus. On
// macOS the view stays first responder of a window that lost key status.
bool ViewHasOsFocus(WebContents* web_contents, RenderWidgetHostView* view) {
#if BUILDFLAG(IS_MAC)
  return view->HasFocus() && WindowHasOsFocus(web_contents);
#else
  return view->HasFocus();
#endif
}

// Applies a change of the hold to the visibility of a covered tab.
void UpdateHeldVisibility(WebContents* web_contents) {
#if defined(USE_AURA)
  if (WebContentsView* view =
          static_cast<WebContentsImpl*>(web_contents)->GetView()) {
    static_cast<WebContentsViewAura*>(view)->AntidetectUpdateVisibility();
  }
#elif BUILDFLAG(IS_MAC)
  AntidetectMacUpdateHeldVisibility(web_contents);
#endif
}

}  // namespace

bool AntidetectIsMobileProfile() {
  return antidetect::GetMobileProfile() != nullptr;
}

bool AntidetectPointerEventsPending(WebContents* web_contents) {
  input::RenderWidgetHostInputEventRouter* router =
      static_cast<WebContentsImpl*>(web_contents)->GetInputEventRouter();
  return router && router->HasEventsPendingDispatch();
}

#if defined(USE_AURA)

bool AntidetectDispatchViewEvent(WebContents* web_contents, ui::Event& event) {
  RenderWidgetHostViewAura* view = ViewOf(web_contents);
  if (!view) {
    return false;
  }
  if (event.IsMouseEvent() &&
      AntidetectPageDragTakes(web_contents, *event.AsMouseEvent())) {
    return true;
  }
  if (event.type() == ui::EventType::kMousePressed) {
    FocusForPress(view);
  }
  Target(view, event);
  static_cast<ui::EventHandler*>(view)->OnEvent(&event);
  return true;
}

bool AntidetectDispatchKey(WebContents* web_contents, ui::KeyEvent& event) {
  RenderWidgetHostViewAura* view = ViewOf(web_contents);
  if (!view) {
    return false;
  }
  Target(view, event);
  static_cast<ui::EventHandler*>(view)->OnEvent(&event);
  // The character step of ui::InputMethodMinimal::DispatchKeyEvent.
  if (!event.stopped_propagation() &&
      event.type() == ui::EventType::kKeyPressed && event.GetCharacter()) {
    static_cast<ui::TextInputClient*>(view)->InsertChar(event);
  }
  return true;
}

bool AntidetectTextInputReady(WebContents* web_contents) {
  RenderWidgetHostViewAura* view = ViewOf(web_contents);
  return view && static_cast<ui::TextInputClient*>(view)->GetTextInputType() !=
                     ui::TEXT_INPUT_TYPE_NONE;
}

bool AntidetectInsertText(WebContents* web_contents,
                          const std::u16string& text) {
  // InsertText requires an editable element with focus.
  if (!AntidetectTextInputReady(web_contents)) {
    return false;
  }
  ui::TextInputClient* client = ViewOf(web_contents);
  client->InsertText(
      text, ui::TextInputClient::InsertTextCursorBehavior::kMoveCursorAfterText);
  return true;
}

bool AntidetectPageHandlesDrag(WebContents* web_contents) {
  WebContentsView* view = static_cast<WebContentsImpl*>(web_contents)->GetView();
  return view &&
         static_cast<WebContentsViewAura*>(view)->AntidetectPageHandlesDrag();
}

gfx::PointF AntidetectDragScreenPoint(WebContents* web_contents,
                                      const gfx::PointF& root_location) {
  aura::Window* root = web_contents->GetNativeView()->GetRootWindow();
  if (!DragOf(web_contents) || !root) {
    return gfx::PointF(display::Screen::Get()->GetCursorScreenPoint());
  }
  // The conversion of WebContentsViewAura::DragUpdatedCallback.
  gfx::PointF screen = root_location;
  if (aura::client::ScreenPositionClient* client =
          aura::client::GetScreenPositionClient(root)) {
    client->ConvertPointToScreen(root, &screen);
  }
  return screen;
}

#elif BUILDFLAG(IS_MAC)  // defined(USE_AURA)

// automation_input_mac.mm holds the macOS replay. WebContentsViewMac reads
// the screen point of a drag from its drag info, so no macOS code asks here.
gfx::PointF AntidetectDragScreenPoint(WebContents*, const gfx::PointF&) {
  return gfx::PointF(display::Screen::Get()->GetCursorScreenPoint());
}

#else  // defined(USE_AURA)

// The other platforms have no input replay.
bool AntidetectDispatchViewEvent(WebContents*, ui::Event&) {
  return false;
}

bool AntidetectDispatchKey(WebContents*, ui::KeyEvent&) {
  return false;
}

bool AntidetectTextInputReady(WebContents*) {
  return false;
}

bool AntidetectInsertText(WebContents*, const std::u16string&) {
  return false;
}

bool AntidetectPageHandlesDrag(WebContents*) {
  return false;
}

gfx::PointF AntidetectDragScreenPoint(WebContents*, const gfx::PointF&) {
  return gfx::PointF(display::Screen::Get()->GetCursorScreenPoint());
}

#endif  // defined(USE_AURA)

void AntidetectSetAutomationDrag(WebContents* web_contents, bool active) {
  AutomationDrag* drag = DragOf(web_contents);
  if (active) {
    if (!drag) {
      drag = &DragStates().emplace_back();
      drag->tab = web_contents->GetWeakPtr();
    }
    drag->replaying = true;
    drag->drop_pending = false;
  } else if (drag) {
    drag->replaying = false;
  }
}

void AntidetectSetAutomationDropPending(WebContents* web_contents,
                                        bool pending) {
  if (AutomationDrag* drag = DragOf(web_contents)) {
    drag->drop_pending = pending;
  }
}

void AntidetectHoldPageFocus(WebContents* web_contents, bool hold) {
  RenderWidgetHostImpl* widget = MainWidget(web_contents);
  if (hold) {
    if (!IsHeld(web_contents)) {
      HeldTabs().push_back(web_contents->GetWeakPtr());
    }
    UpdateHeldVisibility(web_contents);
    // In a window with OS focus the page focus follows the views focus, and a
    // replayed press moves it to the page (FocusForPress).
    if (widget && !widget->is_focused() && !WindowHasOsFocus(web_contents)) {
      SendActiveState(widget, true);
      widget->Focus();
    }
    return;
  }
  std::erase_if(HeldTabs(),
                [web_contents](const base::WeakPtr<WebContents>& tab) {
                  return tab.get() == web_contents;
                });
  // The page takes the visibility of its window before its focus state.
  UpdateHeldVisibility(web_contents);
  RenderWidgetHostView* view = web_contents->GetRenderWidgetHostView();
  if (widget && view && !ViewHasOsFocus(web_contents, view) &&
      widget->is_focused()) {
    SendActiveState(widget, false);
    widget->LostFocus();
  }
}

bool AntidetectPageVisibilityHeld(WebContents* web_contents) {
  return web_contents && IsHeld(web_contents);
}

bool AntidetectPageFocusHeld(RenderWidgetHost* widget) {
  return widget && IsHeld(WebContentsImpl::FromRenderWidgetHostImpl(
                       static_cast<RenderWidgetHostImpl*>(widget)));
}

}  // namespace content
