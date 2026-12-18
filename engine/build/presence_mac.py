"""The window edits that take a macOS browser off the desktop and put it back.

integrate(tree) runs from integrate.py, which passes itself as `tree`. The
state lives in antidetect_presence_mac.mm of remote_cocoa. Off the desktop a
window stays ordered in and keeps its key state for the browser, so the page
sees no visibility or focus change. The sources are in macOS lists, so a
Linux tree takes the edits and compiles none.
"""

APP_SHIM = "components/remote_cocoa/app_shim/"
PRESENCE_IMPORT = '#import "components/remote_cocoa/app_shim/antidetect_presence_mac.h"\n'
STATE_INCLUDE = '#include "ui/base/antidetect/desktop_presence.h"\n'
FRAME_SINKS = "components/viz/common/frame_sinks/"
KEY_FILTER = (
    "  if (remote_cocoa::antidetect::IgnoresKeyNotification(notification)) {\n"
    "    return;\n"
    "  }\n"
)
FULLSCREEN_FILTER = (
    "  if (remote_cocoa::antidetect::HoldsFullscreen(_parent->ns_window())) {\n"
    "    return;\n"
    "  }\n"
)
MOUSE_FILTER = (
    "  if (remote_cocoa::antidetect::IgnoresMouseEvent(theEvent)) {\n"
    "    return;\n"
    "  }\n"
)


def presence_sources(tree):
    for name in ("antidetect_presence_mac.h", "antidetect_presence_mac.mm"):
        tree.copy_override(APP_SHIM + name, APP_SHIM + name)
    tree.insert_after(
        APP_SHIM + "BUILD.gn",
        '    "alert.h",\n    "alert.mm",\n',
        '    "antidetect_presence_mac.h",\n    "antidetect_presence_mac.mm",\n',
        marker="antidetect_presence_mac.mm",
    )
    tree.insert_after(
        APP_SHIM + "BUILD.gn",
        '    "//ui/accessibility",\n    "//ui/base/dragdrop:types",\n',
        '    "//ui/base",\n',
        marker='    "//ui/base/dragdrop:types",\n    "//ui/base",\n',
    )
    # AppKit registers the app with a Dock icon when NSApp starts.
    app = "chrome/browser/chrome_browser_application_mac.mm"
    tree.insert_after(app, '#include "components/crash/core/common/crash_key.h"\n',
                      PRESENCE_IMPORT, marker="app_shim/antidetect_presence_mac.h")
    tree.insert_after(
        app,
        "void RegisterBrowserCrApp() {\n",
        "  remote_cocoa::antidetect::StartWithNoDockIcon();\n",
        marker="StartWithNoDockIcon();",
    )
    main = "chrome/browser/chrome_browser_main_mac.mm"
    tree.insert_after(
        main,
        '#include "ui/views/cocoa/native_widget_mac_ns_window_host.h"\n',
        PRESENCE_IMPORT,
        marker="app_shim/antidetect_presence_mac.h",
    )
    tree.insert_after(
        main,
        "  [ChromeSwizzleServicesMenuUpdater install];\n",
        "  remote_cocoa::antidetect::InitDesktopPresence();\n",
        marker="InitDesktopPresence();",
    )


def window_key(tree):
    window = APP_SHIM + "native_widget_mac_nswindow.mm"
    tree.insert_after(
        window,
        '#import "components/remote_cocoa/app_shim/native_widget_ns_window_bridge.h"\n',
        PRESENCE_IMPORT,
        marker="app_shim/antidetect_presence_mac.h",
    )
    tree.replace_once(
        window,
        "- (void)makeKeyAndOrderFront:(id)sender {\n"
        "  _miniaturizationInProgress = NO;\n"
        "  [super makeKeyAndOrderFront:sender];\n",
        "- (void)makeKeyAndOrderFront:(id)sender {\n"
        "  _miniaturizationInProgress = NO;\n"
        "  if (remote_cocoa::antidetect::MakeKeyOffDesktop(self)) {\n"
        "    return;\n"
        "  }\n"
        "  [super makeKeyAndOrderFront:sender];\n",
        marker="antidetect::MakeKeyOffDesktop(self)",
    )


def minimized_and_fullscreen(tree):
    tree.insert_after(
        APP_SHIM + "native_widget_mac_nswindow.mm",
        "- (void)miniaturize:(id)sender {\n",
        "  if (remote_cocoa::antidetect::StaysOutOfDock(self)) {\n"
        "    return;\n"
        "  }\n",
        marker="antidetect::StaysOutOfDock(self)",
    )
    tree.insert_after(
        APP_SHIM + "native_widget_mac_nswindow.mm",
        "- (NSRect)constrainFrameRect:(NSRect)frameRect toScreen:(NSScreen*)screen {\n",
        "  if (remote_cocoa::antidetect::FillsScreen(self)) {\n"
        "    return frameRect;\n"
        "  }\n",
        marker="antidetect::FillsScreen(self)",
    )
    bridge = APP_SHIM + "native_widget_ns_window_bridge.mm"
    for method, held in (("OnVisibilityChanged", "HoldsVisibility"),
                         ("UpdateWindowGeometry", "HoldsFullscreen")):
        tree.insert_after(
            bridge,
            "void NativeWidgetNSWindowBridge::%s() {\n" % method,
            "  if (remote_cocoa::antidetect::%s(window_)) {\n"
            "    return;\n"
            "  }\n" % held,
            marker="antidetect::%s(window_)" % held,
        )
    for method in ("WillEnter", "DidEnter", "WillExit", "DidExit"):
        anchor = ("- (void)window%sFullScreen:(NSNotification*)notification {\n"
                  % method)
        tree.insert_after(APP_SHIM + "views_nswindow_delegate.mm", anchor,
                          FULLSCREEN_FILTER, marker=anchor + FULLSCREEN_FILTER)
    tree.insert_after(
        APP_SHIM + "views_nswindow_delegate.mm",
        "- (void)windowDidFailToEnterFullScreen:(NSWindow*)window {\n",
        "  if (remote_cocoa::antidetect::RetriesFullscreen(window)) {\n"
        "    return;\n"
        "  }\n",
        marker="antidetect::RetriesFullscreen(window)",
    )
    # Off the desktop no fullscreen Space may appear.
    for call, change, sign, fills in (
            ("EnterFullscreen(target_display_id);", "Enter", "!", "true"),
            ("ExitFullscreen();", "Exit", "", "false")):
        tree.replace_once(
            bridge,
            "  fullscreen_controller_.%s\n}\n" % call,
            "  if (remote_cocoa::antidetect::UsesFrameFullscreen(window_) &&\n"
            "      %sfullscreen_controller_.GetTargetFullscreenState()) {\n"
            "    fullscreen_controller_.OnWindowWill%sFullscreen();\n"
            "    remote_cocoa::antidetect::SetFillsScreen(window_, %s);\n"
            "    fullscreen_controller_.OnWindowDid%sFullscreen();\n"
            "    return;\n"
            "  }\n"
            "  fullscreen_controller_.%s\n}\n" % (
                sign, change, fills, change, call),
            marker="antidetect::SetFillsScreen(window_, %s);" % fills,
        )
    tree.insert_after(
        APP_SHIM + "bridged_content_view.mm",
        "  if (window && [window contentView] == self) {\n"
        "    newSize = [window contentRectForFrameRect:[window frame]].size;\n",
        "    if (remote_cocoa::antidetect::HoldsFullscreen(window)) {\n"
        "      return;\n"
        "    }\n",
        marker="antidetect::HoldsFullscreen(window)",
    )


def bridge_off_desktop(tree):
    bridge = APP_SHIM + "native_widget_ns_window_bridge.mm"
    tree.insert_after(
        bridge,
        '#import "components/remote_cocoa/app_shim/mouse_capture.h"\n',
        PRESENCE_IMPORT,
        marker="app_shim/antidetect_presence_mac.h",
    )
    tree.insert_after(bridge, '#include "ui/base/ui_base_switches.h"\n',
                      STATE_INCLUDE, marker="antidetect/desktop_presence.h")
    tree.replace_once(
        bridge,
        "    ns_window.animationBehavior = NSWindowAnimationBehaviorDocumentWindow;\n"
        "  }\n\n"
        "  return ns_window;\n",
        "    ns_window.animationBehavior = NSWindowAnimationBehaviorDocumentWindow;\n"
        "  }\n"
        "  // Antidetect LW: a window that opens off the desktop starts off.\n"
        "  remote_cocoa::antidetect::AdoptWindow(ns_window);\n\n"
        "  return ns_window;\n",
        marker="antidetect::AdoptWindow(ns_window);",
    )
    # Off the desktop the browser takes no OS focus from the person.
    tree.replace_once(
        bridge,
        "      if (![window_ activationIndependence]) {\n"
        "        [NSApp activateIgnoringOtherApps:YES];\n",
        "      if (![window_ activationIndependence] &&\n"
        "          !ui::antidetect::IsOffDesktop()) {\n"
        "        [NSApp activateIgnoringOtherApps:YES];\n",
        marker="!ui::antidetect::IsOffDesktop()) {\n        [NSApp activate",
    )
    # The tab-modal animation sets the window alpha in the window server.
    tree.insert_after(
        bridge,
        "  // Custom animations are only used for tab-modals.\n",
        "  if (ui::antidetect::IsOffDesktop()) {\n"
        "    return false;\n"
        "  }\n",
        marker="Custom animations are only used for tab-modals.\n"
               "  if (ui::antidetect::IsOffDesktop())",
    )


def key_notification_filters(tree):
    delegate = APP_SHIM + "views_nswindow_delegate.mm"
    tree.insert_after(
        delegate,
        '#import "components/remote_cocoa/app_shim/native_widget_ns_window_bridge.h"\n',
        PRESENCE_IMPORT,
        marker="app_shim/antidetect_presence_mac.h",
    )
    for method in ("windowDidBecomeKey", "windowDidResignKey"):
        anchor = "- (void)%s:(NSNotification*)notification {\n" % method
        tree.insert_after(delegate, anchor, KEY_FILTER, marker=anchor + KEY_FILTER)
    view = "content/app_shim_remote_cocoa/render_widget_host_view_cocoa.mm"
    tree.insert_after(
        view,
        '#import "content/app_shim_remote_cocoa/render_widget_host_view_cocoa.h"\n',
        PRESENCE_IMPORT,
        marker="app_shim/antidetect_presence_mac.h",
    )
    for method in ("windowDidBecomeKey", "windowDidResignKey"):
        anchor = ("- (void)%s:(NSNotification*)notification {\n"
                  "  DCHECK([self keyTrackingWindow]);\n"
                  "  DCHECK_EQ([self keyTrackingWindow], [notification object]);\n" % method)
        tree.insert_after(view, anchor, KEY_FILTER, marker=anchor + KEY_FILTER)


def pointer_crossings(tree):
    # A window that goes or comes back under a still pointer makes AppKit send
    # an enter or a leave to its views.
    content = APP_SHIM + "bridged_content_view.mm"
    tree.insert_after(
        content,
        '#import "components/remote_cocoa/app_shim/bridged_content_view.h"\n',
        PRESENCE_IMPORT,
        marker="app_shim/antidetect_presence_mac.h",
    )
    anchor = ("- (void)mouseEvent:(NSEvent*)theEvent {\n"
              "  if (!_bridge)\n"
              "    return;\n")
    tree.insert_after(content, anchor, MOUSE_FILTER,
                      marker=anchor + MOUSE_FILTER)
    view = "content/app_shim_remote_cocoa/render_widget_host_view_cocoa.mm"
    anchor = ("- (void)mouseEvent:(NSEvent*)theEvent {\n"
              '  TRACE_EVENT0("browser", "RenderWidgetHostViewCocoa::mouseEvent");\n')
    tree.insert_after(view, anchor, MOUSE_FILTER, marker=anchor + MOUSE_FILTER)


def menus_and_dialogs(tree):
    # A native menu runs a tracking loop on the screen, so off the desktop a
    # select or context menu closes at once, as the person dismissed it.
    menu_utils = "ui/base/cocoa/menu_utils.mm"
    tree.insert_after(menu_utils, '#include "ui/base/interaction/element_tracker_mac.h"\n',
                      STATE_INCLUDE, marker="antidetect/desktop_presence.h")
    tree.insert_after(
        menu_utils,
        "  CHECK(event);\n",
        "  if (ui::antidetect::IsOffDesktop()) {\n"
        "    return;\n"
        "  }\n",
        marker="  CHECK(event);\n  if (ui::antidetect::IsOffDesktop())",
    )
    runner = "content/app_shim_remote_cocoa/web_menu_runner_mac.mm"
    tree.insert_after(runner, '#include "base/strings/sys_string_conversions.h"\n',
                      STATE_INCLUDE, marker="antidetect/desktop_presence.h")
    tree.insert_after(
        runner,
        "  if (holder) {\n"
        "    holder.callback.Run(view, bounds, index);\n"
        "    return;\n"
        "  }\n",
        "  if (ui::antidetect::IsOffDesktop()) {\n"
        "    return;\n"
        "  }\n",
        marker="holder.callback.Run(view, bounds, index);\n    return;\n  }\n"
               "  if (ui::antidetect::IsOffDesktop())",
    )
    dialog = APP_SHIM + "select_file_dialog_bridge.mm"
    tree.insert_after(
        dialog,
        '#import "components/remote_cocoa/app_shim/native_widget_ns_window_bridge.h"\n',
        '#include "base/functional/bind.h"\n' + PRESENCE_IMPORT + STATE_INCLUDE,
        marker="app_shim/antidetect_presence_mac.h",
    )
    tree.insert_after(
        dialog,
        "    ShowCallback callback) {\n",
        "  // Antidetect LW: a dialog that a page opens off the desktop waits for\n"
        "  // the return.\n"
        "  if (ui::antidetect::IsOffDesktop()) {\n"
        "    antidetect::RunOnDesktop(base::BindOnce(\n"
        "        &SelectFileDialogBridge::Show, weak_factory_.GetWeakPtr(), type,\n"
        "        title, default_path, std::move(file_types), file_type_index,\n"
        "        default_extension, std::move(callback)));\n"
        "    return;\n"
        "  }\n",
        marker="antidetect::RunOnDesktop(base::BindOnce(",
    )


def strict_frame_timer(tree):
    # A claimed rate (--antidetect-frame-rate) draws from DelayBasedTimeSource.
    for name in ("antidetect_strict_wake_mac.h", "antidetect_strict_wake_mac.cc"):
        tree.copy_override(FRAME_SINKS + name, FRAME_SINKS + name)
    tree.insert_after(
        "components/viz/common/BUILD.gn",
        '    "viz_utils.cc",\n    "viz_utils.h",\n  ]\n',
        "\n  if (is_mac) {\n"
        "    sources += [\n"
        '      "frame_sinks/antidetect_strict_wake_mac.cc",\n'
        '      "frame_sinks/antidetect_strict_wake_mac.h",\n'
        "    ]\n"
        "  }\n",
        marker="antidetect_strict_wake_mac.cc",
    )
    header = FRAME_SINKS + "delay_based_time_source.h"
    tree.insert_after(
        header,
        "namespace viz {\n",
        "class AntidetectStrictWake;\n\n",
        marker="class AntidetectStrictWake;",
    )
    tree.insert_after(
        header,
        "  base::DeadlineTimer timer_;\n",
        "#if BUILDFLAG(IS_MAC)\n"
        "  // Antidetect LW: keeps the ticks of a claimed frame rate on time.\n"
        "  std::unique_ptr<AntidetectStrictWake> antidetect_wake_;\n"
        "#endif\n",
        marker="antidetect_wake_;",
    )
    tree.insert_after(
        header,
        '#include "base/timer/timer.h"\n',
        '#include "build/build_config.h"\n',
        marker="build/build_config.h",
    )
    strict_wake_calls(tree, FRAME_SINKS + "delay_based_time_source.cc")


def strict_wake_calls(tree, source):
    tree.insert_after(
        source,
        '#include "components/viz/common/frame_sinks/begin_frame_args.h"\n',
        "\n#if BUILDFLAG(IS_MAC)\n"
        '#include "base/command_line.h"\n'
        '#include "components/viz/common/frame_sinks/antidetect_strict_wake_mac.h"\n'
        "#endif\n",
        marker="antidetect_strict_wake_mac.h",
    )
    started = ("    timer_.Start(FROM_HERE, next_tick_time_, tick_closure_,\n"
               "                 base::subtle::DelayPolicy::kPrecise);\n")
    tree.insert_after(
        source,
        started,
        "#if BUILDFLAG(IS_MAC)\n"
        "    static const bool claimed =\n"
        "        base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
        '            "antidetect-frame-rate");\n'
        "    if (claimed) {\n"
        "      if (!antidetect_wake_) {\n"
        "        antidetect_wake_ = std::make_unique<AntidetectStrictWake>();\n"
        "      }\n"
        "      antidetect_wake_->SetAt(next_tick_time_);\n"
        "    }\n"
        "#endif\n",
        marker="antidetect_wake_->SetAt(next_tick_time_);",
    )


def integrate(tree):
    presence_sources(tree)
    window_key(tree)
    bridge_off_desktop(tree)
    key_notification_filters(tree)
    pointer_crossings(tree)
    minimized_and_fullscreen(tree)
    menus_and_dialogs(tree)
    strict_frame_timer(tree)
