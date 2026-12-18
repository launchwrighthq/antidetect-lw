#ifndef CONTENT_BROWSER_ANTIDETECT_AUTOMATION_WIRE_HEADERS_H_
#define CONTENT_BROWSER_ANTIDETECT_AUTOMATION_WIRE_HEADERS_H_

#include <string>
#include <vector>

#include "services/network/public/mojom/http_raw_headers.mojom-forward.h"

namespace content {

// Called by NetworkServiceDevToolsObserver for each raw request and raw
// response (browser-client spec D2). True when the id starts with "adx-":
// the headers then went to the automation hook, and DevTools skips them.
bool AntidetectReportWireHeaders(
    const std::string& devtools_request_id,
    bool response,
    const std::vector<network::mojom::HttpRawHeaderPairPtr>& headers);

}  // namespace content

#endif  // CONTENT_BROWSER_ANTIDETECT_AUTOMATION_WIRE_HEADERS_H_
