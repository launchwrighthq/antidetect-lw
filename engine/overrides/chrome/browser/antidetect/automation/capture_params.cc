#include "chrome/browser/antidetect/automation/capture_params.h"

#include <utility>

namespace antidetect {

CaptureConfig::CaptureConfig() = default;
CaptureConfig::CaptureConfig(const CaptureConfig&) = default;
CaptureConfig& CaptureConfig::operator=(const CaptureConfig&) = default;
CaptureConfig::~CaptureConfig() = default;

CaptureReadQuery::CaptureReadQuery() = default;
CaptureReadQuery::CaptureReadQuery(CaptureReadQuery&&) = default;
CaptureReadQuery& CaptureReadQuery::operator=(CaptureReadQuery&&) = default;
CaptureReadQuery::~CaptureReadQuery() = default;

ResponseWaitSpec::ResponseWaitSpec() = default;
ResponseWaitSpec::ResponseWaitSpec(ResponseWaitSpec&&) = default;
ResponseWaitSpec& ResponseWaitSpec::operator=(ResponseWaitSpec&&) = default;
ResponseWaitSpec::~ResponseWaitSpec() = default;

CaptureReply::CaptureReply() = default;
CaptureReply::CaptureReply(CaptureReply&&) = default;
CaptureReply& CaptureReply::operator=(CaptureReply&&) = default;
CaptureReply::~CaptureReply() = default;

// static
CaptureReply CaptureReply::Result(base::Value value) {
  CaptureReply reply;
  reply.value = std::move(value);
  return reply;
}

// static
CaptureReply CaptureReply::Error(std::string code, std::string message) {
  CaptureReply reply;
  reply.code = std::move(code);
  reply.message = std::move(message);
  return reply;
}

}  // namespace antidetect
