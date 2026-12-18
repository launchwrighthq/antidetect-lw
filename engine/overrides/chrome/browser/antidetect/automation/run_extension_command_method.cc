#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_info.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/extension_surfaces.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/extensions/extension_tab_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/extensions/extensions_container.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/toolbar/toolbar_action_view_model.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/event_router.h"
#include "extensions/browser/extension_event_histogram_value.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/permissions/active_tab_permission_granter.h"
#include "extensions/common/command.h"
#include "extensions/common/event_args.h"
#include "extensions/common/extension.h"
#include "extensions/common/extension_id.h"
#include "extensions/common/mojom/context_type.mojom.h"

// runExtensionCommand of extension-automation spec 2.7 (D13). A named
// command takes the path of ExtensionKeybindingRegistry::CommandExecuted,
// the path of its shortcut: the activeTab grant, then commands.onCommand with
// the tab. An action command runs the toolbar action of the tab's window, as
// runExtensionAction does, and a popup that it opens stays open (spec D6).

namespace antidetect {

namespace {

constexpr char kOnCommandEventName[] = "commands.onCommand";

// DispatchCommandEvent of extension_keybinding_registry.cc.
void DispatchCommandEvent(const extensions::ExtensionId& extension_id,
                          const std::string& command,
                          base::WeakPtr<content::WebContents> tab) {
  if (!tab) {
    return;
  }
  content::BrowserContext* context = tab->GetBrowserContext();
  const extensions::Extension* extension =
      extensions::ExtensionRegistry::Get(context)
          ->enabled_extensions()
          .GetByID(extension_id);
  if (!extension) {
    return;
  }
  auto args = base::MakeRefCounted<extensions::EventArgs>();
  args->data.Append(command);
  const extensions::ExtensionTabUtil::ScrubTabBehavior scrub =
      extensions::ExtensionTabUtil::GetScrubTabBehavior(
          extension, extensions::mojom::ContextType::kPrivilegedExtension,
          tab.get());
  args->data.Append(base::Value(
      extensions::ExtensionTabUtil::CreateTabObject(tab.get(), scrub,
                                                    extension)
          .ToValue()));
  auto event = std::make_unique<extensions::Event>(
      extensions::events::COMMANDS_ON_COMMAND, kOnCommandEventName,
      std::move(args), context);
  event->user_gesture = extensions::EventRouter::UserGestureState::kEnabled;
  extensions::EventRouter::Get(context)->DispatchEventToExtension(
      extension_id, std::move(event));
}

bool KnowsCommand(Profile* profile,
                  const extensions::Extension& extension,
                  const std::string& command) {
  for (const base::Value& entry : ExtensionCommandsOf(profile, extension)) {
    const std::string* name = entry.GetDict().FindString("name");
    if (name && *name == command) {
      return true;
    }
  }
  return false;
}

// The window whose toolbar holds the action for `tab`: its own window, or
// the toolbar window of a popup or a side panel.
BrowserWindowInterface* ToolbarWindowOf(content::WebContents* tab) {
  BrowserWindowInterface* window = nullptr;
  ForEachTarget([&](const Target& target) {
    if (target.contents == tab) {
      window = target.window;
    }
  });
  return window;
}

void RunActionCommand(const extensions::Extension& extension,
                      content::WebContents* tab,
                      AutomationResponder responder) {
  BrowserWindowInterface* window = ToolbarWindowOf(tab);
  ExtensionsContainer* toolbar =
      window ? ExtensionsContainer::From(*window) : nullptr;
  if (!toolbar) {
    responder.Fail(kNoToolbarWindow,
                   "the window of " + TabIdOf(tab) + " shows no toolbar");
    return;
  }
  ToolbarActionViewModel* action = toolbar->GetActionForId(extension.id());
  content::WebContents* active =
      window->GetTabStripModel()->GetActiveWebContents();
  if (!action || !active) {
    responder.Fail(kNoAction, "the toolbar of " + WindowIdOf(window) +
                                  " holds no action of " + extension.id());
    return;
  }
  if (!action->IsEnabled(active)) {
    responder.Fail(kActionDisabled, "the action of " + extension.id() +
                                        " is off for " + TabIdOf(active));
    return;
  }
  // A popup that shows already stays as it is, as for a second
  // runExtensionAction.
  if (!action->IsShowingPopup()) {
    action->ExecuteUserAction(
        ToolbarActionViewModel::InvocationSource::kCommand);
    ForEachExtensionView(window, [&](const ExtensionView& view) {
      if (view.kind == SurfaceKind::kExtensionPopup &&
          view.extension_id == extension.id()) {
        KeepPopupOpen(view.contents);
      }
    });
  }
  responder.Reply(base::Value(base::DictValue().Set("ran", true)));
}

}  // namespace

void RunExtensionCommand(const base::DictValue& params,
                         AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  const extensions::Extension* extension =
      ReadLoadedExtension(params, responder);
  if (!extension) {
    return;
  }
  const std::string* command = params.FindString("command");
  if (!command || command->empty()) {
    responder.Fail(kInvalidParams, "command is a command name string");
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  if (!KnowsCommand(ExtensionProfile(), *extension, *command)) {
    responder.Fail(kUnknownCommand,
                   extension->id() + " has no command " + *command);
    return;
  }
  if (extensions::Command::IsActionRelatedCommand(*command)) {
    RunActionCommand(*extension, tab, std::move(responder));
    return;
  }
  base::OnceClosure dispatch =
      base::BindOnce(&DispatchCommandEvent, extension->id(), *command,
                     tab->GetWeakPtr());
  auto* granter = extensions::ActiveTabPermissionGranter::FromWebContents(tab);
  if (granter) {
    granter->GrantIfRequested(extension, std::move(dispatch));
  } else {
    std::move(dispatch).Run();
  }
  responder.Reply(base::Value(base::DictValue().Set("ran", true)));
}

}  // namespace antidetect
