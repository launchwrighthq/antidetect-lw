#include "chrome/browser/antidetect/automation/body_tee.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/task/sequenced_task_runner.h"
#include "services/network/public/cpp/loading_params.h"

namespace antidetect {

// static
mojo::ScopedDataPipeConsumerHandle BodyTee::CreatePagePipe(
    mojo::ScopedDataPipeProducerHandle* producer) {
  MojoCreateDataPipeOptions options;
  options.struct_size = sizeof(MojoCreateDataPipeOptions);
  options.flags = MOJO_CREATE_DATA_PIPE_FLAG_NONE;
  options.element_num_bytes = 1;
  options.capacity_num_bytes = network::GetDataPipeDefaultAllocationSize(
      network::DataPipeAllocationSize::kLargerSizeIfPossible);
  mojo::ScopedDataPipeConsumerHandle consumer;
  if (mojo::CreateDataPipe(&options, *producer, consumer) != MOJO_RESULT_OK) {
    return mojo::ScopedDataPipeConsumerHandle();
  }
  return consumer;
}

BodyTee::BodyTee(mojo::ScopedDataPipeConsumerHandle source,
                 mojo::ScopedDataPipeProducerHandle dest,
                 Sink sink,
                 Done done)
    : source_(std::move(source)),
      dest_(std::move(dest)),
      source_watcher_(FROM_HERE,
                      mojo::SimpleWatcher::ArmingPolicy::MANUAL,
                      base::SequencedTaskRunner::GetCurrentDefault()),
      dest_watcher_(FROM_HERE,
                    mojo::SimpleWatcher::ArmingPolicy::MANUAL,
                    base::SequencedTaskRunner::GetCurrentDefault()),
      sink_(std::move(sink)),
      done_(std::move(done)) {
  // Unretained: the watchers belong to this tee and stop with it.
  source_watcher_.Watch(
      source_.get(), MOJO_HANDLE_SIGNAL_READABLE,
      MOJO_TRIGGER_CONDITION_SIGNALS_SATISFIED,
      base::BindRepeating(&BodyTee::Pump, base::Unretained(this)));
  dest_watcher_.Watch(
      dest_.get(), MOJO_HANDLE_SIGNAL_WRITABLE,
      MOJO_TRIGGER_CONDITION_SIGNALS_SATISFIED,
      base::BindRepeating(&BodyTee::Pump, base::Unretained(this)));
  source_watcher_.ArmOrNotify();
}

BodyTee::~BodyTee() = default;

// A watcher that sees its peer close also lands here; the read or the write
// then fails with FAILED_PRECONDITION, which ends the tee.
void BodyTee::Pump(MojoResult, const mojo::HandleSignalsState&) {
  size_t moved = 0;
  while (moved < network::kMaxNumConsumedBytesInTask) {
    base::span<const uint8_t> chunk;
    MojoResult read = source_->BeginReadData(MOJO_BEGIN_READ_DATA_FLAG_NONE,
                                             chunk);
    if (read == MOJO_RESULT_SHOULD_WAIT) {
      source_watcher_.ArmOrNotify();
      return;
    }
    if (read != MOJO_RESULT_OK) {
      Finish(true);
      return;
    }
    size_t written = 0;
    MojoResult write =
        dest_->WriteData(chunk, MOJO_WRITE_DATA_FLAG_NONE, written);
    if (write == MOJO_RESULT_SHOULD_WAIT) {
      source_->EndReadData(0);
      dest_watcher_.ArmOrNotify();
      return;
    }
    if (write != MOJO_RESULT_OK) {
      source_->EndReadData(0);
      Finish(false);
      return;
    }
    if (sink_open_) {
      sink_open_ = sink_.Run(chunk.first(written));
    }
    source_->EndReadData(written);
    moved += written;
  }
  // A large body yields the sequence between tasks.
  source_watcher_.ArmOrNotify();
}

void BodyTee::Finish(bool drained) {
  source_watcher_.Cancel();
  dest_watcher_.Cancel();
  source_.reset();
  dest_.reset();
  std::move(done_).Run(drained);
}

}  // namespace antidetect
