#include "build/build_config.h"

#if BUILDFLAG(IS_WIN)

#include <windows.h>

#include <array>
#include <deque>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/memory/ref_counted.h"
#include "base/synchronization/lock.h"
#include "base/task/bind_post_task.h"
#include "base/task/single_thread_task_runner.h"
#include "base/task/thread_pool.h"
#include "base/win/access_token.h"
#include "base/win/scoped_handle.h"
#include "base/win/security_descriptor.h"
#include "base/win/sid.h"
#include "chrome/browser/antidetect/automation/automation_transport.h"

namespace antidetect {

namespace {

constexpr DWORD kBufferBytes = 64 * 1024;

// A DACL with one entry: full access for the current user's SID (spec D2).
std::optional<base::win::SecurityDescriptor::SelfRelative> UserOnly() {
  std::optional<base::win::AccessToken> token =
      base::win::AccessToken::FromCurrentProcess();
  std::optional<std::wstring> sid =
      token ? token->User().ToSddlString() : std::nullopt;
  std::optional<base::win::SecurityDescriptor> descriptor =
      sid ? base::win::SecurityDescriptor::FromSddl(L"D:P(A;;GA;;;" + *sid +
                                                    L")")
          : std::nullopt;
  return descriptor ? descriptor->ToSelfRelative() : std::nullopt;
}

class ManualEvent {
 public:
  ManualEvent() : handle_(CreateEventW(nullptr, TRUE, FALSE, nullptr)) {}
  HANDLE get() const { return handle_.get(); }

 private:
  base::win::ScopedHandle handle_;
};

// Serves the pipe on one dedicated blocking thread with overlapped I/O, so a
// write can go out while a read waits. One instance holds the client; a
// second instance answers any other client with the busy frame.
class PipeServer : public base::RefCountedThreadSafe<PipeServer> {
 public:
  PipeServer(std::wstring name, AutomationTransport::Callbacks callbacks)
      : name_(std::move(name)), callbacks_(std::move(callbacks)) {}

  void Send(uint64_t client, std::string frame) {
    base::AutoLock hold(lock_);
    queue_.emplace_back(client, std::move(frame));
    SetEvent(wake_.get());
  }

  void Stop() { SetEvent(stop_.get()); }

  void Run() {
    std::optional<base::win::SecurityDescriptor::SelfRelative> descriptor =
        UserOnly();
    if (!descriptor) {
      LOG(ERROR) << "antidetect automation: no user-only pipe descriptor";
      return;
    }
    security_ = {sizeof(security_), descriptor->get(), FALSE};
    std::array<base::win::ScopedHandle, 2> instances = {
        base::win::ScopedHandle(NewInstance(true)),
        base::win::ScopedHandle(NewInstance(false))};
    if (!instances[0].is_valid() || !instances[1].is_valid()) {
      PLOG(ERROR) << "antidetect automation: cannot create the pipe";
      return;
    }
    std::array<OVERLAPPED, 2> connects = {};
    for (size_t i = 0; i < connects.size(); ++i) {
      connects[i].hEvent = connect_events_[i].get();
      BeginConnect(instances[i].get(), &connects[i]);
    }
    for (uint64_t client = 1;; ++client) {
      HANDLE wait[] = {connect_events_[0].get(), connect_events_[1].get(),
                       stop_.get()};
      const DWORD fired = WaitForMultipleObjects(3, wait, FALSE, INFINITE);
      if (fired != WAIT_OBJECT_0 && fired != WAIT_OBJECT_0 + 1) {
        return;
      }
      const size_t used = fired - WAIT_OBJECT_0;
      const size_t spare = 1 - used;
      callbacks_.connected.Run(client);
      const bool stopped = Serve(instances[used].get(), client,
                                 instances[spare].get(), &connects[spare]);
      DisconnectNamedPipe(instances[used].get());
      callbacks_.disconnected.Run(client);
      if (stopped) {
        return;
      }
      BeginConnect(instances[used].get(), &connects[used]);
    }
  }

 private:
  friend class base::RefCountedThreadSafe<PipeServer>;
  ~PipeServer() = default;

  HANDLE NewInstance(bool first) {
    return CreateNamedPipeW(
        name_.c_str(),
        PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED |
            (first ? FILE_FLAG_FIRST_PIPE_INSTANCE : 0),
        PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT |
            PIPE_REJECT_REMOTE_CLIENTS,
        PIPE_UNLIMITED_INSTANCES, kBufferBytes, kBufferBytes, 0, &security_);
  }

  // Starts an overlapped connect. Its event fires when a client is in.
  static void BeginConnect(HANDLE pipe, OVERLAPPED* overlapped) {
    ResetEvent(overlapped->hEvent);
    if (!ConnectNamedPipe(pipe, overlapped) &&
        GetLastError() == ERROR_PIPE_CONNECTED) {
      SetEvent(overlapped->hEvent);
    }
  }

  // The read buffer lives on the stack, so wait until the cancel lands.
  static void CancelRead(HANDLE pipe, OVERLAPPED* read) {
    CancelIoEx(pipe, read);
    DWORD count = 0;
    GetOverlappedResult(pipe, read, &count, TRUE);
  }

  static bool WriteAll(HANDLE pipe, const std::string& bytes) {
    ManualEvent done;
    size_t offset = 0;
    while (offset < bytes.size()) {
      OVERLAPPED write = {};
      write.hEvent = done.get();
      DWORD written = 0;
      const std::string_view rest = std::string_view(bytes).substr(offset);
      if (!WriteFile(pipe, rest.data(), static_cast<DWORD>(rest.size()),
                     nullptr, &write) &&
          GetLastError() != ERROR_IO_PENDING) {
        return false;
      }
      if (!GetOverlappedResult(pipe, &write, &written, TRUE)) {
        return false;
      }
      offset += written;
    }
    return true;
  }

  // Serves one client until it leaves (false) or Stop runs (true).
  bool Serve(HANDLE pipe,
             uint64_t client,
             HANDLE spare,
             OVERLAPPED* spare_connect) {
    std::string input;
    char buffer[kBufferBytes];
    OVERLAPPED read = {};
    read.hEvent = read_event_.get();
    for (;;) {
      ResetEvent(read.hEvent);
      if (!ReadFile(pipe, buffer, kBufferBytes, nullptr, &read) &&
          GetLastError() != ERROR_IO_PENDING) {
        return false;
      }
      for (bool reading = true; reading;) {
        HANDLE wait[] = {read_event_.get(), wake_.get(),
                         spare_connect->hEvent, stop_.get()};
        const DWORD fired = WaitForMultipleObjects(4, wait, FALSE, INFINITE);
        if (fired == WAIT_OBJECT_0) {
          DWORD count = 0;
          if (!GetOverlappedResult(pipe, &read, &count, FALSE)) {
            return false;
          }
          input.append(buffer, count);
          for (size_t end = input.find('\n'); end != std::string::npos;
               end = input.find('\n')) {
            callbacks_.line.Run(client, input.substr(0, end));
            input.erase(0, end + 1);
          }
          reading = false;
        } else if (fired == WAIT_OBJECT_0 + 1) {
          if (!FlushQueue(pipe, client)) {
            CancelRead(pipe, &read);
            return false;
          }
        } else if (fired == WAIT_OBJECT_0 + 2) {
          WriteAll(spare, kBusyFrame);
          DisconnectNamedPipe(spare);
          BeginConnect(spare, spare_connect);
        } else {
          CancelRead(pipe, &read);
          return true;
        }
      }
    }
  }

  bool FlushQueue(HANDLE pipe, uint64_t client) {
    std::deque<std::pair<uint64_t, std::string>> frames;
    {
      base::AutoLock hold(lock_);
      frames.swap(queue_);
      ResetEvent(wake_.get());
    }
    for (const auto& [frame_client, frame] : frames) {
      if (frame_client == client && !WriteAll(pipe, frame)) {
        return false;
      }
    }
    return true;
  }

  const std::wstring name_;
  const AutomationTransport::Callbacks callbacks_;
  SECURITY_ATTRIBUTES security_ = {};
  ManualEvent stop_;
  ManualEvent wake_;
  std::array<ManualEvent, 2> connect_events_;
  ManualEvent read_event_;
  base::Lock lock_;
  std::deque<std::pair<uint64_t, std::string>> queue_;
};

class WinTransport final : public AutomationTransport {
 public:
  explicit WinTransport(scoped_refptr<PipeServer> server)
      : server_(std::move(server)) {}
  ~WinTransport() override { server_->Stop(); }

  void Send(uint64_t client, std::string frame) override {
    server_->Send(client, std::move(frame));
  }

 private:
  const scoped_refptr<PipeServer> server_;
};

}  // namespace

// static
AutomationTransport::Pointer AutomationTransport::Start(
    const base::FilePath& path,
    Callbacks callbacks) {
  Callbacks posted{
      base::BindPostTaskToCurrentDefault(std::move(callbacks.connected)),
      base::BindPostTaskToCurrentDefault(std::move(callbacks.line)),
      base::BindPostTaskToCurrentDefault(std::move(callbacks.disconnected))};
  auto server =
      base::MakeRefCounted<PipeServer>(path.value(), std::move(posted));
  // The loop blocks its thread for the life of the browser, so it gets a
  // dedicated thread that shutdown does not wait for.
  base::ThreadPool::CreateSingleThreadTaskRunner(
      {base::MayBlock(), base::TaskShutdownBehavior::CONTINUE_ON_SHUTDOWN},
      base::SingleThreadTaskRunnerThreadMode::DEDICATED)
      ->PostTask(FROM_HERE, base::BindOnce(&PipeServer::Run, server));
  return Pointer(new WinTransport(std::move(server)),
                 base::OnTaskRunnerDeleter(
                     base::SingleThreadTaskRunner::GetCurrentDefault()));
}

}  // namespace antidetect

#endif  // BUILDFLAG(IS_WIN)
