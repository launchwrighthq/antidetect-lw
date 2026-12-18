"""The window edits that take a Linux browser off the desktop and put it back.

integrate(tree) runs from integrate.py, which passes itself as `tree`. Off the
desktop a Wayland window has no xdg role, and its frames are acknowledged with
no commit. An X11 window is withdrawn and still takes every frame.
"""

WAYLAND_HOST = "ui/ozone/platform/wayland/host/"


def wayland_frames_off_desktop(tree):
    header = WAYLAND_HOST + "wayland_frame_manager.h"
    source = WAYLAND_HOST + "wayland_frame_manager.cc"
    tree.insert_after(
        header,
        "  void OnWindowSuspensionChanged();\n",
        "  // Antidetect LW: acknowledges frames with no commit while off.\n"
        "  void AntidetectSetOffDesktop(bool off);\n",
        marker="void AntidetectSetOffDesktop",
    )
    tree.insert_after(
        header,
        "  bool should_ack_swap_without_commit_ = false;\n",
        "  bool antidetect_off_desktop_ = false;\n",
        marker="bool antidetect_off_desktop_",
    )
    tree.insert_after(
        source,
        "    begin_frame_source_->OnWindowSuspensionChanged(window_->IsSuspended());\n"
        "  }\n"
        "  EvaluateShouldAckSwapWithoutCommit();\n"
        "}\n",
        "\n"
        "void WaylandFrameManager::AntidetectSetOffDesktop(bool off) {\n"
        "  if (off) {\n"
        "    // Hide() attached a null buffer, so no frame holds a buffer now. A\n"
        "    // buffer that stays marked as in use gets no attach when the first\n"
        "    // frame after the return has it, and the window then waits for its\n"
        "    // release for ever.\n"
        "    for (auto& frame : submitted_frames_) {\n"
        "      for (auto& submitted : frame->submitted_buffers) {\n"
        "        submitted.second->OnExplicitRelease(submitted.first);\n"
        "      }\n"
        "      frame->submitted_buffers.clear();\n"
        "    }\n"
        "  }\n"
        "  antidetect_off_desktop_ = off;\n"
        "  EvaluateShouldAckSwapWithoutCommit();\n"
        "}\n",
        marker="WaylandFrameManager::AntidetectSetOffDesktop",
    )
    tree.replace_once(
        source,
        "      video_capture_count_ > 0 && window_->IsSuspended();\n",
        "      antidetect_off_desktop_ ||\n"
        "      (video_capture_count_ > 0 && window_->IsSuspended());\n",
        marker="antidetect_off_desktop_ ||\n",
    )
    tree.replace_once(
        source,
        "  if (!window_->received_configure_event())\n",
        "  if (!antidetect_off_desktop_ && !window_->received_configure_event())\n",
        marker="!antidetect_off_desktop_ && !window_->received_configure_event()",
    )
    tree.replace_once(
        source,
        "      !window_->IsSurfaceConfigured())\n"
        "    DiscardFrame(",
        "      (!antidetect_off_desktop_ && !window_->IsSurfaceConfigured()))\n"
        "    DiscardFrame(",
        marker="(!antidetect_off_desktop_ && !window_->IsSurfaceConfigured())",
    )
    tree.replace_once(
        source,
        "  CHECK(window_->IsSurfaceConfigured(), base::NotFatalUntil::M163);\n",
        "  CHECK(antidetect_off_desktop_ || window_->IsSurfaceConfigured(),\n"
        "        base::NotFatalUntil::M163);\n",
        marker="CHECK(antidetect_off_desktop_ ||",
    )


def wayland_windows_off_desktop(tree):
    window = WAYLAND_HOST + "wayland_window"
    tree.insert_after(
        window + ".h",
        "  bool received_configure_event() const { return received_configure_event_; }\n",
        "\n"
        "  // Antidetect LW: true while the window is shown with no surface role.\n"
        "  bool antidetect_off_desktop() const { return antidetect_off_desktop_; }\n"
        "  void AntidetectSetOffDesktop(bool off);\n"
        "  // Adds the shown bubbles below this window to `shown`, each parent\n"
        "  // before its children, and the active ones to `active`. No bubble is\n"
        "  // active then, and no delegate reads a change.\n"
        "  void AntidetectTakeBubbles(\n"
        "      std::vector<base::WeakPtr<WaylandWindow>>* shown,\n"
        "      std::vector<base::WeakPtr<WaylandWindow>>* active);\n"
        "  // Makes `bubble` active again, with no word to a delegate.\n"
        "  void AntidetectSetActiveBubble(WaylandBubble* bubble) {\n"
        "    active_bubble_ = bubble;\n"
        "  }\n",
        marker="void AntidetectSetOffDesktop",
    )
    tree.insert_after(
        window + ".h",
        "  bool received_configure_event_ = false;\n",
        "  bool antidetect_off_desktop_ = false;\n",
        marker="bool antidetect_off_desktop_ =",
    )
    tree.insert_after(
        window + ".cc",
        "bool WaylandWindow::IsSuspended() const {\n"
        "  return false;\n"
        "}\n",
        "\n"
        "void WaylandWindow::AntidetectSetOffDesktop(bool off) {\n"
        "  antidetect_off_desktop_ = off;\n"
        "  frame_manager_->AntidetectSetOffDesktop(off);\n"
        "}\n"
        "\n"
        "void WaylandWindow::AntidetectTakeBubbles(\n"
        "    std::vector<base::WeakPtr<WaylandWindow>>* shown,\n"
        "    std::vector<base::WeakPtr<WaylandWindow>>* active) {\n"
        "  if (active_bubble_) {\n"
        "    active->push_back(active_bubble_->AsWeakPtr());\n"
        "    active_bubble_ = nullptr;\n"
        "  }\n"
        "  for (WaylandBubble* bubble : child_bubbles_) {\n"
        "    if (bubble->IsVisible()) {\n"
        "      shown->push_back(bubble->AsWeakPtr());\n"
        "    }\n"
        "    bubble->AntidetectTakeBubbles(shown, active);\n"
        "  }\n"
        "}\n",
        marker="WaylandWindow::AntidetectSetOffDesktop",
    )
    tree.insert_after(
        WAYLAND_HOST + "wayland_window.cc",
        "uint32_t WaylandWindow::DispatchEvent(const PlatformEvent& native_event) {\n"
        "  Event* event = static_cast<Event*>(native_event);\n",
        "\n"
        "  if ((event->type() == EventType::kMouseEntered ||\n"
        "       event->type() == EventType::kMouseExited) &&\n"
        "      connection_->window_manager()->AntidetectDropsCrossings()) {\n"
        "    return POST_DISPATCH_STOP_PROPAGATION;\n"
        "  }\n",
        marker="window_manager()->AntidetectDropsCrossings()",
    )
    wayland_toplevel_off_desktop(tree)
    wayland_toplevel_state_off_desktop(tree)
    wayland_children_off_desktop(tree)
    wayland_manager_off_desktop(tree)


# The move of all windows and the activation hold after a move to the desktop.
WAYLAND_MANAGER_MOVE = """\
    : connection_(connection) {
  antidetect_presence_ = antidetect::AddOffDesktopCallback(base::BindRepeating(
      &WaylandWindowManager::AntidetectOnPresenceChanged,
      base::Unretained(this)));
}

void WaylandWindowManager::AntidetectOnPresenceChanged(bool off) {
  // The active window moves last, so the compositor focuses it last.
  std::vector<base::WeakPtr<WaylandWindow>> order;
  base::WeakPtr<WaylandWindow> active;
  for (const auto& window : GetAllWindowsAsWeakPtr()) {
    if (!window || !window->AsWaylandToplevelWindow()) {
      continue;
    }
    if (!active && window->IsActive()) {
      active = window;
    } else {
      order.push_back(window);
    }
  }
  if (active) {
    order.push_back(active);
  }
  antidetect_settle_timer_.Stop();
  antidetect_holding_ = !off;
  antidetect_holder_ = active;
  if (!off) {
    antidetect_hold_settles_ = base::TimeTicks::Now() + kAntidetectPlacement;
    antidetect_settle_timer_.Start(FROM_HERE, kAntidetectPlacement, this,
                                   &WaylandWindowManager::AntidetectSettle);
  }
  for (const auto& window : order) {
    if (window) {
      window->AsWaylandToplevelWindow()->AntidetectMove(off);
    }
  }
}

bool WaylandWindowManager::AntidetectHeldActivation(WaylandWindow* window,
                                                    bool focused) {
  if (!antidetect_holding_) {
    return focused;
  }
  const bool holder = window == antidetect_holder_.get();
  if (!focused ||
      (!holder && base::TimeTicks::Now() < antidetect_hold_settles_)) {
    return holder;
  }
  antidetect_holding_ = false;
  antidetect_settle_timer_.Stop();
  UpdateToplevelActivations(window);
  return true;
}

bool WaylandWindowManager::AntidetectDropsCrossings() const {
  return antidetect::IsOffDesktop() ||
         base::TimeTicks::Now() < antidetect_hold_settles_;
}

void WaylandWindowManager::AntidetectSettle() {
  // A window that the person focused during the placement takes the
  // activation now. With no focused window the hold stays.
  UpdateToplevelActivations(nullptr);
}

void WaylandWindowManager::UpdateToplevelActivations(WaylandWindow* except) {
  for (const auto& window : GetAllWindowsAsWeakPtr()) {
    auto* toplevel = window ? window->AsWaylandToplevelWindow() : nullptr;
    if (toplevel && toplevel != except) {
      toplevel->UpdateActivationState();
    }
  }
}\n"""


def wayland_manager_off_desktop(tree):
    manager = WAYLAND_HOST + "wayland_window_manager"
    tree.insert_after(
        manager + ".h",
        "  void NotifyWindowConfigured(WaylandWindow* window);\n",
        "\n"
        "  // Antidetect LW: the activation that `window` reports. After a move to\n"
        "  // the desktop it stays as it was off the desktop, until the compositor\n"
        "  // focuses the active window, or another one after the placement time.\n"
        "  bool AntidetectHeldActivation(WaylandWindow* window, bool focused);\n"
        "  // True off the desktop and while a move places the windows. The\n"
        "  // pointer then enters and leaves a window with no action of a person.\n"
        "  bool AntidetectDropsCrossings() const;\n",
        marker="AntidetectHeldActivation(",
    )
    tree.insert_after(
        manager + ".h",
        "  base::ObserverList<WaylandWindowObserver> observers_;\n",
        "\n"
        "  // Antidetect LW: moves every window when the desktop presence changes.\n"
        "  void AntidetectOnPresenceChanged(bool off);\n"
        "  void AntidetectSettle();\n"
        "  void UpdateToplevelActivations(WaylandWindow* except);\n"
        "  base::CallbackListSubscription antidetect_presence_;\n"
        "  bool antidetect_holding_ = false;\n"
        "  base::WeakPtr<WaylandWindow> antidetect_holder_;\n"
        "  base::TimeTicks antidetect_hold_settles_;\n"
        "  base::OneShotTimer antidetect_settle_timer_;\n",
        marker="antidetect_presence_",
    )
    tree.insert_after(
        manager + ".h",
        '#include "base/containers/flat_map.h"\n',
        '#include "base/callback_list.h"\n'
        '#include "base/time/time.h"\n'
        '#include "base/timer/timer.h"\n',
        marker="base/callback_list.h",
    )
    tree.insert_after(
        manager + ".cc",
        '#include "base/check.h"\n',
        '#include "base/functional/bind.h"\n',
        marker="base/functional/bind.h",
    )
    tree.insert_after(
        manager + ".cc",
        '#include "base/observer_list.h"\n',
        tree.DESKTOP_PRESENCE_INCLUDE,
        marker="antidetect/desktop_presence.h",
    )
    tree.insert_after(
        manager + ".cc",
        '#include "ui/ozone/platform/wayland/host/wayland_connection.h"\n',
        '#include "ui/ozone/platform/wayland/host/wayland_toplevel_window.h"\n',
        marker="host/wayland_toplevel_window.h",
    )
    tree.insert_after(
        manager + ".cc",
        "namespace {\n",
        "\n"
        "// The time in which the compositor places and focuses the windows of a\n"
        "// move to the desktop.\n"
        "constexpr base::TimeDelta kAntidetectPlacement = base::Seconds(2);\n",
        marker="kAntidetectPlacement = ",
    )
    tree.replace_once(
        manager + ".cc",
        "    : connection_(connection) {}\n",
        WAYLAND_MANAGER_MOVE,
        marker="WaylandWindowManager::AntidetectOnPresenceChanged",
    )


# The bodies of the new methods of WaylandToplevelWindow.
WAYLAND_TOPLEVEL_MOVE = """\
namespace {

// Closes every menu of `root`, as a dismissal by the compositor does.
void AntidetectCloseMenus(WaylandWindow* root, WaylandConnection* connection) {
  for (const auto& window :
       connection->window_manager()->GetAllWindowsAsWeakPtr()) {
    if (window && window->AsWaylandPopup() && window->IsVisible() &&
        window->GetRootParentWindow() == root) {
      window->Hide();
      if (window) {
        window->OnCloseRequest();
      }
    }
  }
}

}  // namespace

void WaylandToplevelWindow::AntidetectMove(bool off) {
  if (off ? !xdg_toplevel_ : !antidetect_off_desktop()) {
    return;
  }
  auto weak_this = AsWeakPtr();
  AntidetectCloseMenus(this, connection());
  if (!weak_this) {
    return;
  }
  // A bubble stays shown, and an active bubble stays active.
  std::vector<base::WeakPtr<WaylandWindow>> shown;
  std::vector<base::WeakPtr<WaylandWindow>> active;
  AntidetectTakeBubbles(&shown, &active);
  for (const auto& bubble : std::views::reverse(shown)) {
    if (bubble) {
      bubble->Hide();
    }
  }
  if (!weak_this) {
    return;
  }
  if (off) {
    antidetect_moving_off_ = true;
    Hide();
    if (!weak_this) {
      return;
    }
    antidetect_moving_off_ = false;
    AntidetectSetOffDesktop(true);
  } else {
    AntidetectRestoreMinimized();
    if (!weak_this) {
      return;
    }
    AntidetectSetOffDesktop(false);
    Show(/*inactive=*/!is_active_);
    if (!weak_this) {
      return;
    }
    // A still page draws no frame by itself, and the new surface needs one.
    delegate()->OnDamageRect(gfx::Rect(applied_state().size_px));
  }
  for (const auto& bubble : shown) {
    if (bubble && bubble->parent_window()) {
      bubble->Show(true);
    }
  }
  for (const auto& bubble : active) {
    if (bubble && bubble->parent_window()) {
      bubble->parent_window()->AntidetectSetActiveBubble(
          bubble->AsWaylandBubble());
    }
  }
  if (!weak_this) {
    return;
  }
  antidetect_blank_bubbles_.clear();
  if (!off) {
    antidetect_blank_bubbles_ = std::move(shown);
  }
}

void WaylandToplevelWindow::AntidetectDrawBubbles() {
  // Hide() left each bubble with no buffer, and a still one draws no frame by
  // itself.
  for (const auto& bubble : std::exchange(antidetect_blank_bubbles_, {})) {
    if (bubble) {
      bubble->delegate()->OnDamageRect(
          gfx::Rect(bubble->applied_state().size_px));
    }
  }
}

void WaylandToplevelWindow::AntidetectRestoreMinimized() {
  // A person who shows the window wants to see it.
  if (applied_state().window_state == PlatformWindowState::kMinimized &&
      !base::FeatureList::IsEnabled(features::kAsyncFullscreenWindowState)) {
    SetWindowState(previously_maximized_ ? PlatformWindowState::kMaximized
                                         : PlatformWindowState::kNormal,
                   display::kInvalidDisplayId);
  }
}

void WaylandToplevelWindow::AntidetectSetActive(bool active) {
  // As UpdateActivationState() does: the active bubble holds the activation.
  is_active_ = active;
  if (active_bubble()) {
    ActivateBubble(active ? active_bubble() : nullptr);
  } else {
    delegate()->OnActivationChanged(active);
  }
}

void WaylandToplevelWindow::AntidetectTakeActive() {
  auto weak_this = AsWeakPtr();
  for (const auto& window :
       connection()->window_manager()->GetAllWindowsAsWeakPtr()) {
    auto* other = window ? window->AsWaylandToplevelWindow() : nullptr;
    if (other && other != this && other->is_active_ &&
        other->antidetect_off_desktop()) {
      other->AntidetectSetActive(false);
    }
  }
  if (weak_this && !is_active_) {
    AntidetectSetActive(true);
  }
}

void WaylandToplevelWindow::AntidetectPassActivation() {
  for (const auto& window :
       connection()->window_manager()->GetAllWindowsAsWeakPtr()) {
    auto* other = window ? window->AsWaylandToplevelWindow() : nullptr;
    if (other && other != this && other->antidetect_off_desktop()) {
      other->AntidetectTakeActive();
      return;
    }
  }
}

void WaylandToplevelWindow::AntidetectConfigure(PlatformWindowState state) {
  // The compositor configures no window off the desktop, so the window
  // answers its own state request with the size of the display.
  gfx::Size size_dip;
  auto* screen = connection()->wayland_output_manager()->wayland_screen();
  if (screen && (state == PlatformWindowState::kFullScreen ||
                 state == PlatformWindowState::kMaximized)) {
    const display::Display display =
        screen->GetDisplayForAcceleratedWidget(GetWidget());
    size_dip = gfx::ScaleToRoundedSize(
        state == PlatformWindowState::kFullScreen ? display.bounds().size()
                                                  : display.work_area().size(),
        applied_state().ui_scale);
  }
  WindowStates states;
  states.is_activated = is_active_;
  states.is_fullscreen = state == PlatformWindowState::kFullScreen;
  states.is_maximized = state == PlatformWindowState::kMaximized;
  fullscreen_sync_callback_.reset();
  auto weak_this = AsWeakPtr();
  HandleToplevelConfigureWithOrigin(0, 0, size_dip.width(), size_dip.height(),
                                    states);
  if (weak_this) {
    HandleSurfaceConfigure(0);
  }
}
\n"""
# The start of Hide() of a window or a menu off the desktop.
WAYLAND_HIDE_OFF_DESKTOP = """\
  if (antidetect_off_desktop()) {
    auto weak_this = AsWeakPtr();
    HideChildPopups();
    if (weak_this) {
      AntidetectSetOffDesktop(false);
      WaylandWindow::Hide();
    }
    return;
  }\n"""
# The start of Hide() of a window off the desktop. An active window gives the
# activation to another window off the desktop, as a compositor does.
WAYLAND_TOPLEVEL_HIDE_OFF_DESKTOP = """\
  if (antidetect_off_desktop()) {
    auto weak_this = AsWeakPtr();
    HideChildPopups();
    if (!weak_this) {
      return;
    }
    AntidetectSetOffDesktop(false);
    WaylandWindow::Hide();
    if (is_active_) {
      AntidetectSetActive(false);
      if (weak_this) {
        AntidetectPassActivation();
      }
    }
    return;
  }\n"""
# The start of Hide() of a bubble off the desktop. It gives up the activation.
WAYLAND_BUBBLE_HIDE_OFF_DESKTOP = """\
  if (antidetect_off_desktop()) {
    auto weak_this = AsWeakPtr();
    HideChildPopups();
    if (weak_this) {
      Deactivate();
    }
    if (weak_this) {
      AntidetectSetOffDesktop(false);
      WaylandWindow::Hide();
    }
    return;
  }\n"""


def wayland_toplevel_off_desktop(tree):
    toplevel = WAYLAND_HOST + "wayland_toplevel_window"
    tree.insert_after(
        toplevel + ".h",
        "  void UpdateActivationState();\n",
        "\n"
        "  // Antidetect LW: takes the window off the desktop or puts it back. The\n"
        "  // delegate reads no change of visibility or activation.\n"
        "  void AntidetectMove(bool off);\n",
        marker="void AntidetectMove(",
    )
    tree.insert_after(
        toplevel + ".h",
        "  bool is_active_ = false;\n",
        "  bool antidetect_moving_off_ = false;\n"
        "  // The bubbles that a move to the desktop showed. They take a frame only\n"
        "  // after the first configure of this window.\n"
        "  std::vector<base::WeakPtr<WaylandWindow>> antidetect_blank_bubbles_;\n"
        "  void AntidetectDrawBubbles();\n"
        "  void AntidetectSetActive(bool active);\n"
        "  // Makes this the one active window of the windows off the desktop.\n"
        "  void AntidetectTakeActive();\n"
        "  void AntidetectPassActivation();\n"
        "  // Applies a state request of a window off the desktop.\n"
        "  void AntidetectConfigure(PlatformWindowState state);\n"
        "  void AntidetectRestoreMinimized();\n",
        marker="antidetect_moving_off_",
    )
    source = toplevel + ".cc"
    for before, name in (("algorithm", "ranges"), ("string", "utility")):
        tree.insert_after(source, "#include <%s>\n" % before,
                          "#include <%s>\n" % name,
                          marker="#include <%s>" % name)
    tree.insert_after(
        source,
        "    xdg_toplevel()->AckConfigure(serial);\n",
        "    AntidetectDrawBubbles();\n",
        marker="AckConfigure(serial);\n    AntidetectDrawBubbles();",
    )
    tree.insert_after(
        source,
        '#include "ui/platform_window/common/platform_window_defaults.h"\n',
        tree.DESKTOP_PRESENCE_INCLUDE
        + '#include "ui/ozone/platform/wayland/host/wayland_screen.h"\n',
        marker="antidetect/desktop_presence.h",
    )
    tree.replace_once(
        source,
        "void WaylandToplevelWindow::Show(bool inactive) {\n"
        "  if (xdg_toplevel_) {\n"
        "    return;\n"
        "  }\n",
        "void WaylandToplevelWindow::Show(bool inactive) {\n"
        "  if (xdg_toplevel_ || antidetect_off_desktop()) {\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  if (antidetect::IsOffDesktop()) {\n"
        "    // A launch token expires before the window comes to the desktop.\n"
        "    pending_configure_activation_token_.reset();\n"
        "    auto weak_this = AsWeakPtr();\n"
        "    UpdateWindowScale(false);\n"
        "    if (!weak_this) {\n"
        "      return;\n"
        "    }\n"
        "    AntidetectSetOffDesktop(true);\n"
        "    if (!inactive) {\n"
        "      AntidetectTakeActive();\n"
        "    }\n"
        "    return;\n"
        "  }\n",
        marker="if (xdg_toplevel_ || antidetect_off_desktop())",
    )
    tree.replace_once(
        source,
        "void WaylandToplevelWindow::Hide() {\n",
        WAYLAND_TOPLEVEL_MOVE
        + "void WaylandToplevelWindow::Hide() {\n"
        + WAYLAND_TOPLEVEL_HIDE_OFF_DESKTOP,
        marker="WaylandToplevelWindow::AntidetectMove",
    )
    tree.replace_once(
        source,
        "  // the same.\n"
        "  return !!xdg_toplevel_;\n",
        "  // the same.\n"
        "  return !!xdg_toplevel_ || antidetect_off_desktop();\n",
        marker="return !!xdg_toplevel_ || antidetect_off_desktop();",
    )
    wayland_toplevel_activation_off_desktop(tree)


def wayland_toplevel_activation_off_desktop(tree):
    source = WAYLAND_HOST + "wayland_toplevel_window.cc"
    tree.insert_after(
        source,
        "void WaylandToplevelWindow::Activate() {\n",
        "  if (antidetect_off_desktop()) {\n"
        "    AntidetectTakeActive();\n"
        "    return;\n"
        "  }\n",
        marker="  if (antidetect_off_desktop()) {\n    AntidetectTakeActive();\n",
    )
    tree.insert_after(
        source,
        "void WaylandToplevelWindow::UpdateActivationState() {\n",
        "  if (antidetect_off_desktop() || antidetect_moving_off_) {\n"
        "    return;\n"
        "  }\n",
        marker="if (antidetect_off_desktop() || antidetect_moving_off_)",
    )
    tree.insert_after(
        source,
        "  } else {\n"
        "    is_active_ = is_xdg_active_;\n"
        "  }\n",
        "  is_active_ = connection()->window_manager()->AntidetectHeldActivation(\n"
        "      this, is_active_);\n",
        marker="AntidetectHeldActivation(",
    )
    tree.replace_once(
        source,
        "void WaylandToplevelWindow::OnSequencePoint(int64_t seq) {\n"
        "  if (!xdg_toplevel_) {\n",
        "void WaylandToplevelWindow::OnSequencePoint(int64_t seq) {\n"
        "  if (!xdg_toplevel_ && !antidetect_off_desktop()) {\n",
        marker="if (!xdg_toplevel_ && !antidetect_off_desktop())",
    )


def wayland_toplevel_state_off_desktop(tree):
    # Maximize, fullscreen and restore of a window off the desktop apply at
    # once, with the size that the compositor would give.
    source = WAYLAND_HOST + "wayland_toplevel_window.cc"
    tree.insert_after(
        source,
        "  delegate()->OnWindowStateChanged(previous_state, window_state);\n"
        "  if (!weak_this) {\n"
        "    return;\n"
        "  }\n",
        "  if (antidetect_off_desktop()) {\n"
        "    AntidetectConfigure(window_state);\n"
        "    return;\n"
        "  }\n",
        marker="AntidetectConfigure(window_state);",
    )
    tree.replace_once(
        source,
        "void WaylandToplevelWindow::Restore() {\n"
        "  CHECK(xdg_toplevel_, base::NotFatalUntil::M163);\n",
        "void WaylandToplevelWindow::Restore() {\n"
        "  CHECK(xdg_toplevel_ || antidetect_off_desktop(),\n"
        "        base::NotFatalUntil::M163);\n",
        marker="CHECK(xdg_toplevel_ || antidetect_off_desktop(),",
    )


def wayland_children_off_desktop(tree):
    # A menu or a bubble of a window off the desktop gets no role either.
    for name, file, role, shown, hide in (
            ("WaylandPopup", "wayland_popup", "xdg_popup_", "xdg_popup()",
             WAYLAND_HIDE_OFF_DESKTOP),
            ("WaylandBubble", "wayland_bubble", "subsurface_", "subsurface_",
             WAYLAND_BUBBLE_HIDE_OFF_DESKTOP)):
        source = WAYLAND_HOST + file + ".cc"
        tree.insert_after(
            source,
            '#include "ui/ozone/platform/wayland/host/' + file + '.h"\n',
            "\n" + tree.DESKTOP_PRESENCE_INCLUDE,
            marker="antidetect/desktop_presence.h",
        )
        tree.replace_once(
            source,
            "void " + name + "::Show(bool inactive) {\n"
            "  if (" + role + ") {\n"
            "    return;\n"
            "  }\n",
            "void " + name + "::Show(bool inactive) {\n"
            "  if (" + role + " || antidetect_off_desktop()) {\n"
            "    return;\n"
            "  }\n"
            "  if (antidetect::IsOffDesktop()) {\n"
            "    auto weak_this = AsWeakPtr();\n"
            "    UpdateWindowScale(false);\n"
            "    if (weak_this) {\n"
            "      AntidetectSetOffDesktop(true);\n"
            "    }\n"
            "    return;\n"
            "  }\n",
            marker="if (antidetect::IsOffDesktop())",
        )
        tree.insert_after(
            source,
            "void " + name + "::Hide() {\n",
            hide,
            marker="      AntidetectSetOffDesktop(false);\n",
        )
        tree.replace_once(
            source,
            "  return !!" + role + ";\n",
            "  return !!" + role + " || antidetect_off_desktop();\n",
            marker="return !!" + role + " || antidetect_off_desktop();",
        )
        tree.replace_once(
            source,
            "::OnSequencePoint(int64_t seq) {\n"
            "  if (!" + shown + ") {\n",
            "::OnSequencePoint(int64_t seq) {\n"
            "  if (!" + shown + " && !antidetect_off_desktop()) {\n",
            marker="if (!" + shown + " && !antidetect_off_desktop())",
        )
    # A bubble off the desktop takes the activation as a shown one does.
    tree.replace_once(
        WAYLAND_HOST + "wayland_bubble.cc",
        "  if (subsurface_ && activatable_ && parent_window()) {\n",
        "  if ((subsurface_ || antidetect_off_desktop()) && activatable_ &&\n"
        "      parent_window()) {\n",
        marker="if ((subsurface_ || antidetect_off_desktop()) && activatable_",
    )


X11_HOST = "ui/ozone/platform/x11/x11_window"
# The windows of the browser, the active one off the desktop and the
# activation hold of a move to the desktop. One set per browser process.
X11_SHARED_STATE = """\

// Antidetect LW: the windows that move on and off the desktop together.
struct AntidetectWindows {
  std::vector<base::WeakPtr<X11Window>> windows;
  base::WeakPtr<X11Window> active;
  bool holding = false;
  base::WeakPtr<X11Window> holder;
  base::TimeTicks settles;
  base::OneShotTimer settle_timer;
  bool subscribed = false;
  base::CallbackListSubscription presence;
};

AntidetectWindows& Antidetect() {
  static base::NoDestructor<AntidetectWindows> windows;
  return *windows;
}

// The time in which the window manager maps and focuses the windows of a
// move to the desktop.
constexpr base::TimeDelta kAntidetectPlacement = base::Seconds(2);\n"""
X11_REGISTER = """\
  AntidetectWindows& antidetect = Antidetect();
  if (!antidetect.subscribed) {
    antidetect.subscribed = true;
    antidetect.presence = antidetect::AddOffDesktopCallback(
        base::BindRepeating(&X11Window::AntidetectMoveAll));
  }
  std::erase_if(antidetect.windows,
                [](const base::WeakPtr<X11Window>& window) { return !window; });
  antidetect.windows.push_back(weak_ptr_factory_.GetWeakPtr());
\n"""
X11_MOVE = """\

// static
void X11Window::AntidetectMoveAll(bool off) {
  AntidetectWindows& antidetect = Antidetect();
  // The active window maps last, so the window manager focuses it last.
  std::vector<base::WeakPtr<X11Window>> order;
  base::WeakPtr<X11Window> active;
  for (const auto& window : antidetect.windows) {
    if (!window || !window->window_mapped_in_client_ ||
        window->antidetect_off_desktop_ == off) {
      continue;
    }
    if (!active && window->IsActive()) {
      active = window;
    } else {
      order.push_back(window);
    }
  }
  if (active) {
    order.push_back(active);
  }
  antidetect.settle_timer.Stop();
  antidetect.holding = !off;
  antidetect.holder = active;
  if (!off) {
    antidetect.settles = base::TimeTicks::Now() + kAntidetectPlacement;
    antidetect.settle_timer.Start(FROM_HERE, kAntidetectPlacement,
                                  base::BindOnce(&X11Window::AntidetectSettle));
  }
  for (const auto& window : order) {
    if (window) {
      window->AntidetectMove(off, window.get() == active.get());
    }
  }
}

void X11Window::AntidetectMove(bool off, bool active) {
  // A menu or a tooltip closes, as at a dismissal by the window manager.
  if (override_redirect_) {
    Hide();
    OnXWindowCloseRequested();
    return;
  }
  if (off) {
    // Maximize() and SetFullscreen() keep the bounds before them there.
    antidetect_normal_bounds_ = restored_bounds_in_pixels_;
    antidetect_off_desktop_ = true;
    antidetect_active_ = active;
    if (active) {
      Antidetect().active = weak_ptr_factory_.GetWeakPtr();
    }
    CancelResize();
    const gfx::Rect shown_bounds = GetBoundsInPixels();
    connection_->WithdrawWindow(xwindow_);
    antidetect_off_bounds_ = shown_bounds;
    if (IsMaximized() || IsFullscreen()) {
      // A window manager can give a window that it lets go its normal size.
      AntidetectConfigureWindow(shown_bounds);
      SetBoundsWithWmSync(shown_bounds);
    }
    map_pending_ = false;
    connection_->Flush();
    return;
  }
  if (IsMinimized()) {
    // A person who shows the window wants to see it.
    base::flat_set<x11::Atom> properties = window_properties_;
    properties.erase(connection_->GetAtom("_NET_WM_STATE_HIDDEN"));
    UpdateWindowProperties(properties);
  }
  // The withdrawn window maps at its own place, not at the frame origin that
  // the X server gave it.
  const gfx::Rect shown_bounds = GetBoundsInPixels();
  antidetect_off_desktop_ = false;
  antidetect_off_bounds_ = gfx::Rect();
  has_window_focus_ = false;
  has_pointer_focus_ = false;
  AntidetectConfigureWindow(shown_bounds);
  const bool restorable = AntidetectPlaceNormalBounds();
  Map(/*inactive=*/!active);
  if (restorable) {
    // The window manager gives the size of the state back, so the page reads
    // that size until then.
    SetBoundsWithWmSync(shown_bounds);
  }
  if (active) {
    Activate();
  }
  // The GPU process can skip the first frame after the map, so the window
  // draws once more.
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&X11Window::AntidetectRedraw,
                     weak_ptr_factory_.GetWeakPtr()),
      base::Milliseconds(200));
}

bool X11Window::AntidetectPlaceNormalBounds() {
  if ((!IsMaximized() && !IsFullscreen()) ||
      antidetect_normal_bounds_.IsEmpty()) {
    return false;
  }
  // The window manager takes the size at the map as the one to restore. The
  // window maps with no shadow margin in this state.
  gfx::Rect bounds = antidetect_normal_bounds_;
  bounds.Inset(platform_window_delegate_->ConvertInsetsToPixels(
      platform_window_delegate_->CalculateInsetsInDIP(
          PlatformWindowState::kNormal)));
  AntidetectConfigureWindow(bounds);
  return true;
}

void X11Window::AntidetectConfigureWindow(const gfx::Rect& bounds) {
  x11::ConfigureWindowRequest request{.window = xwindow_};
  request.x = bounds.x();
  request.y = bounds.y();
  request.width = std::max(1, bounds.width());
  request.height = std::max(1, bounds.height());
  connection_->ConfigureWindow(request);
}

gfx::Rect X11Window::AntidetectStateBounds(PlatformWindowState state) {
  gfx::Rect bounds = antidetect_normal_bounds_;
  if (state == PlatformWindowState::kFullScreen && x11_extension_delegate_) {
    bounds = x11_extension_delegate_->GetGuessedFullScreenSizeInPx();
  } else if (state == PlatformWindowState::kMaximized) {
    const display::Display display =
        display::Screen::Get()->GetDisplayMatching(GetBoundsInDIP());
    bounds = gfx::ScaleToRoundedRect(display.work_area(),
                                     display.device_scale_factor());
  }
  return bounds.IsEmpty() ? GetBoundsInPixels() : bounds;
}

void X11Window::AntidetectSetState(PlatformWindowState state) {
  const bool fullscreen = state == PlatformWindowState::kFullScreen;
  const gfx::Rect old_bounds = GetBoundsInPixels();
  if (!IsMaximized() && !IsFullscreen()) {
    antidetect_normal_bounds_ = old_bounds;
  }
  CancelResize();
  if (fullscreen || IsFullscreen()) {
    // The caller of SetFullscreen() knows this change already.
    state_ = state;
  }
  base::flat_set<x11::Atom> properties = window_properties_;
  const auto set = [&](const char* name, bool on) {
    if (on) {
      properties.insert(connection_->GetAtom(name));
    } else {
      properties.erase(connection_->GetAtom(name));
    }
  };
  set("_NET_WM_STATE_FULLSCREEN", fullscreen);
  if (!fullscreen) {
    // A window that leaves fullscreen is maximized again when it was before.
    const bool maximized = state == PlatformWindowState::kMaximized;
    set("_NET_WM_STATE_MAXIMIZED_VERT", maximized);
    set("_NET_WM_STATE_MAXIMIZED_HORZ", maximized);
  }
  auto weak_this = weak_ptr_factory_.GetWeakPtr();
  UpdateWindowProperties(properties);
  if (!weak_this) {
    return;
  }
  const gfx::Rect bounds = AntidetectStateBounds(state);
  restored_bounds_in_pixels_ =
      state == PlatformWindowState::kNormal ? gfx::Rect()
      : fullscreen && IsMaximized()
          ? AntidetectStateBounds(PlatformWindowState::kMaximized)
          : antidetect_normal_bounds_;
  UpdateDecorationInsets();
  AntidetectConfigureWindow(bounds);
  SetBoundsWithWmSync(bounds);
  ResetWindowRegion();
  platform_window_delegate_->OnBoundsChanged(
      {old_bounds.origin() != bounds.origin()});
}

void X11Window::AntidetectRedraw() {
  OnXWindowDamageEvent(gfx::Rect(GetBoundsInPixels().size()));
}

void X11Window::AntidetectTakeActive() {
  base::WeakPtr<X11Window>& active = Antidetect().active;
  if (!activatable_ || override_redirect_ || antidetect_active_) {
    return;
  }
  auto weak_this = weak_ptr_factory_.GetWeakPtr();
  if (active && active.get() != this && active->antidetect_active_ &&
      active->antidetect_off_desktop_) {
    active->antidetect_active_ = false;
    active->OnXWindowIsActiveChanged(false);
  }
  if (weak_this) {
    active = weak_this;
    antidetect_active_ = true;
    OnXWindowIsActiveChanged(true);
  }
}

// static
void X11Window::AntidetectEndHold(X11Window* except) {
  AntidetectWindows& antidetect = Antidetect();
  const base::WeakPtr<X11Window> holder = antidetect.holder;
  antidetect.holding = false;
  antidetect.holder = nullptr;
  antidetect.settle_timer.Stop();
  const std::vector<base::WeakPtr<X11Window>> windows = antidetect.windows;
  for (const auto& window : windows) {
    if (!window || window.get() == except) {
      continue;
    }
    const bool held = window.get() == holder.get();
    if (window->IsActive() != held) {
      window->OnXWindowIsActiveChanged(!held);
    }
  }
}

// static
void X11Window::AntidetectSettle() {
  // A window that the person focused during the placement takes the
  // activation now. With no focused window the hold stays.
  for (const auto& window : Antidetect().windows) {
    if (window && window->has_window_focus_ &&
        !window->antidetect_off_desktop_) {
      AntidetectEndHold(nullptr);
      return;
    }
  }
}\n"""
# The start of IsActive(): a window off the desktop, then the hold.
X11_IS_ACTIVE = """\
  if (antidetect_off_desktop_) {
    return antidetect_active_;
  }
  if (Antidetect().holding) {
    return Antidetect().holder.get() == this;
  }\n"""


def x11_windows_off_desktop(tree):
    # An X11 window leaves the desktop withdrawn, and the client keeps its
    # mapped state. A withdrawn window still takes every frame swap.
    x11_window_header(tree)
    source = X11_HOST + ".cc"
    tree.insert_after(
        source,
        '#include "ui/base/buildflags.h"\n',
        '#include "base/no_destructor.h"\n'
        '#include "base/task/single_thread_task_runner.h"\n'
        '#include "base/time/time.h"\n'
        '#include "base/timer/timer.h"\n'
        + tree.DESKTOP_PRESENCE_INCLUDE,
        marker="antidetect/desktop_presence.h",
    )
    tree.insert_after(
        source,
        "namespace ui {\nnamespace {\n",
        X11_SHARED_STATE,
        marker="struct AntidetectWindows",
    )
    tree.replace_once(
        source,
        "  // Set a class property key, which allows |this| to be used for interactive\n",
        X11_REGISTER
        + "  // Set a class property key, which allows |this| to be used for interactive\n",
        marker="antidetect.windows.push_back(",
    )
    tree.replace_once(
        source,
        "  if (window_mapped_in_client_) {\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  Map(inactive);\n"
        "}\n",
        "  if (window_mapped_in_client_) {\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  if (antidetect::IsOffDesktop()) {\n"
        "    antidetect_off_desktop_ = true;\n"
        "    antidetect_active_ = false;\n"
        "    window_mapped_in_client_ = true;\n"
        "    if (!inactive) {\n"
        "      AntidetectTakeActive();\n"
        "    }\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  Map(inactive);\n"
        "}\n"
        + X11_MOVE,
        marker="X11Window::AntidetectMoveAll(bool off)",
    )
    x11_window_state_off_desktop(tree)
    x11_window_activation_off_desktop(tree)
    x11_window_place_off_desktop(tree)


def x11_window_place_off_desktop(tree):
    # Off the desktop the window reads and keeps the bounds it had or was given.
    source = X11_HOST + ".cc"
    tree.replace_once(
        source,
        "gfx::Rect X11Window::GetBoundsInPixels() const {\n"
        "  return bounds_wm_sync_ || !geometry_cache_ ? last_set_bounds_px_\n",
        "gfx::Rect X11Window::GetBoundsInPixels() const {\n"
        "  if (antidetect_off_desktop_ && !antidetect_off_bounds_.IsEmpty()) {\n"
        "    return bounds_wm_sync_ ? last_set_bounds_px_ : antidetect_off_bounds_;\n"
        "  }\n"
        "  return bounds_wm_sync_ || !geometry_cache_ ? last_set_bounds_px_\n",
        marker="return bounds_wm_sync_ ? last_set_bounds_px_ : antidetect_off_bounds_;",
    )
    tree.replace_once(
        source,
        "void X11Window::SetBoundsWithWmSync(const gfx::Rect& bounds_px) {\n"
        "  last_set_bounds_px_ = bounds_px;\n",
        "void X11Window::SetBoundsWithWmSync(const gfx::Rect& bounds_px) {\n"
        "  if (antidetect_off_desktop_) {\n"
        "    antidetect_off_bounds_ = bounds_px;\n"
        "  }\n"
        "  last_set_bounds_px_ = bounds_px;\n",
        marker="    antidetect_off_bounds_ = bounds_px;\n",
    )


def x11_window_header(tree):
    tree.insert_after(
        X11_HOST + ".h",
        '#include "base/cancelable_callback.h"\n',
        '#include "base/callback_list.h"\n',
        marker="base/callback_list.h",
    )
    tree.insert_after(
        X11_HOST + ".h",
        "  void Map(bool inactive = false);\n",
        "  // Antidetect LW: takes every window off the desktop or puts it back.\n"
        "  // The delegates read no change of visibility, state or activation.\n"
        "  static void AntidetectMoveAll(bool off);\n"
        "  void AntidetectMove(bool off, bool active);\n"
        "  void AntidetectRedraw();\n"
        "  // Applies a state request of a window off the desktop, with the size\n"
        "  // that the window manager would give.\n"
        "  void AntidetectSetState(PlatformWindowState state);\n"
        "  gfx::Rect AntidetectStateBounds(PlatformWindowState state);\n"
        "  void AntidetectConfigureWindow(const gfx::Rect& bounds);\n"
        "  // Gives a maximized or fullscreen window its normal size before the\n"
        "  // map. False when there is none to give.\n"
        "  bool AntidetectPlaceNormalBounds();\n"
        "  // Makes this the active window of the windows off the desktop.\n"
        "  void AntidetectTakeActive();\n"
        "  // Ends the activation hold of a move to the desktop. Each window but\n"
        "  // `except` reports its real activation.\n"
        "  static void AntidetectEndHold(X11Window* except);\n"
        "  static void AntidetectSettle();\n",
        marker="void AntidetectMove(",
    )
    tree.insert_after(
        X11_HOST + ".h",
        "  bool map_pending_ = false;\n",
        "\n"
        "  bool antidetect_off_desktop_ = false;\n"
        "  bool antidetect_active_ = false;\n"
        "  // The bounds with no maximize and no fullscreen, kept off the desktop.\n"
        "  gfx::Rect antidetect_normal_bounds_;\n"
        "  // The bounds off the desktop. A withdrawn window sits at the frame\n"
        "  // origin of the window manager, 16, 10 px off on KWin (2026-12-18).\n"
        "  gfx::Rect antidetect_off_bounds_;\n",
        marker="antidetect_off_desktop_",
    )


def x11_window_state_off_desktop(tree):
    source = X11_HOST + ".cc"
    tree.insert_after(
        source,
        "void X11Window::Hide() {\n"
        "  if (!window_mapped_in_client_) {\n"
        "    return;\n"
        "  }\n",
        "  if (antidetect_off_desktop_) {\n"
        "    const bool was_active = antidetect_active_;\n"
        "    antidetect_off_desktop_ = false;\n"
        "    antidetect_active_ = false;\n"
        "    window_mapped_in_client_ = false;\n"
        "    if (was_active) {\n"
        "      // Another window off the desktop takes the activation, as a\n"
        "      // window manager gives it to another window.\n"
        "      OnXWindowIsActiveChanged(false);\n"
        "      for (const auto& window : Antidetect().windows) {\n"
        "        if (window && window.get() != this &&\n"
        "            window->antidetect_off_desktop_) {\n"
        "          window->AntidetectTakeActive();\n"
        "          break;\n"
        "        }\n"
        "      }\n"
        "    }\n"
        "    return;\n"
        "  }\n",
        marker="window->AntidetectTakeActive();\n          break;",
    )
    # The window manager ignores a state request of a withdrawn window, so the
    # client applies it with its size, and the next map carries it.
    tree.insert_after(
        source,
        "  CHECK_EQ(target_display_id, display::kInvalidDisplayId,\n"
        "           base::NotFatalUntil::M163);\n",
        "  if (antidetect_off_desktop_) {\n"
        "    AntidetectSetState(fullscreen      ? PlatformWindowState::kFullScreen\n"
        "                       : IsMaximized() ? PlatformWindowState::kMaximized\n"
        "                                       : PlatformWindowState::kNormal);\n"
        "    return;\n"
        "  }\n",
        marker="AntidetectSetState(fullscreen ",
    )
    # A window that starts maximized gets its normal size after the state.
    tree.insert_after(
        source,
        "void X11Window::SetRestoredBoundsInDIP(const gfx::Rect& bounds) {\n"
        "  restored_bounds_in_pixels_ =\n"
        "      platform_window_delegate_->ConvertRectToPixels(bounds);\n",
        "  if (antidetect_off_desktop_) {\n"
        "    antidetect_normal_bounds_ = restored_bounds_in_pixels_;\n"
        "  }\n",
        marker="antidetect_normal_bounds_ = restored_bounds_in_pixels_;\n  }\n",
    )
    tree.insert_after(
        source,
        "void X11Window::SetWMStateMaximize(bool maximize) {\n",
        "  if (antidetect_off_desktop_) {\n"
        "    AntidetectSetState(maximize ? PlatformWindowState::kMaximized\n"
        "                                : PlatformWindowState::kNormal);\n"
        "    return;\n"
        "  }\n",
        marker="AntidetectSetState(maximize ",
    )
    tree.replace_once(
        source,
        "  if (window_mapped_in_client_) {\n"
        "    ui::SetWMSpecState(xwindow_, enabled, state1, state2);\n",
        "  if (window_mapped_in_client_ && !antidetect_off_desktop_) {\n"
        "    ui::SetWMSpecState(xwindow_, enabled, state1, state2);\n",
        marker="if (window_mapped_in_client_ && !antidetect_off_desktop_) {",
    )
    tree.insert_after(
        source,
        "void X11Window::MaybeUpdateOcclusionState() {\n",
        "  if (antidetect_off_desktop_) {\n"
        "    return;\n"
        "  }\n",
        marker="MaybeUpdateOcclusionState() {\n  if (antidetect_off_desktop_)",
    )
    tree.insert_after(
        source,
        "void X11Window::OnWMStateUpdated() {\n",
        "  // The window manager clears the state of a withdrawn window.\n"
        "  if (antidetect_off_desktop_) {\n"
        "    return;\n"
        "  }\n",
        marker="clears the state of a withdrawn window",
    )


def x11_window_activation_off_desktop(tree):
    source = X11_HOST + ".cc"
    # The window keeps its own pointer state, and the page reads no crossing.
    tree.insert_after(
        source,
        "  auto& current_xevent = *connection_->dispatching_event();\n",
        "\n"
        "  if (current_xevent.As<x11::CrossingEvent>() &&\n"
        "      (antidetect_off_desktop_ ||\n"
        "       base::TimeTicks::Now() < Antidetect().settles)) {\n"
        "    HandleEvent(current_xevent);\n"
        "    return POST_DISPATCH_STOP_PROPAGATION;\n"
        "  }\n",
        marker="base::TimeTicks::Now() < Antidetect().settles",
    )
    tree.insert_after(
        source,
        "  if (!IsVisible() || !activatable_) {\n"
        "    return;\n"
        "  }\n",
        "  if (antidetect_off_desktop_) {\n"
        "    AntidetectTakeActive();\n"
        "    return;\n"
        "  }\n",
        marker="  if (antidetect_off_desktop_) {\n    AntidetectTakeActive();\n",
    )
    tree.insert_after(
        source,
        "bool X11Window::IsActive() const {\n",
        X11_IS_ACTIVE,
        marker="return Antidetect().holder.get() == this;",
    )
    tree.insert_after(
        source,
        "void X11Window::AfterActivationStateChanged() {\n",
        "  // The window that the window manager focuses ends the hold of a move.\n"
        "  AntidetectWindows& antidetect = Antidetect();\n"
        "  if (antidetect.holding && has_window_focus_ &&\n"
        "      !antidetect_off_desktop_ &&\n"
        "      (antidetect.holder.get() == this ||\n"
        "       base::TimeTicks::Now() >= antidetect.settles)) {\n"
        "    AntidetectEndHold(this);\n"
        "  }\n",
        marker="AntidetectEndHold(this);",
    )


VIZ_DEVICES = "components/viz/service/display_embedder/"
VIZ_OFF_INCLUDE = ('#include "components/viz/service/display_embedder/'
                   'antidetect_off_desktop.h"\n')
GPU_SERVICE_IMPL = "components/viz/service/gl/gpu_service_impl"


def x11_frames_off_desktop(tree):
    # An X server paces a withdrawn window at about 57 frames per second. Off
    # the desktop the output device draws each frame and presents none.
    for name in ("antidetect_off_desktop.cc", "antidetect_off_desktop.h"):
        tree.copy_override(VIZ_DEVICES + name, VIZ_DEVICES + name)
    tree.insert_after(
        "components/viz/service/BUILD.gn",
        '    "display_embedder/skia_output_device_gl.h",\n',
        '    "display_embedder/antidetect_off_desktop.cc",\n'
        '    "display_embedder/antidetect_off_desktop.h",\n',
        marker="antidetect_off_desktop.cc",
    )
    x11_present_off_desktop(tree)
    gpu_service_off_desktop(tree)


def x11_present_off_desktop(tree):
    gl = VIZ_DEVICES + "skia_output_device_gl.cc"
    vulkan = VIZ_DEVICES + "skia_output_device_vulkan.cc"
    tree.insert_after(
        gl,
        '#include "components/viz/service/display_embedder/skia_output_device_gl.h"\n',
        VIZ_OFF_INCLUDE,
        marker="antidetect_off_desktop.h",
    )
    tree.replace_once(
        gl,
        "  auto data = std::move(frame.data);\n",
        "  if (AntidetectOffDesktop()) {\n"
        "    DoFinishSwapBuffers(\n"
        "        surface_size, std::move(frame),\n"
        "        gfx::SwapCompletionResult(gfx::SwapResult::SWAP_ACK));\n"
        "    std::move(feedback).Run(gfx::PresentationFeedback(\n"
        "        base::TimeTicks::Now(), base::TimeDelta(), /*flags=*/0));\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  auto data = std::move(frame.data);\n",
        marker="if (AntidetectOffDesktop())",
    )
    tree.insert_after(
        vulkan,
        '#include "components/viz/service/display_embedder/skia_output_device_vulkan.h"\n',
        VIZ_OFF_INCLUDE,
        marker="antidetect_off_desktop.h",
    )
    tree.replace_once(
        vulkan,
        "  if (!rect.IsEmpty()) [[likely]] {\n",
        "  // Off the desktop the next frame draws into the same image.\n"
        "  if (!rect.IsEmpty() && !AntidetectOffDesktop()) [[likely]] {\n",
        marker="!AntidetectOffDesktop()",
    )


def gpu_service_off_desktop(tree):
    tree.insert_after(
        "services/viz/privileged/mojom/gl/gpu_service.mojom",
        "  OnForegrounded();\n",
        "\n"
        "  // Antidetect LW: the X11 windows of the browser left the desktop or\n"
        "  // come back to it.\n"
        "  AntidetectSetOffDesktop(bool off);\n",
        marker="AntidetectSetOffDesktop(",
    )
    tree.insert_after(
        GPU_SERVICE_IMPL + ".h",
        "  void OnForegrounded() override;\n",
        "  void AntidetectSetOffDesktop(bool off) override;\n",
        marker="AntidetectSetOffDesktop(",
    )
    tree.insert_after(
        GPU_SERVICE_IMPL + ".cc",
        '#include "components/viz/service/gl/gpu_service_impl.h"\n',
        VIZ_OFF_INCLUDE,
        marker="antidetect_off_desktop.h",
    )
    tree.replace_once(
        GPU_SERVICE_IMPL + ".cc",
        "void GpuServiceImpl::DestroyAllChannels() {\n",
        "void GpuServiceImpl::AntidetectSetOffDesktop(bool off) {\n"
        "  AntidetectOffDesktop() = off;\n"
        "}\n"
        "\n"
        "void GpuServiceImpl::DestroyAllChannels() {\n",
        marker="GpuServiceImpl::AntidetectSetOffDesktop",
    )
    for name in ("gpu_off_desktop.cc", "gpu_off_desktop.h"):
        tree.copy_override("content/browser/antidetect/" + name,
                           "content/browser/antidetect/" + name)
    tree.insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/gpu_off_desktop.cc",\n    "antidetect/gpu_off_desktop.h",\n',
        marker="antidetect/gpu_off_desktop.cc",
    )
    tree.insert_after(
        tree.GPU_PROCESS_HOST,
        '#include "content/browser/gpu/gpu_process_host.h"\n',
        '#include "content/browser/antidetect/gpu_off_desktop.h"\n',
        marker="antidetect/gpu_off_desktop.h",
    )
    tree.insert_after(
        tree.GPU_PROCESS_HOST,
        "  cmd_line->CopySwitchesFrom(browser_command_line, kSwitchNames);\n",
        "  antidetect::AppendGpuOffDesktop(*cmd_line);\n",
        marker="antidetect::AppendGpuOffDesktop(",
    )


def dialogs_wait_for_desktop(tree):
    # A file, print or color dialog is a window of GTK or of the desktop
    # portal. Every one of them opens through these three portal classes, also
    # with no portal on the host, so each waits there for the return.
    file_dialog_waits_for_desktop(tree)
    portal_call_waits_for_desktop(
        tree, "components/printing/common/print_dialog_linux_portal.cc",
        '#include "ui/aura/window_tree_host.h"\n',
        "                                               uint32_t version) {\n"
        "  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);\n",
        "  // The dialog is cancelled below when its window is gone by then.\n",
        "PrintDialogLinuxPortal::OnPortalAvailable",
        "has_selection, version")
    portal_call_waits_for_desktop(
        tree, "chrome/browser/ui/views/eye_dropper/eye_dropper_portal.cc",
        '#include "ui/aura/window_tree_host.h"\n',
        "void EyeDropperPortal::OnPortalServiceStarted(uint32_t version) {\n"
        "  if (version == 0) {\n"
        "    listener_->ColorSelectionCanceled();\n"
        "    return;\n"
        "  }\n",
        "\n",
        "EyeDropperPortal::OnPortalServiceStarted",
        "version",
        factory="weak_ptr_factory_")


def portal_call_waits_for_desktop(tree, source, include, anchor, comment,
                                  method, arguments, factory="weak_factory_"):
    tree.insert_after(source, include, tree.DESKTOP_PRESENCE_INCLUDE,
                      marker="antidetect/desktop_presence.h")
    tree.insert_after(
        source,
        anchor,
        comment +
        "  if (ui::antidetect::IsOffDesktop()) {\n"
        "    ui::antidetect::RunOnDesktop(\n"
        "        base::BindOnce(&" + method + ",\n"
        "                       " + factory + ".GetWeakPtr(), " + arguments +
        "));\n"
        "    return;\n"
        "  }\n",
        marker="ui::antidetect::RunOnDesktop(",
    )


FILE_DIALOG = "ui/shell_dialogs/select_file_dialog_linux_portal"
FILE_DIALOG_HOLD = """\
  if (antidetect::IsOffDesktop()) {
    antidetect::RunOnDesktop(base::BindOnce(
        &SelectFileDialogLinuxPortal::AntidetectOpenHeld,
        weak_factory_.GetWeakPtr(), /*owned=*/!!host_,
        base::BindOnce(&SelectFileDialogLinuxPortal::OnPortalAvailable,
                       weak_factory_.GetWeakPtr(), std::move(title),
                       std::move(default_path), std::move(default_extension),
                       std::move(caller), version)));
    return;
  }
\n"""


def file_dialog_waits_for_desktop(tree):
    source = FILE_DIALOG + ".cc"
    tree.insert_after(
        FILE_DIALOG + ".h",
        "                         std::optional<GURL> caller,\n"
        "                         uint32_t version);\n",
        "\n"
        "  // Antidetect LW: opens a dialog that waited off the desktop. A dialog\n"
        "  // whose window closed meanwhile is cancelled.\n"
        "  void AntidetectOpenHeld(bool owned, base::OnceClosure open);\n",
        marker="void AntidetectOpenHeld(",
    )
    tree.insert_after(
        source,
        '#include "ui/aura/window_tree_host.h"\n',
        tree.DESKTOP_PRESENCE_INCLUDE,
        marker="antidetect/desktop_presence.h",
    )
    tree.replace_once(
        source,
        "    uint32_t version) {\n"
        "  if (version < kXdgPortalRequiredVersion) {\n",
        "    uint32_t version) {\n"
        + FILE_DIALOG_HOLD +
        "  if (version < kXdgPortalRequiredVersion) {\n",
        marker="/*owned=*/!!host_,",
    )
    tree.replace_once(
        source,
        "bool SelectFileDialogLinuxPortal::HasMultipleFileTypeChoicesImpl() {\n",
        "void SelectFileDialogLinuxPortal::AntidetectOpenHeld(\n"
        "    bool owned,\n"
        "    base::OnceClosure open) {\n"
        "  if (owned && !host_) {\n"
        "    CancelOpenOnInvoker();\n"
        "    return;\n"
        "  }\n"
        "  std::move(open).Run();\n"
        "}\n"
        "\n"
        "bool SelectFileDialogLinuxPortal::HasMultipleFileTypeChoicesImpl() {\n",
        marker="SelectFileDialogLinuxPortal::AntidetectOpenHeld(\n",
    )


def integrate(tree):
    x11_frames_off_desktop(tree)
    wayland_frames_off_desktop(tree)
    wayland_windows_off_desktop(tree)
    x11_windows_off_desktop(tree)
    dialogs_wait_for_desktop(tree)
