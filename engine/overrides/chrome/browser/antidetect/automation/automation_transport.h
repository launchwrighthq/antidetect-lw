#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_TRANSPORT_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_TRANSPORT_H_

#include <cstdint>
#include <memory>
#include <string>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/task/sequenced_task_runner.h"

namespace antidetect {

// The byte transport of the automation endpoint (agent-control spec 2.2, D2):
// a unix socket with mode 0600 on Linux and macOS, a named pipe that admits
// only the current user on Windows. It splits the input into lines and keeps
// one client. A second client gets one busy frame and is closed. Every
// callback runs on the sequence that called Start.
class AutomationTransport {
 public:
  using ClientCallback = base::RepeatingCallback<void(uint64_t client)>;
  using LineCallback =
      base::RepeatingCallback<void(uint64_t client, std::string line)>;

  struct Callbacks {
    Callbacks(ClientCallback connected,
              LineCallback line,
              ClientCallback disconnected);
    Callbacks(Callbacks&&);
    Callbacks& operator=(Callbacks&&);
    ~Callbacks();

    ClientCallback connected;
    LineCallback line;
    ClientCallback disconnected;
  };

  using Pointer =
      std::unique_ptr<AutomationTransport, base::OnTaskRunnerDeleter>;

  // Starts listening at `path`. A failure to listen is logged with the path.
  static Pointer Start(const base::FilePath& path, Callbacks callbacks);

  virtual ~AutomationTransport() = default;

  // Queues one frame, newline included. A frame for a client that has left
  // is dropped. Call it on the sequence that called Start.
  virtual void Send(uint64_t client, std::string frame) = 0;
};

// The frame a second client receives before the transport closes it.
inline constexpr char kBusyFrame[] =
    "{\"error\":{\"code\":\"busy\",\"message\":\"another client is "
    "attached\"},\"id\":0,\"ok\":false}\n";

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_TRANSPORT_H_
