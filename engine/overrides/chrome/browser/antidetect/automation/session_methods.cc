#include "build/build_config.h"

#if !BUILDFLAG(IS_ANDROID)

#include <optional>
#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/task/single_thread_task_runner.h"
#include "base/uuid.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/capture_hub.h"
#include "chrome/browser/antidetect/automation/cookie_startup_import.h"
#include "chrome/browser/antidetect/automation/dialog_manager.h"
#include "chrome/browser/antidetect/automation/download_hub.h"
#include "chrome/browser/antidetect/automation/form_fill.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/extension_data_purge.h"
#include "chrome/browser/antidetect/one_window/one_window_state.h"
#include "chrome/browser/lifetime/application_lifetime_desktop.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "third_party/blink/public/common/antidetect/device_config.h"

namespace antidetect {

namespace {

// The config the browser started with, or null when it started without one.
// The shared reader accepts the plain JSON and the compact "z:" form.
const base::DictValue* LoadedConfig() {
  static const base::NoDestructor<std::optional<base::DictValue>> loaded(
      blink::antidetect::ReadDeviceConfig(
          *base::CommandLine::ForCurrentProcess()));
  return loaded->has_value() ? &loaded->value() : nullptr;
}

// The engine runs one profile per process. A launch can arrive before the
// first window, so the loaded last used profile counts too.
Profile* EngineProfile() {
  Profile* profile = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        profile = browser->GetProfile()->GetOriginalProfile();
        return false;
      });
  return profile ? profile : ProfileManager::GetLastUsedProfileIfLoaded();
}

// Applies the optional formFill of the launch (frameless-windows spec 2.5).
// Absent means on. False after an error answer.
bool ApplyLaunchFormFill(const base::DictValue& params,
                         AutomationResponder& responder) {
  const base::Value* form_fill = params.Find("formFill");
  if (form_fill && !form_fill->is_bool()) {
    responder.Fail(kInvalidParams, "formFill is a boolean");
    return false;
  }
  Profile* profile = EngineProfile();
  if (!profile && !form_fill) {
    return true;
  }
  if (!profile) {
    responder.Fail(kInternal,
                   "the engine has no loaded profile for formFill yet");
    return false;
  }
  ApplyFormFill(profile, !form_fill || form_fill->GetBool());
  return true;
}

// The launch answer waits for the extension data purge (profile-extensions
// spec 2.10). A client that left meanwhile gets no answer.
void ReplyLaunched(AutomationResponder responder, PurgedIds removed) {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  AutomationSession* session = endpoint ? endpoint->session() : nullptr;
  if (!session) {
    return;
  }
  if (!session->launched) {
    session->launched = true;
    session->session_id = base::Uuid::GenerateRandomV4().AsLowercaseString();
  }
  base::DictValue result =
      base::DictValue().Set("sessionId", session->session_id);
  if (removed) {
    base::ListValue ids;
    for (const std::string& id : *removed) {
      ids.Append(id);
    }
    result.Set("removedExtensionData", std::move(ids));
  }
  // The results of the startup cookie import go to the first launch only
  // (cookie-import-export spec 2.5).
  if (std::optional<base::ListValue> imported = TakeStartupCookieImport()) {
    result.Set("cookieImport", std::move(*imported));
  }
  responder.Reply(base::Value(std::move(result)));
}

}  // namespace

void Launch(const base::DictValue& params, AutomationResponder responder) {
  const base::DictValue* received = params.FindDict("deviceConfig");
  if (!received) {
    responder.Fail(kInvalidParams, "launch needs a deviceConfig object");
    return;
  }
  const base::DictValue* loaded = LoadedConfig();
  if (!loaded) {
    responder.Fail(kConfigMismatch,
                   "the engine started without --antidetect-device-config");
    return;
  }
  if (*loaded != *received) {
    responder.Fail(kConfigMismatch,
                   "the deviceConfig differs from the config the engine "
                   "started with; restart the engine with the new config");
    return;
  }
  if (!ApplyLaunchFormFill(params, responder)) {
    return;
  }
  WhenExtensionDataPurged(base::BindOnce(&ReplyLaunched, std::move(responder)));
}

void Close(const base::DictValue& params, AutomationResponder responder) {
  for (auto& entry : AutomationEndpoint::Get()->session()->drivers) {
    entry.second->file_slot.Clear();
  }
  ResetNetworkCapture();
  ResetDialogPolicy();
  ResetDownloads();
  responder.ReplyOk();
  MarkStopByCore();
  // As Exit of the browser menu: session restore keeps the tabs. The quit
  // flag also closes a window in one-window mode, which the engine keeps on a
  // close by the person (one-window-in-engine spec D6).
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&chrome::CloseAllBrowsersAndQuit));
}

void ReadFingerprint(const base::DictValue& params,
                     AutomationResponder responder) {
  base::DictValue presented = LoadedConfig()->Clone();
  presented.Remove("noiseSeeds");
  responder.Reply(base::Value(std::move(presented)));
}

}  // namespace antidetect

#endif  // !BUILDFLAG(IS_ANDROID)
