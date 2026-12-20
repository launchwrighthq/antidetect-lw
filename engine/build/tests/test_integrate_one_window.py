"""one_window_integrate on stock Chromium excerpts (one-window-in-engine spec)."""

import contextlib
import io
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD))
import integrate  # noqa: E402
import one_window_integrate as one_window  # noqa: E402

FRAME = "chrome/browser/ui/views/frame/"
STOCK = {
    integrate.AUTOMATION_BUILD: (
        "  sources = [\n"
        '    "//' + integrate.AUTOMATION_DIR + integrate.AUTOMATION_PROFILE_BAR_FILES[-1] + '",\n'
        "  ]\n"
    ),
    one_window.LAYOUT_VIEWS: (
        "struct BrowserViewLayoutViews {\n"
        "  raw_ptr<views::View> top_container_separator = nullptr;\n"
        "};\n"
    ),
    one_window.BROWSER_VIEW: (
        '#include "chrome/browser/ui/views/frame/browser_view.h"\n'
        "\n"
        "void BrowserView::AddedToWidget() {\n"
        "  layout_views.top_container_separator = top_container_separator_;\n"
        "}\n"
        "\n"
        "views::CloseRequestResult BrowserView::OnWindowCloseRequested() {\n"
        "  return views::CloseRequestResult::kCanClose;\n"
        "}\n"
    ),
    one_window.TABBED_LAYOUT: (
        '#include "chrome/browser/ui/views/frame/layout/browser_view_tabbed_layout_impl.h"\n'
        "\n"
        "gfx::Size BrowserViewTabbedLayoutImpl::GetMinimumMainAreaSize() const {\n"
        "  return gfx::Size(width, height);\n"
        "}\n"
        "\n"
        "BrowserViewTabbedLayoutImpl::VerticalTabStripCollapsedState\n"
        "BrowserViewTabbedLayoutImpl::GetVerticalTabStripCollapsedState() const {\n"
        "  CHECK(IsParentedToAndVisible(views().multi_contents_view,\n"
        "                               views().browser_view));\n"
        "  int content_left = params.visual_client_area.x();\n"
        "}\n"
    ),
    one_window.TAB_STRIP: (
        '#include "chrome/browser/ui/tabs/tab_strip_model.h"\n'
        "\n"
        "void TabStripModel::CloseWebContents(content::WebContents* contents,\n"
        "                                     uint32_t close_types) {\n"
        "  CHECK_NE(GetIndexOfWebContents(contents), kNoTab);\n"
        "  CloseTabs({contents}, close_types);\n"
        "}\n"
        "\n"
        "void TabStripModel::ExecuteCloseTabs(\n"
        "    base::RepeatingCallback<std::vector<tabs::TabHandle>()> get_tabs_to_close,\n"
        "    uint32_t close_types) {\n"
        "  ReentrancyCheck reentrancy_check(&reentrancy_guard_);\n"
        "  const std::vector<tabs::TabHandle> tab_handles_to_close =\n"
        "      std::move(get_tabs_to_close).Run();\n"
        "}\n"
    ),
    one_window.FRAME_HOST: (
        '#include "content/browser/renderer_host/render_frame_host_impl.h"\n'
        "\n"
        "          reply->window_screen_rect.emplace(\n"
        "              static_cast<RenderWidgetHostViewBase*>(shown_rwhv)\n"
        "                  ->GetBoundsInScreenWithoutTransform());\n"
    ),
    one_window.DEVTOOLS_DELEGATE: (
        '#include "chrome/browser/devtools/chrome_devtools_manager_delegate.h"\n'
        "\n"
        "bool ChromeDevToolsManagerDelegate::AllowInspectingRenderFrameHost(\n"
        "    content::RenderFrameHost* rfh) {\n"
        "  Profile* profile =\n"
        "      Profile::FromBrowserContext(rfh->GetProcess()->GetBrowserContext());\n"
        "  if (!profile) {\n"
        "    return true;\n"
        "  }\n"
        "  return IsInspectionAllowed(profile, rfh);\n"
        "}\n"
        "\n"
        "bool ChromeDevToolsManagerDelegate::AllowInspectingTarget(\n"
        "    content::DevToolsAgentHost* agent_host) {\n"
        "  Profile* profile =\n"
        "      Profile::FromBrowserContext(agent_host->GetBrowserContext());\n"
        "  if (!profile) {\n"
        "    return true;\n"
        "  }\n"
        "  return IsInspectionAllowed(profile, agent_host);\n"
        "}\n"
    ),
    one_window.EXTENSIONS_CLIENT: (
        '#include "chrome/browser/extensions/chrome_extensions_browser_client.h"\n'
        "\n"
        "  return IsGuestSession(context) ||\n"
        "         util::IsIncognitoEnabled(extension_id, context);\n"
        "  return IsGuestSession(context) ||\n"
        "         util::IsIncognitoEnabled(extension, context);\n"
        "  return IsGuestSession(context) || util::CanCrossIncognito(extension, context);\n"
    ),
    one_window.NETWORK_CONTEXT: (
        '#include "chrome/browser/net/profile_network_context_service.h"\n'
        "\n"
        "  proxy_config_monitor_->AddToNetworkContextParams(network_context_params);\n"
    ),
    one_window.NATIVE_WIDGET_LINUX + ".h": (
        "  base::CallbackListSubscription desktop_entry_subscription_;\n"
    ),
    one_window.NATIVE_WIDGET_LINUX + ".cc": (
        '#include "chrome/browser/ui/views/frame/browser_native_widget_aura_linux.h"\n'
        "\n"
        "  desktop_entry_subscription_ =\n"
        "      shell_integration_linux::RegisterPerProfileDesktopEntryChangedCallback(\n"
        "          base::BindRepeating(\n"
        "              &BrowserNativeWidgetAuraLinux::OnPerProfileDesktopEntryChanged,\n"
        "              weak_ptr_factory_.GetWeakPtr()));\n"
        "}\n"
        "\n"
        "WindowClass GetWindowClass() const {\n"
        "  if (is_app) {\n"
        "  }\n"
        "  return window_class;\n"
        "}\n"
        "\n"
        "bool UseCustomFrame() const {\n"
        "  if (use_custom_frame_pref_.GetValue() && browser_view()->GetIsNormalType()) {\n"
        "    return true;\n"
        "  }\n"
        "}\n"
    ),
    one_window.BROWSER_WIDGET: (
        '#include "chrome/browser/ui/views/frame/browser_widget.h"\n'
        "\n"
        "GetCustomTheme() const {\n"
        "  if (IsIncognitoBrowser() || IsEnterpriseIsolatedModeBrowser() ||\n"
        "      user_color_override().has_value()) {\n"
        "    return nullptr;\n"
        "  }\n"
        "}\n"
        "\n"
        "void BrowserWidget::SelectNativeTheme() {\n"
        "  if (IsIncognitoBrowser() || IsEnterpriseIsolatedModeBrowser()) {\n"
        "    SetNativeTheme(native_theme);\n"
        "    return;\n"
        "  }\n"
        "}\n"
    ),
    one_window.FRAME_FACTORY: (
        '#include "chrome/browser/ui/views/frame/opaque_browser_frame_view_layout.h"\n'
        "\n"
        "  if (linux_ui_theme && theme_service_factory->UsingSystemTheme() &&\n"
        "      !app_uses_wco_or_unframed) {\n"
    ),
    one_window.LINUX_UI_GETTER: (
        '#include "chrome/browser/ui/views/chrome_browser_main_extra_parts_views_linux.h"\n'
        "\n"
        "  ui::LinuxUiTheme* GetForWindow(aura::Window* window) override {\n"
        "    return GetForProfile(GetThemeProfileForWindow(window));\n"
        "  }\n"
    ),
    one_window.PROPERTY_MANAGER_WIN + ".h": (
        '#include "base/memory/raw_ptr.h"\n'
        "\n"
        "  const HWND hwnd_;\n"
    ),
    one_window.PROPERTY_MANAGER_WIN + ".cc": (
        '#include "chrome/browser/ui/views/frame/browser_window_property_manager_win.h"\n'
        "\n"
        "      base::BindRepeating(\n"
        "          &BrowserWindowPropertyManager::OnProfileIconVersionChange,\n"
        "          base::Unretained(this)));\n"
        "}\n"
        "\n"
        "void BrowserWindowPropertyManager::UpdateWindowProperties() {\n"
        "  Profile* profile = const_cast<Profile*>(browser->GetProfile());\n"
        "}\n"
    ),
    one_window.X11_WINDOW: (
        '#include "ui/ozone/platform/x11/x11_window.h"\n'
        "\n"
        "namespace {\n"
        "x11::Window GetWindowFromEvent(const x11::Event& xev) {\n"
        "  return x11::Window::None;\n"
        "}\n"
        "\n"
        "}  // namespace\n"
        "\n"
        "void X11Window::Initialize(PlatformWindowInitProperties properties) {\n"
        "  if (!properties.wm_class_name.empty() || !properties.wm_class_class.empty()) {\n"
        "    SetWindowClassHint(&connection_.get(), xwindow_, properties.wm_class_name,\n"
        "                       properties.wm_class_class);\n"
        "  }\n"
        "}\n"
        "\n"
        "void X11Window::SetWindowClass(const std::string& wm_class_name,\n"
        "                               const std::string& wm_class_class,\n"
        "                               const std::string& wayland_app_id) {\n"
        "  SetWindowClassHint(&connection_.get(), xwindow_, wm_class_name,\n"
        "                     wm_class_class);\n"
        "  connection_->Flush();\n"
        "}\n"
    ),
}

# One text per edit that the run must leave exactly once in its file.
EDITS = {
    integrate.AUTOMATION_BUILD: ['"//' + one_window.ONE_WINDOW_DIR + "one_window_methods.cc" + '"'],
    one_window.LAYOUT_VIEWS: ["raw_ptr<views::View> antidetect_bar = nullptr;"],
    one_window.BROWSER_VIEW: [one_window.CLOSE_INCLUDE + one_window.HOST_INCLUDE,
                              "::antidetect::AddProfileBarHost(this)",
                              "::antidetect::OneWindowHoldsClose(browser())"],
    one_window.TABBED_LAYOUT: [one_window.HOST_INCLUDE,
                               "params.Inset(antidetect_bar);",
                               "height + antidetect_bar.height()"],
    one_window.TAB_STRIP: [one_window.CLOSE_INCLUDE, "if (count() == 1 && delegate_->IsNormalWindow()",
                           "get_tabs_to_close.Run().size()) == count()"],
    one_window.FRAME_HOST: [one_window.PAGE_RECT_INCLUDE, "antidetect::PageWindowRect("],
    one_window.DEVTOOLS_DELEGATE: [one_window.PROFILE_INCLUDE, "no frame of the profile bar",
                                   "no target of the profile bar"],
    one_window.EXTENSIONS_CLIENT: [one_window.PROFILE_INCLUDE,
                                   "util::IsIncognitoEnabled(extension_id, context));",
                                   "util::IsIncognitoEnabled(extension, context));",
                                   "util::CanCrossIncognito(extension, context));"],
    one_window.NETWORK_CONTEXT: [one_window.PROFILE_INCLUDE,
                                 "net::ProxyConfigWithAnnotation::CreateDirect()"],
    one_window.NATIVE_WIDGET_LINUX + ".h": ["antidetect_one_window_subscription_;"],
    one_window.NATIVE_WIDGET_LINUX + ".cc": [
        one_window.STATE_INCLUDE, "::antidetect::AddOneWindowCallback(",
        "window_class.wayland_app_id = ::antidetect::OneWindowAppId();",
        "(use_custom_frame_pref_.GetValue() ||"],
    one_window.BROWSER_WIDGET: [one_window.STATE_INCLUDE,
                                "IsEnterpriseIsolatedModeBrowser() ||\n      ::antidetect::OneWindowEnabled()",
                                "IsUsingLinuxSystemTheme(browser_view_->browser()->GetProfile())"],
    one_window.FRAME_FACTORY: [one_window.STATE_INCLUDE, "!::antidetect::OneWindowEnabled()) {"],
    one_window.LINUX_UI_GETTER: [one_window.STATE_INCLUDE, "no toolkit theme in one-window mode"],
    one_window.PROPERTY_MANAGER_WIN + ".h": ['#include "base/callback_list.h"',
                                             "antidetect_one_window_subscription_;"],
    one_window.PROPERTY_MANAGER_WIN + ".cc": [
        one_window.STATE_INCLUDE, "antidetect_one_window_subscription_ = ",
        "ui::win::SetAppIdForWindow("],
    one_window.X11_WINDOW: ["void SetAntidetectDesktopFile(",
                            "                             properties.wm_class_class);\n  }\n",
                            "  SetAntidetectDesktopFile(connection_.get(), xwindow_, wm_class_class);\n"],
}


class IntegrateOneWindowTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-one-window-"))
        self.addCleanup(shutil.rmtree, self.src)
        for rel, text in STOCK.items():
            target = self.src / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)
        saved = integrate.SRC
        integrate.SRC = str(self.src)
        self.addCleanup(setattr, integrate, "SRC", saved)

    def integrate(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            one_window.integrate(integrate)
        return {rel: (self.src / rel).read_text() for rel in STOCK}

    def test_every_edit_applies_once(self):
        texts = self.integrate()
        self.assertEqual(set(EDITS), set(STOCK))
        for rel, edits in EDITS.items():
            for edit in edits:
                with self.subTest(file=rel, edit=edit):
                    self.assertEqual(texts[rel].count(edit), 1)

    def test_rerun_changes_nothing(self):
        first = self.integrate()
        self.assertEqual(self.integrate(), first)

    def test_a_missing_anchor_stops_the_run(self):
        for rel in STOCK:
            with self.subTest(file=rel):
                self.setUp()
                (self.src / rel).write_text("// no anchor\n")
                with self.assertRaises(SystemExit):
                    self.integrate()

    def test_the_sources_are_copied_and_listed(self):
        build = self.integrate()[integrate.AUTOMATION_BUILD]
        for name in one_window.ONE_WINDOW_FILES:
            with self.subTest(name=name):
                self.assertTrue((self.src / one_window.ONE_WINDOW_DIR / name).is_file())
                self.assertIn('"//' + one_window.ONE_WINDOW_DIR + name + '"', build)

    def test_the_bar_takes_its_side_before_the_page_area(self):
        layout = self.integrate()[one_window.TABBED_LAYOUT]
        self.assertLess(layout.index("params.Inset(antidetect_bar);"),
                        layout.index("int content_left = params.visual_client_area.x();"))
        self.assertIn("layout_data_->window_state != WindowState::kFullscreen", layout)

    def test_the_close_check_runs_first(self):
        view = self.integrate()[one_window.BROWSER_VIEW]
        body = view[view.index("BrowserView::OnWindowCloseRequested() {"):]
        self.assertLess(body.index("OneWindowHoldsClose(browser())"), body.index("kCanClose"))

    def test_the_tab_strip_names_itself_to_each_last_tab_check(self):
        strip = self.integrate()[one_window.TAB_STRIP]
        self.assertEqual(strip.count("OneWindowKeepsLastTab("), 2)
        self.assertEqual(
            strip.count("this, close_types & TabCloseTypes::CLOSE_USER_GESTURE)"), 2)

    def test_an_older_close_edit_gives_way_to_the_current_one(self):
        view = one_window.BROWSER_VIEW
        (self.src / view).write_text(STOCK[view].replace(
            one_window.CLOSE_ANCHOR, one_window.CLOSE_ANCHOR + one_window.OLDER_HOLD))
        strip = one_window.TAB_STRIP
        (self.src / strip).write_text(
            STOCK[strip]
            .replace(one_window.LAST_TAB_STOCK, one_window.OLDER_LAST_TAB)
            .replace(one_window.ALL_TABS_STOCK, one_window.OLDER_ALL_TABS))
        texts = self.integrate()
        self.assertNotIn("OneWindowHoldsClose()", texts[view])
        self.assertEqual(texts[view].count("OneWindowHoldsClose(browser())"), 1)
        self.assertNotIn("OneWindowKeepsLastTab(\n          close_types", texts[strip])
        self.assertEqual(texts[strip].count("OneWindowKeepsLastTab("), 2)

    def test_the_last_tab_is_kept_outside_the_reentrancy_check(self):
        strip = self.integrate()[one_window.TAB_STRIP]
        self.assertEqual(strip.count("delegate_->AddTabAt(GURL(), -1, /*foreground=*/false);"), 2)
        self.assertLess(strip.index("count() == 1 && delegate_"),
                        strip.index("CloseTabs({contents}, close_types);"))
        execute = strip[strip.index("ExecuteCloseTabs("):]
        self.assertLess(execute.index("get_tabs_to_close.Run().size()"),
                        execute.index("ReentrancyCheck reentrancy_check"))

    def test_the_bar_profile_gets_no_extension(self):
        client = self.integrate()[one_window.EXTENSIONS_CLIENT]
        self.assertEqual(client.count("!::antidetect::IsProfileBarContext(context) &&"), 3)
        self.assertNotIn("IsGuestSession(context) || util::CanCrossIncognito(extension, context);",
                         client)

    def test_the_bar_profile_has_no_proxy(self):
        network = self.integrate()[one_window.NETWORK_CONTEXT]
        direct = network.index("CreateDirect()")
        self.assertLess(network.index("IsProfileBarProfile(profile_)"), direct)
        self.assertLess(direct, network.index("AddToNetworkContextParams"))

    def test_the_x11_window_names_its_desktop_entry_with_each_class(self):
        window = self.integrate()[one_window.X11_WINDOW]
        helper = window.index("void SetAntidetectDesktopFile(")
        self.assertLess(helper, window.index("}  // namespace"))
        self.assertIn('starts_with("antidetect-lw-")', window)
        self.assertIn("DeleteProperty(window, atom)", window)
        init = window[window.index("X11Window::Initialize"):window.index("X11Window::SetWindowClass")]
        self.assertLess(init.index("SetWindowClassHint"), init.index("SetAntidetectDesktopFile"))
        change = window[window.index("X11Window::SetWindowClass"):]
        self.assertLess(change.index("SetAntidetectDesktopFile"), change.index("Flush()"))


if __name__ == "__main__":
    unittest.main()
