#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_ENDPOINT_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_ENDPOINT_H_

#include <cstdint>
#include <memory>
#include <string>

#include "base/memory/weak_ptr.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_session.h"
#include "chrome/browser/antidetect/automation/automation_transport.h"

namespace antidetect {

// The private automation endpoint of the browser process (agent-control spec
// 2.2, D1). It serves the contract of contracts/src/engineIpc.ts over the
// --antidetect-ipc-socket path, one JSON request per line. It runs every
// handler on the UI thread and attaches no DevTools agent (D4).
class AutomationEndpoint {
 public:
  // Starts the endpoint when the switch is present. Call it on the UI thread
  // once the browser has started.
  static void Start();
  static void Shutdown();

  // The running endpoint, or null without the switch.
  static AutomationEndpoint* Get();

  AutomationEndpoint(const AutomationEndpoint&) = delete;
  AutomationEndpoint& operator=(const AutomationEndpoint&) = delete;

  // The attached client's session, or null while no client is attached.
  AutomationSession* session() { return session_.get(); }

  // Sends one response frame. A frame for a client that has left is dropped.
  void SendFrame(uint64_t client_id, base::DictValue frame);

 private:
  explicit AutomationEndpoint(const base::FilePath& socket_path);
  ~AutomationEndpoint();

  void OnConnected(uint64_t client_id);
  void OnLine(uint64_t client_id, std::string line);
  void OnDisconnected(uint64_t client_id);

  std::unique_ptr<AutomationSession> session_;
  AutomationTransport::Pointer transport_;
  base::WeakPtrFactory<AutomationEndpoint> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_ENDPOINT_H_
