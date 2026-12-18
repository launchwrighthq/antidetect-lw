#include "extensions/browser/antidetect/command_line_install_record.h"

#include <optional>
#include <string>

#include "base/values.h"
#include "base/version.h"
#include "extensions/browser/extension_prefs.h"
#include "extensions/common/extension.h"
#include "extensions/common/mojom/manifest.mojom-shared.h"

namespace extensions {

namespace {

constexpr char kLoadedVersionPref[] = "antidetect_loaded_version";

}  // namespace

bool RecordCommandLineLoad(ExtensionPrefs& prefs,
                           const Extension& extension,
                           base::Version& previous_version) {
  if (extension.location() != mojom::ManifestLocation::kCommandLine) {
    return true;
  }
  std::string text;
  prefs.ReadPrefAsString(extension.id(), kLoadedVersionPref, &text);
  const base::Version recorded(text);
  prefs.UpdateExtensionPref(extension.id(), kLoadedVersionPref,
                            base::Value(extension.version().GetString()));
  // A valid previous_version means the registry still holds the extension,
  // as at a reload in a running browser. The stock update event stands.
  if (previous_version.IsValid() || !recorded.IsValid()) {
    return true;
  }
  if (recorded == extension.version()) {
    return false;
  }
  previous_version = recorded;
  return true;
}

void ForgetCommandLineLoad(ExtensionPrefs& prefs,
                           const ExtensionId& extension_id) {
  // UpdateExtensionPref makes an entry for an id that has none.
  std::string text;
  if (prefs.ReadPrefAsString(extension_id, kLoadedVersionPref, &text)) {
    prefs.UpdateExtensionPref(extension_id, kLoadedVersionPref, std::nullopt);
  }
}

}  // namespace extensions
