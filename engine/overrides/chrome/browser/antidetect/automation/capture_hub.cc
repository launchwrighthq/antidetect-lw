#include "chrome/browser/antidetect/automation/capture_hub.h"

#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/antidetect/automation/capture_record.h"
#include "chrome/browser/antidetect/automation/network_capture.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"

namespace antidetect {

namespace {

using FactoryType = content::ContentBrowserClient::URLLoaderFactoryType;

constexpr char kIpcSocketSwitch[] = "antidetect-ipc-socket";

// The CaptureSource of a factory type, or null for a factory that carries
// no page request, such as a download or DevTools.
const char* SourceOf(FactoryType type, bool has_frame) {
  switch (type) {
    case FactoryType::kNavigation:
      return "navigation";
    case FactoryType::kDocumentSubResource:
      return "document";
    case FactoryType::kWorkerMainResource:
      return kWorkerScriptSource;
    case FactoryType::kWorkerSubResource:
      // A dedicated worker factory carries its ancestor frame
      // (kUseAncestorRenderFrameForWorker); a shared worker has none.
      return has_frame ? "dedicatedWorker" : "sharedWorker";
    case FactoryType::kServiceWorkerScript:
    case FactoryType::kServiceWorkerSubResource:
      return "serviceWorker";
    case FactoryType::kPrefetch:
      return "prefetch";
    case FactoryType::kDownload:
    case FactoryType::kDevTools:
    case FactoryType::kEarlyHints:
      return nullptr;
  }
  return nullptr;
}

}  // namespace

base::SequenceBound<NetworkCapture>& NetworkCaptureOnSequence() {
  static base::NoDestructor<base::SequenceBound<NetworkCapture>> capture(
      base::ThreadPool::CreateSequencedTaskRunner(
          {base::TaskPriority::USER_BLOCKING,
           base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN}));
  return *capture;
}

void MaybeProxyURLLoaderFactory(
    content::RenderFrameHost* frame,
    FactoryType type,
    std::optional<int64_t> navigation_id,
    network::URLLoaderFactoryBuilder& factory_builder) {
  static const bool enabled =
      base::CommandLine::ForCurrentProcess()->HasSwitch(kIpcSocketSwitch);
  const char* source = SourceOf(type, frame != nullptr);
  if (!enabled || !source) {
    return;
  }
  CaptureOrigin origin;
  origin.source = source;
  if (frame && type != FactoryType::kServiceWorkerScript &&
      type != FactoryType::kServiceWorkerSubResource) {
    origin.frame_tree_node_id = frame->GetFrameTreeNodeId().value();
    const int32_t tab =
        TabKeyOf(content::WebContents::FromRenderFrameHost(frame));
    if (tab > 0) {
      origin.tab = tab;
    }
  }
  origin.navigation_id = navigation_id;
  auto [receiver, target] = factory_builder.Append();
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::AddFactory)
      .WithArgs(std::move(origin), std::move(receiver), std::move(target));
}

void InstallWireHeadersHook() {
  content::SetAntidetectWireHeadersHook(base::BindRepeating(
      [](const std::string& devtools_request_id, bool response,
         base::StringPairs headers) {
        NetworkCaptureOnSequence()
            .AsyncCall(&NetworkCapture::OnWireHeaders)
            .WithArgs(devtools_request_id, response, std::move(headers));
      }));
}

void ResetNetworkCapture() {
  NetworkCaptureOnSequence().AsyncCall(&NetworkCapture::Reset);
}

void ForgetNetworkCapture(int32_t tab) {
  NetworkCaptureOnSequence()
      .AsyncCall(&NetworkCapture::ForgetTab)
      .WithArgs(tab);
}

}  // namespace antidetect
