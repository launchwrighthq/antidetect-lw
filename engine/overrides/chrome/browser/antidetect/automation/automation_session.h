#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_SESSION_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_SESSION_H_

#include <cstdint>
#include <map>
#include <memory>
#include <string>

namespace content {
class WebContents;
}

namespace antidetect {

class HeldInput;
struct TabDriver;

// The state of one attached client (agent-control spec 2.2). The endpoint
// creates it on connect and destroys it on disconnect, so state that must end
// with the agent session (an armed file slot, the page focus hold) belongs
// here and ends in the destructor.
struct AutomationSession {
  explicit AutomationSession(uint64_t client_id);
  AutomationSession(const AutomationSession&) = delete;
  AutomationSession& operator=(const AutomationSession&) = delete;
  ~AutomationSession();

  // The driver of `tab`, made on first use (spec 2.13).
  TabDriver& DriverFor(content::WebContents* tab);
  // The driver of `tab`, or null when the session never drove it.
  TabDriver* FindDriver(content::WebContents* tab);
  // The tab with `key` closed: its replay fails, its file slot expires and
  // its driver goes.
  void ForgetTab(int32_t key);
  // The held buttons and keys of the window of `tab` (input-gaps spec 2.8).
  HeldInput& HeldFor(content::WebContents* tab);

  const uint64_t client_id;
  bool launched = false;
  std::string session_id;

  // By window session id. A driver points at one, so the drivers go first.
  std::map<int32_t, std::unique_ptr<HeldInput>> held_input;
  // By tab key (tab_target.h).
  std::map<int32_t, std::unique_ptr<TabDriver>> drivers;
  // The click, hover, type, press and scroll calls with humanInput true. Each
  // follows the dispatchGesture that played it.
  int human_actions = 0;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_SESSION_H_
