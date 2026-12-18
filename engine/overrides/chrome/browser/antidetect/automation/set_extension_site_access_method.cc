#include <optional>
#include <string>
#include <string_view>

#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_info.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/permissions/active_tab_permission_granter.h"
#include "extensions/browser/permissions/scripting_permissions_modifier.h"
#include "extensions/browser/permissions_manager.h"
#include "extensions/common/extension.h"
#include "extensions/common/extension_id.h"
#include "url/gurl.h"
#include "url/origin.h"

// setExtensionSiteAccess of extension-automation spec 2.6 (D12). It makes
// the changes of SitePermissionsHelper::UpdateSiteAccess, the puzzle menu
// path, for the site that `url` names instead of the active tab. With no
// url, on_click withdraws every granted site. The reload bubble of the
// puzzle menu is for a person and does not show.

namespace antidetect {

namespace {

using UserSiteAccess = extensions::PermissionsManager::UserSiteAccess;

std::optional<UserSiteAccess> ReadAccess(const std::string* name) {
  if (!name) {
    return std::nullopt;
  }
  if (*name == "on_click") {
    return UserSiteAccess::kOnClick;
  }
  if (*name == "on_site") {
    return UserSiteAccess::kOnSite;
  }
  if (*name == "on_all_sites") {
    return UserSiteAccess::kOnAllSites;
  }
  return std::nullopt;
}

// The activeTab grants of the extension on the tabs of `site`, or on every
// tab with an empty site, end as on the puzzle menu's on_click.
void ClearActiveTabGrants(const extensions::ExtensionId& id, const GURL& site) {
  ForEachTab([&](BrowserWindowInterface*, int, content::WebContents* tab) {
    auto* granter =
        extensions::ActiveTabPermissionGranter::FromWebContents(tab);
    if (granter && (site.is_empty() ||
                    url::IsSameOriginWith(tab->GetLastCommittedURL(), site))) {
      granter->ClearActiveExtensionAndNotify(id);
    }
  });
}

void Apply(Profile* profile,
           const extensions::Extension* extension,
           UserSiteAccess access,
           const GURL& site) {
  extensions::PermissionsManager* manager =
      extensions::PermissionsManager::Get(profile);
  // The puzzle menu keeps the broad grant to restore it after on_click.
  if (ExtensionSiteAccessOf(profile, *extension) == "on_all_sites") {
    manager->AddExtensionToPreviousBroadSiteAccessSet(extension->id());
  } else {
    manager->RemoveExtensionFromPreviousBroadSiteAccessSet(extension->id());
  }
  extensions::ScriptingPermissionsModifier modifier(profile, extension);
  switch (access) {
    case UserSiteAccess::kOnClick:
      if (manager->HasBroadGrantedHostPermissions(*extension)) {
        modifier.RemoveBroadGrantedHostPermissions();
      }
      modifier.SetWithholdHostPermissions(true);
      if (site.is_empty()) {
        modifier.RemoveAllGrantedHostPermissions();
      } else if (manager->HasGrantedHostPermission(*extension, site)) {
        modifier.RemoveGrantedHostPermission(site);
      }
      ClearActiveTabGrants(extension->id(), site);
      return;
    case UserSiteAccess::kOnSite:
      if (manager->HasBroadGrantedHostPermissions(*extension)) {
        modifier.RemoveBroadGrantedHostPermissions();
      }
      modifier.SetWithholdHostPermissions(true);
      if (!manager->HasGrantedHostPermission(*extension, site)) {
        modifier.GrantHostPermission(site);
      }
      return;
    case UserSiteAccess::kOnAllSites:
      modifier.SetWithholdHostPermissions(false);
      return;
  }
}

}  // namespace

void SetExtensionSiteAccess(const base::DictValue& params,
                            AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  const extensions::Extension* extension =
      ReadLoadedExtension(params, responder);
  if (!extension) {
    return;
  }
  const std::string* access_name = params.FindString("access");
  const std::optional<UserSiteAccess> access = ReadAccess(access_name);
  if (!access) {
    responder.Fail(kInvalidParams,
                   "access is on_click, on_site or on_all_sites");
    return;
  }
  const base::Value* url_param = params.Find("url");
  GURL site;
  if (url_param) {
    site = url_param->is_string() ? GURL(url_param->GetString()) : GURL();
    if (!site.is_valid() || !site.SchemeIsHTTPOrHTTPS()) {
      responder.Fail(kInvalidUrl, "url is the http or https url of a site");
      return;
    }
  } else if (*access == UserSiteAccess::kOnSite) {
    responder.Fail(kInvalidUrl, "on_site needs the url of the site");
    return;
  }
  Profile* profile = ExtensionProfile();
  extensions::PermissionsManager* manager =
      extensions::PermissionsManager::Get(profile);
  if (!ExtensionSiteAccessOf(profile, *extension)) {
    responder.Fail(kNoHostPermissions,
                   extension->id() + " asks for no host permissions");
    return;
  }
  // ScriptingPermissionsModifier::GrantHostPermission CHECKs a restricted
  // site, and a site that the extension never asked for grants nothing.
  if (!site.is_empty() &&
      !manager->CanUserSelectSiteAccess(*extension, site, *access)) {
    responder.Fail(kNoHostPermissions,
                   extension->id() + " asks for no " + *access_name +
                       " access to " + url::Origin::Create(site).Serialize());
    return;
  }
  Apply(profile, extension, *access, site);
  responder.Reply(
      base::Value(base::DictValue().Set("access", *access_name)));
}

}  // namespace antidetect
