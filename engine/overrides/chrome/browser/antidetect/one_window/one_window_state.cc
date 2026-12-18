#include "chrome/browser/antidetect/one_window/one_window_state.h"

#include <utility>

namespace antidetect {

// static
OneWindowState& OneWindowState::Get() {
  static base::NoDestructor<OneWindowState> state;
  return *state;
}

OneWindowState::OneWindowState() = default;
OneWindowState::~OneWindowState() = default;

void OneWindowState::Set(OneWindowSettings settings) {
  if (settings == settings_) {
    return;
  }
  settings_ = std::move(settings);
  callbacks_.Notify();
}

base::CallbackListSubscription OneWindowState::AddCallback(
    base::RepeatingClosure callback) {
  return callbacks_.Add(std::move(callback));
}

namespace {
bool g_stop_by_core = false;
int g_agent_tab_closes = 0;
}  // namespace

void MarkStopByCore() {
  g_stop_by_core = true;
}

bool StoppedByCore() {
  return g_stop_by_core;
}

ScopedAgentTabClose::ScopedAgentTabClose() {
  ++g_agent_tab_closes;
}

ScopedAgentTabClose::~ScopedAgentTabClose() {
  --g_agent_tab_closes;
}

bool AgentClosesTab() {
  return g_agent_tab_closes > 0;
}

bool OneWindowEnabled() {
  return OneWindowState::Get().settings().enabled;
}

const std::string& OneWindowAppId() {
  return OneWindowState::Get().settings().app_id;
}

base::CallbackListSubscription AddOneWindowCallback(
    base::RepeatingClosure callback) {
  return OneWindowState::Get().AddCallback(std::move(callback));
}

}  // namespace antidetect
