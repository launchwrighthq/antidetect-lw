#include <optional>
#include <string>
#include <utility>

#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/one_window/one_window_state.h"
#include "ui/base/antidetect/desktop_presence.h"
#include "url/gurl.h"

// setOneWindow of one-window-in-engine spec 2.2. It is process-wide and takes
// no tab.

namespace antidetect {

namespace {

std::optional<BarDock> DockNamed(const std::string& name) {
  if (name == "bottom") {
    return BarDock::kBottom;
  }
  if (name == "top") {
    return BarDock::kTop;
  }
  if (name == "left") {
    return BarDock::kLeft;
  }
  if (name == "right") {
    return BarDock::kRight;
  }
  return std::nullopt;
}

// The settings of `params`, else nullopt after it failed the responder with
// invalid_params.
std::optional<OneWindowSettings> ReadSettings(const base::DictValue& params,
                                              AutomationResponder& responder) {
  const std::optional<bool> enabled = params.FindBool("enabled");
  if (!enabled) {
    responder.Fail(kInvalidParams, "enabled is a boolean");
    return std::nullopt;
  }
  OneWindowSettings settings;
  if (!*enabled) {
    return settings;
  }
  const std::string* bar_url = params.FindString("barUrl");
  const GURL url = bar_url ? GURL(*bar_url) : GURL();
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    responder.Fail(kInvalidParams, "barUrl is an http or https URL");
    return std::nullopt;
  }
  const std::string* dock_name = params.FindString("dock");
  const std::optional<BarDock> dock =
      dock_name ? DockNamed(*dock_name) : std::nullopt;
  if (!dock) {
    responder.Fail(kInvalidParams, "dock is bottom, top, left or right");
    return std::nullopt;
  }
  const std::string* app_id = params.FindString("appId");
  if (!app_id || app_id->empty()) {
    responder.Fail(kInvalidParams, "appId is a non-empty string");
    return std::nullopt;
  }
  settings.enabled = true;
  settings.bar_url = url;
  settings.dock = *dock;
  settings.app_id = *app_id;
  return settings;
}

}  // namespace

void SetOneWindow(const base::DictValue& params,
                  AutomationResponder responder) {
  std::optional<OneWindowSettings> settings = ReadSettings(params, responder);
  if (!settings) {
    return;
  }
  OneWindowState::Get().Set(std::move(*settings));
  responder.Reply(base::Value(
      base::DictValue()
          .Set("enabled", OneWindowEnabled())
          .Set("onDesktop", !ui::antidetect::IsOffDesktop())));
}

}  // namespace antidetect
