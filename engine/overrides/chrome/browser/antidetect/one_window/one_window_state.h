#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_STATE_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_STATE_H_

#include <string>

#include "base/callback_list.h"
#include "base/functional/callback_forward.h"
#include "base/no_destructor.h"
#include "url/gurl.h"

namespace antidetect {

enum class BarDock { kBottom, kTop, kLeft, kRight };

// The setOneWindow settings (one-window-in-engine spec 2.2). One engine runs
// one profile, so the settings are one per process.
struct OneWindowSettings {
  bool enabled = false;
  GURL bar_url;
  BarDock dock = BarDock::kBottom;
  std::string app_id;

  friend bool operator==(const OneWindowSettings&,
                         const OneWindowSettings&) = default;
};

class OneWindowState {
 public:
  static OneWindowState& Get();

  OneWindowState(const OneWindowState&) = delete;
  OneWindowState& operator=(const OneWindowState&) = delete;

  const OneWindowSettings& settings() const { return settings_; }

  // Runs every callback when `settings` differ from the current ones.
  void Set(OneWindowSettings settings);

  base::CallbackListSubscription AddCallback(base::RepeatingClosure callback);

 private:
  friend class base::NoDestructor<OneWindowState>;
  OneWindowState();
  ~OneWindowState();

  OneWindowSettings settings_;
  base::RepeatingClosureList callbacks_;
};

// The calls of the stock edits in one_window_integrate.py.
bool OneWindowEnabled();
const std::string& OneWindowAppId();
base::CallbackListSubscription AddOneWindowCallback(
    base::RepeatingClosure callback);

// The core stops the engine (IPC close). The quit then reports no "exiting",
// which is for an Exit by the person (spec 2.6).
void MarkStopByCore();
bool StoppedByCore();

// Held while an agent closes a tab. A last tab that an agent closes leaves a
// new tab page, as a person close does, but reports no "windowClose" (D11).
class ScopedAgentTabClose {
 public:
  ScopedAgentTabClose();
  ScopedAgentTabClose(const ScopedAgentTabClose&) = delete;
  ScopedAgentTabClose& operator=(const ScopedAgentTabClose&) = delete;
  ~ScopedAgentTabClose();
};
bool AgentClosesTab();

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_STATE_H_
