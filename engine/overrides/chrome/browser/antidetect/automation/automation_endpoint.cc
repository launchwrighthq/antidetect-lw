#include "chrome/browser/antidetect/automation/automation_endpoint.h"

#include <optional>
#include <utility>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/capture_hub.h"
#include "chrome/browser/antidetect/automation/file_chooser_hook.h"
#include "chrome/browser/antidetect/automation/window_show_memory.h"

namespace antidetect {

namespace {

constexpr char kIpcSocketSwitch[] = "antidetect-ipc-socket";

AutomationEndpoint* g_endpoint = nullptr;

}  // namespace

// static
void AutomationEndpoint::Start() {
  const base::CommandLine* command_line =
      base::CommandLine::ForCurrentProcess();
  if (g_endpoint || !command_line->HasSwitch(kIpcSocketSwitch)) {
    return;
  }
  g_endpoint = new AutomationEndpoint(
      command_line->GetSwitchValuePath(kIpcSocketSwitch));
  InstallFilePickerHook();
  InstallWireHeadersHook();
  WatchWindowShows();
}

// static
void AutomationEndpoint::Shutdown() {
  delete std::exchange(g_endpoint, nullptr);
}

// static
AutomationEndpoint* AutomationEndpoint::Get() {
  return g_endpoint;
}

AutomationEndpoint::AutomationEndpoint(const base::FilePath& socket_path)
    : transport_(nullptr, base::OnTaskRunnerDeleter(nullptr)) {
  transport_ = AutomationTransport::Start(
      socket_path,
      {base::BindRepeating(&AutomationEndpoint::OnConnected,
                           weak_factory_.GetWeakPtr()),
       base::BindRepeating(&AutomationEndpoint::OnLine,
                           weak_factory_.GetWeakPtr()),
       base::BindRepeating(&AutomationEndpoint::OnDisconnected,
                           weak_factory_.GetWeakPtr())});
}

AutomationEndpoint::~AutomationEndpoint() = default;

void AutomationEndpoint::SendFrame(uint64_t client_id,
                                   base::DictValue frame) {
  if (!session_ || session_->client_id != client_id) {
    return;
  }
  std::optional<std::string> json = base::WriteJson(frame);
  if (!json) {
    LOG(ERROR) << "antidetect automation: a response does not serialize";
    return;
  }
  json->push_back('\n');
  transport_->Send(client_id, std::move(*json));
}

void AutomationEndpoint::OnConnected(uint64_t client_id) {
  session_ = std::make_unique<AutomationSession>(client_id);
}

void AutomationEndpoint::OnDisconnected(uint64_t client_id) {
  if (session_ && session_->client_id == client_id) {
    session_.reset();
  }
}

void AutomationEndpoint::OnLine(uint64_t client_id, std::string line) {
  if (!session_ || session_->client_id != client_id ||
      line.find_first_not_of(" \t\r") == std::string::npos) {
    return;
  }
  std::optional<base::Value> parsed =
      base::JSONReader::Read(line, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  const base::DictValue* request = parsed ? parsed->GetIfDict() : nullptr;
  const base::Value* id = request ? request->Find("id") : nullptr;
  const bool id_is_number = id && (id->is_int() || id->is_double());
  AutomationResponder responder(weak_factory_.GetWeakPtr(), client_id,
                                id_is_number ? id->Clone() : base::Value(0));
  if (!id_is_number) {
    responder.Fail(kInvalidParams, "a request is a JSON object with a numeric id");
    return;
  }
  const std::string* method = request->FindString("method");
  const AutomationMethod run = method ? FindAutomationMethod(*method) : nullptr;
  if (!run) {
    responder.Fail(kUnknownMethod,
                   "unknown method " + (method ? *method : std::string()));
    return;
  }
  if (*method != "launch" && !session_->launched) {
    responder.Fail(kNotLaunched, "launch first");
    return;
  }
  const base::DictValue* params = request->FindDict("params");
  static const base::NoDestructor<base::DictValue> kNoParams;
  run(params ? *params : *kNoParams, std::move(responder));
}

}  // namespace antidetect
