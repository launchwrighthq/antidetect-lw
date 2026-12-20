"""The engine edits of one-window mode (docs/specs/2026-12-17-one-window-in-engine.md).

integrate(tree) runs from integrate.py, which passes itself as `tree`, after
the profile bar automation files. Each profile window draws the profile bar
as a view on its dock side, opens the bar menus in a bubble, keeps the last
normal window on a close by the person, takes one app id, and on Linux one
frame and theme.
"""

ONE_WINDOW_DIR = "chrome/browser/antidetect/one_window/"
ONE_WINDOW_FILES = [
    "one_window_close.cc",
    "one_window_close.h",
    "one_window_controller.cc",
    "one_window_controller.h",
    "one_window_methods.cc",
    "one_window_state.cc",
    "one_window_state.h",
    "profile_bar_host.cc",
    "profile_bar_host.h",
    "profile_bar_pop.cc",
    "profile_bar_pop.h",
    "profile_bar_profile.cc",
    "profile_bar_profile.h",
    "profile_bar_request.cc",
    "profile_bar_request.h",
    "profile_bar_web_view.cc",
    "profile_bar_web_view.h",
]

STATE_INCLUDE = '#include "' + ONE_WINDOW_DIR + 'one_window_state.h"\n'
CLOSE_INCLUDE = '#include "' + ONE_WINDOW_DIR + 'one_window_close.h"\n'
HOST_INCLUDE = '#include "' + ONE_WINDOW_DIR + 'profile_bar_host.h"\n'
PROFILE_INCLUDE = '#include "' + ONE_WINDOW_DIR + 'profile_bar_profile.h"\n'
PAGE_RECT_INCLUDE = '#include "content/browser/antidetect/mobile_emulation.h"\n'

FRAME = "chrome/browser/ui/views/frame/"
BROWSER_VIEW = FRAME + "browser_view.cc"
LAYOUT_VIEWS = FRAME + "layout/browser_view_layout.h"
TABBED_LAYOUT = FRAME + "layout/browser_view_tabbed_layout_impl.cc"
TAB_STRIP = "chrome/browser/ui/tabs/tab_strip_model.cc"
FRAME_HOST = "content/browser/renderer_host/render_frame_host_impl.cc"
DEVTOOLS_DELEGATE = "chrome/browser/devtools/chrome_devtools_manager_delegate.cc"
EXTENSIONS_CLIENT = "chrome/browser/extensions/chrome_extensions_browser_client.cc"
NETWORK_CONTEXT = "chrome/browser/net/profile_network_context_service.cc"
NATIVE_WIDGET_LINUX = FRAME + "browser_native_widget_aura_linux"
BROWSER_WIDGET = FRAME + "browser_widget.cc"
FRAME_FACTORY = FRAME + "browser_frame_view_factory_views.cc"
LINUX_UI_GETTER = "chrome/browser/ui/views/chrome_browser_main_extra_parts_views_linux.cc"
PROPERTY_MANAGER_WIN = FRAME + "browser_window_property_manager_win"
X11_WINDOW = "ui/ozone/platform/x11/x11_window.cc"


def sources(tree):
    for name in ONE_WINDOW_FILES:
        tree.copy_override(ONE_WINDOW_DIR + name, ONE_WINDOW_DIR + name)
    tree.insert_after(
        tree.AUTOMATION_BUILD,
        '    "//' + tree.AUTOMATION_DIR + tree.AUTOMATION_PROFILE_BAR_FILES[-1] + '",\n',
        "".join('    "//' + ONE_WINDOW_DIR + name + '",\n' for name in ONE_WINDOW_FILES),
        marker="//" + ONE_WINDOW_DIR + ONE_WINDOW_FILES[0],
    )


def bar_view_layout(tree):
    # D1: the bar view sits on the dock side of the page area of a normal
    # window, inside the toolbar and the tab strip, as docked DevTools do.
    tree.insert_after(
        LAYOUT_VIEWS,
        "  raw_ptr<views::View> top_container_separator = nullptr;\n",
        "\n"
        "  // Antidetect LW: the host of the profile bar view (one-window-in-engine\n"
        "  // spec 2.2, D1). Null in a window with no bar.\n"
        "  raw_ptr<views::View> antidetect_bar = nullptr;\n",
        marker="raw_ptr<views::View> antidetect_bar",
    )
    tree.include_after_own_header(BROWSER_VIEW, CLOSE_INCLUDE + HOST_INCLUDE)
    tree.insert_after(
        BROWSER_VIEW,
        "  layout_views.top_container_separator = top_container_separator_;\n",
        "  // Antidetect LW: only a normal window gets a host (one-window D1).\n"
        "  layout_views.antidetect_bar = ::antidetect::AddProfileBarHost(this);\n",
        marker="::antidetect::AddProfileBarHost(this)",
    )
    tree.include_after_own_header(TABBED_LAYOUT, HOST_INCLUDE)
    tree.insert_after(
        TABBED_LAYOUT,
        "  CHECK(IsParentedToAndVisible(views().multi_contents_view,\n"
        "                               views().browser_view));\n",
        "\n"
        "  // Antidetect LW: the profile bar takes its dock side of the page area,\n"
        "  // and nothing in fullscreen (one-window-in-engine spec 2.2, D1).\n"
        "  if (views().antidetect_bar) {\n"
        "    gfx::Rect antidetect_bar_bounds;\n"
        "    if (layout_data_->window_state != WindowState::kFullscreen) {\n"
        "      const gfx::Insets antidetect_bar =\n"
        "          ::antidetect::ProfileBarInsets(views().antidetect_bar);\n"
        "      antidetect_bar_bounds = ::antidetect::ProfileBarBounds(\n"
        "          params.visual_client_area, antidetect_bar);\n"
        "      params.Inset(antidetect_bar);\n"
        "    }\n"
        "    layout.AddChild(views().antidetect_bar, antidetect_bar_bounds);\n"
        "  }\n",
        marker="layout.AddChild(views().antidetect_bar, antidetect_bar_bounds);",
    )
    tree.replace_once(
        TABBED_LAYOUT,
        "  return gfx::Size(width, height);\n"
        "}\n"
        "\n"
        "BrowserViewTabbedLayoutImpl::VerticalTabStripCollapsedState\n",
        "  // Antidetect LW: the profile bar adds its thickness (one-window D1).\n"
        "  const gfx::Insets antidetect_bar =\n"
        "      ::antidetect::ProfileBarInsets(views().antidetect_bar);\n"
        "  return gfx::Size(width + antidetect_bar.width(),\n"
        "                   height + antidetect_bar.height());\n"
        "}\n"
        "\n"
        "BrowserViewTabbedLayoutImpl::VerticalTabStripCollapsedState\n",
        marker="height + antidetect_bar.height()",
    )


CLOSE_ANCHOR = "views::CloseRequestResult BrowserView::OnWindowCloseRequested() {\n"
LAST_TAB_STOCK = (
    "  CHECK_NE(GetIndexOfWebContents(contents), kNoTab);\n"
    "  CloseTabs({contents}, close_types);\n"
)
ALL_TABS_STOCK = (
    "    uint32_t close_types) {\n"
    "  ReentrancyCheck reentrancy_check(&reentrancy_guard_);\n"
    "  const std::vector<tabs::TabHandle> tab_handles_to_close =\n"
)
# The forms before the close took the window, which an earlier run left.
OLDER_HOLD = (
    "  // Antidetect LW: in one-window mode a close by the person keeps the\n"
    "  // window, and the core hides the group (one-window-in-engine 2.6, D6).\n"
    "  if (browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL &&\n"
    "      ::antidetect::OneWindowHoldsClose()) {\n"
    "    return views::CloseRequestResult::kCannotClose;\n"
    "  }\n"
    "\n"
)
OLDER_LAST_TAB = (
    "  CHECK_NE(GetIndexOfWebContents(contents), kNoTab);\n"
    "  // Antidetect LW: in one-window mode the last tab leaves a new tab page,\n"
    "  // so the window stays (one-window-in-engine spec 2.6, D6).\n"
    "  if (count() == 1 && delegate_->IsNormalWindow() &&\n"
    "      ::antidetect::OneWindowKeepsLastTab(\n"
    "          close_types & TabCloseTypes::CLOSE_USER_GESTURE)) {\n"
    "    delegate_->AddTabAt(GURL(), -1, /*foreground=*/false);\n"
    "  }\n"
    "  CloseTabs({contents}, close_types);\n"
)
OLDER_ALL_TABS = (
    "    uint32_t close_types) {\n"
    "  // Antidetect LW: the last tabs leave a new tab page (one-window D6).\n"
    "  if (delegate_->IsNormalWindow() &&\n"
    "      static_cast<int>(get_tabs_to_close.Run().size()) == count() &&\n"
    "      ::antidetect::OneWindowKeepsLastTab(\n"
    "          close_types & TabCloseTypes::CLOSE_USER_GESTURE)) {\n"
    "    delegate_->AddTabAt(GURL(), -1, /*foreground=*/false);\n"
    "  }\n"
    "  ReentrancyCheck reentrancy_check(&reentrancy_guard_);\n"
    "  const std::vector<tabs::TabHandle> tab_handles_to_close =\n"
)


def window_close(tree):
    # A close by the person keeps the last normal window of the profile and
    # reports windowClose. Any other window closes as in plain Chrome. An exit
    # of the engine reports exiting, then closes.
    tree.revert_edit(BROWSER_VIEW, CLOSE_ANCHOR + OLDER_HOLD, CLOSE_ANCHOR)
    tree.revert_edit(TAB_STRIP, OLDER_LAST_TAB, LAST_TAB_STOCK)
    tree.revert_edit(TAB_STRIP, OLDER_ALL_TABS, ALL_TABS_STOCK)
    tree.insert_after(
        BROWSER_VIEW,
        CLOSE_ANCHOR,
        "  // Antidetect LW: in one-window mode the last normal window of the\n"
        "  // profile keeps a close by the person and reports windowClose.\n"
        "  if (browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL &&\n"
        "      ::antidetect::OneWindowHoldsClose(browser())) {\n"
        "    return views::CloseRequestResult::kCannotClose;\n"
        "  }\n"
        "\n",
        marker="::antidetect::OneWindowHoldsClose(browser())",
    )
    # The new tab page goes in before the ReentrancyCheck of the caller of
    # CloseTabs, as CloseAllTabsInGroup adds its fallback tab. It goes in the
    # background, so the selection that ExecuteCloseTabs reads again stays.
    tree.include_after_own_header(TAB_STRIP, CLOSE_INCLUDE)
    tree.replace_once(
        TAB_STRIP,
        LAST_TAB_STOCK,
        "  CHECK_NE(GetIndexOfWebContents(contents), kNoTab);\n"
        "  // Antidetect LW: in one-window mode the last tab of the last normal\n"
        "  // window of the profile leaves a new tab page, so the window stays.\n"
        "  if (count() == 1 && delegate_->IsNormalWindow() &&\n"
        "      ::antidetect::OneWindowKeepsLastTab(\n"
        "          this, close_types & TabCloseTypes::CLOSE_USER_GESTURE)) {\n"
        "    delegate_->AddTabAt(GURL(), -1, /*foreground=*/false);\n"
        "  }\n"
        "  CloseTabs({contents}, close_types);\n",
        marker="  if (count() == 1 && delegate_->IsNormalWindow() &&\n",
    )
    tree.replace_once(
        TAB_STRIP,
        ALL_TABS_STOCK,
        "    uint32_t close_types) {\n"
        "  // Antidetect LW: the last tabs of the last normal window of the\n"
        "  // profile leave a new tab page.\n"
        "  if (delegate_->IsNormalWindow() &&\n"
        "      static_cast<int>(get_tabs_to_close.Run().size()) == count() &&\n"
        "      ::antidetect::OneWindowKeepsLastTab(\n"
        "          this, close_types & TabCloseTypes::CLOSE_USER_GESTURE)) {\n"
        "    delegate_->AddTabAt(GURL(), -1, /*foreground=*/false);\n"
        "  }\n"
        "  ReentrancyCheck reentrancy_check(&reentrancy_guard_);\n"
        "  const std::vector<tabs::TabHandle> tab_handles_to_close =\n",
        marker="get_tabs_to_close.Run().size()) == count() &&",
    )


def page_window_rect(tree):
    # D9: the window.open reply carries the window rect that PageWindowRect
    # gives, as SendScreenRects does after integrate_held_window_rect.
    tree.include_after_own_header(FRAME_HOST, PAGE_RECT_INCLUDE)
    tree.replace_once(
        FRAME_HOST,
        "          reply->window_screen_rect.emplace(\n"
        "              static_cast<RenderWidgetHostViewBase*>(shown_rwhv)\n"
        "                  ->GetBoundsInScreenWithoutTransform());\n",
        "          reply->window_screen_rect.emplace(antidetect::PageWindowRect(\n"
        "              static_cast<RenderWidgetHostImpl*>(shown_rwh),\n"
        "              static_cast<RenderWidgetHostViewBase*>(shown_rwhv)\n"
        "                  ->GetBoundsInScreenWithoutTransform()));\n",
        marker="reply->window_screen_rect.emplace(antidetect::PageWindowRect(",
    )


BAR_PROFILE_REFUSED = "  if (::antidetect::IsProfileBarProfile(profile)) {\n    return false;\n  }\n"


def bar_isolation(tree):
    # D10: the off-the-record profile of the bar is no CDP target, runs no
    # extension, and reaches the core with no proxy.
    tree.include_after_own_header(DEVTOOLS_DELEGATE, PROFILE_INCLUDE)
    tree.insert_after(
        DEVTOOLS_DELEGATE,
        "    content::RenderFrameHost* rfh) {\n"
        "  Profile* profile =\n"
        "      Profile::FromBrowserContext(rfh->GetProcess()->GetBrowserContext());\n"
        "  if (!profile) {\n"
        "    return true;\n"
        "  }\n",
        "  // Antidetect LW: no frame of the profile bar (one-window D10).\n"
        + BAR_PROFILE_REFUSED,
        marker="no frame of the profile bar",
    )
    tree.insert_after(
        DEVTOOLS_DELEGATE,
        "  Profile* profile =\n"
        "      Profile::FromBrowserContext(agent_host->GetBrowserContext());\n"
        "  if (!profile) {\n"
        "    return true;\n"
        "  }\n",
        "  // Antidetect LW: no target of the profile bar (one-window D10).\n"
        + BAR_PROFILE_REFUSED,
        marker="no target of the profile bar",
    )
    tree.include_after_own_header(EXTENSIONS_CLIENT, PROFILE_INCLUDE)
    for stock_break, util_call in (
        ("\n         ", "util::IsIncognitoEnabled(extension_id, context)"),
        ("\n         ", "util::IsIncognitoEnabled(extension, context)"),
        (" ", "util::CanCrossIncognito(extension, context)"),
    ):
        tree.replace_once(
            EXTENSIONS_CLIENT,
            "  return IsGuestSession(context) ||" + stock_break + util_call + ";\n",
            "  return !::antidetect::IsProfileBarContext(context) &&\n"
            "         (IsGuestSession(context) ||\n"
            "          " + util_call + ");\n",
            marker="          " + util_call + ");\n",
        )
    tree.include_after_own_header(NETWORK_CONTEXT, PROFILE_INCLUDE)
    tree.replace_once(
        NETWORK_CONTEXT,
        "  proxy_config_monitor_->AddToNetworkContextParams(network_context_params);\n",
        "  // Antidetect LW: the profile bar reaches the loopback core directly,\n"
        "  // past the launch proxy (one-window-in-engine spec 2.10, D10).\n"
        "  if (::antidetect::IsProfileBarProfile(profile_)) {\n"
        "    network_context_params->initial_proxy_config =\n"
        "        net::ProxyConfigWithAnnotation::CreateDirect();\n"
        "  } else {\n"
        "    proxy_config_monitor_->AddToNetworkContextParams(network_context_params);\n"
        "  }\n",
        marker="::antidetect::IsProfileBarProfile(profile_)",
    )


def linux_window_identity(tree):
    # D4 and D7 on Linux: one window class and app id, the custom frame and
    # the classic theme while one-window mode is on. No pref changes.
    header = NATIVE_WIDGET_LINUX + ".h"
    source = NATIVE_WIDGET_LINUX + ".cc"
    tree.insert_after(
        header,
        "  base::CallbackListSubscription desktop_entry_subscription_;\n",
        "  base::CallbackListSubscription antidetect_one_window_subscription_;\n",
        marker="antidetect_one_window_subscription_",
    )
    tree.include_after_own_header(source, STATE_INCLUDE)
    tree.insert_after(
        source,
        "  desktop_entry_subscription_ =\n"
        "      shell_integration_linux::RegisterPerProfileDesktopEntryChangedCallback(\n"
        "          base::BindRepeating(\n"
        "              &BrowserNativeWidgetAuraLinux::OnPerProfileDesktopEntryChanged,\n"
        "              weak_ptr_factory_.GetWeakPtr()));\n",
        "  // Antidetect LW: a change of one-window mode applies at once to the\n"
        "  // window class and the frame type (one-window-in-engine D4, D7).\n"
        "  antidetect_one_window_subscription_ = ::antidetect::AddOneWindowCallback(\n"
        "      base::BindRepeating(\n"
        "          [](base::WeakPtr<BrowserNativeWidgetAuraLinux> self) {\n"
        "            if (!self || !self->host_) {\n"
        "              return;\n"
        "            }\n"
        "            const WindowClass window_class = self->GetWindowClass();\n"
        "            self->host_->platform_window()->SetWindowClass(\n"
        "                window_class.wm_class_name, window_class.wm_class_class,\n"
        "                window_class.wayland_app_id);\n"
        "            self->OnUseCustomChromeFrameChanged();\n"
        "          },\n"
        "          weak_ptr_factory_.GetWeakPtr()));\n",
        marker="antidetect_one_window_subscription_ = ",
    )
    tree.replace_once(
        source,
        "  }\n  return window_class;\n}\n",
        "  }\n"
        "  // Antidetect LW: every window of a one-window group has one identity,\n"
        "  // so the group keeps one taskbar entry (one-window-in-engine 2.5, D4).\n"
        "  if (!is_app && ::antidetect::OneWindowEnabled()) {\n"
        "    window_class.wm_class_name = ::antidetect::OneWindowAppId();\n"
        "    window_class.wm_class_class = ::antidetect::OneWindowAppId();\n"
        "    window_class.wayland_app_id = ::antidetect::OneWindowAppId();\n"
        "  }\n"
        "  return window_class;\n}\n",
        marker="window_class.wm_class_class = ::antidetect::OneWindowAppId();",
    )
    tree.replace_once(
        source,
        "  if (use_custom_frame_pref_.GetValue() && browser_view()->GetIsNormalType()) {\n",
        "  if ((use_custom_frame_pref_.GetValue() ||\n"
        "       ::antidetect::OneWindowEnabled()) &&\n"
        "      browser_view()->GetIsNormalType()) {\n",
        marker="use_custom_frame_pref_.GetValue() ||\n       ::antidetect::OneWindowEnabled()",
    )


def x11_desktop_file(tree):
    # On X11, KWin picks the desktop entry of a window once, when it
    # maps the window, unless _KDE_NET_WM_DESKTOP_FILE names the entry. A
    # member maps again each time it comes back on the desktop, so the window
    # names the entry of its class each time the class changes.
    tree.insert_after(
        X11_WINDOW,
        "  return x11::Window::None;\n}\n",
        "\n"
        "// Antidetect LW: KWin reads the desktop entry of an X11 window when it\n"
        "// maps the window, and reads this property again on each change. A class\n"
        "// of another program clears it, so the desktop falls back to WM_CLASS.\n"
        "void SetAntidetectDesktopFile(x11::Connection& connection,\n"
        "                              x11::Window window,\n"
        "                              const std::string& wm_class_class) {\n"
        "  const x11::Atom atom = connection.GetAtom(\"_KDE_NET_WM_DESKTOP_FILE\");\n"
        "  if (wm_class_class.starts_with(\"antidetect-lw-\")) {\n"
        "    connection.SetStringProperty(window, atom,\n"
        "                                 connection.GetAtom(\"UTF8_STRING\"),\n"
        "                                 wm_class_class);\n"
        "  } else {\n"
        "    connection.DeleteProperty(window, atom);\n"
        "  }\n"
        "}\n",
        marker="void SetAntidetectDesktopFile(",
    )
    tree.insert_after(
        X11_WINDOW,
        "    SetWindowClassHint(&connection_.get(), xwindow_, properties.wm_class_name,\n"
        "                       properties.wm_class_class);\n",
        "    SetAntidetectDesktopFile(connection_.get(), xwindow_,\n"
        "                             properties.wm_class_class);\n",
        marker="SetAntidetectDesktopFile(connection_.get(), xwindow_,\n"
        "                             properties.wm_class_class);",
    )
    tree.insert_after(
        X11_WINDOW,
        "  SetWindowClassHint(&connection_.get(), xwindow_, wm_class_name,\n"
        "                     wm_class_class);\n",
        "  SetAntidetectDesktopFile(connection_.get(), xwindow_, wm_class_class);\n",
        marker="SetAntidetectDesktopFile(connection_.get(), xwindow_, wm_class_class);",
    )


def linux_classic_theme(tree):
    # D7: the classic NativeTheme, no GTK or Qt theme supplier, Chrome's frame
    # buttons, and no toolkit theme for the menus and bubbles of the window.
    tree.include_after_own_header(BROWSER_WIDGET, STATE_INCLUDE)
    tree.replace_once(
        BROWSER_WIDGET,
        "  if (IsIncognitoBrowser() || IsEnterpriseIsolatedModeBrowser()) {\n"
        "    SetNativeTheme(native_theme);\n",
        "  if (IsIncognitoBrowser() || IsEnterpriseIsolatedModeBrowser() ||\n"
        "      ::antidetect::OneWindowEnabled()) {\n"
        "    SetNativeTheme(native_theme);\n",
        marker="IsEnterpriseIsolatedModeBrowser() ||\n      ::antidetect::OneWindowEnabled()",
    )
    tree.insert_after(
        BROWSER_WIDGET,
        "  if (IsIncognitoBrowser() || IsEnterpriseIsolatedModeBrowser() ||\n"
        "      user_color_override().has_value()) {\n"
        "    return nullptr;\n"
        "  }\n",
        "#if BUILDFLAG(IS_LINUX)\n"
        "  // Antidetect LW: one-window mode draws the classic theme in place of\n"
        "  // the GTK or Qt one (one-window-in-engine spec 2.7, D7).\n"
        "  if (::antidetect::OneWindowEnabled() &&\n"
        "      IsUsingLinuxSystemTheme(browser_view_->browser()->GetProfile())) {\n"
        "    return nullptr;\n"
        "  }\n"
        "#endif\n",
        marker="IsUsingLinuxSystemTheme(browser_view_->browser()->GetProfile())) {",
    )
    tree.insert_after(
        FRAME_FACTORY,
        '#include "chrome/browser/ui/views/frame/opaque_browser_frame_view_layout.h"\n',
        STATE_INCLUDE,
        marker=STATE_INCLUDE,
    )
    tree.replace_once(
        FRAME_FACTORY,
        "  if (linux_ui_theme && theme_service_factory->UsingSystemTheme() &&\n"
        "      !app_uses_wco_or_unframed) {\n",
        "  if (linux_ui_theme && theme_service_factory->UsingSystemTheme() &&\n"
        "      !app_uses_wco_or_unframed && !::antidetect::OneWindowEnabled()) {\n",
        marker="!app_uses_wco_or_unframed && !::antidetect::OneWindowEnabled()",
    )
    tree.include_after_own_header(LINUX_UI_GETTER, STATE_INCLUDE)
    tree.insert_after(
        LINUX_UI_GETTER,
        "  ui::LinuxUiTheme* GetForWindow(aura::Window* window) override {\n",
        "    // Antidetect LW: no toolkit theme in one-window mode (D7).\n"
        "    if (::antidetect::OneWindowEnabled()) {\n"
        "      return nullptr;\n"
        "    }\n",
        marker="no toolkit theme in one-window mode",
    )


def windows_app_id(tree):
    # D4 on Windows: every window of the group takes the one AppUserModelID,
    # and the stock id comes back when the mode ends.
    header = PROPERTY_MANAGER_WIN + ".h"
    source = PROPERTY_MANAGER_WIN + ".cc"
    tree.insert_after(
        header,
        '#include "base/memory/raw_ptr.h"\n',
        '#include "base/callback_list.h"\n',
        marker='#include "base/callback_list.h"\n',
    )
    tree.insert_after(
        header,
        "  const HWND hwnd_;\n",
        "  base::CallbackListSubscription antidetect_one_window_subscription_;\n",
        marker="antidetect_one_window_subscription_",
    )
    tree.include_after_own_header(source, STATE_INCLUDE)
    tree.replace_once(
        source,
        "          &BrowserWindowPropertyManager::OnProfileIconVersionChange,\n"
        "          base::Unretained(this)));\n"
        "}\n",
        "          &BrowserWindowPropertyManager::OnProfileIconVersionChange,\n"
        "          base::Unretained(this)));\n"
        "  // Antidetect LW: one-window mode changes the app id at once (D4).\n"
        "  antidetect_one_window_subscription_ = ::antidetect::AddOneWindowCallback(\n"
        "      base::BindRepeating(&BrowserWindowPropertyManager::UpdateWindowProperties,\n"
        "                          base::Unretained(this)));\n"
        "}\n",
        marker="antidetect_one_window_subscription_ = ",
    )
    tree.insert_after(
        source,
        "  Profile* profile = const_cast<Profile*>(browser->GetProfile());\n",
        "\n"
        "  // Antidetect LW: one taskbar button for the group (one-window 2.5, D4).\n"
        "  if (::antidetect::OneWindowEnabled() &&\n"
        "      (browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL ||\n"
        "       browser->GetType() == BrowserWindowInterface::Type::TYPE_POPUP)) {\n"
        "    ui::win::SetAppIdForWindow(\n"
        "        base::UTF8ToWide(::antidetect::OneWindowAppId()), hwnd_);\n"
        "    return;\n"
        "  }\n",
        marker="base::UTF8ToWide(::antidetect::OneWindowAppId())",
    )


def integrate(tree):
    sources(tree)
    bar_view_layout(tree)
    window_close(tree)
    page_window_rect(tree)
    bar_isolation(tree)
    linux_window_identity(tree)
    x11_desktop_file(tree)
    linux_classic_theme(tree)
    windows_app_id(tree)
