#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_NAVIGATION_OUTCOME_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_NAVIGATION_OUTCOME_H_

#include <optional>
#include <string>

namespace content {
class NavigationHandle;
}

namespace antidetect {

// The outcome of a finished navigation, the same for navigate and the load
// state. An HTTP error status with an empty body commits Chrome's error page
// with ERR_HTTP_RESPONSE_CODE_FAILURE; it counts as a committed document with
// its status, as a body with the same status does.
bool CommittedDocument(content::NavigationHandle* handle);

// The HTTP status of an http or https response, else nullopt.
std::optional<int> ResponseStatus(content::NavigationHandle* handle);

// The ERR_* name of a navigation that committed no document.
std::string NetErrorName(content::NavigationHandle* handle);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_NAVIGATION_OUTCOME_H_
