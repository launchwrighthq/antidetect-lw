#include "ui/base/antidetect/desktop_presence.h"

#include <utility>
#include <vector>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/location.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"

namespace ui::antidetect {

namespace {

bool& State() {
  static bool off =
      base::CommandLine::ForCurrentProcess()->HasSwitch(kOffDesktopSwitch);
  return off;
}

base::RepeatingClosureList& BeforeCallbacks() {
  static base::NoDestructor<base::RepeatingClosureList> callbacks;
  return *callbacks;
}

base::RepeatingCallbackList<void(bool)>& Callbacks() {
  static base::NoDestructor<base::RepeatingCallbackList<void(bool)>> callbacks;
  return *callbacks;
}

std::vector<base::OnceClosure>& Held() {
  static base::NoDestructor<std::vector<base::OnceClosure>> held;
  return *held;
}

void RunHeld() {
  // RunOnDesktop() holds a closure again when the browser left meanwhile.
  for (base::OnceClosure& open : std::exchange(Held(), {})) {
    RunOnDesktop(std::move(open));
  }
}

}  // namespace

bool IsOffDesktop() {
  return State();
}

void SetOffDesktop(bool off) {
  if (State() == off) {
    return;
  }
  BeforeCallbacks().Notify();
  State() = off;
  Callbacks().Notify(off);
  if (!off && !Held().empty()) {
    // A dialog can run a nested loop, so it opens after the move.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&RunHeld));
  }
}

base::CallbackListSubscription AddOffDesktopCallback(
    base::RepeatingCallback<void(bool)> callback) {
  return Callbacks().Add(std::move(callback));
}

base::CallbackListSubscription AddBeforeMoveCallback(
    base::RepeatingClosure callback) {
  return BeforeCallbacks().Add(std::move(callback));
}

void RunOnDesktop(base::OnceClosure open) {
  if (IsOffDesktop()) {
    Held().push_back(std::move(open));
    return;
  }
  std::move(open).Run();
}

}  // namespace ui::antidetect
