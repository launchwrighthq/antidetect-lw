#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_PARAMS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_PARAMS_H_

#include <cstddef>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "base/time/time.h"
#include "base/values.h"

namespace antidetect {

// CAPTURE_LIMITS of contracts/src/engineCapture.ts.
inline constexpr size_t kKiB = 1024;
inline constexpr size_t kMiB = 1024 * kKiB;
inline constexpr size_t kResponseBodyDefault = kMiB;
inline constexpr size_t kResponseBodyMax = 16 * kMiB;
inline constexpr size_t kRequestBodyDefault = 64 * kKiB;
inline constexpr size_t kRequestBodyMax = kMiB;
inline constexpr size_t kSessionBodyDefault = 64 * kMiB;
inline constexpr size_t kSessionBodyMax = 256 * kMiB;
inline constexpr size_t kRingEntries = 2000;
inline constexpr size_t kBodyChunkMax = 4 * kMiB;
inline constexpr size_t kReadLimitDefault = 500;
// RESPONSE_WAIT_EXPIRE_MS of contracts/src/engineCapture.ts.
inline constexpr int kWaitExpireDefaultMs = 120000;
inline constexpr int kWaitExpireMaxMs = 600000;

// NetworkCaptureParams, with the defaults filled in and the maximums applied.
struct CaptureConfig {
  CaptureConfig();
  CaptureConfig(const CaptureConfig&);
  CaptureConfig& operator=(const CaptureConfig&);
  ~CaptureConfig();

  std::vector<std::string> urls;
  std::optional<std::set<std::string>> resource_types;
  std::optional<std::set<std::string>> sources;
  bool request_bodies = true;
  bool response_bodies = true;
  size_t max_request_body = kRequestBodyDefault;
  size_t max_response_body = kResponseBodyDefault;
  size_t max_total_body = kSessionBodyDefault;
  bool raw_headers = true;
};

// ReadCapturedRequestsParams.
struct CaptureReadQuery {
  CaptureReadQuery();
  CaptureReadQuery(CaptureReadQuery&&);
  CaptureReadQuery& operator=(CaptureReadQuery&&);
  ~CaptureReadQuery();

  double since = 0;
  size_t limit = kReadLimitDefault;
  std::vector<std::string> urls;
};

// ResponseWaitParams.
struct ResponseWaitSpec {
  ResponseWaitSpec();
  ResponseWaitSpec(ResponseWaitSpec&&);
  ResponseWaitSpec& operator=(ResponseWaitSpec&&);
  ~ResponseWaitSpec();

  std::string url;
  std::optional<std::string> method;
  std::optional<int> status;
  size_t max_body = kResponseBodyDefault;
  // A wait with no outcome call by then is dropped.
  base::TimeDelta expire = base::Milliseconds(kWaitExpireDefaultMs);
};

// The answer of one engine method from the capture sequence: a result, or
// an error code with its message.
struct CaptureReply {
  CaptureReply();
  CaptureReply(CaptureReply&&);
  CaptureReply& operator=(CaptureReply&&);
  ~CaptureReply();

  static CaptureReply Result(base::Value value);
  static CaptureReply Error(std::string code, std::string message);

  std::string code;
  std::string message;
  base::Value value;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_PARAMS_H_
