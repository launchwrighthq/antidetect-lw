#ifndef CHROME_BROWSER_ANTIDETECT_EXTENSION_DATA_PURGE_H_
#define CHROME_BROWSER_ANTIDETECT_EXTENSION_DATA_PURGE_H_

#include <optional>
#include <string>
#include <vector>

#include "base/functional/callback.h"

class Profile;

namespace antidetect {

// --antidetect-remove-extension-data=<id>,<id> (profile-extensions spec 2.10).
inline constexpr char kRemoveExtensionDataSwitch[] =
    "antidetect-remove-extension-data";

using PurgedIds = std::optional<std::vector<std::string>>;

// Clears the data of each extension that the switch names, then runs `then`.
// Only the first regular profile purges; any other call, and a run without
// the switch, runs `then` before it returns.
void PurgeExtensionDataThen(Profile* profile, base::OnceClosure then);

// Runs `done` once the purge finished, with the cleared ids, or with nullopt
// at once when the browser started without the switch.
void WhenExtensionDataPurged(base::OnceCallback<void(PurgedIds)> done);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_EXTENSION_DATA_PURGE_H_
