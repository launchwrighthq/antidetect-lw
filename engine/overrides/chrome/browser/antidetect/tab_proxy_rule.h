#ifndef CHROME_BROWSER_ANTIDETECT_TAB_PROXY_RULE_H_
#define CHROME_BROWSER_ANTIDETECT_TAB_PROXY_RULE_H_

#include <map>
#include <string>

#include "base/functional/callback_forward.h"
#include "base/types/expected.h"
#include "base/values.h"

struct NavigateParams;

namespace base {
class CommandLine;
}

namespace content {
struct AntidetectProxyTable;
class WebContents;
}  // namespace content

namespace antidetect {

// --antidetect-proxy-routes=<file> (tab-and-domain-proxy spec 2.4).
inline constexpr char kProxyRoutesSwitch[] = "antidetect-proxy-routes";
// The session data of a tab that holds its rule id (spec 2.8).
inline constexpr char kTabProxySessionKey[] = "antidetect.proxy_rule";

// The table of SetProxyRoutesParams, or why `params` is none.
base::expected<content::AntidetectProxyTable, std::string> ParseProxyRoutes(
    const base::DictValue& params);

// Reads the file of the switch before any thread starts, so the network
// service starts with the table. False, with the reason in the log, for a file
// that does not parse: the browser must not start then. True with no switch.
bool LoadProxyRoutesFile(const base::CommandLine& command_line);

// Sets the rule of a tab, or clears it with "", and writes it to the session
// data of the tab. `done` runs once the open connections of the old route
// ended.
void SetTabProxyRule(content::WebContents* tab,
                     const std::string& rule,
                     base::OnceClosure done);

// The session data of a tab, read back before the tab loads.
void RestoreTabProxyRule(content::WebContents* tab,
                         const std::map<std::string, std::string>& extra_data);
void AddTabProxyExtraData(content::WebContents* tab,
                          std::map<std::string, std::string>* extra_data);

// Gives the tab that Navigate() just made its rule, before its first request:
// the rule of ScopedNewTabProxyRule, else the rule of the page whose link,
// click or context menu opens the tab (D8). A tab that the person opens has no
// such page.
void StartTabProxyRule(const NavigateParams& params, content::WebContents* tab);

// While it lives, the next new tab starts with `rule`.
class ScopedNewTabProxyRule {
 public:
  explicit ScopedNewTabProxyRule(std::string rule);
  ScopedNewTabProxyRule(const ScopedNewTabProxyRule&) = delete;
  ScopedNewTabProxyRule& operator=(const ScopedNewTabProxyRule&) = delete;
  ~ScopedNewTabProxyRule();
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_TAB_PROXY_RULE_H_
