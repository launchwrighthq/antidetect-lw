#include "chrome/browser/antidetect/automation/capture_record.h"

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "net/http/http_response_headers.h"
#include "services/network/public/cpp/resource_request_body.h"

namespace antidetect {

CaptureOrigin::CaptureOrigin() = default;
CaptureOrigin::CaptureOrigin(const CaptureOrigin&) = default;
CaptureOrigin& CaptureOrigin::operator=(const CaptureOrigin&) = default;
CaptureOrigin::~CaptureOrigin() = default;

CaptureRecord::CaptureRecord() = default;
CaptureRecord::~CaptureRecord() = default;

std::string CaptureRecord::request_id() const {
  return base::StrCat({"cap-", base::NumberToString(serial)});
}

bool CaptureRecord::settled() const {
  return finished() && body_state != "capturing" && !request_body_pending &&
         (!raw_marked || state == "failed" || raw_grace_over ||
          raw_responses > redirects.size());
}

size_t CaptureRecord::held_bytes() const {
  return body.size() + request_body_bytes;
}

base::DictValue CaptureRecord::ToJson() const {
  base::DictValue out;
  out.Set("requestId", request_id());
  out.Set("seq", static_cast<double>(seq));
  out.Set("state", state);
  out.Set("method", method);
  out.Set("url", url);
  out.Set("redirects", redirects.Clone());
  out.Set("resourceType", resource_type);
  out.Set("source", origin.source);
  if (origin.frame_tree_node_id) {
    out.Set("frameId",
            base::StrCat({"f", base::NumberToString(*origin.frame_tree_node_id)}));
  }
  if (origin.navigation_id) {
    out.Set("navigationId", base::NumberToString(*origin.navigation_id));
  }
  out.Set("requestHeaders", HeaderListJson(request_headers));
  if (request_body_parts) {
    out.Set("requestBody", request_body_parts->Clone());
  }
  if (raw_request_headers) {
    out.Set("rawRequestHeaders", HeaderListJson(*raw_request_headers));
  }
  if (status) {
    out.Set("status", *status);
    out.Set("statusText", status_text);
    out.Set("mimeType", mime_type);
  }
  if (response_headers) {
    out.Set("responseHeaders", HeaderListJson(*response_headers));
  }
  if (raw_response_headers) {
    out.Set("rawResponseHeaders", HeaderListJson(*raw_response_headers));
  }
  if (from_cache) {
    out.Set("fromCache", *from_cache);
  }
  out.Set("bodyState", body_state);
  out.Set("bodySize", static_cast<double>(body.size()));
  if (!net_error.empty()) {
    out.Set("netError", net_error);
  }
  out.Set("startedAt", started_at);
  if (responded_at) {
    out.Set("respondedAt", *responded_at);
  }
  if (ended_at) {
    out.Set("endedAt", *ended_at);
  }
  return out;
}

HeaderPairs ResponseHeaderPairs(const net::HttpResponseHeaders& headers) {
  HeaderPairs out;
  size_t iter = 0;
  std::string name;
  std::string value;
  while (headers.EnumerateHeaderLines(&iter, &name, &value)) {
    out.emplace_back(name, value);
  }
  return out;
}

base::ListValue HeaderListJson(const HeaderPairs& headers) {
  base::ListValue out;
  for (const auto& [name, value] : headers) {
    out.Append(base::DictValue().Set("name", name).Set("value", value));
  }
  return out;
}

double CaptureNowMs() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

}  // namespace antidetect
