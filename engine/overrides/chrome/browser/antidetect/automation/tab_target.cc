#include "chrome/browser/antidetect/automation/tab_target.h"

#include <string_view>

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/page_focus_hold.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_init_state.h"
#include "chrome/browser/ui/browser_tabstrip.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "chrome/browser/ui/browser_window/public/desktop_browser_window_capabilities.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/web_applications/web_app_helpers.h"
#include "components/sessions/content/session_tab_helper.h"
#include "content/public/browser/web_contents.h"
#include "extensions/common/constants.h"
#include "ui/base/base_window.h"
#include "url/gurl.h"

namespace antidetect {

namespace {

constexpr char kTabPrefix[] = "tab-";

bool Closing(BrowserWindowInterface* browser) {
  return browser->capabilities()->IsAttemptingToCloseBrowser();
}

// The extension that opened a TYPE_APP_POPUP window, from the app name that
// windows.create gives it, or "".
std::string ExtensionWindowOwner(const BrowserWindowInterface* browser) {
  const BrowserInitState* state = BrowserInitState::From(browser);
  return state ? web_app::GetAppIdFromApplicationName(
                     state->create_params().app_name)
               : std::string();
}

bool Listed(BrowserWindowInterface* browser, bool extension_surfaces) {
  switch (browser->GetType()) {
    case BrowserWindowInterface::TYPE_NORMAL:
    case BrowserWindowInterface::TYPE_POPUP:
      return true;
    case BrowserWindowInterface::TYPE_APP_POPUP:
      return extension_surfaces && !ExtensionWindowOwner(browser).empty();
    default:
      return false;
  }
}

void VisitTabs(bool extension_surfaces,
               BrowserCollection::Order order,
               base::FunctionRef<void(BrowserWindowInterface*,
                                      int,
                                      content::WebContents*)> visit) {
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (!Listed(browser, extension_surfaces) || Closing(browser)) {
          return true;
        }
        TabStripModel* strip = browser->GetTabStripModel();
        for (int index = 0; index < strip->count(); ++index) {
          content::WebContents* tab = strip->GetWebContentsAt(index);
          if (extension_surfaces || !ShowsExtensionPage(tab)) {
            visit(browser, index, tab);
          }
        }
        return true;
      },
      order);
}

content::WebContents* FindTab(std::string_view id, bool extension_surfaces) {
  int32_t key = 0;
  if (!base::StartsWith(id, kTabPrefix) ||
      !base::StringToInt(id.substr(sizeof(kTabPrefix) - 1), &key) ||
      key <= 0) {
    return nullptr;
  }
  content::WebContents* found = nullptr;
  VisitTabs(extension_surfaces, BrowserCollection::Order::kCreation,
            [&](BrowserWindowInterface*, int, content::WebContents* tab) {
              if (TabKeyOf(tab) == key) {
                found = tab;
              }
            });
  return found;
}

// The tab that a "tab-", "popup-" or "panel-" id names. A surface id fails
// with extension_automation_off while the switch is off.
content::WebContents* FindTarget(const std::string& id,
                                 AutomationResponder& responder) {
  if (IsExtensionViewId(id)) {
    if (!RequireExtensionAutomation(responder)) {
      return nullptr;
    }
    content::WebContents* view = FindExtensionView(id);
    if (!view) {
      responder.Fail(kNoSuchTab, "no open extension view " + id);
    }
    return view;
  }
  const bool on = ExtensionAutomationOn();
  content::WebContents* tab = FindTab(id, on);
  if (!tab && !on && FindTab(id, /*extension_surfaces=*/true)) {
    RequireExtensionAutomation(responder);
    return nullptr;
  }
  if (!tab) {
    responder.Fail(kNoSuchTab, "no open tab " + id);
  }
  return tab;
}

}  // namespace

int32_t TabKeyOf(const content::WebContents* tab) {
  const int32_t key = sessions::SessionTabHelper::IdForTab(tab).id();
  return key > 0 ? key : ExtensionViewKeyOf(tab);
}

std::string TabIdOf(const content::WebContents* tab) {
  std::string view = ExtensionViewIdOf(tab);
  if (!view.empty()) {
    return view;
  }
  return base::StrCat({kTabPrefix, base::NumberToString(TabKeyOf(tab))});
}

std::string WindowIdOf(const BrowserWindowInterface* browser) {
  return base::StrCat(
      {"window-", base::NumberToString(browser->GetSessionID().id())});
}

void ForEachWindow(base::FunctionRef<void(BrowserWindowInterface*)> visit) {
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (!Closing(browser)) {
          visit(browser);
        }
        return true;
      });
}

BrowserWindowInterface* FindWindow(std::string_view id) {
  BrowserWindowInterface* found = nullptr;
  ForEachWindow([&](BrowserWindowInterface* browser) {
    if (!found && WindowIdOf(browser) == id) {
      found = browser;
    }
  });
  return found;
}

BrowserWindowInterface* LastActiveNormalWindow() {
  BrowserWindowInterface* found = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (browser->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
            !Closing(browser)) {
          found = browser;
        }
        return !found;
      },
      BrowserCollection::Order::kActivation);
  return found;
}

BrowserWindowInterface* LastActiveWebWindow() {
  if (BrowserWindowInterface* browser = LastActiveNormalWindow()) {
    return browser;
  }
  content::WebContents* tab = DrivenTab();
  return tab ? GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(tab)
             : nullptr;
}

void ForEachTab(
    base::FunctionRef<void(BrowserWindowInterface*, int, content::WebContents*)>
        visit) {
  VisitTabs(ExtensionAutomationOn(), BrowserCollection::Order::kCreation,
            visit);
}

SurfaceKind TabKindOf(BrowserWindowInterface* browser,
                      content::WebContents* tab,
                      std::string* extension_id) {
  const GURL& committed = tab->GetLastCommittedURL();
  const GURL& url = committed.SchemeIs(extensions::kExtensionScheme)
                        ? committed
                        : tab->GetVisibleURL();
  if (browser->GetType() == BrowserWindowInterface::TYPE_APP_POPUP) {
    *extension_id = ExtensionWindowOwner(browser);
    return SurfaceKind::kExtensionWindow;
  }
  if (url.SchemeIs(extensions::kExtensionScheme)) {
    *extension_id = url.GetHost();
    return SurfaceKind::kExtensionPage;
  }
  return SurfaceKind::kTab;
}

void ForEachTarget(base::FunctionRef<void(const Target&)> visit) {
  if (!ExtensionAutomationOn()) {
    ForEachTab(
        [&](BrowserWindowInterface* browser, int index,
            content::WebContents* tab) {
          visit({browser, tab, SurfaceKind::kTab, std::string(),
                 browser->GetTabStripModel()->active_index() == index, index});
        });
    return;
  }
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (!Listed(browser, /*extension_surfaces=*/true) ||
            Closing(browser)) {
          return true;
        }
        TabStripModel* strip = browser->GetTabStripModel();
        for (int index = 0; index < strip->count(); ++index) {
          content::WebContents* tab = strip->GetWebContentsAt(index);
          std::string extension_id;
          const SurfaceKind kind = TabKindOf(browser, tab, &extension_id);
          visit({browser, tab, kind, std::move(extension_id),
                 strip->active_index() == index, index});
        }
        ForEachExtensionView(browser, [&](const ExtensionView& view) {
          visit({browser, view.contents, view.kind, view.extension_id,
                 view.contents->GetVisibility() !=
                     content::Visibility::HIDDEN,
                 -1});
        });
        return true;
      },
      BrowserCollection::Order::kActivation);
}

content::WebContents* ResolveTab(const base::DictValue& params,
                                 AutomationResponder& responder) {
  const base::Value* id = params.Find("tab");
  if (!id) {
    content::WebContents* tab = DrivenTab();
    if (!tab) {
      responder.Fail(kNoTab, "no browser window has a tab");
    }
    return tab;
  }
  if (!id->is_string()) {
    responder.Fail(kInvalidParams, "tab is a tab id string");
    return nullptr;
  }
  return FindTarget(id->GetString(), responder);
}

content::WebContents* OpenTabWindow(Profile* profile, const GURL& url) {
  BrowserWindowInterface* browser = CreateTabWindow(profile);
  if (!browser) {
    return nullptr;
  }
  content::WebContents* tab =
      chrome::AddAndReturnTabAt(browser, url, -1, /*foreground=*/true);
  ShowTabWindow(browser);
  return tab;
}

BrowserWindowInterface* CreateTabWindow(Profile* profile) {
  if (GetBrowserWindowCreationStatusForProfile(*profile) !=
      BrowserWindowInterface::CreationStatus::kOk) {
    return nullptr;
  }
  return CreateBrowserWindow(
      BrowserWindowCreateParams(profile, /*from_user_gesture=*/false));
}

void ShowTabWindow(BrowserWindowInterface* browser) {
  browser->GetWindow()->ShowInactive();
  PageFocusHold::SetLastActiveKeepingHolds(browser);
}

bool ActivateInTabStrip(content::WebContents* tab) {
  BrowserWindowInterface* browser =
      GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(tab);
  if (!browser) {
    return false;
  }
  TabStripModel* strip = browser->GetTabStripModel();
  const int index = strip->GetIndexOfWebContents(tab);
  if (index == TabStripModel::kNoTab || index == strip->active_index()) {
    return false;
  }
  strip->ActivateTabAt(index);
  return true;
}

bool IsActiveInWindow(content::WebContents* tab) {
  if (ExtensionViewKeyOf(tab) > 0) {
    return tab->GetVisibility() != content::Visibility::HIDDEN;
  }
  BrowserWindowInterface* browser =
      GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(tab);
  return browser && browser->GetTabStripModel()->GetActiveWebContents() == tab;
}

}  // namespace antidetect
