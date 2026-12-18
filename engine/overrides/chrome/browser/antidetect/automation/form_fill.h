#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_FORM_FILL_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_FORM_FILL_H_

class PrefService;
class Profile;

namespace antidetect {

// A profile pref, true after a launch with formFill false (frameless-windows
// spec D5). It stays in the profile for the next start.
inline constexpr char kFormFillOffPref[] = "antidetect.form_fill_off";

// The core starts the engine with this switch when formFill is false. The
// tabs that a start restores load before the launch message, so the switch
// covers the first start after a change from on to off.
inline constexpr char kFormFillOffSwitch[] = "antidetect-form-fill-off";

// True while the password client must fill nothing: the switch or the pref.
bool FormFillOff(const PrefService* prefs);

// The formFill value of a launch. Off turns off the offer to save passwords,
// the password fill, and the fill and save of addresses and cards. Saved data
// stays on disk. On after off gives the four stock prefs their defaults back.
// On with no off before it changes nothing.
void ApplyFormFill(Profile* profile, bool on);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_FORM_FILL_H_
