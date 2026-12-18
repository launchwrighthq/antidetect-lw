#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_PROFILE_BAR_KEYS_MAC_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_PROFILE_BAR_KEYS_MAC_H_

namespace antidetect {

// Installs or removes the NSEvent local monitor that takes the profile bar
// keys on macOS (one-window spec 2.9, A6). ProfileBarKeys::SetEnabled calls it.
void SetProfileBarKeyMonitor(bool enabled);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_PROFILE_BAR_KEYS_MAC_H_
