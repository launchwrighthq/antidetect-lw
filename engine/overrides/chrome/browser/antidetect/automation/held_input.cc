#include "chrome/browser/antidetect/automation/held_input.h"

#include <algorithm>

#include "base/functional/bind.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_session.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

// In release order.
constexpr int kButtons[] = {ui::EF_LEFT_MOUSE_BUTTON,
                            ui::EF_MIDDLE_MOUSE_BUTTON,
                            ui::EF_RIGHT_MOUSE_BUTTON};

}  // namespace

HeldInput::HeldInput() = default;
HeldInput::~HeldInput() = default;

int HeldInput::modifiers() const {
  int flags = 0;
  for (const Key& key : keys_) {
    flags |= key.flag;
  }
  return flags;
}

void HeldInput::PressButton(content::WebContents* tab, int button) {
  Hold(tab);
  buttons_ |= button;
}

void HeldInput::ReleaseButton(int button) {
  buttons_ &= ~button;
}

void HeldInput::PressKey(content::WebContents* tab, const Key& key) {
  Hold(tab);
  keys_.push_back(key);
}

void HeldInput::ReleaseKey(ui::DomCode code) {
  std::erase_if(keys_, [code](const Key& key) { return key.key.code == code; });
}

void HeldInput::Pause() {
  idle_.Stop();
}

void HeldInput::Renew() {
  if (!buttons_ && keys_.empty()) {
    Clear();
    return;
  }
  // Unretained: the timer belongs to this object.
  idle_.Start(FROM_HERE, kIdleRelease,
              base::BindOnce(&HeldInput::ReleaseInSession,
                             base::Unretained(this)));
}

void HeldInput::Release(TabDriver* driver) {
  content::WebContents* tab = web_contents();
  if (!tab || !driver) {
    // No release goes out, so no page drag waits for one.
    if (tab) {
      content::AntidetectCancelPageDrag(tab);
    }
    Clear();
    return;
  }
  const base::TimeTicks now = base::TimeTicks::Now();
  int modifiers = this->modifiers();
  // The leader capture skips the release, as it skips a replay step.
  driver->replay_mark.Begin(now);
  for (int button : kButtons) {
    if (buttons_ & button) {
      buttons_ &= ~button;
      SendMouseButton(tab, false, driver->pointer, button, 1,
                      buttons_ | modifiers, now);
    }
  }
  for (auto key = keys_.rbegin(); key != keys_.rend(); ++key) {
    modifiers &= ~key->flag;
    SendKey(tab, false, key->key, modifiers, now);
  }
  driver->replay_mark.End();
  Clear();
}

void HeldInput::DidFinishNavigation(content::NavigationHandle* navigation) {
  if (!navigation->IsInPrimaryMainFrame() || !navigation->HasCommitted() ||
      navigation->IsSameDocument()) {
    return;
  }
  // The release goes out after the commit's observers run.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE,
      base::BindOnce(&HeldInput::ReleaseInSession, weak_factory_.GetWeakPtr()));
}

void HeldInput::WebContentsDestroyed() {
  Clear();
}

void HeldInput::Hold(content::WebContents* tab) {
  if (web_contents() != tab) {
    Observe(tab);
  }
}

void HeldInput::ReleaseInSession() {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  AutomationSession* session = endpoint ? endpoint->session() : nullptr;
  content::WebContents* tab = web_contents();
  Release(session && tab ? session->FindDriver(tab) : nullptr);
}

void HeldInput::Clear() {
  buttons_ = 0;
  keys_.clear();
  idle_.Stop();
  Observe(nullptr);
}

}  // namespace antidetect
