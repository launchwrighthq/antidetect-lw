#include "chrome/browser/antidetect/automation/page_recorder.h"

#include <utility>

#include "base/command_line.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/frame_recorder.h"
#include "chrome/browser/antidetect/automation/resource_type.h"
#include "chrome/browser/antidetect/automation/tab_lifetime.h"
#include "content/public/browser/global_request_id.h"
#include "content/public/browser/navigation_handle.h"
#include "net/http/http_response_headers.h"
#include "third_party/blink/public/mojom/devtools/console_message.mojom.h"
#include "third_party/blink/public/mojom/loader/resource_load_info.mojom.h"

namespace antidetect {

namespace {

constexpr char kIpcSocketSwitch[] = "antidetect-ipc-socket";

double NowMs() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

const char* LevelName(blink::mojom::ConsoleMessageLevel level) {
  switch (level) {
    case blink::mojom::ConsoleMessageLevel::kVerbose:
      return "debug";
    case blink::mojom::ConsoleMessageLevel::kInfo:
      return "log";
    case blink::mojom::ConsoleMessageLevel::kWarning:
      return "warn";
    case blink::mojom::ConsoleMessageLevel::kError:
      return "error";
  }
  return "log";
}

bool IsDocument(network::mojom::RequestDestination destination) {
  return destination == network::mojom::RequestDestination::kDocument ||
         destination == network::mojom::RequestDestination::kIframe ||
         destination == network::mojom::RequestDestination::kFrame ||
         destination == network::mojom::RequestDestination::kFencedframe;
}

}  // namespace

PageRecorder::PageRecorder(content::WebContents* web_contents)
    : content::WebContentsObserver(web_contents),
      content::WebContentsUserData<PageRecorder>(*web_contents) {}

PageRecorder::~PageRecorder() = default;

base::ListValue PageRecorder::Messages() const {
  base::ListValue out;
  for (const base::DictValue& message : messages_) {
    out.Append(message.Clone());
  }
  return out;
}

base::ListValue PageRecorder::Requests() const {
  base::ListValue out;
  for (const base::DictValue& request : requests_) {
    out.Append(request.Clone());
  }
  return out;
}

void PageRecorder::OnDidAddMessageToConsole(
    content::RenderFrameHost* source_frame,
    blink::mojom::ConsoleMessageLevel log_level,
    const std::u16string& message,
    int32_t line_no,
    const std::u16string& source_id,
    const std::optional<std::u16string>& untrusted_stack_trace) {
  messages_.push_back(base::DictValue()
                          .Set("level", LevelName(log_level))
                          .Set("text", base::UTF16ToUTF8(message))
                          .Set("timestamp", NowMs()));
  if (messages_.size() > kMaxMessages) {
    messages_.pop_front();
  }
}

void PageRecorder::DidStartNavigation(content::NavigationHandle* handle) {
  if (handle->IsSameDocument()) {
    return;
  }
  const std::string id =
      base::StrCat({"nav-", base::NumberToString(handle->GetNavigationId())});
  open_navigations_[id] = dropped_ + requests_.size();
  AddRequest(id, base::DictValue()
                     .Set("method", handle->GetRequestMethod())
                     .Set("url", handle->GetURL().spec())
                     .Set("resourceType", handle->IsInMainFrame()
                                              ? "document"
                                              : "subdocument")
                     .Set("startedAt", NowMs()));
}

void PageRecorder::DidFinishNavigation(content::NavigationHandle* handle) {
  const std::string id =
      base::StrCat({"nav-", base::NumberToString(handle->GetNavigationId())});
  auto open = open_navigations_.find(id);
  if (open == open_navigations_.end()) {
    return;
  }
  const size_t position = open->second;
  open_navigations_.erase(open);
  if (position < dropped_) {
    return;
  }
  base::DictValue& request = requests_[position - dropped_];
  request.Set("url", handle->GetURL().spec());
  request.Set("endedAt", NowMs());
  if (const net::HttpResponseHeaders* headers = handle->GetResponseHeaders()) {
    request.Set("status", headers->response_code());
  }
}

void PageRecorder::ResourceLoadComplete(
    content::RenderFrameHost* render_frame_host,
    const content::GlobalRequestID& request_id,
    const GURL& original_url,
    const blink::mojom::ResourceLoadInfo& info) {
  // The navigation observers already list the documents.
  if (IsDocument(info.request_destination)) {
    return;
  }
  const base::Time started = info.load_timing_info.request_start_time;
  base::DictValue request;
  request.Set("method", info.method);
  request.Set("url", info.final_url.spec());
  request.Set("resourceType", ResourceTypeName(info.request_destination));
  request.Set("startedAt", started.is_null()
                               ? NowMs()
                               : started.InMillisecondsFSinceUnixEpoch());
  request.Set("endedAt", NowMs());
  if (info.http_status_code > 0) {
    request.Set("status", info.http_status_code);
  }
  // The global request id is -1 for a request that no network loader made,
  // such as a chrome:// resource, so the recorder numbers the requests.
  AddRequest(base::StrCat({"res-", base::NumberToString(++resources_)}),
             std::move(request));
}

void PageRecorder::AddRequest(std::string request_id,
                              base::DictValue request) {
  request.Set("requestId", std::move(request_id));
  requests_.push_back(std::move(request));
  if (requests_.size() > kMaxRequests) {
    requests_.pop_front();
    ++dropped_;
  }
}

void AttachAutomationRecorder(content::WebContents* web_contents) {
  if (base::CommandLine::ForCurrentProcess()->HasSwitch(kIpcSocketSwitch)) {
    PageRecorder::CreateForWebContents(web_contents);
    FrameRecorder::CreateForWebContents(web_contents);
    TabLifetime::CreateForWebContents(web_contents);
  }
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(PageRecorder);

}  // namespace antidetect
