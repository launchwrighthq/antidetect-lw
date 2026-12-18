#include <cmath>
#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "build/build_config.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/antidetect/automation/window_show_memory.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/exclusive_access/exclusive_access_manager.h"
#include "chrome/browser/ui/exclusive_access/fullscreen_controller.h"
#include "ui/base/antidetect/desktop_presence.h"
#include "ui/base/base_window.h"
#include "ui/display/display.h"
#include "ui/display/screen.h"
#include "ui/gfx/geometry/rect.h"

#if BUILDFLAG(IS_OZONE)
#include "ui/ozone/public/ozone_platform.h"
#endif

#if BUILDFLAG(IS_LINUX)
#include "base/nix/xdg_util.h"
#endif

// getWindowBounds and setWindowBounds of window-synchronizer spec 2.6 (D12),
// with the show state of one-window-in-engine spec 2.4 (D3). Bounds are in
// screen DIP, as ui::BaseWindow gives them. activateWindow of one-window spec
// 2.6 (D5).

namespace antidetect {

namespace {

// The time a window has to become active after activateWindow asked for it,
// the time it has to reach the show state of setWindowBounds, and the check
// interval. A window manager changes the state of an X11 window after the
// call.
constexpr base::TimeDelta kActivateWait = base::Milliseconds(500);
constexpr base::TimeDelta kShowStateWait = base::Milliseconds(1000);
constexpr base::TimeDelta kWindowCheck = base::Milliseconds(20);

// The answer of a window wait. It gets the window, or null once it closed.
using WindowAnswer =
    base::OnceCallback<void(ui::BaseWindow*, AutomationResponder)>;

// False when the platform ignores a position that a client asks for, as a
// Wayland compositor does by design.
bool ClientPlacesWindows() {
#if BUILDFLAG(IS_OZONE)
  return ui::OzonePlatform::GetInstance()
      ->GetPlatformProperties()
      .supports_global_screen_coordinates;
#else
  return true;
#endif
}

base::DictValue RectDict(const gfx::Rect& rect) {
  return base::DictValue()
      .Set("x", rect.x())
      .Set("y", rect.y())
      .Set("width", rect.width())
      .Set("height", rect.height());
}

// The window of the default tab, else null after it failed the responder.
BrowserWindowInterface* DrivenWindow(AutomationResponder& responder) {
  content::WebContents* tab = DrivenTab();
  BrowserWindowInterface* browser =
      tab ? GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(tab)
          : nullptr;
  if (!browser) {
    responder.Fail(kNoTab, "no browser window has a tab");
  }
  return browser;
}

// The last active normal window, the window of the profile that a person
// sees (one-window-in-engine spec 2.4). Null after it failed the responder.
BrowserWindowInterface* LastActiveWindow(AutomationResponder& responder) {
  BrowserWindowInterface* browser = LastActiveNormalWindow();
  if (!browser) {
    responder.Fail(kNoTab, "no normal browser window is open");
  }
  return browser;
}

using DefaultWindow = BrowserWindowInterface* (*)(AutomationResponder&);

// The window that the "window" param names (TabInfo.windowId), also the window
// of an extension surface, else the window of `fallback`. Null after it failed
// the responder.
BrowserWindowInterface* ResolveWindow(const base::DictValue& params,
                                      AutomationResponder& responder,
                                      DefaultWindow fallback) {
  const base::Value* id = params.Find("window");
  if (!id) {
    return fallback(responder);
  }
  if (!id->is_string()) {
    responder.Fail(kInvalidParams, "window is a window id string");
    return nullptr;
  }
  BrowserWindowInterface* found = FindWindow(id->GetString());
  if (!found) {
    responder.Fail(kInvalidArgument, "no open window " + id->GetString());
  }
  return found;
}

// The x, y, width and height of a bounds param. Width and height are
// positive; x and y may be negative on a display left of or above the
// primary one.
std::optional<gfx::Rect> ReadBounds(const base::DictValue* bounds) {
  if (!bounds) {
    return std::nullopt;
  }
  std::optional<double> x = bounds->FindDouble("x");
  std::optional<double> y = bounds->FindDouble("y");
  std::optional<double> width = bounds->FindDouble("width");
  std::optional<double> height = bounds->FindDouble("height");
  if (!x || !y || !width || !height || !std::isfinite(*x) ||
      !std::isfinite(*y) || !std::isfinite(*width) || !std::isfinite(*height) ||
      *width < 1 || *height < 1 || std::abs(*x) > 1e6 || std::abs(*y) > 1e6 ||
      *width > 1e6 || *height > 1e6) {
    return std::nullopt;
  }
  return gfx::Rect(static_cast<int>(std::lround(*x)),
                   static_cast<int>(std::lround(*y)),
                   static_cast<int>(std::lround(*width)),
                   static_cast<int>(std::lround(*height)));
}

// The token param of activateWindow, empty when absent. False after it failed
// the responder.
bool ReadToken(const base::DictValue& params,
               std::string* token,
               AutomationResponder& responder) {
  const base::Value* value = params.Find("token");
  if (!value) {
    return true;
  }
  if (!value->is_string()) {
    responder.Fail(kInvalidParams, "token is an activation token string");
    return false;
  }
  *token = value->GetString();
  return true;
}

// On Wayland, shows and activates the window with the xdg_activation_v1 token
// of another client (one-window spec 2.6, A7) and returns true. Elsewhere, or
// with no token, returns false and does nothing.
bool ActivateWithToken(ui::BaseWindow* window, const std::string& token) {
#if BUILDFLAG(IS_LINUX)
  // Wayland is the one Ozone platform that ignores a client position.
  if (token.empty() || ClientPlacesWindows()) {
    return false;
  }
  // Activate() of the Wayland window takes this global token in place of a
  // token request of its own. Show() activates once, shown or not.
  base::nix::SetActivationToken(token);
  window->Show();
  // A window that waits for its first configure keeps its startup token and
  // leaves this one set, and no later activation may take it.
  base::nix::TakeXdgActivationToken();
  return true;
#else
  return false;
#endif
}

// Runs `answer` when `done` holds for the window, when it closed, or past
// `deadline`. It checks again on a task, so the endpoint answers other calls
// meanwhile.
void AnswerWhen(std::string window_id,
                base::TimeTicks deadline,
                base::RepeatingCallback<bool(ui::BaseWindow*)> done,
                WindowAnswer answer,
                AutomationResponder responder) {
  BrowserWindowInterface* browser = FindWindow(window_id);
  ui::BaseWindow* window = browser ? browser->GetWindow() : nullptr;
  if (!window || done.Run(window) || base::TimeTicks::Now() >= deadline) {
    std::move(answer).Run(window, std::move(responder));
    return;
  }
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&AnswerWhen, std::move(window_id), deadline,
                     std::move(done), std::move(answer), std::move(responder)),
      kWindowCheck);
}

bool IsActive(ui::BaseWindow* window) {
  return window->IsActive();
}

void ReplyActivated(ui::BaseWindow* window, AutomationResponder responder) {
  responder.Reply(base::Value(
      base::DictValue().Set("activated", window && window->IsActive())));
}

// The state param of setWindowBounds, "normal" when absent. False after it
// failed the responder.
bool ReadShowState(const base::DictValue& params,
                   std::string* state,
                   AutomationResponder& responder) {
  const base::Value* value = params.Find("state");
  *state = "normal";
  if (!value) {
    return true;
  }
  if (!value->is_string() ||
      (value->GetString() != "normal" && value->GetString() != "maximized" &&
       value->GetString() != "fullscreen")) {
    responder.Fail(kInvalidArgument,
                   "state is normal, maximized or fullscreen");
    return false;
  }
  *state = value->GetString();
  return true;
}

// Leaves browser or tab fullscreen, as the person's F11 or Escape does.
void LeaveFullscreen(BrowserWindowInterface* browser) {
  ExclusiveAccessManager* access = ExclusiveAccessManager::From(browser);
  if (!access) {
    return;
  }
  if (access->fullscreen_controller()->IsFullscreenForBrowser()) {
    access->fullscreen_controller()->ToggleBrowserFullscreenMode(
        /*user_initiated=*/false);
  } else {
    access->ExitExclusiveAccess();
  }
}

void EnterFullscreen(BrowserWindowInterface* browser) {
  ExclusiveAccessManager* access = ExclusiveAccessManager::From(browser);
  if (access && !access->fullscreen_controller()->IsFullscreenForBrowser()) {
    access->fullscreen_controller()->ToggleBrowserFullscreenMode(
        /*user_initiated=*/false);
  }
}

// Sets the normal-state bounds, then the state. A maximized window keeps its
// maximized size, so it is restored first, as a person drags it out of the
// maximized state. presence_linux.py applies each step on the client side
// for an X11 window off the desktop.
void ApplyShow(BrowserWindowInterface* browser,
               const gfx::Rect& bounds,
               const std::string& state) {
  ui::BaseWindow* window = browser->GetWindow();
  if (window->IsFullscreen()) {
    LeaveFullscreen(browser);
  }
  if (window->IsMaximized()) {
    window->Restore();
  }
  window->SetBounds(bounds);
  if (state == "maximized") {
    window->Maximize();
  } else if (state == "fullscreen") {
    EnterFullscreen(browser);
  }
}

bool HasShowState(std::string state, ui::BaseWindow* window) {
  if (state == "fullscreen") {
    return window->IsFullscreen();
  }
  return !window->IsFullscreen() &&
         window->IsMaximized() == (state == "maximized");
}

void ReplyBounds(ui::BaseWindow* window, AutomationResponder responder) {
  if (!window) {
    responder.Fail(kInvalidArgument, "the window closed");
    return;
  }
  responder.Reply(base::Value(base::DictValue()
                                  .Set("bounds", RectDict(window->GetBounds()))
                                  .Set("positioned", ClientPlacesWindows())));
}

}  // namespace

void GetWindowBounds(const base::DictValue& params,
                     AutomationResponder responder) {
  BrowserWindowInterface* browser =
      ResolveWindow(params, responder, &LastActiveWindow);
  if (!browser) {
    return;
  }
  ui::BaseWindow* window = browser->GetWindow();
  const display::Display display =
      display::Screen::Get()->GetDisplayNearestWindow(
          window->GetNativeWindow());
  const WindowShow show = WindowShowOf(browser);
  responder.Reply(base::Value(
      base::DictValue()
          .Set("bounds", RectDict(window->GetBounds()))
          .Set("workArea", RectDict(display.work_area()))
          .Set("positioned", ClientPlacesWindows())
          .Set("state", show.state)
          .Set("minimized", show.minimized)
          .Set("restoredBounds", RectDict(show.restored_bounds))));
}

void SetWindowBounds(const base::DictValue& params,
                     AutomationResponder responder) {
  const std::optional<gfx::Rect> bounds =
      ReadBounds(params.FindDict("bounds"));
  if (!bounds) {
    responder.Fail(kInvalidArgument,
                   "setWindowBounds needs bounds of x, y and a positive "
                   "width and height");
    return;
  }
  std::string state;
  if (!ReadShowState(params, &state, responder)) {
    return;
  }
  BrowserWindowInterface* browser =
      ResolveWindow(params, responder, &LastActiveWindow);
  if (!browser) {
    return;
  }
  ApplyShow(browser, *bounds, state);
  if (!params.Find("state")) {
    ReplyBounds(browser->GetWindow(), std::move(responder));
    return;
  }
  AnswerWhen(WindowIdOf(browser), base::TimeTicks::Now() + kShowStateWait,
             base::BindRepeating(&HasShowState, state),
             base::BindOnce(&ReplyBounds), std::move(responder));
}

void SetDesktopPresence(const base::DictValue& params,
                        AutomationResponder responder) {
  const std::optional<bool> on_desktop = params.FindBool("onDesktop");
  if (!on_desktop) {
    responder.Fail(kInvalidParams, "onDesktop is true or false");
    return;
  }
  ui::antidetect::SetOffDesktop(!*on_desktop);
  responder.Reply(base::Value(base::DictValue().Set(
      "onDesktop", !ui::antidetect::IsOffDesktop())));
}

void ActivateWindow(const base::DictValue& params,
                    AutomationResponder responder) {
  std::string token;
  if (!ReadToken(params, &token, responder)) {
    return;
  }
  BrowserWindowInterface* browser =
      ResolveWindow(params, responder, &DrivenWindow);
  if (!browser) {
    return;
  }
  // The steps of a click on the panel entry of the window.
  ui::BaseWindow* window = browser->GetWindow();
  if (window->IsMinimized()) {
    window->Restore();
  }
  if (!ActivateWithToken(window, token)) {
    window->Show();
    window->Activate();
  }
  AnswerWhen(WindowIdOf(browser), base::TimeTicks::Now() + kActivateWait,
             base::BindRepeating(&IsActive), base::BindOnce(&ReplyActivated),
             std::move(responder));
}

}  // namespace antidetect
