#ifndef UI_VIEWS_WIN_ANTIDETECT_DESKTOP_PRESENCE_WIN_H_
#define UI_VIEWS_WIN_ANTIDETECT_DESKTOP_PRESENCE_WIN_H_

#include <windows.h>

#include <optional>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "ui/base/mojom/window_show_state.mojom-forward.h"

namespace views {

class HWNDMessageHandler;

namespace antidetect {

// One top-level window of the browser while the process state of
// ui/base/antidetect/desktop_presence.h is off the desktop: the window is
// cloaked and out of the taskbar and Alt+Tab, and its activation lives here.
// The views and the page read the visibility and activation of before.
class DesktopPresenceWin {
 public:
  explicit DesktopPresenceWin(HWNDMessageHandler* handler);
  DesktopPresenceWin(const DesktopPresenceWin&) = delete;
  DesktopPresenceWin& operator=(const DesktopPresenceWin&) = delete;
  ~DesktopPresenceWin();

  // The native window exists and is not shown yet.
  void OnCreated();
  bool off() const { return off_; }
  // The value of IsActive(), or nullopt for the native activation.
  std::optional<bool> Active() const;
  // ShowWindow ran while off.
  void AfterShow(ui::mojom::WindowShowState show_state);
  void TakeActive();
  void DropActive();
  // False when the delegate must not see this WM_ACTIVATE.
  bool OnActivateMessage(bool active);
  void OnWindowPosChanging(WINDOWPOS* window_pos) const;
  void OnHidden();
  // True for a mouse message that the move makes and no person does: the
  // pointer leaves a window that goes, and enters one that comes back.
  bool DropsMouseMessage(UINT message);

  HWND hwnd() const;
  base::WeakPtr<DesktopPresenceWin> GetWeakPtr() {
    return weak_factory_.GetWeakPtr();
  }

  // The moves of every window of the process.
  static void LeaveDesktop();
  static void ReturnToDesktop();

 private:
  bool IsTopLevel() const;
  bool CanActivate() const;
  void SetActive(bool active);
  void CloseTransients();
  void Leave();
  void Return();
  void Uncloak();

  const raw_ptr<HWNDMessageHandler> handler_;
  bool registered_ = false;
  bool off_ = false;
  bool cloaked_ = false;
  // The activation of the window off the desktop.
  bool active_ = false;
  // Holds the activation after the move back until Windows activates the
  // window or another window of the process.
  bool keep_active_ = false;
  bool had_taskbar_tab_ = false;
  LONG ex_style_before_ = 0;
  // The pointer at the move back, and the end of the time in which Windows
  // reports it to the window again.
  POINT pointer_at_return_ = {};
  base::TimeTicks crossings_end_;
  base::WeakPtrFactory<DesktopPresenceWin> weak_factory_{this};
};

}  // namespace antidetect
}  // namespace views

#endif  // UI_VIEWS_WIN_ANTIDETECT_DESKTOP_PRESENCE_WIN_H_
