#include "chrome/browser/antidetect/automation/extension_info.h"

#include <memory>
#include <string>

#include "chrome/browser/extensions/commands/command_service.h"
#include "chrome/common/extensions/api/side_panel/side_panel_info.h"
#include "extensions/browser/extension_action.h"
#include "extensions/browser/extension_action_manager.h"
#include "extensions/browser/permissions_manager.h"
#include "extensions/common/api/extension_action/action_info.h"
#include "extensions/common/command.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest.h"
#include "extensions/common/manifest_handlers/background_info.h"
#include "extensions/common/manifest_handlers/options_page_info.h"
#include "extensions/common/permissions/permission_set.h"
#include "ui/base/accelerators/command.h"
#include "ui/events/keycodes/keyboard_codes.h"

namespace antidetect {

namespace {

base::DictValue CommandValue(const ui::Command& command, bool active) {
  return base::DictValue()
      .Set("name", command.command_name())
      .Set("description", command.description())
      .Set("shortcut", active ? command.accelerator().GetShortcutText()
                              : std::u16string());
}

base::Value ActionValue(content::BrowserContext* context,
                        const extensions::Extension& extension) {
  // A synthesized action stands for an extension whose manifest has none.
  const extensions::ActionInfo* info =
      extensions::ActionInfo::GetExtensionActionInfo(&extension);
  extensions::ExtensionAction* action =
      extensions::ExtensionActionManager::Get(context)->GetExtensionAction(
          extension);
  if (!info || info->synthesized || !action) {
    return base::Value();
  }
  const int tab = extensions::ExtensionAction::kDefaultTabId;
  return base::Value(base::DictValue()
                         .Set("title", action->GetTitle(tab))
                         .Set("popup", action->HasPopup(tab)));
}

}  // namespace

bool IsUserExtension(const extensions::Extension& extension) {
  return extension.is_extension() &&
         !extensions::Manifest::IsComponentLocation(extension.location());
}

// The order and the shortcut rule of CommandsGetAllFunction::Run.
base::ListValue ExtensionCommandsOf(content::BrowserContext* context,
                                    const extensions::Extension& extension) {
  base::ListValue commands;
  extensions::CommandService* service =
      extensions::CommandService::Get(context);
  for (extensions::ActionInfo::Type type :
       {extensions::ActionInfo::Type::kBrowser,
        extensions::ActionInfo::Type::kAction,
        extensions::ActionInfo::Type::kPage}) {
    extensions::Command command;
    bool active = false;
    if (service->GetExtensionActionCommand(extension.id(), type,
                                           extensions::CommandService::ALL,
                                           &command, &active)) {
      commands.Append(CommandValue(command, active));
    }
  }
  ui::CommandMap named;
  service->GetNamedCommands(extension.id(), extensions::CommandService::ALL,
                            extensions::CommandService::ANY_SCOPE, &named);
  for (const auto& entry : named) {
    const ui::Command& command = entry.second;
    const extensions::Command assigned =
        service->FindCommandByName(extension.id(), command.command_name());
    commands.Append(CommandValue(
        command, assigned.accelerator().key_code() != ui::VKEY_UNKNOWN));
  }
  return commands;
}

// The puzzle menu reads the access of one site. With no site, granted
// runtime hosts mean on_site.
std::optional<std::string_view> ExtensionSiteAccessOf(
    content::BrowserContext* context,
    const extensions::Extension& extension) {
  extensions::PermissionsManager* manager =
      extensions::PermissionsManager::Get(context);
  if (!manager->CanAffectExtension(extension) ||
      !manager->HasRequestedHostPermissions(extension)) {
    return std::nullopt;
  }
  if (!manager->HasWithheldHostPermissions(extension)) {
    return "on_all_sites";
  }
  const std::unique_ptr<extensions::PermissionSet> granted =
      manager->GetRuntimePermissionsFromPrefs(extension);
  return granted && !granted->effective_hosts().is_empty() ? "on_site"
                                                           : "on_click";
}

base::DictValue ExtensionInfoOf(content::BrowserContext* context,
                                const extensions::Extension& extension) {
  const std::optional<std::string_view> access =
      ExtensionSiteAccessOf(context, extension);
  return base::DictValue()
      .Set("id", extension.id())
      .Set("name", extension.name())
      .Set("version", extension.VersionString())
      .Set("manifestVersion", extension.manifest_version())
      .Set("action", ActionValue(context, extension))
      .Set("sidePanel", extensions::SidePanelInfo::HasSidePanel(&extension))
      .Set("worker",
           extensions::BackgroundInfo::IsServiceWorkerBased(&extension))
      .Set("optionsPage",
           extensions::OptionsPageInfo::HasOptionsPage(&extension))
      .Set("commands", ExtensionCommandsOf(context, extension))
      .Set("siteAccess",
           access ? base::Value(*access) : base::Value());
}

}  // namespace antidetect
