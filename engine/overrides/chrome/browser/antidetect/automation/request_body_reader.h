#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_REQUEST_BODY_READER_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_REQUEST_BODY_READER_H_

#include <cstdint>
#include <optional>
#include <string>

#include "base/containers/span.h"
#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/values.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/system/data_pipe.h"
#include "mojo/public/cpp/system/simple_watcher.h"
#include "services/network/public/mojom/data_pipe_getter.mojom.h"

namespace network {
class ResourceRequestBody;
}

namespace antidetect {

// Reads a request body into the RequestBodyPart list of
// contracts/src/engineCapture.ts, cut at `cap` bytes for all parts. Inline
// bytes are copied, a blob is read through a clone of its DataPipeGetter, a
// file gives its path and range, and a chunked stream is skipped.
class RequestBodyReader {
 public:
  // The parts and the bytes they hold. It may destroy the reader.
  using Done = base::OnceCallback<void(base::ListValue parts, size_t bytes)>;

  RequestBodyReader(scoped_refptr<network::ResourceRequestBody> body,
                    size_t cap,
                    Done done);
  RequestBodyReader(const RequestBodyReader&) = delete;
  RequestBodyReader& operator=(const RequestBodyReader&) = delete;
  ~RequestBodyReader();

  // Runs `done` at once when no part is a blob.
  void Start();

 private:
  void Next();
  void StartBlob(size_t index);
  void OnBlobSize(network::mojom::DataPipeGetter::ReadResult size);
  void ReadBlob(MojoResult result, const mojo::HandleSignalsState& state);
  void EndBlob();
  void AddBytes(const char* type, base::span<const uint8_t> data, size_t size);

  scoped_refptr<network::ResourceRequestBody> body_;
  size_t left_;
  size_t held_ = 0;
  size_t next_ = 0;
  base::ListValue parts_;
  Done done_;

  mojo::Remote<network::mojom::DataPipeGetter> getter_;
  mojo::ScopedDataPipeConsumerHandle blob_;
  mojo::SimpleWatcher blob_watcher_;
  std::string blob_bytes_;
  std::optional<uint64_t> blob_size_;
  bool blob_cut_ = false;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_REQUEST_BODY_READER_H_
