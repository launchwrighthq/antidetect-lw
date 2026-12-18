#include "content/browser/antidetect/automation_wire_headers.h"

#include <utility>

#include "base/no_destructor.h"
#include "base/strings/string_util.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/browser_thread.h"
#include "services/network/public/mojom/http_raw_headers.mojom.h"

namespace content {

namespace {

AntidetectWireHeadersHook& WireHeadersHook() {
  static base::NoDestructor<AntidetectWireHeadersHook> hook;
  return *hook;
}

}  // namespace

void SetAntidetectWireHeadersHook(AntidetectWireHeadersHook hook) {
  DCHECK_CURRENTLY_ON(BrowserThread::UI);
  WireHeadersHook() = std::move(hook);
}

bool AntidetectReportWireHeaders(
    const std::string& devtools_request_id,
    bool response,
    const std::vector<network::mojom::HttpRawHeaderPairPtr>& headers) {
  if (!base::StartsWith(devtools_request_id, "adx-")) {
    return false;
  }
  const AntidetectWireHeadersHook& hook = WireHeadersHook();
  if (hook) {
    base::StringPairs pairs;
    pairs.reserve(headers.size());
    for (const network::mojom::HttpRawHeaderPairPtr& header : headers) {
      pairs.emplace_back(header->key, header->value);
    }
    hook.Run(devtools_request_id, response, std::move(pairs));
  }
  return true;
}

}  // namespace content
