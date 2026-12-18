#include "chrome/browser/antidetect/automation/automation_responder.h"

#include <utility>

#include "chrome/browser/antidetect/automation/automation_endpoint.h"

namespace antidetect {

AutomationResponder::AutomationResponder(
    base::WeakPtr<AutomationEndpoint> endpoint,
    uint64_t client_id,
    base::Value request_id)
    : endpoint_(std::move(endpoint)),
      client_id_(client_id),
      request_id_(std::move(request_id)),
      pending_(true) {}

AutomationResponder::AutomationResponder(AutomationResponder&& other)
    : endpoint_(std::move(other.endpoint_)),
      client_id_(other.client_id_),
      request_id_(std::move(other.request_id_)),
      pending_(std::exchange(other.pending_, false)) {}

AutomationResponder& AutomationResponder::operator=(
    AutomationResponder&& other) {
  if (this != &other) {
    if (pending_) {
      Fail(kInternal, "the handler replaced an unanswered request");
    }
    endpoint_ = std::move(other.endpoint_);
    client_id_ = other.client_id_;
    request_id_ = std::move(other.request_id_);
    pending_ = std::exchange(other.pending_, false);
  }
  return *this;
}

AutomationResponder::~AutomationResponder() {
  if (pending_) {
    Fail(kInternal, "the engine dropped the request without an answer");
  }
}

void AutomationResponder::Reply(base::Value result) {
  base::DictValue frame;
  frame.Set("ok", true);
  frame.Set("result", std::move(result));
  Send(std::move(frame));
}

void AutomationResponder::ReplyOk() {
  Reply(base::Value(base::DictValue().Set("ok", true)));
}

void AutomationResponder::Fail(std::string_view code,
                               std::string_view message) {
  base::DictValue frame;
  frame.Set("ok", false);
  frame.Set("error",
            base::DictValue().Set("code", code).Set("message", message));
  Send(std::move(frame));
}

void AutomationResponder::Send(base::DictValue frame) {
  if (!pending_) {
    return;
  }
  pending_ = false;
  frame.Set("id", std::move(request_id_));
  if (endpoint_) {
    endpoint_->SendFrame(client_id_, std::move(frame));
  }
}

}  // namespace antidetect
