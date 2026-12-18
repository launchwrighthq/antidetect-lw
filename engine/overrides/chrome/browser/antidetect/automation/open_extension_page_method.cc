#include <string_view>

#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/ui/browser_tabstrip.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "content/public/browser/web_contents.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest_handlers/options_page_info.h"
#include "url/gurl.h"

// openExtensionPage of extension-automation spec 2.4 (D7).

namespace antidetect {

namespace {

// The path rule of spec 2.4: relative, inside the extension root.
bool SafeExtensionPath(std::string_view path) {
  return !path.empty() && path.front() != '/' &&
         path.find("..") == std::string_view::npos &&
         path.find(':') == std::string_view::npos &&
         path.find('\\') == std::string_view::npos;
}

}  // namespace

void OpenExtensionPage(const base::DictValue& params,
                       AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  const extensions::Extension* extension =
      ReadLoadedExtension(params, responder);
  bool window = true;
  if (!extension || !ReadBool(params, "window", &window, responder)) {
    return;
  }
  GURL url;
  if (const base::Value* path = params.Find("path")) {
    if (!path->is_string() || !SafeExtensionPath(path->GetString())) {
      responder.Fail(kInvalidExtensionPath,
                     "path is relative to the extension root, with no "
                     "leading /, no .., no : and no \\");
      return;
    }
    url = extension->GetResourceURL(path->GetString());
  } else {
    url = extensions::OptionsPageInfo::GetOptionsPage(extension);
    if (!url.is_valid()) {
      responder.Fail(kNoOptionsPage,
                     extension->id() + " has no options page");
      return;
    }
  }
  BrowserWindowInterface* last = LastActiveNormalWindow();
  if (!last) {
    responder.Fail(kNoTab, "no normal browser window is open");
    return;
  }
  // A new window becomes the last active window, but its extension page
  // never makes it hold the default tab (D4).
  content::WebContents* tab =
      window ? OpenTabWindow(last->GetProfile(), url)
             : chrome::AddAndReturnTabAt(last, url, -1, /*foreground=*/false);
  if (!tab) {
    responder.Fail(kInternal, "the browser opened no tab");
    return;
  }
  responder.Reply(base::Value(base::DictValue().Set("tab", TabIdOf(tab))));
}

}  // namespace antidetect
