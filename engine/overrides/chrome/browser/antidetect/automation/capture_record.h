#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_RECORD_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_RECORD_H_

#include <cstdint>
#include <optional>
#include <set>
#include <string>

#include "base/memory/scoped_refptr.h"
#include "base/strings/string_split.h"
#include "base/values.h"

namespace net {
class HttpResponseHeaders;
}

namespace network {
class ResourceRequestBody;
}

namespace antidetect {

using HeaderPairs = base::StringPairs;

// The source of a worker script factory until a request names its worker
// kind: it serves dedicated and shared workers alike.
inline constexpr char kWorkerScriptSource[] = "workerScript";

// The factory a request came through (browser-client spec 2.2): its
// CaptureSource, and the frame, its tab and the navigation when the factory
// has them. A shared or service worker belongs to no tab.
struct CaptureOrigin {
  CaptureOrigin();
  CaptureOrigin(const CaptureOrigin&);
  CaptureOrigin& operator=(const CaptureOrigin&);
  ~CaptureOrigin();

  std::string source;
  std::optional<int> frame_tree_node_id;
  // The tab key of tab_target.h.
  std::optional<int32_t> tab;
  std::optional<int64_t> navigation_id;

  // True when the capture and the waits of `key` may hold a request of this
  // origin: one of that tab, or one of no tab.
  bool OpenTo(int32_t key) const { return !tab || *tab == key; }
};

// One request that the loader proxy interposed. It becomes a CapturedRequest
// of contracts/src/engineCapture.ts when the capture or a response wait
// matches it; until then no reader sees it.
struct CaptureRecord {
  CaptureRecord();
  CaptureRecord(const CaptureRecord&) = delete;
  CaptureRecord& operator=(const CaptureRecord&) = delete;
  ~CaptureRecord();

  // The order in which the proxy started the requests, from 1.
  uint64_t serial = 0;
  uint64_t seq = 0;
  CaptureOrigin origin;
  std::string state = "pending";
  std::string method;
  std::string url;
  base::ListValue redirects;
  std::string resource_type;
  HeaderPairs request_headers;
  scoped_refptr<network::ResourceRequestBody> request_body;
  std::optional<base::ListValue> request_body_parts;
  size_t request_body_bytes = 0;
  bool request_body_pending = false;
  std::optional<HeaderPairs> raw_request_headers;
  std::optional<HeaderPairs> raw_response_headers;
  // True when the request carries an adx- devtools_request_id (D2).
  bool raw_marked = false;
  // Raw responses seen, one per redirect hop and one for the final answer.
  size_t raw_responses = 0;
  // The grace for a raw response that never comes ran out, as for an answer
  // from the HTTP cache.
  bool raw_grace_over = false;
  std::optional<int> status;
  std::string status_text;
  std::string mime_type;
  std::optional<HeaderPairs> response_headers;
  std::optional<bool> from_cache;
  std::string body_state = "none";
  std::string body;
  // Body bytes beyond this are not kept. 0 means no tee.
  size_t body_cap = 0;
  bool body_cut = false;
  std::string net_error;
  double started_at = 0;
  std::optional<double> responded_at;
  std::optional<double> ended_at;

  // The tabs whose capture ring holds the record: its own tab, or every
  // capturing tab whose filters take a request of no tab.
  std::set<int32_t> captures;
  int wait_refs = 0;
  bool loader_alive = true;

  std::string request_id() const;
  bool finished() const { return state == "complete" || state == "failed"; }
  // Done for a reader: finished, with the body, the request body and the raw
  // response settled.
  bool settled() const;
  size_t held_bytes() const;
  base::DictValue ToJson() const;
};

// The header lines of `headers` in wire order, repeats kept.
HeaderPairs ResponseHeaderPairs(const net::HttpResponseHeaders& headers);
base::ListValue HeaderListJson(const HeaderPairs& headers);
double CaptureNowMs();

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_RECORD_H_
