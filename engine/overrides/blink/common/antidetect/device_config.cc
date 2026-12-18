#include "third_party/blink/public/common/antidetect/device_config.h"

#include <string_view>
#include <utility>

#include "base/base64.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "third_party/zlib/google/compression_utils.h"

namespace blink::antidetect {

std::string DecodeDeviceConfigSwitch(const base::CommandLine& command_line) {
  // UTF-8, not ASCII: a hand-written config can hold raw UTF-8 voice names.
  std::string value = command_line.GetSwitchValueUTF8(kDeviceConfigSwitch);
  std::string_view payload(value);
  if (!payload.starts_with(kCompactConfigPrefix)) {
    return value;
  }
  payload.remove_prefix(sizeof(kCompactConfigPrefix) - 1);
  std::string compressed;
  if (!base::Base64Decode(payload, &compressed)) {
    LOG(ERROR) << "antidetect: --" << kDeviceConfigSwitch
               << " has the compact prefix but no valid base64 after it";
    return std::string();
  }
  std::string json;
  if (!compression::GzipUncompress(compressed, &json)) {
    LOG(ERROR) << "antidetect: --" << kDeviceConfigSwitch
               << " holds base64 that is not gzip data ("
               << compressed.size() << " bytes)";
    return std::string();
  }
  return json;
}

std::optional<base::DictValue> ReadDeviceConfig(
    const base::CommandLine& command_line) {
  if (!command_line.HasSwitch(kDeviceConfigSwitch)) {
    return std::nullopt;
  }
  std::optional<base::Value> parsed =
      base::JSONReader::Read(DecodeDeviceConfigSwitch(command_line),
                             base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed || !parsed->is_dict()) {
    LOG(ERROR) << "antidetect: --" << kDeviceConfigSwitch
               << " is not a JSON object, the config is ignored";
    return std::nullopt;
  }
  return std::move(*parsed).TakeDict();
}

}  // namespace blink::antidetect
