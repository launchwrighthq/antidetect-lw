#ifndef EXTENSIONS_BROWSER_ANTIDETECT_COMMAND_LINE_INSTALL_RECORD_H_
#define EXTENSIONS_BROWSER_ANTIDETECT_COMMAND_LINE_INSTALL_RECORD_H_

#include "extensions/common/extension_id.h"

namespace base {
class Version;
}

namespace extensions {

class Extension;
class ExtensionPrefs;

// installed_loader.cc skips kCommandLine records at startup, so every launch
// installs a --load-extension extension again. The profile records the
// version it loaded last in the ExtensionPrefs entry of the extension, which
// only an uninstall deletes.

// Records the version of a kCommandLine `extension`. Returns false when the
// record holds that version already: then no install event fires. With an
// older record and no `previous_version` from the registry, it sets
// `previous_version` to the record. Any other location returns true.
bool RecordCommandLineLoad(ExtensionPrefs& prefs,
                           const Extension& extension,
                           base::Version& previous_version);

// Drops the record, so the next load of `extension_id` is a first install.
void ForgetCommandLineLoad(ExtensionPrefs& prefs,
                           const ExtensionId& extension_id);

}  // namespace extensions

#endif  // EXTENSIONS_BROWSER_ANTIDETECT_COMMAND_LINE_INSTALL_RECORD_H_
