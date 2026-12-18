"""The window edits that take a Windows browser off the desktop and put it back.

integrate(tree) runs from integrate.py, which passes itself as `tree`. Off the
desktop each top-level window is cloaked, out of the taskbar and Alt+Tab, and
its activation lives in DesktopPresenceWin. The native occlusion tracker reads
a window that this process cloaked as visible.
"""

VIEWS_WIN = "ui/views/win/"
HANDLER = VIEWS_WIN + "hwnd_message_handler"
PRESENCE_WIN = "antidetect/desktop_presence_win"


def views_presence_files(tree):
    for ext in (".h", ".cc"):
        tree.copy_override("ui/views/win/" + PRESENCE_WIN + ext,
                           VIEWS_WIN + PRESENCE_WIN + ext)
    for ext in (".h", ".cc"):
        tree.insert_after(
            "ui/views/BUILD.gn",
            '      "win/fullscreen_handler' + ext + '",\n',
            '      "win/' + PRESENCE_WIN + ext + '",\n',
            marker='"win/' + PRESENCE_WIN + ext + '"',
        )


def handler_header(tree):
    header = HANDLER + ".h"
    tree.insert_after(
        header,
        '#include "ui/views/win/user_resize_move_detector.h"\n',
        '#include "ui/views/win/' + PRESENCE_WIN + '.h"\n',
        marker=PRESENCE_WIN + ".h",
    )
    tree.insert_after(
        header,
        "  friend class ::views::test::DesktopWindowTreeHostWinTestApi;\n",
        "  friend class antidetect::DesktopPresenceWin;\n",
        marker="friend class antidetect::DesktopPresenceWin;",
    )
    tree.insert_after(
        header,
        "  // Returns true if the message handler is pending deletion.\n"
        "  bool IsDestroyed() const;\n",
        "\n"
        "  // Antidetect LW: the state of the window off the desktop.\n"
        "  antidetect::DesktopPresenceWin antidetect_presence_{this};\n",
        marker="antidetect_presence_{this}",
    )


def handler_show_and_activation(tree):
    source = HANDLER + ".cc"
    tree.replace_once(
        source,
        "  // Create the platform window.\n"
        "  WindowImpl::Init(parent, bounds);\n",
        "  // Create the platform window.\n"
        "  WindowImpl::Init(parent, bounds);\n"
        "  antidetect_presence_.OnCreated();\n",
        marker="antidetect_presence_.OnCreated();",
    )
    tree.replace_once(
        source,
        "  if (native_show_state == SW_SHOWNORMAL ||\n"
        "      native_show_state == SW_SHOWMAXIMIZED) {\n"
        "    Activate();\n"
        "  }\n",
        "  if (antidetect_presence_.off()) {\n"
        "    antidetect_presence_.AfterShow(show_state);\n"
        "  } else if (native_show_state == SW_SHOWNORMAL ||\n"
        "             native_show_state == SW_SHOWMAXIMIZED) {\n"
        "    Activate();\n"
        "  }\n",
        marker="antidetect_presence_.AfterShow(show_state);",
    )
    tree.insert_after(
        source,
        "void HWNDMessageHandler::Activate() {\n",
        "  if (antidetect_presence_.off()) {\n"
        "    if (IsMinimized()) {\n"
        "      ::ShowWindow(hwnd(), SW_SHOWNOACTIVATE);\n"
        "    }\n"
        "    antidetect_presence_.TakeActive();\n"
        "    return;\n"
        "  }\n",
        marker="antidetect_presence_.TakeActive();",
    )
    tree.insert_after(
        source,
        "void HWNDMessageHandler::Deactivate() {\n",
        "  if (antidetect_presence_.off()) {\n"
        "    antidetect_presence_.DropActive();\n"
        "    return;\n"
        "  }\n",
        marker="antidetect_presence_.DropActive();",
    )
    tree.replace_once(
        source,
        "bool HWNDMessageHandler::IsActive() const {\n"
        "  return ::GetActiveWindow() == hwnd();\n",
        "bool HWNDMessageHandler::IsActive() const {\n"
        "  if (std::optional<bool> active = antidetect_presence_.Active()) {\n"
        "    return *active;\n"
        "  }\n"
        "  return ::GetActiveWindow() == hwnd();\n",
        marker="antidetect_presence_.Active()",
    )
    tree.insert_after(
        source,
        "void HWNDMessageHandler::FlashFrame(bool flash) {\n",
        "  if (antidetect_presence_.off()) {\n"
        "    return;\n"
        "  }\n",
        marker="FlashFrame(bool flash) {\n  if (antidetect_presence_.off())",
    )


def handler_messages(tree):
    source = HANDLER + ".cc"
    tree.replace_once(
        source,
        "  if (message == WM_ACTIVATE && IsTopLevelWindow(window)) {\n",
        "  if (message == WM_ACTIVATE && IsTopLevelWindow(window) &&\n"
        "      antidetect_presence_.OnActivateMessage(LOWORD(w_param) !=\n"
        "                                             WA_INACTIVE)) {\n",
        marker="antidetect_presence_.OnActivateMessage(",
    )
    tree.insert_after(
        source,
        '  TRACE_EVENT0("ui", "HWNDMessageHandler::OnWindowPosChanging");\n',
        "\n"
        "  antidetect_presence_.OnWindowPosChanging(window_pos);\n",
        marker="antidetect_presence_.OnWindowPosChanging(window_pos);",
    )
    tree.replace_once(
        source,
        "  } else if (window_pos->flags & SWP_HIDEWINDOW) {\n"
        "    delegate_->HandleVisibilityChanged(false);\n"
        "  }\n",
        "  } else if (window_pos->flags & SWP_HIDEWINDOW) {\n"
        "    delegate_->HandleVisibilityChanged(false);\n"
        "    if (!IsDestroyed()) {\n"
        "      antidetect_presence_.OnHidden();\n"
        "    }\n"
        "  }\n",
        marker="antidetect_presence_.OnHidden();",
    )
    tree.replace_once(
        source,
        "                                                     bool track_mouse) {\n"
        "  // Ignore system generated mouse messages while the pen is active over the\n",
        "                                                     bool track_mouse) {\n"
        "  if (antidetect_presence_.DropsMouseMessage(message)) {\n"
        "    return 0;\n"
        "  }\n"
        "\n"
        "  // Ignore system generated mouse messages while the pen is active over the\n",
        marker="antidetect_presence_.DropsMouseMessage(message)",
    )


OCCLUSION = "ui/aura/native_window_occlusion_tracker_win.cc"


def occlusion_visible_off_desktop(tree):
    # A cloaked window reads as occluded in stock code, and its page as
    # hidden. A lock of the screen or a display off does not hide it either.
    tree.insert_after(
        OCCLUSION,
        '#include "ui/aura/window_tree_host.h"\n',
        tree.DESKTOP_PRESENCE_INCLUDE,
        marker="antidetect/desktop_presence.h",
    )
    tree.insert_after(
        OCCLUSION,
        "NativeWindowOcclusionTrackerWin* g_tracker = nullptr;\n",
        "\n"
        "// Antidetect LW: true for a window that this process cloaked, and that\n"
        "// no virtual desktop of the shell cloaks.\n"
        "bool IsCloakedByThisProcess(HWND hwnd) {\n"
        "  DWORD cloaked = 0;\n"
        "  return SUCCEEDED(::DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked,\n"
        "                                           sizeof(cloaked))) &&\n"
        "         (cloaked & DWM_CLOAKED_APP) && !(cloaked & DWM_CLOAKED_SHELL);\n"
        "}\n",
        marker="bool IsCloakedByThisProcess(HWND hwnd)",
    )
    tree.replace_once(
        OCCLUSION,
        "    root_window_pair.second.on_current_workspace =\n"
        "        IsWindowOnCurrentVirtualDesktop(hwnd);\n",
        "    if (IsCloakedByThisProcess(hwnd)) {\n"
        "      root_window_pair.second.on_current_workspace = true;\n"
        "      root_window_pair.second.occlusion_state =\n"
        "          ::IsIconic(hwnd) ? Window::OcclusionState::HIDDEN\n"
        "                           : Window::OcclusionState::VISIBLE;\n"
        "      should_unregister_event_hooks = false;\n"
        "      continue;\n"
        "    }\n"
        "    root_window_pair.second.on_current_workspace =\n"
        "        IsWindowOnCurrentVirtualDesktop(hwnd);\n",
        marker="if (IsCloakedByThisProcess(hwnd)) {",
    )
    tree.replace_once(
        OCCLUSION,
        "    if (screen_locked_ || !display_on_) {\n",
        "    if ((screen_locked_ || !display_on_) &&\n"
        "        !ui::antidetect::IsOffDesktop()) {\n",
        marker="!ui::antidetect::IsOffDesktop()) {\n      occl_state",
    )
    tree.insert_after(
        OCCLUSION,
        "void NativeWindowOcclusionTrackerWin::MarkNonIconicWindowsOccluded() {\n",
        "  if (ui::antidetect::IsOffDesktop()) {\n"
        "    return;\n"
        "  }\n",
        marker="MarkNonIconicWindowsOccluded() {\n  if (ui::antidetect::IsOffDesktop())",
    )


def on_screen_reads(tree):
    # Two readers of the cloak take a cloaked window for one on another
    # virtual desktop.
    widget = "ui/views/widget/desktop_aura/desktop_native_widget_aura.cc"
    tree.insert_after(
        widget,
        '#include "ui/base/win/shell.h"\n',
        tree.DESKTOP_PRESENCE_INCLUDE,
        marker="antidetect/desktop_presence.h",
    )
    tree.replace_once(
        widget,
        "  if (gfx::IsWindowCloaked(host->GetAcceleratedWidget())) {\n",
        "  if (!ui::antidetect::IsOffDesktop() &&\n"
        "      gfx::IsWindowCloaked(host->GetAcceleratedWidget())) {\n",
        marker="!ui::antidetect::IsOffDesktop() &&\n      gfx::IsWindowCloaked",
    )
    view = "chrome/browser/ui/views/frame/browser_view.cc"
    tree.insert_after(
        view,
        '#include "ui/base/accelerators/accelerator.h"\n',
        tree.DESKTOP_PRESENCE_INCLUDE,
        marker="antidetect/desktop_presence.h",
    )
    tree.replace_once(
        view,
        "  if (!gfx::IsWindowCloaked(native_win->GetHost()->GetAcceleratedWidget())) {\n",
        "  if (ui::antidetect::IsOffDesktop() ||\n"
        "      !gfx::IsWindowCloaked(native_win->GetHost()->GetAcceleratedWidget())) {\n",
        marker="ui::antidetect::IsOffDesktop() ||\n      !gfx::IsWindowCloaked",
    )


FILE_DIALOG = "ui/shell_dialogs/select_file_dialog_win.cc"
FILE_DIALOG_RUN = (
    "  std::unique_ptr<RunState> run_state = BeginRun(owner);\n"
    "\n"
    "  scoped_refptr<base::SingleThreadTaskRunner> task_runner =\n"
    "      run_state->dialog_task_runner;\n"
    "  task_runner->PostTask(\n"
    "      FROM_HERE,\n"
    "      base::BindOnce(&DoSelectFileOnDialogTaskRunner,\n"
    "                     execute_select_file_callback_, type, title, default_path,\n"
    "                     filter, file_type_index, default_extension, owner,\n"
    "                     base::SingleThreadTaskRunner::GetCurrentDefault(),\n"
    "                     base::BindOnce(&SelectFileDialogImpl::OnSelectFileExecuted,\n"
    "                                    this, type, std::move(run_state))));\n"
    "}\n"
)
FILE_DIALOG_HOLD = (
    "  if (ui::antidetect::IsOffDesktop()) {\n"
    "    antidetect_held_ = base::BindOnce(\n"
    "        &SelectFileDialogImpl::AntidetectRun, base::Unretained(this), type,\n"
    "        title, default_path, std::move(filter), file_type_index,\n"
    "        default_extension, owner);\n"
    "    antidetect_hold_ = ui::antidetect::AddOffDesktopCallback(\n"
    "        base::BindRepeating(&SelectFileDialogImpl::AntidetectOnPresence,\n"
    "                            base::Unretained(this)));\n"
    "    return;\n"
    "  }\n"
    "  AntidetectRun(type, title, default_path, std::move(filter), file_type_index,\n"
    "                default_extension, owner);\n"
    "}\n"
    "\n"
    "void SelectFileDialogImpl::AntidetectOnPresence(bool off) {\n"
    "  if (off || !antidetect_held_) {\n"
    "    return;\n"
    "  }\n"
    "  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(\n"
    "      FROM_HERE, base::BindOnce(&SelectFileDialogImpl::AntidetectRunHeld,\n"
    "                                base::WrapRefCounted(this)));\n"
    "}\n"
    "\n"
    "void SelectFileDialogImpl::AntidetectRunHeld() {\n"
    "  antidetect_hold_ = {};\n"
    "  if (antidetect_held_ && !ui::antidetect::IsOffDesktop()) {\n"
    "    std::move(antidetect_held_).Run();\n"
    "  }\n"
    "}\n"
    "\n"
    "void SelectFileDialogImpl::AntidetectRun(\n"
    "    Type type,\n"
    "    const std::u16string& title,\n"
    "    const base::FilePath& default_path,\n"
    "    std::vector<FileFilterSpec> filter,\n"
    "    int file_type_index,\n"
    "    const base::FilePath::StringType& default_extension,\n"
    "    HWND owner) {\n"
    "  // The listener or the owner can go while the dialog waits.\n"
    "  if (!listener_) {\n"
    "    return;\n"
    "  }\n"
    "  if (owner && !::IsWindow(owner)) {\n"
    "    listener_->FileSelectionCanceled();\n"
    "    return;\n"
    "  }\n"
)


def file_dialog_waits_for_desktop(tree):
    # A file dialog that a page opens off the desktop opens after the move
    # back. It is a window of the shell, and its owner is cloaked.
    tree.insert_after(
        FILE_DIALOG,
        '#include "base/win/registry.h"\n',
        '#include "base/callback_list.h"\n'
        '#include "base/functional/callback.h"\n'
        + tree.DESKTOP_PRESENCE_INCLUDE,
        marker="antidetect/desktop_presence.h",
    )
    tree.insert_after(
        FILE_DIALOG,
        "  bool HasMultipleFileTypeChoicesImpl() override;\n",
        "\n"
        "  // Antidetect LW: the dialog waits while the browser is off the desktop.\n"
        "  void AntidetectOnPresence(bool off);\n"
        "  void AntidetectRunHeld();\n"
        "  void AntidetectRun(Type type,\n"
        "                     const std::u16string& title,\n"
        "                     const base::FilePath& default_path,\n"
        "                     std::vector<FileFilterSpec> filter,\n"
        "                     int file_type_index,\n"
        "                     const base::FilePath::StringType& default_extension,\n"
        "                     HWND owner);\n"
        "  base::OnceClosure antidetect_held_;\n"
        "  base::CallbackListSubscription antidetect_hold_;\n",
        marker="void AntidetectOnPresence(bool off);",
    )
    tree.replace_once(
        FILE_DIALOG,
        FILE_DIALOG_RUN,
        FILE_DIALOG_HOLD + FILE_DIALOG_RUN,
        marker="SelectFileDialogImpl::AntidetectRun(",
    )


SCREEN_WIN = "ui/display/win/screen_win.cc"


def exact_monitor_rate(tree):
    # DEVMODE cuts 59.94 Hz to 59. The cap of a claimed rate
    # (claimed_frame_rate.cc) then reads 60 Hz as above the monitor.
    tree.replace_once(
        SCREEN_WIN,
        "std::vector<internal::DisplayInfo> FindAndRemoveTouchingDisplayInfos(\n",
        "// Antidetect LW: the rate of the active path, as a fraction, else\n"
        "// `whole_hz`.\n"
        "float ExactFrequency(const std::optional<DISPLAYCONFIG_PATH_INFO>& path,\n"
        "                     int whole_hz) {\n"
        "  if (!path || !path->targetInfo.refreshRate.Denominator ||\n"
        "      !path->targetInfo.refreshRate.Numerator) {\n"
        "    return whole_hz;\n"
        "  }\n"
        "  return static_cast<float>(path->targetInfo.refreshRate.Numerator) /\n"
        "         path->targetInfo.refreshRate.Denominator;\n"
        "}\n"
        "\n"
        "std::vector<internal::DisplayInfo> FindAndRemoveTouchingDisplayInfos(\n",
        marker="float ExactFrequency(",
    )
    tree.replace_once(
        SCREEN_WIN,
        "        display_settings.rotation, display_settings.frequency, pixels_per_inch,\n",
        "        display_settings.rotation,\n"
        "        ExactFrequency(path_info, display_settings.frequency), pixels_per_inch,\n",
        marker="ExactFrequency(path_info, display_settings.frequency)",
    )


FRAME_SINKS = "components/viz/common/frame_sinks/"
EXACT_WAKE = FRAME_SINKS + "antidetect_exact_wake_win"


def exact_frame_timer(tree):
    # A claimed rate (--antidetect-frame-rate) draws from DelayBasedTimeSource.
    # presence_mac.py edits the same file for macOS, with other names.
    for ext in (".h", ".cc"):
        tree.copy_override(EXACT_WAKE + ext, EXACT_WAKE + ext)
    tree.insert_after(
        "components/viz/common/BUILD.gn",
        '      "display/use_layered_window.h",\n',
        '      "frame_sinks/antidetect_exact_wake_win.cc",\n'
        '      "frame_sinks/antidetect_exact_wake_win.h",\n',
        marker="antidetect_exact_wake_win.cc",
    )
    header = FRAME_SINKS + "delay_based_time_source.h"
    tree.insert_after(
        header,
        '#include "base/timer/timer.h"\n',
        '#include "build/build_config.h"\n',
        marker="build/build_config.h",
    )
    tree.insert_after(
        header,
        "namespace viz {\n",
        "class AntidetectExactWake;\n\n",
        marker="class AntidetectExactWake;",
    )
    tree.insert_after(
        header,
        "  base::DeadlineTimer timer_;\n",
        "#if BUILDFLAG(IS_WIN)\n"
        "  // Antidetect LW: keeps the ticks of a claimed frame rate on time.\n"
        "  std::unique_ptr<AntidetectExactWake> antidetect_exact_wake_;\n"
        "#endif\n",
        marker="antidetect_exact_wake_;",
    )
    exact_wake_calls(tree, FRAME_SINKS + "delay_based_time_source.cc")


def exact_wake_calls(tree, source):
    tree.insert_after(
        source,
        '#include "components/viz/common/frame_sinks/begin_frame_args.h"\n',
        "\n#if BUILDFLAG(IS_WIN)\n"
        '#include "base/command_line.h"\n'
        '#include "components/viz/common/frame_sinks/antidetect_exact_wake_win.h"\n'
        "#endif\n",
        marker="antidetect_exact_wake_win.h",
    )
    tree.insert_after(
        source,
        "    timer_.Start(FROM_HERE, next_tick_time_, tick_closure_,\n"
        "                 base::subtle::DelayPolicy::kPrecise);\n",
        "#if BUILDFLAG(IS_WIN)\n"
        "    static const bool claimed =\n"
        "        base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
        '            "antidetect-frame-rate");\n'
        "    if (claimed) {\n"
        "      if (!antidetect_exact_wake_) {\n"
        "        antidetect_exact_wake_ = std::make_unique<AntidetectExactWake>();\n"
        "      }\n"
        "      antidetect_exact_wake_->SetAt(next_tick_time_);\n"
        "    }\n"
        "#endif\n",
        marker="antidetect_exact_wake_->SetAt(next_tick_time_);",
    )


def integrate(tree):
    views_presence_files(tree)
    handler_header(tree)
    handler_show_and_activation(tree)
    handler_messages(tree)
    occlusion_visible_off_desktop(tree)
    on_screen_reads(tree)
    file_dialog_waits_for_desktop(tree)
    exact_monitor_rate(tree)
    exact_frame_timer(tree)
