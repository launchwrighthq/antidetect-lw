#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_BODY_TEE_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_BODY_TEE_H_

#include <cstdint>

#include "base/containers/span.h"
#include "base/functional/callback.h"
#include "mojo/public/cpp/system/data_pipe.h"
#include "mojo/public/cpp/system/simple_watcher.h"

namespace antidetect {

// Copies a response body from the network pipe to the page pipe and shows
// each chunk to a sink on the way (browser-client spec 2.2). It reads the
// network pipe only when the page pipe has room, so the page keeps its
// backpressure. Model: content/browser/preloading/prefetch/
// prefetch_data_pipe_tee.h, which chrome cannot include.
class BodyTee {
 public:
  // False from the sink: show it no more chunks. The copy goes on.
  using Sink = base::RepeatingCallback<bool(base::span<const uint8_t>)>;
  // drained: the network pipe ended and the page got every byte. False
  // when the page closed its pipe first. It may destroy the tee.
  using Done = base::OnceCallback<void(bool drained)>;

  // Creates the page pipe, or returns an invalid handle when that fails.
  static mojo::ScopedDataPipeConsumerHandle CreatePagePipe(
      mojo::ScopedDataPipeProducerHandle* producer);

  BodyTee(mojo::ScopedDataPipeConsumerHandle source,
          mojo::ScopedDataPipeProducerHandle dest,
          Sink sink,
          Done done);
  BodyTee(const BodyTee&) = delete;
  BodyTee& operator=(const BodyTee&) = delete;
  ~BodyTee();

 private:
  void Pump(MojoResult result, const mojo::HandleSignalsState& state);
  void Finish(bool drained);

  mojo::ScopedDataPipeConsumerHandle source_;
  mojo::ScopedDataPipeProducerHandle dest_;
  mojo::SimpleWatcher source_watcher_;
  mojo::SimpleWatcher dest_watcher_;
  Sink sink_;
  bool sink_open_ = true;
  Done done_;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_BODY_TEE_H_
