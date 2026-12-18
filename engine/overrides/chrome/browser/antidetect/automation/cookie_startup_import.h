#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_COOKIE_STARTUP_IMPORT_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_COOKIE_STARTUP_IMPORT_H_

#include <optional>

#include "base/functional/callback_forward.h"
#include "base/values.h"
#include "services/network/public/mojom/cookie_manager.mojom-forward.h"

class Profile;

namespace antidetect {

// --antidetect-cookie-import=<path>: the CookieImportHandoff file of
// contracts/src/engineIpc.ts (cookie-import-export spec 2.5).
inline constexpr char kCookieImportSwitch[] = "antidetect-cookie-import";

// Defined in cookie_write_methods.cc. Writes each CookieInput of `cookies`
// through `manager` as setCookies does, then runs `done` with one
// SetCookieResult per input, in input order.
void WriteCookieInputs(network::mojom::CookieManager* manager,
                       const base::ListValue& cookies,
                       base::OnceCallback<void(base::ListValue)> done);

// With the switch, reads and deletes the handoff file, clears the jar of
// `profile` for mode replace, and writes every cookie. It returns when the
// writes finish, and chrome_browser_main.cc calls it before session restore
// creates the first tab.
void RunStartupCookieImport(Profile* profile);

// The SetCookieResult list of the startup import, for the first caller only.
// Nullopt without an import, for every later caller, and while the writes
// still run.
std::optional<base::ListValue> TakeStartupCookieImport();

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_COOKIE_STARTUP_IMPORT_H_
