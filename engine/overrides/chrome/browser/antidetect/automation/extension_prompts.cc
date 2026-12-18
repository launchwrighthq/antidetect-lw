#include "chrome/browser/antidetect/automation/extension_prompts.h"

#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/i18n/time_formatting.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/extensions/extension_install_prompt_show_params.h"
#include "chrome/browser/ui/views/extensions/extension_install_dialog_view.h"
#include "components/constrained_window/constrained_window_views.h"
#include "extensions/browser/api/permissions/permissions_api_helpers.h"
#include "extensions/browser/extension_install_prompt_client.h"
#include "extensions/browser/install_prompt_data.h"
#include "extensions/common/api/permissions.h"
#include "extensions/common/extension.h"
#include "extensions/common/permissions/permission_set.h"
#include "ui/views/widget/widget.h"

namespace antidetect {

namespace {

using Payload = extensions::ExtensionInstallPromptClient::DoneCallbackPayload;
using Result = extensions::ExtensionInstallPromptClient::Result;

struct HeldPrompt {
  std::string id;
  std::string extension_id;
  std::vector<std::string> permissions;
  std::vector<std::string> origins;
  base::Time since;
  // The callback of PermissionsRequestFunction. The dialog holds a callback
  // that runs this one only while the prompt is held.
  ExtensionInstallPrompt::DoneCallback done;
  base::WeakPtr<views::Widget> widget;
};

std::vector<HeldPrompt>& Prompts() {
  static base::NoDestructor<std::vector<HeldPrompt>> prompts;
  return *prompts;
}

// Removes the prompt `id` and returns its callback, or a null callback when
// another answer came first.
ExtensionInstallPrompt::DoneCallback Release(
    std::string_view id,
    base::WeakPtr<views::Widget>* widget) {
  std::vector<HeldPrompt>& prompts = Prompts();
  for (auto it = prompts.begin(); it != prompts.end(); ++it) {
    if (it->id == id) {
      ExtensionInstallPrompt::DoneCallback done = std::move(it->done);
      if (widget) {
        *widget = it->widget;
      }
      prompts.erase(it);
      return done;
    }
  }
  return ExtensionInstallPrompt::DoneCallback();
}

void AnswerFromDialog(const std::string& id, Payload payload) {
  ExtensionInstallPrompt::DoneCallback done = Release(id, nullptr);
  if (done) {
    std::move(done).Run(payload);
  }
}

// ShowExtensionInstallDialogImpl with the prompt held. A prompt of
// ConfirmPermissions has a parent window and no parent web contents, so the
// stock activation of a parent tab never applies.
void ShowHeldPrompt(const std::string& extension_id,
                    const std::vector<std::string>& permissions,
                    const std::vector<std::string>& origins,
                    std::unique_ptr<ExtensionInstallPromptShowParams> params,
                    ExtensionInstallPrompt::DoneCallback done,
                    std::unique_ptr<extensions::InstallPromptData> prompt) {
  static int next_id = 0;
  const std::string id = "prompt-" + base::NumberToString(++next_id);
  gfx::NativeWindow parent = params->GetParentWindow();
  auto dialog = std::make_unique<ExtensionInstallDialogView>(
      std::move(params), base::BindOnce(&AnswerFromDialog, id),
      std::move(prompt));
  views::Widget* widget =
      constrained_window::CreateBrowserModalDialogViews(std::move(dialog),
                                                        parent);
  Prompts().push_back({id, extension_id, permissions, origins,
                       base::Time::Now(), std::move(done),
                       widget->GetWeakPtr()});
  widget->Show();
}

base::ListValue ToList(const std::vector<std::string>& values) {
  base::ListValue list;
  for (const std::string& value : values) {
    list.Append(value);
  }
  return list;
}

}  // namespace

ExtensionInstallPrompt::ShowDialogCallback HoldPermissionPrompt(
    const extensions::Extension& extension,
    const extensions::PermissionSet& permissions) {
  // The names and the origins of chrome.permissions.getAll.
  std::unique_ptr<extensions::api::permissions::Permissions> packed =
      extensions::permissions_api_helpers::PackPermissionSet(permissions);
  return base::BindRepeating(
      &ShowHeldPrompt, extension.id(),
      packed->permissions.value_or(std::vector<std::string>()),
      packed->origins.value_or(std::vector<std::string>()));
}

base::ListValue ReadHeldPrompts() {
  base::ListValue list;
  for (const HeldPrompt& prompt : Prompts()) {
    list.Append(base::DictValue()
                    .Set("id", prompt.id)
                    .Set("extensionId", prompt.extension_id)
                    .Set("kind", "permissions")
                    .Set("permissions", ToList(prompt.permissions))
                    .Set("origins", ToList(prompt.origins))
                    .Set("since", base::TimeFormatAsIso8601(prompt.since)));
  }
  return list;
}

bool AnswerHeldPrompt(std::string_view id, bool accept) {
  base::WeakPtr<views::Widget> widget;
  ExtensionInstallPrompt::DoneCallback done = Release(id, &widget);
  if (!done) {
    return false;
  }
  // The dialog cancels on close, and its callback finds no held prompt.
  if (widget) {
    widget->Close();
  }
  std::move(done).Run(
      Payload(accept ? Result::ACCEPTED : Result::USER_CANCELED));
  return true;
}

}  // namespace antidetect
