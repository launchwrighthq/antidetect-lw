#include "chrome/browser/antidetect/one_window/profile_bar_profile.h"

#include "base/no_destructor.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/host_zoom_map.h"
#include "url/gurl.h"

namespace antidetect {

namespace {

// The zoom level of 100%.
constexpr double kActualSizeZoomLevel = 0;

const Profile::OTRProfileID& BarProfileId() {
  static const base::NoDestructor<Profile::OTRProfileID> id(
      Profile::OTRProfileID::CreateUnique("Antidetect::ProfileBar"));
  return *id;
}

}  // namespace

Profile* ProfileBarProfileFor(Profile* profile) {
  return profile->GetOriginalProfile()->GetOffTheRecordProfile(
      BarProfileId(), /*create_if_needed=*/true);
}

bool IsProfileBarProfile(const Profile* profile) {
  return profile && profile->IsOffTheRecord() &&
         profile->GetOTRProfileID() == BarProfileId();
}

bool IsProfileBarContext(content::BrowserContext* context) {
  return context && IsProfileBarProfile(Profile::FromBrowserContext(context));
}

void PinProfileBarZoom(Profile* bar_profile, const GURL& bar_url) {
  content::HostZoomMap::GetDefaultForBrowserContext(bar_profile)
      ->SetZoomLevelForHost(bar_url.GetHost(), kActualSizeZoomLevel);
}

}  // namespace antidetect
