#include "ui/views/win/antidetect/desktop_presence_win.h"

#include <dwmapi.h>
#include <shobjidl.h>
#include <wrl/client.h>

#include <algorithm>
#include <vector>

#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "ui/base/antidetect/desktop_presence.h"
#include "ui/base/mojom/window_show_state.mojom.h"
#include "ui/base/win/foreground_helper.h"
#include "ui/gfx/win/hwnd_util.h"
#include "ui/views/win/hwnd_message_handler.h"
#include "ui/views/win/hwnd_message_handler_delegate.h"

namespace views::antidetect {

namespace {

using Windows = std::vector<DesktopPresenceWin*>;
using WeakWindows = std::vector<base::WeakPtr<DesktopPresenceWin>>;

constexpr base::TimeDelta kCrossingsAfterReturn = base::Seconds(2);

Windows& Registered() {
  static base::NoDestructor<Windows> windows;
  return *windows;
}

void OnPresenceChanged(bool off) {
  if (off) {
    DesktopPresenceWin::LeaveDesktop();
  } else {
    DesktopPresenceWin::ReturnToDesktop();
  }
}

void Subscribe() {
  static base::NoDestructor<base::CallbackListSubscription> subscription(
      ui::antidetect::AddOffDesktopCallback(
          base::BindRepeating(&OnPresenceChanged)));
}

// The registered windows in z-order, the top one first.
WeakWindows ByZOrder() {
  WeakWindows ordered;
  for (HWND hwnd = ::GetTopWindow(nullptr); hwnd;
       hwnd = ::GetWindow(hwnd, GW_HWNDNEXT)) {
    for (DesktopPresenceWin* window : Registered()) {
      if (window->hwnd() == hwnd) {
        ordered.push_back(window->GetWeakPtr());
      }
    }
  }
  return ordered;
}

bool IsOwnProcess(HWND hwnd) {
  DWORD process = 0;
  ::GetWindowThreadProcessId(hwnd, &process);
  return process == ::GetCurrentProcessId();
}

// True for a window of this process, and for a window that one of them owns.
// The native file dialog runs in a utility process.
bool BelongsToBrowser(HWND hwnd) {
  return IsOwnProcess(hwnd) || IsOwnProcess(::GetAncestor(hwnd, GA_ROOTOWNER));
}

void SetCloaked(HWND hwnd, bool cloaked) {
  BOOL value = cloaked;
  const HRESULT result =
      ::DwmSetWindowAttribute(hwnd, DWMWA_CLOAK, &value, sizeof(value));
  if (FAILED(result)) {
    LOG(ERROR) << "DWMWA_CLOAK " << cloaked << " failed, HRESULT 0x"
               << std::hex << result;
  }
}

// A desktop with no shell, such as a private desktop, has no taskbar.
void SetTaskbarTab(HWND hwnd, bool present) {
  if (!::FindWindow(L"Shell_TrayWnd", nullptr)) {
    return;
  }
  Microsoft::WRL::ComPtr<ITaskbarList> taskbar;
  HRESULT result = ::CoCreateInstance(CLSID_TaskbarList, nullptr,
                                      CLSCTX_INPROC_SERVER,
                                      IID_PPV_ARGS(&taskbar));
  if (SUCCEEDED(result)) {
    result = taskbar->HrInit();
  }
  if (SUCCEEDED(result)) {
    result = present ? taskbar->AddTab(hwnd) : taskbar->DeleteTab(hwnd);
  }
  if (FAILED(result)) {
    LOG(ERROR) << "taskbar tab " << present << " failed, HRESULT 0x"
               << std::hex << result;
  }
}

// The taskbar rule of the shell for a visible top-level window.
bool HasTaskbarTab(HWND hwnd, LONG ex_style) {
  if (!::IsWindowVisible(hwnd)) {
    return false;
  }
  if (ex_style & WS_EX_APPWINDOW) {
    return true;
  }
  return !::GetWindow(hwnd, GW_OWNER) &&
         !(ex_style & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE));
}

// The first window of another process that a person can see and use.
HWND NextForeground() {
  for (HWND hwnd = ::GetTopWindow(nullptr); hwnd;
       hwnd = ::GetWindow(hwnd, GW_HWNDNEXT)) {
    const LONG ex_style = ::GetWindowLong(hwnd, GWL_EXSTYLE);
    if (IsOwnProcess(hwnd) || !::IsWindowVisible(hwnd) || ::IsIconic(hwnd) ||
        gfx::IsWindowCloaked(hwnd) || ::GetWindow(hwnd, GW_OWNER) ||
        (ex_style & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE))) {
      continue;
    }
    return hwnd;
  }
  return ::GetShellWindow();
}

void GiveForegroundAway() {
  const HWND foreground = ::GetForegroundWindow();
  if (!foreground || !BelongsToBrowser(foreground)) {
    return;
  }
  const HWND next = NextForeground();
  if (next && ::SetForegroundWindow(next)) {
    return;
  }
  if (!::SetForegroundWindow(::GetDesktopWindow())) {
    LOG(ERROR) << "a window off the desktop keeps the foreground";
  }
}

// Windows lets a background process take the foreground only through input.
void BringToForeground(HWND hwnd) {
  // A modal dialog disables its owner and holds the focus in its place.
  if (!::IsWindowEnabled(hwnd)) {
    hwnd = ::GetLastActivePopup(hwnd);
  }
  if (::SetForegroundWindow(hwnd) && ::GetForegroundWindow() == hwnd) {
    return;
  }
  ui::ForegroundHelper::SetForeground(hwnd);
  if (::GetForegroundWindow() != hwnd) {
    LOG(WARNING) << "the system kept the foreground from the shown window";
  }
}

}  // namespace

DesktopPresenceWin::DesktopPresenceWin(HWNDMessageHandler* handler)
    : handler_(handler) {}

DesktopPresenceWin::~DesktopPresenceWin() {
  if (registered_) {
    std::erase(Registered(), this);
  }
}

HWND DesktopPresenceWin::hwnd() const {
  return handler_->hwnd();
}

void DesktopPresenceWin::OnCreated() {
  if (handler_->IsHeadless() || !IsTopLevel()) {
    return;
  }
  Subscribe();
  Registered().push_back(this);
  registered_ = true;
  if (ui::antidetect::IsOffDesktop()) {
    Leave();
  }
}

std::optional<bool> DesktopPresenceWin::Active() const {
  if (off_) {
    return active_;
  }
  if (keep_active_) {
    return true;
  }
  return std::nullopt;
}

bool DesktopPresenceWin::IsTopLevel() const {
  return ::IsWindow(hwnd()) && !(::GetWindowLong(hwnd(), GWL_STYLE) & WS_CHILD);
}

bool DesktopPresenceWin::CanActivate() const {
  return handler_->delegate_ && handler_->delegate_->CanActivate() &&
         ::IsWindowVisible(hwnd()) &&
         !(ex_style_before_ & (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT));
}

void DesktopPresenceWin::SetActive(bool active) {
  active_ = active;
  if (handler_->delegate_) {
    handler_->delegate_->HandleActivationChanged(active);
  }
}

void DesktopPresenceWin::AfterShow(ui::mojom::WindowShowState show_state) {
  if (::GetForegroundWindow() == hwnd()) {
    GiveForegroundAway();
  }
  if (show_state != ui::mojom::WindowShowState::kInactive &&
      show_state != ui::mojom::WindowShowState::kMinimized) {
    TakeActive();
  }
}

void DesktopPresenceWin::TakeActive() {
  if (!off_ || active_ || !CanActivate()) {
    return;
  }
  auto weak_this = GetWeakPtr();
  for (const auto& other : ByZOrder()) {
    if (other && other.get() != this && other->active_) {
      other->SetActive(false);
    }
  }
  if (!weak_this) {
    return;
  }
  // The order of the windows off the desktop follows the activation.
  ::SetWindowPos(hwnd(), HWND_TOP, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  SetActive(true);
}

void DesktopPresenceWin::DropActive() {
  if (off_ && active_) {
    SetActive(false);
  }
}

bool DesktopPresenceWin::OnActivateMessage(bool active) {
  if (off_) {
    return false;
  }
  keep_active_ = false;
  if (active) {
    for (const auto& other : ByZOrder()) {
      if (other && other.get() != this && other->keep_active_) {
        other->keep_active_ = false;
        if (other->handler_->delegate_) {
          other->handler_->delegate_->HandleActivationChanged(false);
        }
      }
    }
  }
  return true;
}

void DesktopPresenceWin::OnWindowPosChanging(WINDOWPOS* window_pos) const {
  if (off_) {
    window_pos->flags |= SWP_NOACTIVATE;
  }
}

void DesktopPresenceWin::OnHidden() {
  if (!off_ || !active_) {
    return;
  }
  auto weak_this = GetWeakPtr();
  SetActive(false);
  if (!weak_this) {
    return;
  }
  // As Windows does, the owner takes the activation, else the top window.
  const HWND owner = ::GetWindow(hwnd(), GW_OWNER);
  base::WeakPtr<DesktopPresenceWin> next;
  for (const auto& window : ByZOrder()) {
    if (!window || window.get() == this || !window->CanActivate()) {
      continue;
    }
    if (window->hwnd() == owner) {
      next = window;
      break;
    }
    if (!next) {
      next = window;
    }
  }
  if (next) {
    next->TakeActive();
  }
}

bool DesktopPresenceWin::DropsMouseMessage(UINT message) {
  const bool leave = message == WM_MOUSELEAVE || message == WM_NCMOUSELEAVE;
  const bool move = message == WM_MOUSEMOVE || message == WM_NCMOUSEMOVE;
  if ((!leave && !move) ||
      (!off_ && base::TimeTicks::Now() >= crossings_end_)) {
    return false;
  }
  if (!off_ && move) {
    POINT pointer;
    if (!::GetCursorPos(&pointer) || pointer.x != pointer_at_return_.x ||
        pointer.y != pointer_at_return_.y) {
      // A person moves the mouse.
      crossings_end_ = base::TimeTicks();
      return false;
    }
  }
  if (leave) {
    // Windows ends the tracking with this message. The next move starts it.
    handler_->active_mouse_tracking_flags_ = 0;
  }
  return true;
}

void DesktopPresenceWin::CloseTransients() {
  if (!handler_->delegate_ || !::IsWindowVisible(hwnd())) {
    return;
  }
  // Cancel mode closes the menus. A move closes the page popups, such as a
  // select list, as when a person drags the window.
  auto weak_this = GetWeakPtr();
  handler_->delegate_->HandleCancelMode();
  if (weak_this && handler_->delegate_) {
    handler_->delegate_->HandleMove();
  }
}

void DesktopPresenceWin::Leave() {
  if (off_ || !::IsWindow(hwnd())) {
    return;
  }
  active_ = handler_->IsActive();
  keep_active_ = false;
  off_ = true;
  ex_style_before_ = ::GetWindowLong(hwnd(), GWL_EXSTYLE);
  had_taskbar_tab_ = HasTaskbarTab(hwnd(), ex_style_before_);
  SetCloaked(hwnd(), true);
  cloaked_ = true;
  if (had_taskbar_tab_) {
    SetTaskbarTab(hwnd(), false);
  }
  // WS_EX_NOACTIVATE keeps the window out of the taskbar and Alt+Tab, and a
  // show of it activates nothing.
  ::SetWindowLong(hwnd(), GWL_EXSTYLE,
                  (ex_style_before_ & ~WS_EX_APPWINDOW) | WS_EX_NOACTIVATE);
}

void DesktopPresenceWin::Return() {
  if (!off_ || !::IsWindow(hwnd())) {
    return;
  }
  off_ = false;
  ::GetCursorPos(&pointer_at_return_);
  crossings_end_ = base::TimeTicks::Now() + kCrossingsAfterReturn;
  keep_active_ = active_;
  active_ = false;
  constexpr LONG kBits = WS_EX_NOACTIVATE | WS_EX_APPWINDOW;
  const LONG ex_style = ::GetWindowLong(hwnd(), GWL_EXSTYLE);
  ::SetWindowLong(hwnd(), GWL_EXSTYLE,
                  (ex_style & ~kBits) | (ex_style_before_ & kBits));
  if (!::IsWindowVisible(hwnd())) {
    return;
  }
  ::SetWindowPos(hwnd(), HWND_TOP, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  if (HasTaskbarTab(hwnd(), ::GetWindowLong(hwnd(), GWL_EXSTYLE))) {
    SetTaskbarTab(hwnd(), true);
  }
}

void DesktopPresenceWin::Uncloak() {
  if (cloaked_ && !off_ && ::IsWindow(hwnd())) {
    cloaked_ = false;
    SetCloaked(hwnd(), false);
  }
}

// static
void DesktopPresenceWin::LeaveDesktop() {
  const WeakWindows windows = ByZOrder();
  ::ReleaseCapture();
  for (const auto& window : windows) {
    if (window) {
      window->CloseTransients();
    }
  }
  for (const auto& window : windows) {
    if (window) {
      window->Leave();
    }
  }
  GiveForegroundAway();
}

// static
void DesktopPresenceWin::ReturnToDesktop() {
  const WeakWindows windows = ByZOrder();
  base::WeakPtr<DesktopPresenceWin> front;
  for (const auto& window : windows) {
    if (window && window->off_ && window->active_) {
      front = window;
    }
  }
  for (const auto& window : windows) {
    if (!front && window && window->off_ && window->CanActivate()) {
      front = window;
    }
  }
  // The bottom window first, so each raise keeps the order of before.
  for (auto it = windows.rbegin(); it != windows.rend(); ++it) {
    if (*it) {
      (*it)->Return();
    }
  }
  // The activation comes before the uncloak, so no window shows behind
  // another one and reads as covered.
  if (front && ::IsWindowVisible(front->hwnd())) {
    BringToForeground(front->hwnd());
  }
  for (const auto& window : ByZOrder()) {
    if (window) {
      window->Uncloak();
    }
  }
}

}  // namespace views::antidetect
