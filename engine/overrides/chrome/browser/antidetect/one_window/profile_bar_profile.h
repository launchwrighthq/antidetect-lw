#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_PROFILE_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_PROFILE_H_

class GURL;
class Profile;

namespace content {
class BrowserContext;
}

namespace antidetect {

// The off-the-record profile of the bar view and its bubbles
// (one-window-in-engine spec 2.10, D10). The engine has one, made at the
// first call. It has no cookie, history, extension or CDP target of `profile`.
Profile* ProfileBarProfileFor(Profile* profile);

bool IsProfileBarProfile(const Profile* profile);
bool IsProfileBarContext(content::BrowserContext* context);

// Keeps the bar page at 100% zoom, whatever the default zoom of the profile.
void PinProfileBarZoom(Profile* bar_profile, const GURL& bar_url);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_PROFILE_H_
