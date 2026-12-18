#include "components/viz/common/frame_sinks/antidetect_strict_wake_mac.h"

#include <algorithm>

#include "base/check.h"
#include "base/functional/callback_helpers.h"
#include "base/location.h"
#include "base/task/sequenced_task_runner.h"

namespace viz {

AntidetectStrictWake::AntidetectStrictWake()
    : timer_(dispatch_source_create(
          DISPATCH_SOURCE_TYPE_TIMER,
          0,
          DISPATCH_TIMER_STRICT,
          dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0))) {
  CHECK(timer_);
  scoped_refptr<base::SequencedTaskRunner> runner =
      base::SequencedTaskRunner::GetCurrentDefault();
  dispatch_source_set_event_handler(timer_.get(), ^{
    runner->PostTask(FROM_HERE, base::DoNothing());
  });
  dispatch_source_set_timer(timer_.get(), DISPATCH_TIME_FOREVER,
                            DISPATCH_TIME_FOREVER, 0);
  dispatch_resume(timer_.get());
}

AntidetectStrictWake::~AntidetectStrictWake() {
  dispatch_source_cancel(timer_.get());
}

void AntidetectStrictWake::SetAt(base::TimeTicks time) {
  const base::TimeDelta wait =
      std::max(time - base::TimeTicks::Now(), base::TimeDelta());
  dispatch_source_set_timer(timer_.get(),
                            dispatch_time(DISPATCH_TIME_NOW,
                                          wait.InNanoseconds()),
                            DISPATCH_TIME_FOREVER, 0);
}

}  // namespace viz
