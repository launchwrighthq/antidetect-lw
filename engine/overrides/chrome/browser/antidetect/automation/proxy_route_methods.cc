#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/activation_event_ring.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/tab_info.h"
#include "chrome/browser/antidetect/automation/tab_proxy_requests.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/antidetect/tab_proxy_rule.h"
#include "content/public/browser/antidetect_proxy_routes.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/page_transition_types.h"
#include "url/gurl.h"

// setProxyRoutes, setTabProxy and readTabProxyRequests of
// tab-and-domain-proxy spec 2.4 and 2.6.

namespace antidetect {

namespace {

// Loads `url` with GET in the place of the current entry.
void LoadInPlace(content::WebContents* tab,
                 const GURL& url,
                 const content::Referrer& referrer) {
  content::NavigationController::LoadURLParams params(url);
  params.transition_type = ui::PAGE_TRANSITION_RELOAD;
  params.referrer = referrer;
  params.should_replace_current_entry = true;
  tab->GetController().LoadURLWithParams(params);
}

// Loads the page of `tab` again through its new route. `pending` is the URL of
// a navigation that the change stopped. A tab that has not loaded since its
// restore loads later, with the new rule. The page of window.open('') has no
// URL to load: it stays, and its next requests take the new rule.
void LoadAgain(content::WebContents* tab, const GURL& pending) {
  content::NavigationController& controller = tab->GetController();
  if (pending.is_valid()) {
    controller.LoadURLWithParams(
        content::NavigationController::LoadURLParams(pending));
    return;
  }
  content::NavigationEntry* entry = controller.GetLastCommittedEntry();
  if (controller.NeedsReload() || !entry || entry->IsInitialEntry()) {
    return;
  }
  if (entry->GetHasPostData()) {
    LoadInPlace(tab, entry->GetURL(), entry->GetReferrer());
    return;
  }
  controller.Reload(content::ReloadType::NORMAL, /*check_for_repost=*/false);
}

// The "rule" param: a rule id, or null for none.
bool ReadRule(const base::DictValue& params,
              std::string* out,
              AutomationResponder& responder) {
  const base::Value* value = params.Find("rule");
  if (value && value->is_none()) {
    return true;
  }
  if (!value || !value->is_string() || value->GetString().empty()) {
    responder.Fail(kInvalidParams, "rule is a rule id or null");
    return false;
  }
  *out = value->GetString();
  return true;
}

}  // namespace

void SetProxyRoutes(const base::DictValue& params,
                    AutomationResponder responder) {
  base::expected<content::AntidetectProxyTable, std::string> table =
      ParseProxyRoutes(params);
  if (!table.has_value()) {
    responder.Fail(kInvalidParams, table.error());
    return;
  }
  content::SetAntidetectProxyTable(
      std::move(table.value()),
      base::BindOnce([](AutomationResponder responder) { responder.ReplyOk(); },
                     std::move(responder)));
}

void SetTabProxy(const base::DictValue& params, AutomationResponder responder) {
  std::string rule;
  bool reload = true;
  if (!params.FindString("tab")) {
    responder.Fail(kInvalidParams, "setTabProxy needs a tab id");
    return;
  }
  if (!ReadRule(params, &rule, responder) ||
      !ReadBool(params, "reload", &reload, responder)) {
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  const std::optional<Target> target = TargetOf(tab);
  if (!target) {
    responder.Fail(kNoSuchTab, TabIdOf(tab) + " is not open");
    return;
  }
  if (target->index < 0 || !TabsTakeProxyRule(target->window)) {
    responder.Fail(
        kNotNormalWindow,
        TabIdOf(tab) + " is not a tab of a normal or popup browser window");
    return;
  }
  if (content::AntidetectTabRuleOf(tab) == rule) {
    ReplyTab(tab, "the tab left its window", std::move(responder));
    return;
  }
  GURL pending;
  if (reload) {
    content::NavigationEntry* entry = tab->GetController().GetPendingEntry();
    if (entry && !tab->GetController().NeedsReload()) {
      pending = entry->GetURL();
    }
    tab->Stop();
  }
  SetTabProxyRule(
      tab, rule,
      base::BindOnce(
          [](base::WeakPtr<content::WebContents> tab, GURL pending, bool reload,
             AutomationResponder responder) {
            if (tab && reload) {
              LoadAgain(tab.get(), pending);
            }
            ReplyTab(tab.get(), "the tab closed", std::move(responder));
          },
          tab->GetWeakPtr(), std::move(pending), reload, std::move(responder)));
}

void ReadTabProxyRequests(const base::DictValue& params,
                          AutomationResponder responder) {
  std::optional<double> since;
  base::TimeDelta wait;
  if (!ReadCount(params, "since", &since, responder) ||
      !ReadWaitMs(params, &wait, responder)) {
    return;
  }
  TabProxyRequests().Read(since.value_or(0), wait, std::move(responder));
}

}  // namespace antidetect
