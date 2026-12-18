#include "build/build_config.h"

#if BUILDFLAG(IS_POSIX)

#include <errno.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/un.h>
#include <unistd.h>

#include <cstring>
#include <utility>

#include "base/containers/span.h"
#include "base/files/file_descriptor_watcher_posix.h"
#include "base/files/file_util.h"
#include "base/files/scoped_file.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/posix/eintr_wrapper.h"
#include "base/task/bind_post_task.h"
#include "chrome/browser/antidetect/automation/automation_transport.h"
#include "content/public/browser/browser_task_traits.h"
#include "content/public/browser/browser_thread.h"

namespace antidetect {

namespace {

#if BUILDFLAG(IS_APPLE)
constexpr int kSendFlags = 0;
#else
constexpr int kSendFlags = MSG_NOSIGNAL;
#endif

// A request line longer than this ends the connection.
constexpr size_t kMaxLineBytes = 64 * 1024 * 1024;

bool PeerIsCurrentUser(int fd) {
#if BUILDFLAG(IS_APPLE)
  uid_t uid = 0;
  gid_t gid = 0;
  if (getpeereid(fd, &uid, &gid) != 0) {
    return false;
  }
  return uid == geteuid();
#else
  struct ucred cred;
  socklen_t len = sizeof(cred);
  if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &cred, &len) != 0) {
    return false;
  }
  return cred.uid == geteuid();
#endif
}

// True when the peer has closed its end and no unread byte is left.
bool PeerClosed(int fd) {
  char byte = 0;
  ssize_t n = HANDLE_EINTR(recv(fd, &byte, 1, MSG_PEEK | MSG_DONTWAIT));
  return n == 0 || (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK);
}

bool PrepareSocket(int fd) {
  if (!base::SetNonBlocking(fd) || !base::SetCloseOnExec(fd)) {
    return false;
  }
#if BUILDFLAG(IS_APPLE)
  int on = 1;
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof(on));
#endif
  return true;
}

class PosixTransport final : public AutomationTransport {
 public:
  PosixTransport(base::FilePath path,
                 Callbacks callbacks,
                 scoped_refptr<base::SequencedTaskRunner> io_runner)
      : path_(std::move(path)),
        callbacks_(std::move(callbacks)),
        io_runner_(std::move(io_runner)) {}

  ~PosixTransport() override {
    DropClient();
    accept_watch_.reset();
    if (listen_fd_.is_valid()) {
      listen_fd_.reset();
      unlink(path_.value().c_str());
    }
  }

  void Send(uint64_t client, std::string frame) override {
    io_runner_->PostTask(
        FROM_HERE, base::BindOnce(&PosixTransport::SendOnIO,
                                  base::Unretained(this), client,
                                  std::move(frame)));
  }

  void Listen() {
    const std::string& path = path_.value();
    sockaddr_un address = {};
    if (path.empty() || path.size() >= sizeof(address.sun_path)) {
      LOG(ERROR) << "antidetect automation: socket path is empty or longer "
                 << sizeof(address.sun_path) - 1 << " bytes: " << path;
      return;
    }
    if (!EnsureFolder() || !RemoveStaleSocket()) {
      return;
    }
    base::ScopedFD fd(socket(AF_UNIX, SOCK_STREAM, 0));
    if (!fd.is_valid() || !PrepareSocket(fd.get())) {
      PLOG(ERROR) << "antidetect automation: cannot create a socket";
      return;
    }
    address.sun_family = AF_UNIX;
    base::span(address.sun_path).first(path.size()).copy_from(base::span(path));
    if (bind(fd.get(), reinterpret_cast<sockaddr*>(&address),
             sizeof(address)) != 0) {
      PLOG(ERROR) << "antidetect automation: cannot bind " << path;
      return;
    }
    // No client can connect before listen(), so the mode is set before the
    // socket accepts anyone.
    if (chmod(path.c_str(), 0600) != 0 || listen(fd.get(), 8) != 0) {
      PLOG(ERROR) << "antidetect automation: cannot listen on " << path;
      unlink(path.c_str());
      return;
    }
    listen_fd_ = std::move(fd);
    accept_watch_ = base::FileDescriptorWatcher::WatchReadable(
        listen_fd_.get(), base::BindRepeating(&PosixTransport::OnAcceptable,
                                              base::Unretained(this)));
  }

 private:
  // Spec 2.2 (D2): the socket folder belongs to the engine's user and gives
  // no other user any access. The core creates it with mode 0700.
  bool EnsureFolder() {
    const base::FilePath folder = path_.DirName();
    struct stat info;
    if (lstat(folder.value().c_str(), &info) != 0) {
      if (errno != ENOENT || mkdir(folder.value().c_str(), 0700) != 0 ||
          lstat(folder.value().c_str(), &info) != 0) {
        PLOG(ERROR) << "antidetect automation: cannot create the socket folder "
                    << folder.value();
        return false;
      }
    }
    if (!S_ISDIR(info.st_mode) || info.st_uid != geteuid() ||
        (info.st_mode & 077) != 0) {
      LOG(ERROR) << "antidetect automation: refusing to listen: the socket "
                 << "folder " << folder.value() << " must be a directory "
                 << "owned by uid " << geteuid() << " with no group or other "
                 << "permission bit, such as mode 0700; it has "
                 << "owner " << info.st_uid << " and mode " << std::oct
                 << (info.st_mode & 07777) << std::dec;
      return false;
    }
    return true;
  }

  bool RemoveStaleSocket() {
    struct stat info;
    if (lstat(path_.value().c_str(), &info) != 0) {
      return true;
    }
    if (!S_ISSOCK(info.st_mode)) {
      LOG(ERROR) << "antidetect automation: " << path_.value()
                 << " exists and is not a socket, so it stays";
      return false;
    }
    if (unlink(path_.value().c_str()) != 0) {
      PLOG(ERROR) << "antidetect automation: cannot remove the stale socket "
                  << path_.value();
      return false;
    }
    return true;
  }

  void OnAcceptable() {
    for (;;) {
      base::ScopedFD fd(HANDLE_EINTR(accept(listen_fd_.get(), nullptr, nullptr)));
      if (!fd.is_valid()) {
        if (errno != EAGAIN && errno != EWOULDBLOCK) {
          PLOG(ERROR) << "antidetect automation: accept failed";
        }
        return;
      }
      if (!PrepareSocket(fd.get()) || !PeerIsCurrentUser(fd.get())) {
        continue;
      }
      // A readiness probe connects and closes at once. Its close can still
      // be unread when the next client connects, so check before refusing.
      if (client_fd_.is_valid() && PeerClosed(client_fd_.get())) {
        DropClient();
      }
      if (client_fd_.is_valid()) {
        HANDLE_EINTR(send(fd.get(), kBusyFrame, strlen(kBusyFrame), kSendFlags));
        continue;
      }
      client_fd_ = std::move(fd);
      client_ = next_client_++;
      read_watch_ = base::FileDescriptorWatcher::WatchReadable(
          client_fd_.get(), base::BindRepeating(&PosixTransport::OnReadable,
                                                base::Unretained(this)));
      callbacks_.connected.Run(client_);
    }
  }

  void OnReadable() {
    char buffer[64 * 1024];
    for (;;) {
      ssize_t n = HANDLE_EINTR(read(client_fd_.get(), buffer, sizeof(buffer)));
      if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
        return;
      }
      if (n <= 0) {
        DropClient();
        return;
      }
      input_.append(buffer, static_cast<size_t>(n));
      size_t start = 0;
      for (size_t end = input_.find('\n'); end != std::string::npos;
           end = input_.find('\n', start)) {
        callbacks_.line.Run(client_, input_.substr(start, end - start));
        start = end + 1;
      }
      input_.erase(0, start);
      if (input_.size() > kMaxLineBytes) {
        LOG(ERROR) << "antidetect automation: a request line exceeds "
                   << kMaxLineBytes << " bytes, the client is dropped";
        DropClient();
        return;
      }
    }
  }

  void SendOnIO(uint64_t client, std::string frame) {
    if (client != client_ || !client_fd_.is_valid()) {
      return;
    }
    output_.append(frame);
    Flush();
  }

  void Flush() {
    while (!output_.empty()) {
      ssize_t n = HANDLE_EINTR(
          send(client_fd_.get(), output_.data(), output_.size(), kSendFlags));
      if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
        if (!write_watch_) {
          write_watch_ = base::FileDescriptorWatcher::WatchWritable(
              client_fd_.get(), base::BindRepeating(&PosixTransport::Flush,
                                                    base::Unretained(this)));
        }
        return;
      }
      if (n <= 0) {
        DropClient();
        return;
      }
      output_.erase(0, static_cast<size_t>(n));
    }
    write_watch_.reset();
  }

  void DropClient() {
    if (!client_fd_.is_valid()) {
      return;
    }
    read_watch_.reset();
    write_watch_.reset();
    client_fd_.reset();
    input_.clear();
    output_.clear();
    callbacks_.disconnected.Run(std::exchange(client_, 0));
  }

  const base::FilePath path_;
  const Callbacks callbacks_;
  const scoped_refptr<base::SequencedTaskRunner> io_runner_;
  base::ScopedFD listen_fd_;
  base::ScopedFD client_fd_;
  std::unique_ptr<base::FileDescriptorWatcher::Controller> accept_watch_;
  std::unique_ptr<base::FileDescriptorWatcher::Controller> read_watch_;
  std::unique_ptr<base::FileDescriptorWatcher::Controller> write_watch_;
  uint64_t client_ = 0;
  uint64_t next_client_ = 1;
  std::string input_;
  std::string output_;
};

}  // namespace

// static
AutomationTransport::Pointer AutomationTransport::Start(
    const base::FilePath& path,
    Callbacks callbacks) {
  // The IO thread has the file descriptor watcher and never blocks, so the
  // socket lives there and every callback posts back to the caller.
  scoped_refptr<base::SequencedTaskRunner> io_runner =
      content::GetIOThreadTaskRunner({});
  Callbacks posted{
      base::BindPostTaskToCurrentDefault(std::move(callbacks.connected)),
      base::BindPostTaskToCurrentDefault(std::move(callbacks.line)),
      base::BindPostTaskToCurrentDefault(std::move(callbacks.disconnected))};
  auto* transport = new PosixTransport(path, std::move(posted), io_runner);
  io_runner->PostTask(FROM_HERE, base::BindOnce(&PosixTransport::Listen,
                                                base::Unretained(transport)));
  return Pointer(transport, base::OnTaskRunnerDeleter(io_runner));
}

}  // namespace antidetect

#endif  // BUILDFLAG(IS_POSIX)
