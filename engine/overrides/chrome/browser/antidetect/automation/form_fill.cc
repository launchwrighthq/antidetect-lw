#include "chrome/browser/antidetect/automation/form_fill.h"

#include "base/command_line.h"
#include "chrome/browser/profiles/profile.h"
#include "components/autofill/core/common/autofill_prefs.h"
#include "components/password_manager/core/common/password_manager_pref_names.h"
#include "components/prefs/pref_service.h"

namespace antidetect {

namespace {

// kCredentialsEnableService stops the save offer only: stock Chrome still
// fills with it off, so the password fill has kFormFillOffPref.
constexpr const char* kStockPrefs[] = {
    password_manager::prefs::kCredentialsEnableService,
    password_manager::prefs::kCredentialsEnableAutosignin,
    autofill::prefs::kAutofillProfileEnabled,
    autofill::prefs::kAutofillCreditCardEnabled,
};

}  // namespace

bool FormFillOff(const PrefService* prefs) {
  return prefs->GetBoolean(kFormFillOffPref) ||
         base::CommandLine::ForCurrentProcess()->HasSwitch(kFormFillOffSwitch);
}

void ApplyFormFill(Profile* profile, bool on) {
  PrefService* prefs = profile->GetPrefs();
  if (on && !prefs->GetBoolean(kFormFillOffPref)) {
    return;
  }
  for (const char* name : kStockPrefs) {
    if (on) {
      prefs->ClearPref(name);
    } else {
      prefs->SetBoolean(name, false);
    }
  }
  prefs->SetBoolean(kFormFillOffPref, !on);
}

}  // namespace antidetect
