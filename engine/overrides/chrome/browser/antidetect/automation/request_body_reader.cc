#include "chrome/browser/antidetect/automation/request_body_reader.h"

#include <algorithm>
#include <utility>

#include "base/base64.h"
#include "base/functional/bind.h"
#include "base/task/sequenced_task_runner.h"
#include "services/network/public/cpp/data_element.h"
#include "services/network/public/cpp/resource_request_body.h"

namespace antidetect {

namespace {

constexpr uint32_t kBlobPipeBytes = 64 * 1024;

}  // namespace

RequestBodyReader::RequestBodyReader(
    scoped_refptr<network::ResourceRequestBody> body,
    size_t cap,
    Done done)
    : body_(std::move(body)),
      left_(cap),
      done_(std::move(done)),
      blob_watcher_(FROM_HERE,
                    mojo::SimpleWatcher::ArmingPolicy::MANUAL,
                    base::SequencedTaskRunner::GetCurrentDefault()) {}

RequestBodyReader::~RequestBodyReader() = default;

void RequestBodyReader::Start() {
  Next();
}

void RequestBodyReader::Next() {
  const std::vector<network::DataElement>& elements = *body_->elements();
  while (next_ < elements.size()) {
    const network::DataElement& element = elements[next_++];
    switch (element.type()) {
      case network::DataElement::Tag::kBytes: {
        const std::vector<uint8_t>& bytes =
            element.As<network::DataElementBytes>().bytes();
        AddBytes("bytes", bytes, bytes.size());
        break;
      }
      case network::DataElement::Tag::kFile: {
        const auto& file = element.As<network::DataElementFile>();
        parts_.Append(
            base::DictValue()
                .Set("type", "file")
                .Set("path", file.path().AsUTF8Unsafe())
                .Set("offset", static_cast<double>(file.offset()))
                .Set("size", static_cast<double>(file.length())));
        break;
      }
      case network::DataElement::Tag::kChunkedDataPipe:
        parts_.Append(
            base::DictValue().Set("type", "stream").Set("skipped", true));
        break;
      case network::DataElement::Tag::kDataPipe:
        StartBlob(next_ - 1);
        return;
    }
  }
  std::move(done_).Run(std::move(parts_), held_);
}

void RequestBodyReader::StartBlob(size_t index) {
  const auto& pipe =
      (*body_->elements())[index].As<network::DataElementDataPipe>();
  getter_.Bind(pipe.CloneDataPipeGetter());
  MojoCreateDataPipeOptions options;
  options.struct_size = sizeof(MojoCreateDataPipeOptions);
  options.flags = MOJO_CREATE_DATA_PIPE_FLAG_NONE;
  options.element_num_bytes = 1;
  options.capacity_num_bytes = kBlobPipeBytes;
  mojo::ScopedDataPipeProducerHandle producer;
  if (mojo::CreateDataPipe(&options, producer, blob_) != MOJO_RESULT_OK) {
    EndBlob();
    return;
  }
  // Unretained: the remote and the watcher belong to this reader.
  getter_->Read(std::move(producer),
                base::BindOnce(&RequestBodyReader::OnBlobSize,
                               base::Unretained(this)));
  blob_watcher_.Watch(
      blob_.get(), MOJO_HANDLE_SIGNAL_READABLE,
      MOJO_TRIGGER_CONDITION_SIGNALS_SATISFIED,
      base::BindRepeating(&RequestBodyReader::ReadBlob,
                          base::Unretained(this)));
  blob_watcher_.ArmOrNotify();
}

void RequestBodyReader::OnBlobSize(
    network::mojom::DataPipeGetter::ReadResult size) {
  if (size.has_value()) {
    blob_size_ = size->InBytes();
  }
}

void RequestBodyReader::ReadBlob(MojoResult, const mojo::HandleSignalsState&) {
  while (true) {
    base::span<const uint8_t> chunk;
    MojoResult read = blob_->BeginReadData(MOJO_BEGIN_READ_DATA_FLAG_NONE,
                                           chunk);
    if (read == MOJO_RESULT_SHOULD_WAIT) {
      blob_watcher_.ArmOrNotify();
      return;
    }
    if (read != MOJO_RESULT_OK) {
      EndBlob();
      return;
    }
    const size_t take = std::min(chunk.size(), left_ - blob_bytes_.size());
    blob_bytes_.append(reinterpret_cast<const char*>(chunk.data()), take);
    blob_->EndReadData(chunk.size());
    if (take < chunk.size()) {
      blob_cut_ = true;
      EndBlob();
      return;
    }
  }
}

void RequestBodyReader::EndBlob() {
  blob_watcher_.Cancel();
  blob_.reset();
  getter_.reset();
  const size_t size =
      std::max<size_t>(blob_size_.value_or(0), blob_bytes_.size());
  AddBytes("blob", base::as_byte_span(blob_bytes_), size);
  if (blob_cut_) {
    parts_.back().GetDict().Set("truncated", true);
  }
  blob_bytes_.clear();
  blob_size_.reset();
  blob_cut_ = false;
  Next();
}

void RequestBodyReader::AddBytes(const char* type,
                                 base::span<const uint8_t> data,
                                 size_t size) {
  const size_t take = std::min(left_, data.size());
  left_ -= take;
  held_ += take;
  parts_.Append(base::DictValue()
                    .Set("type", type)
                    .Set("size", static_cast<double>(size))
                    .Set("truncated", take < size)
                    .Set("dataBase64", base::Base64Encode(data.first(take))));
}

}  // namespace antidetect
