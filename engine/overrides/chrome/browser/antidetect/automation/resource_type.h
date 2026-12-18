#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_RESOURCE_TYPE_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_RESOURCE_TYPE_H_

#include <string>

#include "services/network/public/mojom/fetch_api.mojom-shared.h"

namespace antidetect {

// The resourceType of NetworkRequest and CapturedRequest: the Fetch
// destination name, and "fetch" for fetch() and XMLHttpRequest, which carry
// the empty destination.
std::string ResourceTypeName(network::mojom::RequestDestination destination);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_RESOURCE_TYPE_H_
