#include "chrome/browser/antidetect/automation/navigation_outcome.h"

#include "content/public/browser/navigation_handle.h"
#include "net/base/net_errors.h"
#include "net/http/http_response_headers.h"
#include "url/gurl.h"

namespace antidetect {

bool CommittedDocument(content::NavigationHandle* handle) {
  if (!handle->HasCommitted()) {
    return false;
  }
  return !handle->IsErrorPage() ||
         (handle->GetNetErrorCode() == net::ERR_HTTP_RESPONSE_CODE_FAILURE &&
          ResponseStatus(handle).has_value());
}

std::optional<int> ResponseStatus(content::NavigationHandle* handle) {
  // A data: or file: URL gets synthetic headers with a 200.
  const net::HttpResponseHeaders* headers = handle->GetResponseHeaders();
  if (!handle->GetURL().SchemeIsHTTPOrHTTPS() || !headers ||
      headers->response_code() <= 0) {
    return std::nullopt;
  }
  return headers->response_code();
}

std::string NetErrorName(content::NavigationHandle* handle) {
  const int error = handle->GetNetErrorCode();
  return net::ErrorToShortString(error == net::OK ? net::ERR_ABORTED : error);
}

}  // namespace antidetect
