#include <cmath>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/strcat.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/automation_session.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/extension_surfaces.h"
#include "chrome/browser/antidetect/automation/held_input.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/tab_info.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/antidetect/one_window/one_window_state.h"
#include "chrome/browser/antidetect/tab_proxy_rule.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/tab_list/tab_list_interface.h"
#include "chrome/browser/ui/browser_tabstrip.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "content/public/browser/antidetect_proxy_routes.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/common/content_switches.h"
#include "ui/base/base_window.h"
#include "url/gurl.h"
#include "url/url_constants.h"

// listTabs, newTab and closeTab of agent-control spec 2.13 (D15, D16). With
// extension automation on, they cover the extension surfaces too
// (extension-automation spec 2.3). pinTab and moveTab of the tab pin and move
// spec (docs/specs/2026-12-16-tab-pin-and-move.md).

namespace antidetect {

namespace {

// A tab with a leave-page dialog stays open until the dialog answers.
constexpr base::TimeDelta kCloseWait = base::Seconds(10);

base::DictValue InfoJson(const Target& target,
                         const content::WebContents* default_tab) {
  content::WebContents* tab = target.contents;
  base::DictValue info =
      base::DictValue()
          .Set("id", TabIdOf(tab))
          .Set("url", tab->GetVisibleURL().spec())
          .Set("title", base::UTF16ToUTF8(tab->GetTitle()))
          .Set("windowId", WindowIdOf(target.window))
          .Set("active", target.active)
          .Set("default", tab == default_tab)
          .Set("kind", SurfaceKindName(target.kind))
          .Set("pinned",
               target.index >= 0 &&
                   target.window->GetTabStripModel()->IsTabPinned(
                       target.index));
  if (target.index >= 0) {
    info.Set("index", target.index);
  }
  if (target.kind != SurfaceKind::kTab) {
    info.Set("extensionId", target.extension_id);
  }
  // The proxy rule of the tab (tab-and-domain-proxy spec 2.4).
  if (std::string rule = content::AntidetectTabRuleOf(tab); !rule.empty()) {
    info.Set("proxyRule", std::move(rule));
  }
  // automation-port spec 2.6: the core maps a CDP session to a tab by this id,
  // an extension surface included (extension-automation D16). A launch
  // without the pipe makes no DevTools call.
  if (base::CommandLine::ForCurrentProcess()->HasSwitch(
          ::switches::kRemoteDebuggingPipe)) {
    info.Set("targetId",
             content::DevToolsAgentHost::GetOrCreateFor(tab)->GetId());
  }
  return info;
}

// The TabInfo of `wanted`, or nullopt when no open window holds it.
std::optional<base::DictValue> InfoOf(const content::WebContents* wanted) {
  std::optional<Target> target = TargetOf(wanted);
  if (!target) {
    return std::nullopt;
  }
  return InfoJson(*target, DrivenTab());
}

// The open web tabs: an extension surface never counts as the last tab
// (extension-automation spec 2.3).
int OpenWebTabs() {
  int open = 0;
  ForEachTarget([&](const Target& target) {
    if (target.kind == SurfaceKind::kTab) {
      ++open;
    }
  });
  return open;
}

// Starts the close of `target`: a tab leaves its tab strip, an extension
// window closes, and a popup or a side panel closes as on window.close().
void StartClose(const Target& target) {
  content::WebContents* tab = target.contents;
  switch (target.kind) {
    case SurfaceKind::kTab:
    case SurfaceKind::kExtensionPage: {
      TabStripModel* strip = target.window->GetTabStripModel();
      ScopedAgentTabClose agent_close;
      strip->CloseWebContentsAt(strip->GetIndexOfWebContents(tab),
                                TabCloseTypes::CLOSE_USER_GESTURE);
      return;
    }
    case SurfaceKind::kExtensionWindow:
      target.window->GetWindow()->Close();
      return;
    case SurfaceKind::kExtensionPopup:
    case SurfaceKind::kSidePanel:
      CloseExtensionView(tab);
      return;
  }
}

// Answers closeTab once the tab is gone, or with timeout. It deletes itself
// after the answer.
class CloseWaiter : public content::WebContentsObserver {
 public:
  CloseWaiter(content::WebContents* tab, AutomationResponder responder)
      : content::WebContentsObserver(tab), responder_(std::move(responder)) {
    deadline_.Start(FROM_HERE, kCloseWait,
                    base::BindOnce(&CloseWaiter::Finish,
                                   base::Unretained(this), false));
  }

  // content::WebContentsObserver:
  void WebContentsDestroyed() override { Finish(true); }

  void Finish(bool closed) {
    if (closed) {
      responder_.ReplyOk();
    } else {
      responder_.Fail(kTimeout,
                      "the tab did not close within 10 s; a leave-page "
                      "dialog may hold it");
    }
    delete this;
  }

 private:
  AutomationResponder responder_;
  base::OneShotTimer deadline_;
};

bool ReadUrl(const base::DictValue& params,
             GURL* url,
             AutomationResponder& responder) {
  const base::Value* value = params.Find("url");
  if (!value) {
    return true;
  }
  *url = value->is_string() ? GURL(value->GetString()) : GURL();
  // The tab list leaves out extension pages (profile-extensions D13).
  if (!url->is_valid() || url->SchemeIs(url::kJavaScriptScheme) ||
      url->SchemeIs("chrome-extension")) {
    responder.Fail(kInvalidParams,
                   "url is a valid URL that is not javascript: or "
                   "chrome-extension:");
    return false;
  }
  return true;
}

// The window param of moveTab that asks for a new window.
constexpr char kNewWindow[] = "new";

// The tab of pinTab and moveTab: a tab strip tab of a normal window (spec D7).
// Nullopt after it failed the responder.
std::optional<Target> StripTarget(const base::DictValue& params,
                                  std::string_view method,
                                  AutomationResponder& responder) {
  if (!params.FindString("tab")) {
    responder.Fail(kInvalidParams, base::StrCat({method, " needs a tab id"}));
    return std::nullopt;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return std::nullopt;
  }
  std::optional<Target> target = TargetOf(tab);
  if (!target) {
    responder.Fail(kNoSuchTab, TabIdOf(tab) + " is not open");
    return std::nullopt;
  }
  const bool in_strip = target->kind == SurfaceKind::kTab ||
                        target->kind == SurfaceKind::kExtensionPage;
  if (!in_strip ||
      target->window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
    responder.Fail(kNotNormalWindow,
                   TabIdOf(tab) + " is not a tab of a normal browser window");
    return std::nullopt;
  }
  // The Chrome extension API refuses the same change during a tab drag.
  if (!TabListInterface::CanEditTabList(*target->window->GetProfile())) {
    responder.Fail(kInternal,
                   "the person drags a tab; the tab strip cannot change "
                   "until the drop");
    return std::nullopt;
  }
  return target;
}

// The index param of moveTab: an integer of 0 or more. A value past the int
// range clamps, as an index past the end does (spec D4).
bool ReadIndex(const base::DictValue& params,
               std::optional<int>* out,
               AutomationResponder& responder) {
  const base::Value* value = params.Find("index");
  if (!value) {
    return true;
  }
  const std::optional<double> number = value->GetIfDouble();
  if (!number || !std::isfinite(*number) || *number < 0 ||
      std::floor(*number) != *number) {
    responder.Fail(kInvalidArgument, "index is an integer of 0 or more");
    return false;
  }
  *out = base::saturated_cast<int>(*number);
  return true;
}

// Ends the page focus hold of `tab` before a move to another window (spec
// D9). False after it failed the responder: a button or a key that a down
// gesture holds on the tab keeps the tab in its window.
bool LeaveWindow(content::WebContents* tab, AutomationResponder& responder) {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  AutomationSession* session = endpoint ? endpoint->session() : nullptr;
  if (!session) {
    return true;
  }
  for (const auto& [window, held] : session->held_input) {
    if (held->web_contents() != tab) {
      continue;
    }
    if (held->buttons()) {
      responder.Fail(kButtonHeld, "a mouse button is held on " +
                                      TabIdOf(tab) +
                                      "; an up gesture releases it");
      return false;
    }
    if (!held->keys().empty()) {
      responder.Fail(kKeyHeld, "a key is held on " + TabIdOf(tab) +
                                   "; an up stroke releases it");
      return false;
    }
  }
  if (TabDriver* driver = session->FindDriver(tab)) {
    driver->focus_hold.Hold(nullptr);
  }
  return true;
}

// The proxyRule param of newTab: a rule id, or absent.
bool ReadProxyRule(const base::DictValue& params,
                   std::string* out,
                   AutomationResponder& responder) {
  const base::Value* value = params.Find("proxyRule");
  if (!value) {
    return true;
  }
  if (!value->is_string() || value->GetString().empty()) {
    responder.Fail(kInvalidParams, "proxyRule is a rule id");
    return false;
  }
  *out = value->GetString();
  return true;
}

}  // namespace

std::optional<Target> TargetOf(const content::WebContents* wanted) {
  std::optional<Target> found;
  ForEachTarget([&](const Target& target) {
    if (target.contents == wanted) {
      found = target;
    }
  });
  return found;
}

void ReplyTab(const content::WebContents* tab,
              std::string_view lost,
              AutomationResponder responder) {
  std::optional<base::DictValue> info = tab ? InfoOf(tab) : std::nullopt;
  if (!info) {
    responder.Fail(kInternal, lost);
    return;
  }
  responder.Reply(
      base::Value(base::DictValue().Set("tab", std::move(*info))));
}

void ListTabs(const base::DictValue& params, AutomationResponder responder) {
  base::ListValue tabs;
  const content::WebContents* default_tab = DrivenTab();
  ForEachTarget([&](const Target& target) {
    tabs.Append(InfoJson(target, default_tab));
  });
  responder.Reply(
      base::Value(base::DictValue().Set("tabs", std::move(tabs))));
}

void NewTab(const base::DictValue& params, AutomationResponder responder) {
  bool window = true;
  // With window false, foreground true makes the tab the active tab of the
  // last active window, so it becomes the default tab (organisation D10).
  bool foreground = false;
  GURL url(url::kAboutBlankURL);
  std::string proxy_rule;
  if (!ReadProxyRule(params, &proxy_rule, responder) ||
      !ReadBool(params, "window", &window, responder) ||
      !ReadBool(params, "foreground", &foreground, responder) ||
      !ReadUrl(params, &url, responder)) {
    return;
  }
  content::WebContents* current = DrivenTab();
  BrowserWindowInterface* last =
      current ? GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(
                    current)
              : nullptr;
  if (!last) {
    responder.Fail(kNoTab, "no browser window has a tab");
    return;
  }
  // The tab has its rule before its first request.
  ScopedNewTabProxyRule new_tab_rule(std::move(proxy_rule));
  // A new window becomes the last active window, so its tab is the default
  // tab (D16).
  content::WebContents* tab =
      window ? OpenTabWindow(last->GetProfile(), url)
             : chrome::AddAndReturnTabAt(last, url, -1, foreground);
  ReplyTab(tab, "the browser opened no tab", std::move(responder));
}

void CloseTab(const base::DictValue& params, AutomationResponder responder) {
  if (!params.FindString("tab")) {
    responder.Fail(kInvalidParams, "closeTab needs a tab id");
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  std::optional<Target> target = TargetOf(tab);
  if (!target) {
    responder.Fail(kNoSuchTab, TabIdOf(tab) + " is not open");
    return;
  }
  if (target->kind == SurfaceKind::kTab && OpenWebTabs() <= 1) {
    responder.Fail(kLastTab, TabIdOf(tab) +
                                 " is the only open tab; closing it would "
                                 "end the session");
    return;
  }
  // TabLifetime drops the tab's state once the tab is gone, so a close that
  // a leave-page dialog holds keeps it.
  // The waiter observes before the close, which can destroy the tab at once.
  auto* waiter = new CloseWaiter(tab, std::move(responder));
  base::WeakPtr<content::WebContents> closing = tab->GetWeakPtr();
  StartClose(*target);
  // A tab that left every window counts as closed while its unload runs.
  if (closing && !InfoOf(closing.get())) {
    waiter->Finish(true);
  }
}

void PinTab(const base::DictValue& params, AutomationResponder responder) {
  std::optional<Target> target = StripTarget(params, "pinTab", responder);
  if (!target) {
    return;
  }
  std::optional<bool> pinned = params.FindBool("pinned");
  if (!pinned) {
    responder.Fail(kInvalidParams, "pinTab needs pinned, a boolean");
    return;
  }
  // A pin goes to the end of the pinned tabs, an unpin to the first place
  // after them. A tab already in that state stays (spec D3).
  target->window->GetTabStripModel()->SetTabPinned(target->index, *pinned);
  ReplyTab(target->contents, "the tab left its window", std::move(responder));
}

void MoveTab(const base::DictValue& params, AutomationResponder responder) {
  std::optional<Target> target = StripTarget(params, "moveTab", responder);
  std::optional<int> index;
  if (!target || !ReadIndex(params, &index, responder)) {
    return;
  }
  const base::Value* window = params.Find("window");
  if (window && !window->is_string()) {
    responder.Fail(kInvalidArgument, "window is a window id or \"new\"");
    return;
  }
  if (!index && !window) {
    responder.Fail(kInvalidArgument, "moveTab needs index, window or both");
    return;
  }
  content::WebContents* tab = target->contents;
  BrowserWindowInterface* source = target->window;
  TabStripModel* strip = source->GetTabStripModel();
  const bool fresh = window && window->GetString() == kNewWindow;
  BrowserWindowInterface* destination = source;
  if (window && !fresh) {
    const std::string& id = window->GetString();
    destination = FindWindow(id);
    if (!destination || destination->GetProfile() != source->GetProfile()) {
      responder.Fail(kNoSuchWindow, "no open window " + id);
      return;
    }
    if (destination->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
      responder.Fail(kNotNormalWindow, id + " is not a normal browser window");
      return;
    }
  }
  if (destination == source && !fresh) {
    // The move clamps to the end and to the zone of the pinned state (D4).
    strip->MoveWebContentsAt(target->index, index.value_or(strip->count()),
                             /*select_after_move=*/false);
    ReplyTab(tab, "the tab left its window", std::move(responder));
    return;
  }
  // A new window for the only tab of a window changes nothing (spec D8).
  if (fresh && strip->count() == 1) {
    ReplyTab(tab, "the tab left its window", std::move(responder));
    return;
  }
  if (!LeaveWindow(tab, responder)) {
    return;
  }
  if (fresh) {
    destination = CreateTabWindow(source->GetProfile());
    if (!destination) {
      responder.Fail(kInternal, "the profile cannot open a window");
      return;
    }
  }
  const bool pinned = strip->IsTabPinned(target->index);
  // The tab keeps its contents, so its id, page and recorders stay (D5). A
  // source window with no tab left closes, as after a tab drag (D8).
  std::unique_ptr<tabs::TabModel> moved =
      strip->DetachTabAtForInsertion(target->index);
  TabStripModel* into = destination->GetTabStripModel();
  // The insert clamps to the zone of the pinned state. The tab enters an
  // existing window in the background (D6).
  into->InsertDetachedTabAt(
      index && !fresh ? *index : into->count(), std::move(moved),
      (pinned ? AddTabTypes::ADD_PINNED : AddTabTypes::ADD_NONE) |
          (fresh ? AddTabTypes::ADD_ACTIVE : AddTabTypes::ADD_NONE));
  if (fresh) {
    ShowTabWindow(destination);
  }
  ReplyTab(tab, "the tab left every window", std::move(responder));
}

}  // namespace antidetect
