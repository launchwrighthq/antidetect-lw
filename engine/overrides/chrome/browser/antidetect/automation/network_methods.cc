#include <algorithm>
#include <cmath>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/bind_post_task.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/capture_hub.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/network_capture.h"
#include "chrome/browser/antidetect/automation/tab_target.h"

// The network capture methods of browser-client spec 2.2 and 2.3. Each one
// checks its params on the UI thread and runs on the capture sequence.

namespace antidetect {

namespace {

constexpr const char* kSources[] = {"navigation",    "document",
                                    "dedicatedWorker", "sharedWorker",
                                    "serviceWorker", "prefetch"};

// The tab key of the call's tab, or nullopt after the responder failed.
std::optional<int32_t> TabOf(const base::DictValue& params,
                             AutomationResponder& responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  return tab ? std::optional<int32_t>(TabKeyOf(tab)) : std::nullopt;
}

void Answer(AutomationResponder responder, CaptureReply reply) {
  if (reply.code.empty()) {
    responder.Reply(std::move(reply.value));
  } else {
    responder.Fail(reply.code, reply.message);
  }
}

// A list of strings; absent is nullopt.
bool ReadStrings(const base::DictValue& params,
                 const char* key,
                 std::optional<std::vector<std::string>>* out,
                 AutomationResponder& responder) {
  const base::Value* value = params.Find(key);
  if (!value) {
    return true;
  }
  if (!value->is_list()) {
    responder.Fail(kInvalidParams, std::string(key) + " is a list of strings");
    return false;
  }
  std::vector<std::string> strings;
  for (const base::Value& item : value->GetList()) {
    if (!item.is_string()) {
      responder.Fail(kInvalidParams,
                     std::string(key) + " is a list of strings");
      return false;
    }
    strings.push_back(item.GetString());
  }
  *out = std::move(strings);
  return true;
}

bool ReadFilters(const base::DictValue& params,
                 CaptureConfig* config,
                 AutomationResponder& responder) {
  std::optional<std::vector<std::string>> urls;
  std::optional<std::vector<std::string>> types;
  std::optional<std::vector<std::string>> sources;
  if (!ReadStrings(params, "urls", &urls, responder) ||
      !ReadStrings(params, "resourceTypes", &types, responder) ||
      !ReadStrings(params, "sources", &sources, responder)) {
    return false;
  }
  config->urls = urls.value_or(std::vector<std::string>());
  if (types) {
    config->resource_types.emplace(types->begin(), types->end());
  }
  if (sources) {
    for (const std::string& source : *sources) {
      if (!std::ranges::contains(kSources, source)) {
        responder.Fail(kInvalidParams, "sources has an unknown source " +
                                           source);
        return false;
      }
    }
    config->sources.emplace(sources->begin(), sources->end());
  }
  return true;
}

// expireMs: an integer from 1 to kWaitExpireMaxMs, else invalid_argument
// like the fake engine.
bool ReadExpire(const base::DictValue& params,
                ResponseWaitSpec* spec,
                AutomationResponder& responder) {
  const base::Value* value = params.Find("expireMs");
  if (!value) {
    return true;
  }
  const std::optional<double> ms = value->GetIfDouble();
  if (!ms || *ms != std::floor(*ms) || *ms < 1 || *ms > kWaitExpireMaxMs) {
    responder.Fail(kInvalidArgument,
                   "expireMs must be an integer from 1 to " +
                       base::NumberToString(kWaitExpireMaxMs) + ", got " +
                       (ms ? base::NumberToString(*ms) : "a non-number"));
    return false;
  }
  spec->expire = base::Milliseconds(*ms);
  return true;
}

}  // namespace

void StartNetworkCapture(const base::DictValue& params,
                         AutomationResponder responder) {
  CaptureConfig config;
  if (!ReadFilters(params, &config, responder) ||
      !ReadBool(params, "captureRequestBodies", &config.request_bodies,
                responder) ||
      !ReadBool(params, "captureResponseBodies", &config.response_bodies,
                responder) ||
      !ReadBool(params, "rawHeaders", &config.raw_headers, responder) ||
      !ReadLimit(params, "maxRequestBodyBytes", kRequestBodyMax,
                 &config.max_request_body, responder) ||
      !ReadLimit(params, "maxResponseBodyBytes", kResponseBodyMax,
                 &config.max_response_body, responder) ||
      !ReadLimit(params, "maxTotalBodyBytes", kSessionBodyMax,
                 &config.max_total_body, responder)) {
    return;
  }
  const std::optional<int32_t> tab = TabOf(params, responder);
  if (!tab) {
    return;
  }
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::Start)
      .WithArgs(*tab, std::move(config))
      .Then(base::BindOnce(&Answer, std::move(responder)));
}

void StopNetworkCapture(const base::DictValue& params,
                        AutomationResponder responder) {
  const std::optional<int32_t> tab = TabOf(params, responder);
  if (!tab) {
    return;
  }
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::Stop)
      .WithArgs(*tab)
      .Then(base::BindOnce(&Answer, std::move(responder)));
}

void ReadCapturedRequests(const base::DictValue& params,
                          AutomationResponder responder) {
  CaptureReadQuery query;
  std::optional<double> since;
  std::optional<std::vector<std::string>> urls;
  if (!ReadCount(params, "since", &since, responder) ||
      !ReadLimit(params, "limit", kRingEntries, &query.limit, responder) ||
      !ReadStrings(params, "urls", &urls, responder)) {
    return;
  }
  query.since = since.value_or(0);
  query.urls = urls.value_or(std::vector<std::string>());
  const std::optional<int32_t> tab = TabOf(params, responder);
  if (!tab) {
    return;
  }
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::Read)
      .WithArgs(*tab, std::move(query))
      .Then(base::BindOnce(&Answer, std::move(responder)));
}

void ReadResponseBody(const base::DictValue& params,
                      AutomationResponder responder) {
  const std::string* request_id = params.FindString("requestId");
  if (!request_id) {
    responder.Fail(kInvalidParams, "requestId is a string");
    return;
  }
  std::optional<double> offset;
  size_t length = kBodyChunkMax;
  if (!ReadCount(params, "offset", &offset, responder) ||
      !ReadLimit(params, "length", kBodyChunkMax, &length, responder)) {
    return;
  }
  const std::optional<int32_t> tab = TabOf(params, responder);
  if (!tab) {
    return;
  }
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::ReadBody)
      .WithArgs(*tab, *request_id, static_cast<size_t>(offset.value_or(0)), length)
      .Then(base::BindOnce(&Answer, std::move(responder)));
}

void ArmResponseWait(const base::DictValue& params,
                     AutomationResponder responder) {
  ResponseWaitSpec spec;
  const std::string* url = params.FindString("url");
  if (!url || url->empty()) {
    responder.Fail(kInvalidParams, "url is a non-empty URL glob");
    return;
  }
  spec.url = *url;
  if (const base::Value* method = params.Find("method")) {
    if (!method->is_string()) {
      responder.Fail(kInvalidParams, "method is a string");
      return;
    }
    spec.method = method->GetString();
  }
  if (const base::Value* status = params.Find("status")) {
    if (!status->is_int()) {
      responder.Fail(kInvalidParams, "status is an integer");
      return;
    }
    spec.status = status->GetInt();
  }
  if (!ReadLimit(params, "maxBodyBytes", kResponseBodyMax, &spec.max_body,
                 responder) ||
      !ReadExpire(params, &spec, responder)) {
    return;
  }
  const std::optional<int32_t> tab = TabOf(params, responder);
  if (!tab) {
    return;
  }
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::ArmWait)
      .WithArgs(*tab, std::move(spec))
      .Then(base::BindOnce(&Answer, std::move(responder)));
}

void ResponseWaitOutcome(const base::DictValue& params,
                         AutomationResponder responder) {
  const std::string* wait_id = params.FindString("waitId");
  std::optional<double> wait_ms;
  if (!wait_id) {
    responder.Fail(kInvalidParams, "waitId is a string");
    return;
  }
  if (!ReadCount(params, "waitMs", &wait_ms, responder)) {
    return;
  }
  if (!wait_ms) {
    responder.Fail(kInvalidParams, "waitMs is a number of 0 or more");
    return;
  }
  const std::optional<int32_t> tab = TabOf(params, responder);
  if (!tab) {
    return;
  }
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::WaitOutcome)
      .WithArgs(*tab, *wait_id, base::Milliseconds(*wait_ms),
                base::BindPostTaskToCurrentDefault(
                    base::BindOnce(&Answer, std::move(responder))));
}

}  // namespace antidetect
