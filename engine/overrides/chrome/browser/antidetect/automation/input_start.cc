#include "chrome/browser/antidetect/automation/input_start.h"

#include <optional>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "build/build_config.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_session.h"
#include "chrome/browser/antidetect/automation/ax_snapshot.h"
#include "chrome/browser/antidetect/automation/held_input.h"
#include "chrome/browser/antidetect/automation/input_replay.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

// True when a tab of the window of `tab` replays a gesture: the tabs of one
// window share one input lane (spec 2.13).
bool LaneBusy(AutomationSession* session, content::WebContents* tab) {
  BrowserWindowInterface* browser =
      GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(tab);
  if (!browser) {
    return false;
  }
  TabStripModel* strip = browser->GetTabStripModel();
  for (int index = 0; index < strip->count(); ++index) {
    TabDriver* driver = session->FindDriver(strip->GetWebContentsAt(index));
    if (driver && driver->replay) {
      return true;
    }
  }
  return false;
}

// The session and the driver of `tab` when no gesture plays in its window,
// with the tab made active in its tab strip. Otherwise it answers the call.
bool ClaimTab(content::WebContents* tab,
              AutomationResponder& responder,
              AutomationSession** session,
              TabDriver** driver) {
#if !defined(USE_AURA) && !BUILDFLAG(IS_MAC)
  responder.Fail(kNotImplemented,
                 "the engine input replay runs on aura platforms and macOS");
  return false;
#else
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  *session = endpoint ? endpoint->session() : nullptr;
  if (!*session) {
    responder.Fail(kNotLaunched, "the client left");
    return false;
  }
  if (LaneBusy(*session, tab)) {
    responder.Fail(kGestureInProgress,
                   "another gesture is still playing in the tab's window");
    return false;
  }
  *driver = &(*session)->DriverFor(tab);
  (*driver)->held = &(*session)->HeldFor(tab);
  if (ActivateInTabStrip(tab)) {
    (*driver)->awaiting_shown = true;
  }
  return true;
#endif  // !defined(USE_AURA) && !BUILDFLAG(IS_MAC)
}

void OnSnapshot(base::WeakPtr<content::WebContents> tab,
                std::string ref,
                AutomationResponder responder,
                RefCallback then,
                std::optional<PageSnapshot> snapshot) {
  if (!tab) {
    responder.Fail(kNoTab, "the tab closed");
    return;
  }
  if (!snapshot) {
    responder.Fail(kInternal, "the page gave no accessibility snapshot");
    return;
  }
  auto box = snapshot->boxes.find(ref);
  if (box == snapshot->boxes.end()) {
    responder.Fail(kNoSuchRef, "no element " + ref + " in the tab");
    return;
  }
  AutomationSession* session = nullptr;
  TabDriver* driver = nullptr;
  if (!ClaimTab(tab.get(), responder, &session, &driver)) {
    return;
  }
  const std::string* focused = snapshot->json.FindString("focusedRef");
  std::move(then).Run(driver, tab.get(), box->second,
                      focused && *focused == ref, std::move(responder));
}

}  // namespace

bool InputTarget(const base::DictValue& params,
                 AutomationResponder& responder,
                 AutomationSession** session,
                 TabDriver** driver,
                 content::WebContents** tab) {
  *tab = ResolveTab(params, responder);
  return *tab && ClaimTab(*tab, responder, session, driver);
}

void WithRef(content::WebContents* tab,
             const std::string& ref,
             AutomationResponder responder,
             RefCallback then) {
  TakePageSnapshot(tab, base::BindOnce(&OnSnapshot, tab->GetWeakPtr(), ref,
                                       std::move(responder), std::move(then)));
}

void StartReplay(std::unique_ptr<InputReplay> replay,
                 TabDriver* driver,
                 content::WebContents* tab,
                 AutomationResponder responder) {
  driver->focus_hold.Hold(tab);
  InputReplay::Play(std::move(replay), driver, std::move(responder));
}

}  // namespace antidetect
