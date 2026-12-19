#!/usr/bin/env python3
"""Integrate the Antidetect LW renderer hooks into a synced Chromium tree.

It copies the blink-platform device profile into the tree, registers it in the
platform build target, forwards the device-config switch to the renderer, and
wires each renderer surface getter to read the device profile. Run it after
apply-series.sh and before gn-gen.sh; CHROMIUM_SRC must point at the src tree.

Every edit is idempotent and fails loudly when its anchor is missing, so a
Chromium version bump that moves an anchor stops the build naming the file,
instead of silently skipping a hook.
"""

import argparse
import filecmp
import json
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
# An isolated run (python3 -I) leaves the folder of the script out of the path.
sys.path.insert(0, HERE)

import one_window_integrate  # noqa: E402
import presence_linux  # noqa: E402
import presence_mac  # noqa: E402
import presence_win  # noqa: E402

SRC = os.environ.get("CHROMIUM_SRC", "")
ENGINE = os.path.dirname(HERE)
OVERRIDES = os.path.join(ENGINE, "overrides")
# The failure entries of a --report run (spec 2.3). None keeps the first-failure exit.
REPORT = None


def fail(message, file="", edit="check", marker="", reason="", anchor=""):
    sys.stderr.write("integrate: " + message + "\n")
    if REPORT is None:
        sys.exit(1)
    REPORT.append({"file": file, "edit": edit, "marker": marker,
                   "reason": reason or message, "anchor": anchor})


def read(path):
    with open(path, "r", encoding="utf-8") as handle:
        return handle.read()


# newline: Python on Windows would write CRLF into the LF Chromium tree.
def write(path, text):
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def copy_override(rel_src, rel_dst):
    source = os.path.join(OVERRIDES, rel_src)
    dest = os.path.join(SRC, rel_dst)
    if not os.path.isfile(source):
        return fail("override missing: " + source, rel_dst, "copy_override",
                    reason="override missing", anchor=rel_src)
    # An unchanged file keeps its timestamp, so a rerun rebuilds nothing.
    if os.path.isfile(dest) and filecmp.cmp(source, dest, shallow=False):
        print("skip (unchanged): " + rel_dst)
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.copyfile(source, dest)
    print("copied " + rel_dst)


def insert_after(rel, anchor, addition, marker):
    path = os.path.join(SRC, rel)
    if not os.path.isfile(path):
        return fail("target missing: " + rel, rel, "insert_after", marker, "target missing", anchor)
    text = read(path)
    if marker in text:
        print("skip (already integrated): " + rel)
        return
    count = text.count(anchor)
    if count == 0:
        return fail("anchor not found in " + rel + ": " + repr(anchor),
                    rel, "insert_after", marker, "anchor not found", anchor)
    if count > 1:
        return fail("anchor is not unique in " + rel + ": " + repr(anchor),
                    rel, "insert_after", marker, f"anchor found {count} times", anchor)
    index = text.find(anchor)
    cut = index + len(anchor)
    write(path, text[:cut] + addition + text[cut:])
    print("edited " + rel)


def replace_once(rel, old, new, marker):
    path = os.path.join(SRC, rel)
    if not os.path.isfile(path):
        return fail("target missing: " + rel, rel, "replace_once", marker, "target missing", old)
    text = read(path)
    if marker in text:
        print("skip (already integrated): " + rel)
        return
    count = text.count(old)
    if count == 0:
        return fail("replace anchor not found in " + rel + ": " + repr(old),
                    rel, "replace_once", marker, "anchor not found", old)
    if count > 1:
        return fail("replace anchor is not unique in " + rel + ": " + repr(old),
                    rel, "replace_once", marker, f"anchor found {count} times", old)
    index = text.find(old)
    write(path, text[:index] + new + text[index + len(old):])
    print("edited " + rel)


DEVICE_PROFILE_INCLUDE = (
    '#include "third_party/blink/renderer/platform/antidetect/device_profile.h"\n'
)


def revert_edit(rel, integrated, stock):
    # Puts the stock text back where an older form of an edit sits, so the
    # current form applies to a tree that an earlier integrate.py changed.
    path = os.path.join(SRC, rel)
    text = read(path)
    if integrated in text:
        write(path, text.replace(integrated, stock, 1))
        print("reverted an older edit in " + rel)


def add_include(rel, anchor):
    # Add the device profile include once per file, after an existing include.
    insert_after(
        rel, anchor, DEVICE_PROFILE_INCLUDE,
        marker="platform/antidetect/device_profile.h",
    )


DEVICE_CONFIG_INCLUDE = (
    '#include "third_party/blink/public/common/antidetect/device_config.h"\n'
)


def integrate_device_config_reader():
    # blink::antidetect::ReadDeviceConfig decodes the plain and the compact
    # "z:" form of --antidetect-device-config. It lives in blink common, which
    # the browser, the embedder and blink platform all link.
    copy_override(
        "blink/public/common/antidetect/device_config.h",
        "third_party/blink/public/common/antidetect/device_config.h",
    )
    copy_override(
        "blink/common/antidetect/device_config.cc",
        "third_party/blink/common/antidetect/device_config.cc",
    )
    insert_after(
        "third_party/blink/public/common/BUILD.gn",
        '    "associated_interfaces/associated_interface_provider.h",\n',
        '    "antidetect/device_config.h",\n',
        marker='"antidetect/device_config.h"',
    )
    insert_after(
        "third_party/blink/common/BUILD.gn",
        "    # outside WebKit, add them in public/common instead.\n",
        '    "antidetect/device_config.cc",\n',
        marker='"antidetect/device_config.cc"',
    )
    insert_after(
        "third_party/blink/common/BUILD.gn",
        '    "//base",\n    "//build:android_buildflags",\n',
        '    "//third_party/zlib/google:compression_utils",\n',
        marker="//third_party/zlib/google:compression_utils",
    )


# The embedder reads the config for the HTTP User-Agent and client hints.
USER_AGENT_CONFIG_ASCII = (
    "  static const base::NoDestructor<std::optional<base::Value>> parsed(\n"
    "      []() -> std::optional<base::Value> {\n"
    "        const base::CommandLine* command_line =\n"
    "            base::CommandLine::ForCurrentProcess();\n"
    '        if (!command_line->HasSwitch("antidetect-device-config")) {\n'
    "          return std::nullopt;\n"
    "        }\n"
    "        return base::JSONReader::Read(\n"
    '            command_line->GetSwitchValueASCII("antidetect-device-config"));\n'
    "      }());\n"
    "  return parsed->has_value() ? parsed->value().GetIfDict() : nullptr;\n"
)
USER_AGENT_CONFIG = (
    "  static const base::NoDestructor<std::optional<base::DictValue>> parsed(\n"
    "      blink::antidetect::ReadDeviceConfig(\n"
    "          *base::CommandLine::ForCurrentProcess()));\n"
    "  return parsed->has_value() ? &parsed->value() : nullptr;\n"
)
USER_AGENT_FROM_CONFIG = (
    "  if (const base::DictValue* antidetect_config = AntidetectConfigDict()) {\n"
    "    const std::string* antidetect_ua =\n"
    '        antidetect_config->FindStringByDottedPath("navigator.userAgent");\n'
    "    if (antidetect_ua && !antidetect_ua->empty()) {\n"
    "      return *antidetect_ua;\n"
    "    }\n"
    "  }\n"
)


def user_agent_config_block(body):
    return (
        "namespace {\n"
        "\n"
        "const base::DictValue* AntidetectConfigDict() {\n"
        + body
        + "}\n"
        "\n"
        "}  // namespace\n"
        "\n"
    )


WEBGL_PIXELS_FILE = "third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.cc"
WEBGL_READ_PIXELS = (
    "    ContextGL()->ReadPixels(x, y, width, height, format, type, data);\n"
)
# The older readPixels noise moved every byte, alpha included, by up to one.
WEBGL_BYTE_NOISE = (
    "    if (type == GL_UNSIGNED_BYTE && width > 0 && height > 0) {\n"
    "      int antidetect_channels = 4;\n"
    "      if (format == GL_RGB) {\n"
    "        antidetect_channels = 3;\n"
    "      } else if (format == GL_LUMINANCE_ALPHA) {\n"
    "        antidetect_channels = 2;\n"
    "      } else if (format == GL_ALPHA || format == GL_LUMINANCE) {\n"
    "        antidetect_channels = 1;\n"
    "      }\n"
    "      base::CheckedNumeric<size_t> antidetect_bytes = width;\n"
    "      antidetect_bytes *= height;\n"
    "      antidetect_bytes *= antidetect_channels;\n"
    "      size_t antidetect_count = antidetect_bytes.ValueOrDefault(0);\n"
    "      base::span<uint8_t> antidetect_pixels =\n"
    "          pixels->ByteSpanMaybeShared().subspan(\n"
    "              offset_in_bytes.ValueOrDie());\n"
    "      if (antidetect_count > antidetect_pixels.size()) {\n"
    "        antidetect_count = antidetect_pixels.size();\n"
    "      }\n"
    "      blink::antidetect::MaybeNoiseWebglPixels(\n"
    "          antidetect_pixels.first(antidetect_count));\n"
    "    }\n"
)
# WebGL readPixels takes RGBA, or RGB as the implementation read format. The
# row stride follows the pack alignment and the WebGL2 pack row length.
WEBGL_PIXEL_NOISE = (
    "    if (type == GL_UNSIGNED_BYTE && (format == GL_RGBA || format == GL_RGB)) {\n"
    "      const int antidetect_bpp = format == GL_RGBA ? 4 : 3;\n"
    "      const WebGLImageConversion::PixelStoreParams antidetect_store =\n"
    "          GetPackPixelStoreParams();\n"
    "      base::CheckedNumeric<size_t> antidetect_row = antidetect_bpp;\n"
    "      antidetect_row *= antidetect_store.row_length > 0\n"
    "                            ? antidetect_store.row_length\n"
    "                            : width;\n"
    "      antidetect_row += antidetect_store.alignment - 1;\n"
    "      antidetect_row /= antidetect_store.alignment;\n"
    "      antidetect_row *= antidetect_store.alignment;\n"
    "      unsigned antidetect_size = 0;\n"
    "      unsigned antidetect_skip = 0;\n"
    "      if (antidetect_row.IsValid() &&\n"
    "          WebGLImageConversion::ComputeImageSizeInBytes(\n"
    "              format, type, width, height, 1, antidetect_store,\n"
    "              &antidetect_size, nullptr, &antidetect_skip) == GL_NO_ERROR) {\n"
    "        blink::antidetect::MaybeNoiseDistinctPixels(\n"
    "            \"webgl\",\n"
    "            pixels->ByteSpanMaybeShared().subspan(\n"
    "                size_t{offset_in_bytes.ValueOrDie()} + antidetect_skip),\n"
    "            width, height, antidetect_row.ValueOrDie(), antidetect_bpp, 3);\n"
    "      }\n"
    "    }\n"
)


def integrate_core():
    integrate_device_config_reader()

    # The blink-platform device profile, reachable from core and modules.
    copy_override(
        "blink/platform/antidetect/device_profile.h",
        "third_party/blink/renderer/platform/antidetect/device_profile.h",
    )
    copy_override(
        "blink/platform/antidetect/device_profile.cc",
        "third_party/blink/renderer/platform/antidetect/device_profile.cc",
    )
    copy_override(
        "blink/platform/antidetect/noise.h",
        "third_party/blink/renderer/platform/antidetect/noise.h",
    )
    copy_override(
        "blink/platform/antidetect/noise.cc",
        "third_party/blink/renderer/platform/antidetect/noise.cc",
    )

    # Register the files in the platform component sources list.
    insert_after(
        "third_party/blink/renderer/platform/BUILD.gn",
        '  sources = [\n    "accept_languages_watcher.h",\n',
        '    "antidetect/device_profile.cc",\n    "antidetect/device_profile.h",\n',
        marker="antidetect/device_profile.cc",
    )
    insert_after(
        "third_party/blink/renderer/platform/BUILD.gn",
        '    "antidetect/device_profile.cc",\n    "antidetect/device_profile.h",\n',
        '    "antidetect/noise.cc",\n    "antidetect/noise.h",\n',
        marker="antidetect/noise.cc",
    )

    # Forward the device-config switch to the renderer command line.
    insert_after(
        "content/browser/renderer_host/render_process_host_impl.cc",
        "static const char* const kSwitchNames[] = {\n",
        '      "antidetect-device-config",\n',
        marker="antidetect-device-config",
    )

    # navigator.hardwareConcurrency reads the device profile.
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_concurrent_hardware.cc",
        '#include "base/system/sys_info.h"\n',
        '\n#include "third_party/blink/renderer/platform/antidetect/device_profile.h"\n',
        marker="platform/antidetect/device_profile.h",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_concurrent_hardware.cc",
        "unsigned NavigatorConcurrentHardware::hardwareConcurrency() const {\n",
        "  const int antidetect_hardware_concurrency =\n"
        "      blink::antidetect::DeviceProfile::Get().GetInt(\n"
        '          "navigator.hardwareConcurrency", -1);\n'
        "  if (antidetect_hardware_concurrency > 0) {\n"
        "    return static_cast<unsigned>(antidetect_hardware_concurrency);\n"
        "  }\n",
        marker="antidetect_hardware_concurrency",
    )

    # navigator.deviceMemory reads the device profile.
    add_include(
        "third_party/blink/renderer/core/frame/navigator_device_memory.cc",
        '#include "third_party/blink/renderer/core/frame/local_dom_window.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_device_memory.cc",
        "float NavigatorDeviceMemory::deviceMemory() const {\n",
        "  const double antidetect_device_memory =\n"
        "      blink::antidetect::DeviceProfile::Get().GetDouble(\n"
        '          "navigator.deviceMemory", -1);\n'
        "  if (antidetect_device_memory > 0) {\n"
        "    return static_cast<float>(antidetect_device_memory);\n"
        "  }\n",
        marker="antidetect_device_memory",
    )
    # The Device-Memory and Sec-CH-Device-Memory request headers read the
    # claimed memory too: the browser for a navigation, the renderer for a
    # subresource. Both take the value of this blink common class.
    approximated = "third_party/blink/common/device_memory/approximated_device_memory.cc"
    insert_after(
        approximated,
        '#include "base/check_op.h"\n',
        '#include "base/command_line.h"\n',
        marker='#include "base/command_line.h"\n',
    )
    insert_after(
        approximated,
        '#include "base/system/sys_info.h"\n',
        DEVICE_CONFIG_INCLUDE,
        marker=DEVICE_CONFIG_INCLUDE,
    )
    insert_after(
        approximated,
        "  if (approximated_device_memory_gb_ > 0.0)\n    return;\n",
        "  if (base::CommandLine::InitializedForCurrentProcess()) {\n"
        "    std::optional<base::DictValue> antidetect_config =\n"
        "        antidetect::ReadDeviceConfig(\n"
        "            *base::CommandLine::ForCurrentProcess());\n"
        "    const std::optional<double> antidetect_memory =\n"
        "        antidetect_config ? antidetect_config->FindDoubleByDottedPath(\n"
        '                                "navigator.deviceMemory")\n'
        "                          : std::nullopt;\n"
        "    if (antidetect_memory && *antidetect_memory > 0) {\n"
        "      approximated_device_memory_gb_ =\n"
        "          static_cast<float>(*antidetect_memory);\n"
        "      return;\n"
        "    }\n"
        "  }\n",
        marker="antidetect_memory",
    )

    # navigator.platform reads the device profile. NavigatorBase::platform is the
    # one chokepoint for the window navigator and for workers.
    add_include(
        "third_party/blink/renderer/core/execution_context/navigator_base.cc",
        '#include "third_party/blink/renderer/platform/wtf/text/string_builder.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/execution_context/navigator_base.cc",
        "String NavigatorBase::platform() const {\n",
        "  const std::string antidetect_platform =\n"
        "      blink::antidetect::DeviceProfile::Get().GetString(\n"
        '          "navigator.platform", "");\n'
        "  if (!antidetect_platform.empty()) {\n"
        "    return String::FromUtf8(antidetect_platform);\n"
        "  }\n",
        marker="antidetect_platform",
    )

    # navigator.vendor and navigator.webdriver read the device profile.
    add_include(
        "third_party/blink/renderer/core/frame/navigator.cc",
        '#include "third_party/blink/renderer/platform/language.h"\n',
    )
    add_include(
        "third_party/blink/renderer/core/frame/navigator_id.cc",
        '#include "third_party/blink/renderer/platform/wtf/text/string_builder.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_id.cc",
        "String NavigatorID::vendor() const {\n",
        "  const std::string antidetect_vendor =\n"
        "      blink::antidetect::DeviceProfile::Get().GetString(\n"
        '          "navigator.vendor", "");\n'
        "  if (!antidetect_vendor.empty()) {\n"
        "    return String::FromUtf8(antidetect_vendor);\n"
        "  }\n",
        marker="antidetect_vendor",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator.cc",
        "bool Navigator::webdriver() const {\n",
        '  if (blink::antidetect::DeviceProfile::Get().Has("navigator.webdriver")) {\n'
        "    return blink::antidetect::DeviceProfile::Get().GetBool(\n"
        '        "navigator.webdriver", false);\n'
        "  }\n",
        marker='Has("navigator.webdriver")',
    )

    # navigator.languages and navigator.language read the device profile.
    add_include(
        "third_party/blink/renderer/core/frame/navigator_language.cc",
        '#include "third_party/blink/renderer/platform/wtf/text/string_builder.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_language.cc",
        "void NavigatorLanguage::EnsureUpdatedLanguage() {\n",
        "  // The profile list wins over the DevTools Accept-Language override.\n"
        "  std::vector<std::string> antidetect_languages =\n"
        "      blink::antidetect::DeviceProfile::Get().GetStringList(\n"
        '          "navigator.languages");\n'
        "  if (!antidetect_languages.empty()) {\n"
        "    if (languages_dirty_) {\n"
        "      languages_.clear();\n"
        "      for (const std::string& antidetect_language : antidetect_languages) {\n"
        "        languages_.push_back(String::FromUtf8(antidetect_language));\n"
        "      }\n"
        "      languages_dirty_ = false;\n"
        "    }\n"
        "    return;\n"
        "  }\n",
        marker="antidetect_languages",
    )

    # screen.width/height/availWidth/availHeight/colorDepth read the device profile.
    add_include(
        "third_party/blink/renderer/core/frame/screen.cc",
        '#include "ui/display/screen_infos.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/frame/screen.cc",
        "int Screen::height() const {\n",
        "  const int antidetect_height =\n"
        '      blink::antidetect::DeviceProfile::Get().GetInt("screen.height", -1);\n'
        "  if (antidetect_height > 0) {\n"
        "    return antidetect_height;\n"
        "  }\n",
        marker="antidetect_height",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/screen.cc",
        "int Screen::width() const {\n",
        "  const int antidetect_width =\n"
        '      blink::antidetect::DeviceProfile::Get().GetInt("screen.width", -1);\n'
        "  if (antidetect_width > 0) {\n"
        "    return antidetect_width;\n"
        "  }\n",
        marker="antidetect_width",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/screen.cc",
        "int Screen::availHeight() const {\n",
        "  const int antidetect_avail_height =\n"
        "      blink::antidetect::DeviceProfile::Get().GetInt(\n"
        '          "screen.availHeight", -1);\n'
        "  if (antidetect_avail_height > 0) {\n"
        "    return antidetect_avail_height;\n"
        "  }\n",
        marker="antidetect_avail_height",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/screen.cc",
        "int Screen::availWidth() const {\n",
        "  const int antidetect_avail_width =\n"
        "      blink::antidetect::DeviceProfile::Get().GetInt(\n"
        '          "screen.availWidth", -1);\n'
        "  if (antidetect_avail_width > 0) {\n"
        "    return antidetect_avail_width;\n"
        "  }\n",
        marker="antidetect_avail_width",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/screen.cc",
        "unsigned Screen::colorDepth() const {\n",
        "  const int antidetect_color_depth =\n"
        "      blink::antidetect::DeviceProfile::Get().GetInt(\n"
        '          "screen.colorDepth", -1);\n'
        "  if (antidetect_color_depth > 0) {\n"
        "    return static_cast<unsigned>(antidetect_color_depth);\n"
        "  }\n",
        marker="antidetect_color_depth",
    )

    # navigator.userAgent reads the device profile. NavigatorBase::userAgent is
    # the one chokepoint for the window navigator and for workers, and
    # NavigatorID::appVersion derives from it, so appVersion follows.
    insert_after(
        "third_party/blink/renderer/core/execution_context/navigator_base.cc",
        "String NavigatorBase::userAgent() const {\n",
        "  const std::string antidetect_user_agent =\n"
        "      blink::antidetect::DeviceProfile::Get().GetString(\n"
        '          "navigator.userAgent", "");\n'
        "  if (!antidetect_user_agent.empty()) {\n"
        "    return String::FromUtf8(antidetect_user_agent);\n"
        "  }\n",
        marker="antidetect_user_agent",
    )

    # navigator.maxTouchPoints reads the device profile. A value of 0 is a real
    # desktop reading, so the guard is >= 0 and the fallback is -1 for unset.
    add_include(
        "third_party/blink/renderer/core/events/navigator_events.cc",
        '#include "third_party/blink/renderer/core/frame/settings.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/events/navigator_events.cc",
        "int32_t NavigatorEvents::maxTouchPoints(Navigator& navigator) {\n",
        "  const int antidetect_max_touch_points =\n"
        "      blink::antidetect::DeviceProfile::Get().GetInt(\n"
        '          "navigator.maxTouchPoints", -1);\n'
        "  if (antidetect_max_touch_points >= 0) {\n"
        "    return static_cast<int32_t>(antidetect_max_touch_points);\n"
        "  }\n",
        marker="antidetect_max_touch_points",
    )

    # navigator.connection reads the device profile: effectiveType, rtt,
    # downlink and saveData.
    add_include(
        "third_party/blink/renderer/modules/netinfo/network_information.cc",
        '#include "third_party/blink/renderer/core/inspector/console_message.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/modules/netinfo/network_information.cc",
        "V8EffectiveConnectionType NetworkInformation::effectiveType() {\n",
        "  const std::string antidetect_effective_type =\n"
        "      blink::antidetect::DeviceProfile::Get().GetString(\n"
        '          "networkInfo.effectiveType", "");\n'
        '  if (antidetect_effective_type == "slow-2g") {\n'
        "    return V8EffectiveConnectionType(\n"
        "        V8EffectiveConnectionType::Enum::kSlow2G);\n"
        "  }\n"
        '  if (antidetect_effective_type == "2g") {\n'
        "    return V8EffectiveConnectionType(V8EffectiveConnectionType::Enum::k2G);\n"
        "  }\n"
        '  if (antidetect_effective_type == "3g") {\n'
        "    return V8EffectiveConnectionType(V8EffectiveConnectionType::Enum::k3G);\n"
        "  }\n"
        '  if (antidetect_effective_type == "4g") {\n'
        "    return V8EffectiveConnectionType(V8EffectiveConnectionType::Enum::k4G);\n"
        "  }\n",
        marker="networkInfo.effectiveType",
    )
    insert_after(
        "third_party/blink/renderer/modules/netinfo/network_information.cc",
        "uint32_t NetworkInformation::rtt() {\n",
        "  const int antidetect_rtt =\n"
        '      blink::antidetect::DeviceProfile::Get().GetInt("networkInfo.rtt", -1);\n'
        "  if (antidetect_rtt >= 0) {\n"
        "    return static_cast<uint32_t>(antidetect_rtt);\n"
        "  }\n",
        marker="antidetect_rtt",
    )
    insert_after(
        "third_party/blink/renderer/modules/netinfo/network_information.cc",
        "double NetworkInformation::downlink() {\n",
        "  const double antidetect_downlink =\n"
        "      blink::antidetect::DeviceProfile::Get().GetDouble(\n"
        '          "networkInfo.downlink", -1);\n'
        "  if (antidetect_downlink >= 0) {\n"
        "    return antidetect_downlink;\n"
        "  }\n",
        marker="antidetect_downlink",
    )
    insert_after(
        "third_party/blink/renderer/modules/netinfo/network_information.cc",
        "bool NetworkInformation::saveData() const {\n",
        '  if (blink::antidetect::DeviceProfile::Get().Has("networkInfo.saveData")) {\n'
        "    return blink::antidetect::DeviceProfile::Get().GetBool(\n"
        '        "networkInfo.saveData", false);\n'
        "  }\n",
        marker='Has("networkInfo.saveData")',
    )

    # SetBrandVersionList and SetFullVersionList append, so a second call to
    # override the stock brands would stack on them. Clear first, which is a
    # no-op on the stock path that calls each setter once, so the override below
    # replaces the stock brands instead of appending to them.
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_ua_data.cc",
        "void NavigatorUAData::SetBrandVersionList(\n"
        "    const UserAgentBrandList& brand_version_list) {\n",
        "  brand_set_.clear();\n",
        marker="brand_set_.clear()",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_ua_data.cc",
        "void NavigatorUAData::SetFullVersionList(\n"
        "    const UserAgentBrandList& full_version_list) {\n",
        "  full_version_list_.clear();\n",
        marker="full_version_list_.clear()",
    )

    # navigator.userAgentData (client hints) reads the device profile. The same
    # fields feed getHighEntropyValues, so overriding them here covers the low
    # and the high entropy hints from one config.
    add_include(
        "third_party/blink/renderer/core/frame/navigator_ua.cc",
        '#include "third_party/blink/renderer/core/frame/navigator_ua_data.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_ua.cc",
        '#include "third_party/blink/renderer/core/frame/navigator_ua.h"\n\n',
        '#include "base/values.h"\n',
        marker='#include "base/values.h"',
    )
    insert_after(
        "third_party/blink/renderer/core/frame/navigator_ua.cc",
        "  ua_data->SetFormFactors(std::move(form_factors));\n",
        "\n"
        "  const auto& antidetect_profile =\n"
        "      blink::antidetect::DeviceProfile::Get();\n"
        '  if (antidetect_profile.Has("navigator.userAgentData")) {\n'
        "    if (const base::ListValue* antidetect_brands =\n"
        '            antidetect_profile.GetList("navigator.userAgentData.brands")) {\n'
        "      UserAgentBrandList antidetect_brand_list;\n"
        "      for (const base::Value& antidetect_item : *antidetect_brands) {\n"
        "        const base::DictValue* antidetect_dict = antidetect_item.GetIfDict();\n"
        "        if (!antidetect_dict) {\n"
        "          continue;\n"
        "        }\n"
        '        const std::string* antidetect_brand = antidetect_dict->FindString("brand");\n'
        "        const std::string* antidetect_version =\n"
        '            antidetect_dict->FindString("version");\n'
        "        if (antidetect_brand && antidetect_version) {\n"
        "          antidetect_brand_list.emplace_back(*antidetect_brand,\n"
        "                                             *antidetect_version);\n"
        "        }\n"
        "      }\n"
        "      ua_data->SetBrandVersionList(antidetect_brand_list);\n"
        "    }\n"
        "    if (const base::ListValue* antidetect_full =\n"
        "            antidetect_profile.GetList(\n"
        '                "navigator.userAgentData.fullVersionList")) {\n'
        "      UserAgentBrandList antidetect_full_list;\n"
        "      for (const base::Value& antidetect_item : *antidetect_full) {\n"
        "        const base::DictValue* antidetect_dict = antidetect_item.GetIfDict();\n"
        "        if (!antidetect_dict) {\n"
        "          continue;\n"
        "        }\n"
        '        const std::string* antidetect_brand = antidetect_dict->FindString("brand");\n'
        "        const std::string* antidetect_version =\n"
        '            antidetect_dict->FindString("version");\n'
        "        if (antidetect_brand && antidetect_version) {\n"
        "          antidetect_full_list.emplace_back(*antidetect_brand,\n"
        "                                            *antidetect_version);\n"
        "        }\n"
        "      }\n"
        "      ua_data->SetFullVersionList(antidetect_full_list);\n"
        "    }\n"
        '    if (antidetect_profile.Has("navigator.userAgentData.mobile")) {\n'
        "      ua_data->SetMobile(\n"
        '          antidetect_profile.GetBool("navigator.userAgentData.mobile", false));\n'
        "    }\n"
        "    const std::string antidetect_ua_platform =\n"
        '        antidetect_profile.GetString("navigator.userAgentData.platform", "");\n'
        "    if (!antidetect_ua_platform.empty()) {\n"
        "      ua_data->SetPlatform(\n"
        "          String::FromUtf8(antidetect_ua_platform),\n"
        "          String::FromUtf8(antidetect_profile.GetString(\n"
        '              "navigator.userAgentData.platformVersion", "")));\n'
        "    }\n"
        '    if (antidetect_profile.Has("navigator.userAgentData.model")) {\n'
        "      ua_data->SetModel(String::FromUtf8(\n"
        '          antidetect_profile.GetString("navigator.userAgentData.model", "")));\n'
        "    }\n"
        "    const std::string antidetect_ua_arch =\n"
        '        antidetect_profile.GetString("navigator.userAgentData.architecture", "");\n'
        "    if (!antidetect_ua_arch.empty()) {\n"
        "      ua_data->SetArchitecture(String::FromUtf8(antidetect_ua_arch));\n"
        "    }\n"
        "    const std::string antidetect_ua_bitness =\n"
        '        antidetect_profile.GetString("navigator.userAgentData.bitness", "");\n'
        "    if (!antidetect_ua_bitness.empty()) {\n"
        "      ua_data->SetBitness(String::FromUtf8(antidetect_ua_bitness));\n"
        "    }\n"
        '    if (antidetect_profile.Has("navigator.userAgentData.wow64")) {\n'
        "      ua_data->SetWoW64(\n"
        '          antidetect_profile.GetBool("navigator.userAgentData.wow64", false));\n'
        "    }\n"
        "    const std::string antidetect_full_version =\n"
        '        antidetect_profile.GetString("chromeVersion", "");\n'
        "    if (!antidetect_full_version.empty()) {\n"
        "      ua_data->SetUAFullVersion(String::FromUtf8(antidetect_full_version));\n"
        "    }\n"
        "  }\n",
        marker="navigator.userAgentData.brands",
    )

    # WebGL unmasked vendor and renderer read the device profile. These leak the
    # real GPU through WEBGL_debug_renderer_info, so the spoof sits inside the
    # extension-enabled guard and keeps the stock error when it is not enabled.
    add_include(
        "third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.cc",
        '#include "third_party/blink/renderer/platform/bindings/exception_state.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.cc",
        "    case WebGLDebugRendererInfo::kUnmaskedRendererWebgl:\n"
        "      if (ExtensionEnabled(kWebGLDebugRendererInfoName)) {\n",
        "        const std::string antidetect_renderer =\n"
        "            blink::antidetect::DeviceProfile::Get().GetString(\n"
        '                "webgl.unmaskedRenderer", "");\n'
        "        if (!antidetect_renderer.empty()) {\n"
        "          return WebGLAny(script_state,\n"
        "                          String::FromUtf8(antidetect_renderer));\n"
        "        }\n",
        marker="webgl.unmaskedRenderer",
    )
    insert_after(
        "third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.cc",
        "    case WebGLDebugRendererInfo::kUnmaskedVendorWebgl:\n"
        "      if (ExtensionEnabled(kWebGLDebugRendererInfoName)) {\n",
        "        const std::string antidetect_vendor =\n"
        "            blink::antidetect::DeviceProfile::Get().GetString(\n"
        '                "webgl.unmaskedVendor", "");\n'
        "        if (!antidetect_vendor.empty()) {\n"
        "          return WebGLAny(script_state,\n"
        "                          String::FromUtf8(antidetect_vendor));\n"
        "        }\n",
        marker="webgl.unmaskedVendor",
    )

    # screen.orientation.type and screen.orientation.angle read the device
    # profile.
    add_include(
        "third_party/blink/renderer/modules/screen_orientation/screen_orientation.cc",
        '#include "third_party/blink/renderer/bindings/modules/v8/v8_orientation_lock_type.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/modules/screen_orientation/screen_orientation.cc",
        "V8OrientationType ScreenOrientation::type() const {\n",
        "  const std::string antidetect_orientation =\n"
        "      blink::antidetect::DeviceProfile::Get().GetString(\n"
        '          "screen.orientation.type", "");\n'
        '  if (antidetect_orientation == "portrait-primary") {\n'
        "    return V8OrientationType(V8OrientationType::Enum::kPortraitPrimary);\n"
        "  }\n"
        '  if (antidetect_orientation == "portrait-secondary") {\n'
        "    return V8OrientationType(V8OrientationType::Enum::kPortraitSecondary);\n"
        "  }\n"
        '  if (antidetect_orientation == "landscape-primary") {\n'
        "    return V8OrientationType(V8OrientationType::Enum::kLandscapePrimary);\n"
        "  }\n"
        '  if (antidetect_orientation == "landscape-secondary") {\n'
        "    return V8OrientationType(V8OrientationType::Enum::kLandscapeSecondary);\n"
        "  }\n",
        marker="screen.orientation.type",
    )
    insert_after(
        "third_party/blink/renderer/modules/screen_orientation/screen_orientation.cc",
        "uint16_t ScreenOrientation::angle() const {\n",
        "  const int antidetect_angle =\n"
        "      blink::antidetect::DeviceProfile::Get().GetInt(\n"
        '          "screen.orientation.angle", -1);\n'
        "  if (antidetect_angle >= 0) {\n"
        "    return static_cast<uint16_t>(antidetect_angle);\n"
        "  }\n",
        marker="screen.orientation.angle",
    )

    # timezone drives the renderer ICU default through the DevTools override
    # path, which notifies V8 so Date, getTimezoneOffset and Intl all follow.
    # CoreInitializer::Initialize runs once with the main isolate present.
    add_include(
        "third_party/blink/renderer/core/core_initializer.cc",
        '#include "third_party/blink/renderer/core/timezone/timezone_controller.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/core/core_initializer.cc",
        "  TimeZoneController::Init();\n",
        "\n"
        "  const std::string antidetect_timezone =\n"
        "      blink::antidetect::DeviceProfile::Get().GetString(\"timezone\", \"\");\n"
        "  if (!antidetect_timezone.empty()) {\n"
        "    // Leak the override handle: its destructor would clear the spoofed\n"
        "    // timezone, which must last for the whole renderer process.\n"
        "    static TimeZoneController::TimeZoneOverride*\n"
        "        antidetect_timezone_override =\n"
        "            TimeZoneController::SetTimeZoneOverride(\n"
        "                String::FromUtf8(antidetect_timezone))\n"
        "                .handle.release();\n"
        "    (void)antidetect_timezone_override;\n"
        "  }\n",
        marker="antidetect_timezone_override",
    )

    # getBoundingClientRect adds seed-stable sub-pixel noise from noiseSeeds.rects
    # so the client-rect readback leaks a per-profile value.
    insert_after(
        "third_party/blink/renderer/core/dom/element.cc",
        '#include "third_party/blink/renderer/core/geometry/dom_rect.h"\n',
        '#include "third_party/blink/renderer/platform/antidetect/noise.h"\n',
        marker="platform/antidetect/noise.h",
    )
    replace_once(
        "third_party/blink/renderer/core/dom/element.cc",
        "  return DOMRect::FromRectF(GetBoundingClientRectNoLifecycleUpdate());\n",
        "  gfx::RectF antidetect_rect = GetBoundingClientRectNoLifecycleUpdate();\n"
        "  blink::antidetect::MaybeAddRectNoise(antidetect_rect);\n"
        "  return DOMRect::FromRectF(antidetect_rect);\n",
        marker="MaybeAddRectNoise",
    )

    integrate_canvas_noise()

    # navigator.mediaDevices.enumerateDevices returns the config device list.
    # A stable 64-hex device id is derived from the group id and kind.
    insert_after(
        "third_party/blink/renderer/modules/mediastream/media_devices.cc",
        '#include "third_party/blink/renderer/modules/mediastream/input_device_info.h"\n',
        '#include "base/values.h"\n'
        '#include "third_party/blink/renderer/platform/antidetect/device_profile.h"\n'
        '#include "third_party/blink/renderer/platform/antidetect/noise.h"\n',
        marker="platform/antidetect/noise.h",
    )
    insert_after(
        "third_party/blink/renderer/modules/mediastream/media_devices.cc",
        "            String::FromUtf8(device_info.group_id), device_type));\n"
        "      }\n"
        "    }\n"
        "  }\n",
        "\n"
        "  if (const base::ListValue* antidetect_devices =\n"
        '          blink::antidetect::DeviceProfile::Get().GetList("mediaDevices")) {\n'
        "    MediaDeviceInfoVector antidetect_media_devices;\n"
        "    auto antidetect_to_hex = [](uint64_t value) {\n"
        '      static const char kDigits[] = "0123456789abcdef";\n'
        "      std::string out(16, '0');\n"
        "      for (int k = 15; k >= 0; --k) {\n"
        "        out[k] = kDigits[value & 0xF];\n"
        "        value >>= 4;\n"
        "      }\n"
        "      return out;\n"
        "    };\n"
        "    for (const base::Value& antidetect_item : *antidetect_devices) {\n"
        "      const base::DictValue* antidetect_dict = antidetect_item.GetIfDict();\n"
        "      if (!antidetect_dict) {\n"
        "        continue;\n"
        "      }\n"
        '      const std::string* antidetect_kind = antidetect_dict->FindString("kind");\n'
        '      const std::string* antidetect_label = antidetect_dict->FindString("label");\n'
        "      const std::string* antidetect_group =\n"
        '          antidetect_dict->FindString("groupId");\n'
        "      if (!antidetect_kind || !antidetect_label || !antidetect_group) {\n"
        "        continue;\n"
        "      }\n"
        "      mojom::blink::MediaDeviceType antidetect_type =\n"
        "          mojom::blink::MediaDeviceType::kMediaAudioOutput;\n"
        '      if (*antidetect_kind == "audioinput") {\n'
        "        antidetect_type = mojom::blink::MediaDeviceType::kMediaAudioInput;\n"
        '      } else if (*antidetect_kind == "videoinput") {\n'
        "        antidetect_type = mojom::blink::MediaDeviceType::kMediaVideoInput;\n"
        "      }\n"
        "      blink::antidetect::NoiseStream antidetect_id_stream(\n"
        '          *antidetect_group + "|" + *antidetect_kind);\n'
        "      std::string antidetect_id =\n"
        "          antidetect_to_hex(antidetect_id_stream.NextU64()) +\n"
        "          antidetect_to_hex(antidetect_id_stream.NextU64()) +\n"
        "          antidetect_to_hex(antidetect_id_stream.NextU64()) +\n"
        "          antidetect_to_hex(antidetect_id_stream.NextU64());\n"
        "      String antidetect_device_id = String::FromUtf8(antidetect_id);\n"
        "      String antidetect_device_label = String::FromUtf8(*antidetect_label);\n"
        "      String antidetect_group_id = String::FromUtf8(*antidetect_group);\n"
        "      if (antidetect_type ==\n"
        "              mojom::blink::MediaDeviceType::kMediaAudioInput ||\n"
        "          antidetect_type ==\n"
        "              mojom::blink::MediaDeviceType::kMediaVideoInput) {\n"
        "        antidetect_media_devices.push_back(\n"
        "            MakeGarbageCollected<InputDeviceInfo>(\n"
        "                antidetect_device_id, antidetect_device_label,\n"
        "                antidetect_group_id, antidetect_type));\n"
        "      } else {\n"
        "        antidetect_media_devices.push_back(\n"
        "            MakeGarbageCollected<MediaDeviceInfo>(\n"
        "                antidetect_device_id, antidetect_device_label,\n"
        "                antidetect_group_id, antidetect_type));\n"
        "      }\n"
        "    }\n"
        "    result_tracker->Resolve(antidetect_media_devices);\n"
        "    tracer->End();\n"
        "    return;\n"
        "  }\n",
        marker="antidetect_media_devices",
    )

    # locale drives the renderer ICU default locale through the DevTools locale
    # override, which notifies V8 so Intl follows. It sits next to the timezone
    # override in CoreInitializer::Initialize.
    insert_after(
        "third_party/blink/renderer/core/core_initializer.cc",
        '#include "third_party/blink/renderer/core/timezone/timezone_controller.h"\n',
        '#include "third_party/blink/renderer/core/inspector/locale_controller.h"\n',
        marker="inspector/locale_controller.h",
    )
    insert_after(
        "third_party/blink/renderer/core/core_initializer.cc",
        "    (void)antidetect_timezone_override;\n  }\n",
        "\n"
        "  const std::string antidetect_locale =\n"
        '      blink::antidetect::DeviceProfile::Get().GetString("locale", "");\n'
        "  if (!antidetect_locale.empty()) {\n"
        "    LocaleController::instance().SetLocaleOverride(\n"
        "        String::FromUtf8(antidetect_locale),\n"
        "        /*is_claiming_override=*/true);\n"
        "  }\n",
        marker="antidetect_locale",
    )

    # navigator.getBattery reads the device profile: charging, level, and the
    # charging and discharging times.
    add_include(
        "third_party/blink/renderer/modules/battery/battery_manager.cc",
        '#include "third_party/blink/renderer/core/execution_context/execution_context.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/modules/battery/battery_manager.cc",
        "bool BatteryManager::charging() {\n",
        '  if (blink::antidetect::DeviceProfile::Get().Has("battery.charging")) {\n'
        "    return blink::antidetect::DeviceProfile::Get().GetBool(\n"
        '        "battery.charging", false);\n'
        "  }\n",
        marker='Has("battery.charging")',
    )
    insert_after(
        "third_party/blink/renderer/modules/battery/battery_manager.cc",
        "double BatteryManager::chargingTime() {\n",
        "  const double antidetect_charging_time =\n"
        "      blink::antidetect::DeviceProfile::Get().GetDouble(\n"
        '          "battery.chargingTime", -1);\n'
        "  if (antidetect_charging_time >= 0) {\n"
        "    return antidetect_charging_time;\n"
        "  }\n",
        marker="battery.chargingTime",
    )
    insert_after(
        "third_party/blink/renderer/modules/battery/battery_manager.cc",
        "double BatteryManager::dischargingTime() {\n",
        "  const double antidetect_discharging_time =\n"
        "      blink::antidetect::DeviceProfile::Get().GetDouble(\n"
        '          "battery.dischargingTime", -1);\n'
        "  if (antidetect_discharging_time >= 0) {\n"
        "    return antidetect_discharging_time;\n"
        "  }\n",
        marker="battery.dischargingTime",
    )
    insert_after(
        "third_party/blink/renderer/modules/battery/battery_manager.cc",
        "double BatteryManager::level() {\n",
        "  const double antidetect_level =\n"
        '      blink::antidetect::DeviceProfile::Get().GetDouble("battery.level", -1);\n'
        "  if (antidetect_level >= 0) {\n"
        "    return antidetect_level;\n"
        "  }\n",
        marker="battery.level",
    )

    # WebGL readPixels readback noise from noiseSeeds.webgl. The WebGL canvas
    # toDataURL path is already covered by the canvas snapshot noise; this covers
    # a direct gl.readPixels into a typed array, the common WebGL fingerprint.
    # Only a pixel unlike its 4 neighbours changes (spec R8), so Pixelscan's
    # solid red quad reads back with its fixed hash.
    insert_after(
        WEBGL_PIXELS_FILE,
        '#include "third_party/blink/renderer/platform/antidetect/device_profile.h"\n',
        '#include "third_party/blink/renderer/platform/antidetect/noise.h"\n',
        marker="platform/antidetect/noise.h",
    )
    revert_edit(WEBGL_PIXELS_FILE, WEBGL_READ_PIXELS + WEBGL_BYTE_NOISE, WEBGL_READ_PIXELS)
    insert_after(
        WEBGL_PIXELS_FILE, WEBGL_READ_PIXELS, WEBGL_PIXEL_NOISE,
        marker="MaybeNoiseDistinctPixels",
    )

    # The HTTP User-Agent and the client-hint request headers come from the
    # browser-process embedder, not from blink, so the renderer navigator spoof
    # does not change them. Without this, a request carries the host OS
    # User-Agent while navigator reports the config OS, which a bot check reads
    # as a mismatch. Read the same config switch in the embedder and serve the
    # spoofed User-Agent string and client-hint metadata.
    user_agent_utils = "components/embedder_support/user_agent_utils.cc"
    insert_after(
        user_agent_utils,
        '#include "base/command_line.h"\n',
        DEVICE_CONFIG_INCLUDE,
        marker=DEVICE_CONFIG_INCLUDE,
    )
    get_user_agent = "std::string GetUserAgent() {\n"
    revert_edit(
        user_agent_utils,
        user_agent_config_block(USER_AGENT_CONFIG_ASCII) + get_user_agent
        + USER_AGENT_FROM_CONFIG,
        get_user_agent,
    )
    replace_once(
        user_agent_utils,
        get_user_agent,
        user_agent_config_block(USER_AGENT_CONFIG) + get_user_agent
        + USER_AGENT_FROM_CONFIG,
        marker="const base::DictValue* AntidetectConfigDict() {",
    )
    replace_once(
        "components/embedder_support/user_agent_utils.cc",
        "bool only_low_entropy_ch) {\n"
        "  blink::UserAgentMetadata metadata;\n",
        "bool only_low_entropy_ch) {\n"
        "  if (const base::DictValue* antidetect_config = AntidetectConfigDict()) {\n"
        "    const base::DictValue* antidetect_ua_data =\n"
        '        antidetect_config->FindDictByDottedPath("navigator.userAgentData");\n'
        "    if (antidetect_ua_data) {\n"
        "      auto antidetect_brands = [](const base::ListValue* list) {\n"
        "        blink::UserAgentBrandList out;\n"
        "        if (!list) {\n"
        "          return out;\n"
        "        }\n"
        "        for (const base::Value& item : *list) {\n"
        "          const base::DictValue* dict = item.GetIfDict();\n"
        "          if (!dict) {\n"
        "            continue;\n"
        "          }\n"
        '          const std::string* brand = dict->FindString("brand");\n'
        '          const std::string* version = dict->FindString("version");\n'
        "          if (brand && version) {\n"
        "            out.emplace_back(*brand, *version);\n"
        "          }\n"
        "        }\n"
        "        return out;\n"
        "      };\n"
        "      blink::UserAgentMetadata antidetect_metadata;\n"
        "      antidetect_metadata.brand_version_list =\n"
        '          antidetect_brands(antidetect_ua_data->FindList("brands"));\n'
        "      antidetect_metadata.mobile =\n"
        '          antidetect_ua_data->FindBool("mobile").value_or(false);\n'
        "      if (const std::string* platform =\n"
        '              antidetect_ua_data->FindString("platform")) {\n'
        "        antidetect_metadata.platform = *platform;\n"
        "      }\n"
        "      if (only_low_entropy_ch) {\n"
        "        return antidetect_metadata;\n"
        "      }\n"
        "      antidetect_metadata.brand_full_version_list =\n"
        '          antidetect_brands(antidetect_ua_data->FindList("fullVersionList"));\n'
        "      if (const std::string* full_version =\n"
        '              antidetect_config->FindString("chromeVersion")) {\n'
        "        antidetect_metadata.full_version = *full_version;\n"
        "      }\n"
        "      if (const std::string* architecture =\n"
        '              antidetect_ua_data->FindString("architecture")) {\n'
        "        antidetect_metadata.architecture = *architecture;\n"
        "      }\n"
        "      if (const std::string* model =\n"
        '              antidetect_ua_data->FindString("model")) {\n'
        "        antidetect_metadata.model = *model;\n"
        "      }\n"
        "      if (const std::string* platform_version =\n"
        '              antidetect_ua_data->FindString("platformVersion")) {\n'
        "        antidetect_metadata.platform_version = *platform_version;\n"
        "      }\n"
        "      if (const std::string* bitness =\n"
        '              antidetect_ua_data->FindString("bitness")) {\n'
        "        antidetect_metadata.bitness = *bitness;\n"
        "      }\n"
        "      antidetect_metadata.wow64 =\n"
        '          antidetect_ua_data->FindBool("wow64").value_or(false);\n'
        "      antidetect_metadata.form_factors = {\n"
        '          antidetect_metadata.mobile ? "Mobile" : "Desktop"};\n'
        "      return antidetect_metadata;\n"
        "    }\n"
        "  }\n"
        "  blink::UserAgentMetadata metadata;\n",
        marker="antidetect_ua_data",
    )


CANVAS_NOISE = "third_party/blink/renderer/core/canvas_interventions/antidetect_canvas_noise"
CANVAS_NOISE_INCLUDE = '#include "' + CANVAS_NOISE + '.h"\n'
CANVAS_ELEMENT = "third_party/blink/renderer/core/html/canvas/html_canvas_element.cc"
CANVAS_2D = "third_party/blink/renderer/modules/canvas/canvas2d/"
GRAPHICS = "third_party/blink/renderer/platform/graphics/"
NOISE_TRIGGER_FIELD = (
    "  // Antidetect LW: the canvas noise trigger, see\n"
    "  // core/canvas_interventions/antidetect_canvas_noise.h.\n"
    "  bool antidetect_noise_trigger = false;\n"
)


def add_canvas_noise_include(rel, anchor):
    insert_after(rel, anchor, CANVAS_NOISE_INCLUDE,
                 marker="canvas_interventions/antidetect_canvas_noise.h")


def integrate_canvas_noise():
    # Fingerprint-consistency spec 2.3 (D2, D3, D6). With noiseSeeds.canvas,
    # the readback of a canvas that drew host-dependent pixels gets the seeded
    # noise, in a page and in a worker. antidetect_canvas_noise.h lists the
    # triggers. With no seed, every readback stays exact.
    for ext in (".h", ".cc"):
        copy_override(
            "blink/core/canvas_interventions/antidetect_canvas_noise" + ext,
            CANVAS_NOISE + ext,
        )
    insert_after(
        "third_party/blink/renderer/core/canvas_interventions/build.gni",
        "blink_core_sources_canvas_interventions = [\n",
        '  "antidetect_canvas_noise.cc",\n  "antidetect_canvas_noise.h",\n',
        marker='"antidetect_canvas_noise.cc"',
    )

    # The trigger of a canvas, and of an image or a pattern that copies one.
    insert_after(
        "third_party/blink/renderer/core/html/canvas/canvas_rendering_context_host.h",
        "  bool IsWebGL() const;\n  bool IsWebGPU() const;\n",
        NOISE_TRIGGER_FIELD,
        marker="antidetect_noise_trigger",
    )
    insert_after(
        GRAPHICS + "static_bitmap_image.h",
        "  void SetOriginClean(bool flag) { is_origin_clean_ = flag; }\n",
        NOISE_TRIGGER_FIELD,
        marker="antidetect_noise_trigger",
    )
    insert_after(
        CANVAS_2D + "canvas_pattern.h",
        "  bool OriginClean() const { return origin_clean_; }\n",
        NOISE_TRIGGER_FIELD,
        marker="antidetect_noise_trigger",
    )
    # A crop, a scale or a clone of an ImageBitmap keeps the trigger.
    replace_once(
        GRAPHICS + "static_bitmap_image_transform.cc",
        "  if (result) {\n"
        "    result->SetOriginClean(source->OriginClean());\n"
        "  }\n",
        "  if (result) {\n"
        "    result->SetOriginClean(source->OriginClean());\n"
        "    result->antidetect_noise_trigger = source->antidetect_noise_trigger;\n"
        "  }\n",
        marker="antidetect_noise_trigger",
    )

    # A draw sets the trigger for text, a path (arc and ellipse included), a
    # shadow, a filter, a gradient and a pattern of a marked copy. A composite
    # operation alone is no trigger (D2).
    add_canvas_noise_include(
        CANVAS_2D + "canvas_2d_recorder_context.h",
        '#include "third_party/blink/renderer/core/html/canvas/canvas_rendering_context.h"\n',
    )
    insert_after(
        CANVAS_2D + "canvas_2d_recorder_context.h",
        "  const CanvasRenderingContext2DState& state = GetState();\n"
        "  SkBlendMode global_composite = state.GlobalComposite();\n",
        "  antidetect::MarkCanvasNoiseTrigger(\n"
        "      GetCanvasRenderingContextHost(),\n"
        "      draw_type == CanvasPerformanceMonitor::DrawType::kPath ||\n"
        "          draw_type == CanvasPerformanceMonitor::DrawType::kText ||\n"
        "          state.ShouldDrawShadows() || state.IsFilterUnresolved() ||\n"
        "          state.IsFilterResolved() ||\n"
        "          (paint_type != CanvasRenderingContext2DState::kImagePaintType &&\n"
        "           (state.Style(paint_type).GetCanvasGradient() ||\n"
        "            (state.Style(paint_type).GetCanvasPattern() &&\n"
        "             state.Style(paint_type)\n"
        "                 .GetCanvasPattern()\n"
        "                 ->antidetect_noise_trigger))));\n",
        marker="antidetect::MarkCanvasNoiseTrigger",
    )
    recorder_cc = CANVAS_2D + "canvas_2d_recorder_context.cc"
    insert_after(
        recorder_cc,
        "  ValidateStateStack();\n"
        "\n"
        "  WillDrawImage(image_source, image && image->IsTextureBacked());\n",
        "  antidetect::MarkCanvasNoiseTrigger(\n"
        "      GetCanvasRenderingContextHost(),\n"
        "      antidetect::IsCanvasNoiseImage(image.get()));\n",
        marker="antidetect::IsCanvasNoiseImage(image.get())",
    )
    replace_once(
        recorder_cc,
        "  bool origin_clean = !WouldTaintCanvasOrigin(image_source);\n"
        "  return MakeGarbageCollected<CanvasPattern>(std::move(image_for_rendering),\n"
        "                                             repeat_mode, origin_clean,\n"
        "                                             respect_orientation);\n",
        "  bool origin_clean = !WouldTaintCanvasOrigin(image_source);\n"
        "  const bool antidetect_trigger =\n"
        "      antidetect::IsCanvasNoiseImage(image_for_rendering.get());\n"
        "  CanvasPattern* antidetect_pattern = MakeGarbageCollected<CanvasPattern>(\n"
        "      std::move(image_for_rendering), repeat_mode, origin_clean,\n"
        "      respect_orientation);\n"
        "  antidetect_pattern->antidetect_noise_trigger = antidetect_trigger;\n"
        "  return antidetect_pattern;\n",
        marker="antidetect_pattern->antidetect_noise_trigger",
    )
    # A reset canvas (canvas.width = canvas.width, or reset()) holds no drawing.
    insert_after(
        recorder_cc,
        "  CanvasPath::Clear();\n"
        "  if (MemoryManagedPaint" "Recorder* recorder = Recorder(); recorder != nullptr) {\n"
        "    recorder->RestartRecording();\n"
        "  }\n",
        "  antidetect::ClearCanvasNoiseTrigger(GetCanvasRenderingContextHost());\n",
        marker="antidetect::ClearCanvasNoiseTrigger",
    )

    # getImageData reads its rect from the noised snapshot.
    base_2d = CANVAS_2D + "base_rendering_context_2d.cc"
    add_canvas_noise_include(
        base_2d,
        '#include "third_party/blink/renderer/core/css/style_change_reason.h"\n',
    )
    insert_after(
        base_2d,
        "  scoped_refptr<StaticBitmapImage> snapshot = GetImage();\n",
        "  antidetect::MaybeNoiseCanvasSnapshot(snapshot,\n"
        "                                       GetCanvasRenderingContextHost());\n",
        marker="MaybeNoiseCanvasSnapshot(snapshot,",
    )

    # toDataURL reads the back buffer. The front buffer read is ImageSourceURL,
    # which a page cannot call.
    add_canvas_noise_include(
        CANVAS_ELEMENT,
        '#include "third_party/blink/renderer/core/css/style_change_reason.h"\n',
    )
    insert_after(
        CANVAS_ELEMENT,
        "  scoped_refptr<StaticBitmapImage> image_bitmap = Snapshot(source_buffer);\n",
        "  if (source_buffer == kBackBuffer) {\n"
        "    antidetect::MaybeNoiseCanvasSnapshot(image_bitmap, this);\n"
        "  }\n",
        marker="  if (source_buffer == kBackBuffer) {\n"
        "    antidetect::MaybeNoiseCanvasSnapshot(image_bitmap, this);\n",
    )
    insert_after(
        CANVAS_ELEMENT,
        "  scoped_refptr<StaticBitmapImage> image_bitmap = Snapshot(kBackBuffer);\n",
        "  antidetect::MaybeNoiseCanvasSnapshot(image_bitmap, this);\n",
        marker="Snapshot(kBackBuffer);\n  antidetect::MaybeNoiseCanvasSnapshot",
    )
    # drawImage, createPattern and createImageBitmap take a canvas through
    # GetSourceImageForCanvas.
    replace_once(
        CANVAS_ELEMENT,
        "    const gfx::SizeF&) {\n"
        "  return GetSourceImageForCanvasInternal(status);\n"
        "}\n",
        "    const gfx::SizeF&) {\n"
        "  scoped_refptr<StaticBitmapImage> antidetect_image =\n"
        "      GetSourceImageForCanvasInternal(status);\n"
        "  antidetect::StampCanvasNoiseImage(*this, antidetect_image.get());\n"
        "  return antidetect_image;\n"
        "}\n",
        marker="antidetect::StampCanvasNoiseImage",
    )

    offscreen = "third_party/blink/renderer/core/offscreencanvas/offscreen_canvas.cc"
    add_canvas_noise_include(
        offscreen,
        '#include "third_party/blink/renderer/core/css/offscreen_font_selector.h"\n',
    )
    insert_after(
        offscreen,
        "  scoped_refptr<StaticBitmapImage> image_bitmap = context_->GetImage();\n",
        "  antidetect::MaybeNoiseCanvasSnapshot(image_bitmap, this);\n",
        marker="MaybeNoiseCanvasSnapshot(image_bitmap, this)",
    )
    insert_after(
        offscreen,
        "  *status = image ? kNormalSourceImageStatus : kInvalidSourceImageStatus;\n",
        "  antidetect::StampCanvasNoiseImage(*this, image.get());\n",
        marker="antidetect::StampCanvasNoiseImage(*this, image.get())",
    )
    insert_after(
        offscreen,
        "  ImageBitmap* image =\n"
        "      context_->TransferToImageBitmap(script_state, exception_state);\n",
        "  if (image) {\n"
        "    antidetect::StampCanvasNoiseImage(*this, image->BitmapImage().get());\n"
        "  }\n",
        marker="image->BitmapImage().get()",
    )


WEBGL = "third_party/blink/renderer/modules/webgl/"
WEBGL_BASE = WEBGL + "webgl_rendering_context_base"
WEBGL2_BASE = WEBGL + "webgl2_rendering_context_base"
WEBGL_PROFILE_INCLUDE = (
    '#include "third_party/blink/renderer/modules/webgl/antidetect_webgl_profile.h"\n'
)


def claimed_limit(target, pname, host):
    # One C++ statement that lowers a cached limit to min(host, claim).
    return ("  " + target + " =\n      antidetect::ClaimedLimit(IsWebGL2(), "
            + pname + ", " + host + ");\n")


def integrate_webgl_profile():
    # Hardware-leaks spec D7, D8. getParameter, getShaderPrecisionFormat,
    # getSupportedExtensions and getExtension answer from the device config in
    # a page, an iframe and a worker OffscreenCanvas. Each cached limit that
    # Blink validates against is lowered to min(host, claim), so a call above
    # the claim fails with the WebGL error of that limit.
    for name in ("antidetect_webgl_profile.cc", "antidetect_webgl_profile.h"):
        copy_override("blink/modules/webgl/" + name, WEBGL + name)
    insert_after(
        WEBGL + "BUILD.gn",
        '  sources = [\n    "angle_instanced_arrays.cc",\n',
        '    "antidetect_webgl_profile.cc",\n    "antidetect_webgl_profile.h",\n',
        marker="antidetect_webgl_profile.cc",
    )
    insert_after(
        WEBGL_BASE + ".cc",
        '#include "third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.h"\n',
        WEBGL_PROFILE_INCLUDE,
        marker="antidetect_webgl_profile.h",
    )
    insert_after(
        WEBGL2_BASE + ".cc",
        '#include "third_party/blink/renderer/modules/webgl/webgl2_rendering_context_base.h"\n',
        WEBGL_PROFILE_INCLUDE,
        marker="antidetect_webgl_profile.h",
    )
    # getParameter takes the claim over the stock answer, renamed
    # GetHostParameter, so the claim keeps the JavaScript type and the
    # INVALID_ENUM of a constant the context version rejects.
    replace_once(
        WEBGL_BASE + ".h",
        "  virtual ScriptValue getParameter(ScriptState*, GLenum pname);\n",
        "  // Antidetect LW: the claimed value over GetHostParameter.\n"
        "  ScriptValue getParameter(ScriptState*, GLenum pname);\n"
        "  virtual ScriptValue GetHostParameter(ScriptState*, GLenum pname);\n",
        marker="GetHostParameter",
    )
    replace_once(
        WEBGL_BASE + ".cc",
        "ScriptValue WebGLRenderingContextBase::getParameter(ScriptState* script_state,\n"
        "                                                    GLenum pname) {\n",
        "ScriptValue WebGLRenderingContextBase::getParameter(ScriptState* script_state,\n"
        "                                                    GLenum pname) {\n"
        "  return antidetect::ClaimedParameter(script_state, IsWebGL2(), pname,\n"
        "                                      GetHostParameter(script_state, pname));\n"
        "}\n"
        "\n"
        "ScriptValue WebGLRenderingContextBase::GetHostParameter(\n"
        "    ScriptState* script_state,\n"
        "    GLenum pname) {\n",
        marker="WebGLRenderingContextBase::GetHostParameter(\n",
    )
    replace_once(
        WEBGL2_BASE + ".h",
        "  ScriptValue getParameter(ScriptState*, GLenum pname) override;\n",
        "  ScriptValue GetHostParameter(ScriptState*, GLenum pname) override;\n",
        marker="GetHostParameter",
    )
    replace_once(
        WEBGL2_BASE + ".cc",
        "ScriptValue WebGL2RenderingContextBase::getParameter(ScriptState* script_state,\n"
        "                                                     GLenum pname) {\n",
        "ScriptValue WebGL2RenderingContextBase::GetHostParameter(\n"
        "    ScriptState* script_state,\n"
        "    GLenum pname) {\n",
        marker="WebGL2RenderingContextBase::GetHostParameter(",
    )
    replace_once(
        WEBGL2_BASE + ".cc",
        "      return WebGLRenderingContextBase::getParameter(script_state, pname);\n",
        "      return WebGLRenderingContextBase::GetHostParameter(script_state, pname);\n",
        marker="WebGLRenderingContextBase::GetHostParameter(script_state",
    )
    insert_after(
        WEBGL_BASE + ".cc",
        "  if (disabled_extensions_.Contains(String(tracker->ExtensionName())))\n"
        "    return false;\n",
        "  if (!antidetect::ExtensionClaimed(IsWebGL2(),\n"
        "                                    String(tracker->ExtensionName()))) {\n"
        "    return false;\n"
        "  }\n",
        marker="antidetect::ExtensionClaimed",
    )
    replace_once(
        WEBGL_BASE + ".cc",
        "      result.push_back(tracker->ExtensionName());\n    }\n  }\n\n  return result;\n",
        "      result.push_back(tracker->ExtensionName());\n    }\n  }\n\n"
        "  antidetect::OrderAsClaimed(IsWebGL2(), result);\n  return result;\n",
        marker="antidetect::OrderAsClaimed",
    )
    replace_once(
        WEBGL_BASE + ".cc",
        "  GLint range[2] = {0, 0};\n  GLint precision = 0;\n",
        "  if (WebGLShaderPrecisionFormat* antidetect_precision =\n"
        "          antidetect::ClaimedPrecision(IsWebGL2(), shader_type,\n"
        "                                       precision_type)) {\n"
        "    return antidetect_precision;\n"
        "  }\n"
        "  GLint range[2] = {0, 0};\n  GLint precision = 0;\n",
        marker="antidetect::ClaimedPrecision",
    )
    integrate_webgl_limits()


def integrate_webgl_limits():
    # The cached limits of spec 2.5. The context reads them once, and every
    # validation reads the cache, so lowering the cache enforces the claim.
    insert_after(
        WEBGL_BASE + ".cc",
        "                                             max_viewport_dims_.data());\n",
        "  for (size_t antidetect_dim = 0; antidetect_dim < max_viewport_dims_.size();\n"
        "       ++antidetect_dim) {\n"
        "    max_viewport_dims_[antidetect_dim] = antidetect::ClaimedLimit(\n"
        "        IsWebGL2(), GL_MAX_VIEWPORT_DIMS, max_viewport_dims_[antidetect_dim],\n"
        "        antidetect_dim);\n"
        "  }\n",
        marker="antidetect_dim",
    )
    replace_once(
        WEBGL_BASE + ".cc",
        "  texture_units_.clear();\n",
        claimed_limit("num_combined_texture_image_units",
                      "GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS",
                      "num_combined_texture_image_units")
        + "  texture_units_.clear();\n",
        marker="ClaimedLimit(IsWebGL2(), GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS,",
    )
    cached = [
        ("  max_vertex_attribs_ = num_vertex_attribs;\n",
         "max_vertex_attribs_", "GL_MAX_VERTEX_ATTRIBS", "num_vertex_attribs"),
        ("  ContextGL()->GetIntegerv(GL_MAX_TEXTURE_SIZE, &max_texture_size_);\n",
         "max_texture_size_", "GL_MAX_TEXTURE_SIZE", "max_texture_size_"),
        ("                           &max_cube_map_texture_size_);\n",
         "max_cube_map_texture_size_", "GL_MAX_CUBE_MAP_TEXTURE_SIZE",
         "max_cube_map_texture_size_"),
        ("    ContextGL()->GetIntegerv(GL_MAX_3D_TEXTURE_SIZE, &max3d_texture_size_);\n",
         "max3d_texture_size_", "GL_MAX_3D_TEXTURE_SIZE", "max3d_texture_size_"),
        ("                             &max_array_texture_layers_);\n",
         "max_array_texture_layers_", "GL_MAX_ARRAY_TEXTURE_LAYERS",
         "max_array_texture_layers_"),
        ("  ContextGL()->GetIntegerv(GL_MAX_RENDERBUFFER_SIZE, &max_renderbuffer_size_);\n",
         "max_renderbuffer_size_", "GL_MAX_RENDERBUFFER_SIZE",
         "max_renderbuffer_size_"),
    ]
    for anchor, target, pname, host in cached:
        insert_after(WEBGL_BASE + ".cc", anchor, claimed_limit(target, pname, host),
                     marker="ClaimedLimit(IsWebGL2(), " + pname + ",")
    replace_once(
        WEBGL_BASE + ".cc",
        "  // WEBGL_draw_buffers requires MAX_COLOR_ATTACHMENTS >= MAX_DRAW_BUFFERS.\n",
        claimed_limit("max_draw_buffers_", "GL_MAX_DRAW_BUFFERS_EXT",
                      "max_draw_buffers_")
        + claimed_limit("max_color_attachments_", "GL_MAX_COLOR_ATTACHMENTS_EXT",
                        "max_color_attachments_")
        + "  // WEBGL_draw_buffers requires MAX_COLOR_ATTACHMENTS >= MAX_DRAW_BUFFERS.\n",
        marker="ClaimedLimit(IsWebGL2(), GL_MAX_DRAW_BUFFERS_EXT,",
    )
    color_attachments = claimed_limit("max_color_attachments_",
                                      "GL_MAX_COLOR_ATTACHMENTS_EXT",
                                      "max_color_attachments_")
    replace_once(
        WEBGL_BASE + ".cc",
        "                             &max_color_attachments_);\n"
        "  return max_color_attachments_;\n",
        "                             &max_color_attachments_);\n"
        + color_attachments + "  return max_color_attachments_;\n",
        marker=color_attachments + "  return max_color_attachments_;\n",
    )
    # Stock leaves the renderbuffer size to the GPU, which checks the host
    # limit. Each context version has its own storage function.
    for path, cls in ((WEBGL_BASE, "WebGLRenderingContextBase"),
                      (WEBGL2_BASE, "WebGL2RenderingContextBase")):
        insert_after(
            path + ".cc",
            "void " + cls + "::RenderbufferStorageImpl(\n"
            "    GLenum target,\n"
            "    GLsizei samples,\n"
            "    GLenum internalformat,\n"
            "    GLsizei width,\n"
            "    GLsizei height,\n"
            "    const char* function_name) {\n",
            "  if (width > max_renderbuffer_size_ || height > max_renderbuffer_size_) {\n"
            "    SynthesizeGLError(GL_INVALID_VALUE, function_name,\n"
            '                      "size > MAX_RENDERBUFFER_SIZE");\n'
            "    return;\n"
            "  }\n",
            marker='"size > MAX_RENDERBUFFER_SIZE"',
        )
    replace_once(
        WEBGL_BASE + ".cc",
        "  ContextGL()->Viewport(x, y, width, height);\n",
        "  ContextGL()->Viewport(x, y, std::min(width, max_viewport_dims_[0]),\n"
        "                        std::min(height, max_viewport_dims_[1]));\n",
        marker="std::min(width, max_viewport_dims_[0])",
    )
    # The real GPU refuses to link a program above its uniform or sampler
    # limits. The host links it, so Blink records the link as failed.
    replace_once(
        WEBGL_BASE + ".cc",
        "  program->IncreaseLinkCount();\n}\n",
        "  program->IncreaseLinkCount();\n"
        "  if (antidetect::ProgramExceedsClaim(ContextGL(), ObjectOrZero(program),\n"
        "                                      IsWebGL2(), program)) {\n"
        "    program->setLinkStatus(false);\n"
        "  }\n"
        "}\n",
        marker="antidetect::ProgramExceedsClaim",
    )
    replace_once(
        WEBGL2_BASE + ".cc",
        "  sampler_units_.clear();\n",
        claimed_limit("num_combined_texture_image_units",
                      "GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS",
                      "num_combined_texture_image_units")
        + "  sampler_units_.clear();\n",
        marker="ClaimedLimit(IsWebGL2(), GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS,",
    )
    insert_after(
        WEBGL2_BASE + ".cc",
        "                           &max_transform_feedback_separate_attribs_);\n",
        claimed_limit("max_transform_feedback_separate_attribs_",
                      "GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS",
                      "max_transform_feedback_separate_attribs_"),
        marker="ClaimedLimit(IsWebGL2(), GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS,",
    )
    replace_once(
        WEBGL2_BASE + ".cc",
        "  bound_indexed_uniform_buffers_.clear();\n",
        claimed_limit("max_uniform_buffer_bindings",
                      "GL_MAX_UNIFORM_BUFFER_BINDINGS",
                      "max_uniform_buffer_bindings")
        + "  bound_indexed_uniform_buffers_.clear();\n",
        marker="ClaimedLimit(IsWebGL2(), GL_MAX_UNIFORM_BUFFER_BINDINGS,",
    )


WEBGPU = "third_party/blink/renderer/modules/webgpu/"
WEBGPU_PROFILE_INCLUDE = (
    '#include "third_party/blink/renderer/modules/webgpu/antidetect_webgpu_profile.h"\n'
)
# The limit helpers of antidetect_webgpu_profile.h. They sit in
# gpu_supported_limits.cc, where the SUPPORTED_LIMITS list is.
WEBGPU_LIMIT_HELPERS = (
    '\n'
    'namespace antidetect {\n'
    '\n'
    'void ApplyClaimedLimits(GPUSupportedLimits::ComboLimits* limits) {\n'
    '  const base::DictValue* claimed =\n'
    '      DeviceProfile::Get().GetDict("webgpu.limits");\n'
    '  if (!claimed) {\n'
    '    return;\n'
    '  }\n'
    '#define X(name)                                                         \\\n'
    '  if (std::optional<double> value = claimed->FindDouble(#name)) {       \\\n'
    '    limits->name =                                                      \\\n'
    '        static_cast<decltype(GPUSupportedLimits::ComboLimits::name)>(   \\\n'
    '            *value);                                                    \\\n'
    '  }\n'
    '  SUPPORTED_LIMITS(X)\n'
    '#undef X\n'
    '}\n'
    '\n'
    'const char* RequiredLimitBeyondClaim(\n'
    '    const GPUSupportedLimits::ComboLimits& required) {\n'
    '  const base::DictValue* claimed =\n'
    '      DeviceProfile::Get().GetDict("webgpu.limits");\n'
    '  if (!claimed) {\n'
    '    return nullptr;\n'
    '  }\n'
    '#define X(name)                                                             \\\n'
    '  {                                                                         \\\n'
    '    using T = decltype(GPUSupportedLimits::ComboLimits::name);              \\\n'
    '    std::optional<double> claim = claimed->FindDouble(#name);               \\\n'
    '    if (claim && required.name != UndefinedLimitValue<T>()) {               \\\n'
    '      const double asked = static_cast<double>(required.name);              \\\n'
    '      const bool alignment = std::string_view(#name).starts_with("min");    \\\n'
    '      if (alignment ? asked < *claim : asked > *claim) {                    \\\n'
    '        return #name;                                                       \\\n'
    '      }                                                                     \\\n'
    '    }                                                                       \\\n'
    '  }\n'
    '  SUPPORTED_LIMITS(X)\n'
    '#undef X\n'
    '  return nullptr;\n'
    '}\n'
    '\n'
    '}  // namespace antidetect\n'
)


def integrate_webgpu_profile():
    # Hardware-leaks spec D8, D13. With a config webgpu block, the adapter
    # reports the claimed info, features and limits on every host, and
    # requestDevice refuses a limit or a feature beyond the claim. A config
    # without the block gets a null adapter, as on a host without WebGPU.
    for name in ("antidetect_webgpu_profile.cc", "antidetect_webgpu_profile.h"):
        copy_override("blink/modules/webgpu/" + name, WEBGPU + name)
    insert_after(
        WEBGPU + "BUILD.gn",
        '  sources = [\n    "dawn_conversions.cc",\n',
        '    "antidetect_webgpu_profile.cc",\n    "antidetect_webgpu_profile.h",\n',
        marker="antidetect_webgpu_profile.cc",
    )
    limits = WEBGPU + "gpu_supported_limits.cc"
    insert_after(
        limits,
        '#include "third_party/blink/renderer/core/inspector/console_message.h"\n',
        WEBGPU_PROFILE_INCLUDE
        + '#include "third_party/blink/renderer/platform/antidetect/device_profile.h"\n',
        marker="antidetect_webgpu_profile.h",
    )
    insert_after(
        limits,
        "  this->wgpu::CompatibilityModeLimits::nextInChain = nullptr;\n"
        "  return this;\n}\n",
        WEBGPU_LIMIT_HELPERS,
        marker="RequiredLimitBeyondClaim",
    )
    gpu = WEBGPU + "gpu.cc"
    insert_after(
        gpu,
        '#include "third_party/blink/renderer/modules/webgpu/gpu.h"\n',
        WEBGPU_PROFILE_INCLUDE,
        marker="antidetect_webgpu_profile.h",
    )
    replace_once(
        gpu,
        "  RequestAdapterImpl(script_state, options, resolver);\n  return promise;\n",
        "  if (antidetect::WebGPUHidden()) {\n"
        "    resolver->Resolve(static_cast<GPUAdapter*>(nullptr));\n"
        "    return promise;\n"
        "  }\n"
        "  RequestAdapterImpl(script_state, options, resolver);\n  return promise;\n",
        marker="antidetect::WebGPUHidden()",
    )
    for fmt in ("RGBA8Unorm", "BGRA8Unorm"):
        replace_once(
            gpu,
            "  return wgpu::TextureFormat::" + fmt + ";\n",
            "  return antidetect::ClaimedCanvasFormat(wgpu::TextureFormat::"
            + fmt + ");\n",
            marker="ClaimedCanvasFormat(wgpu::TextureFormat::" + fmt,
        )
    integrate_webgpu_adapter()


def integrate_webgpu_adapter():
    adapter = WEBGPU + "gpu_adapter.cc"
    insert_after(
        adapter,
        '#include "third_party/blink/renderer/modules/webgpu/gpu_adapter.h"\n',
        WEBGPU_PROFILE_INCLUDE,
        marker="antidetect_webgpu_profile.h",
    )
    insert_after(
        adapter,
        "  power_preference_ = powerProperties.powerPreference;\n",
        "  antidetect::ApplyClaimedAdapterInfo(vendor_, architecture_, device_,\n"
        "                                      description_, subgroup_min_size_,\n"
        "                                      subgroup_max_size_);\n",
        marker="antidetect::ApplyClaimedAdapterInfo",
    )
    replace_once(
        adapter,
        "  features_ = MakeFeatureNameSet(GetHandle());\n",
        "  features_ = antidetect::ClaimedFeatures(MakeFeatureNameSet(GetHandle()));\n",
        marker="antidetect::ClaimedFeatures",
    )
    insert_after(
        adapter,
        "  GetHandle().GetLimits(limits.GetLinked());\n",
        "  antidetect::ApplyClaimedLimits(&limits);\n",
        marker="antidetect::ApplyClaimedLimits",
    )
    replace_once(
        adapter,
        "  bool is_fallback_adapter = adapter_type_ == wgpu::AdapterType::CPU;\n",
        "  bool is_fallback_adapter = antidetect::ClaimedFallbackAdapter(\n"
        "      adapter_type_ == wgpu::AdapterType::CPU);\n",
        marker="antidetect::ClaimedFallbackAdapter",
    )
    insert_after(
        adapter,
        "    if (!GPUSupportedLimits::Populate(&required_limits,\n"
        "                                      descriptor->requiredLimits(), resolver)) {\n"
        "      return promise;\n"
        "    }\n",
        "    if (const char* antidetect_limit =\n"
        "            antidetect::RequiredLimitBeyondClaim(required_limits)) {\n"
        "      resolver->RejectWithDOMException(\n"
        "          DOMExceptionCode::kOperationError,\n"
        "          Format(\"Required {} limit is better than the supported limit.\",\n"
        "                 antidetect_limit));\n"
        "      return promise;\n"
        "    }\n",
        marker="antidetect::RequiredLimitBeyondClaim",
    )


CHROME_MAIN_DELEGATE = "chrome/app/chrome_main_delegate.cc"
WEBGPU_SWITCHES = (
    '#if BUILDFLAG(IS_LINUX)\n'
    'namespace {\n'
    '\n'
    '// Appends `value` to the comma list of `switch_name` on the browser command\n'
    '// line. base::CommandLine keeps the last copy of a switch, so one copy stays.\n'
    'void AntidetectAppendToSwitchList(const char* switch_name, const char* value) {\n'
    '  base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();\n'
    '  std::string list = command_line->GetSwitchValueASCII(switch_name);\n'
    '  list = list.empty() ? std::string(value) : list + "," + value;\n'
    '  command_line->RemoveSwitch(switch_name);\n'
    '  command_line->AppendSwitchASCII(switch_name, list);\n'
    '}\n'
    '\n'
    '// A config with a webgpu block needs an adapter. A Linux host has WebGPU off\n'
    '// and blocklists the SwiftShader adapter. Unsafe WebGPU would also expose the\n'
    '// experimental WebGPU API to pages, so only the blocklist goes.\n'
    'void AntidetectEnableWebGPUForConfig() {\n'
    '  const base::CommandLine* command_line =\n'
    '      base::CommandLine::ForCurrentProcess();\n'
    + "{config_read}"
    + '  AntidetectAppendToSwitchList("enable-features", "WebGPUService");\n'
    + "{vulkan}"
    + '  AntidetectAppendToSwitchList("disable-dawn-features", "adapter_blocklist");\n'
    '}\n'
    '\n'
    '}  // namespace\n'
    '#endif  // BUILDFLAG(IS_LINUX)\n'
    '\n'
)
WEBGPU_CONFIG_READ_ASCII = (
    '  if (command_line->HasSwitch("type") ||\n'
    '      !command_line->HasSwitch("antidetect-device-config")) {\n'
    '    return;\n'
    '  }\n'
    '  std::optional<base::Value> config = base::JSONReader::Read(\n'
    '      command_line->GetSwitchValueASCII("antidetect-device-config"));\n'
    '  if (!config || !config->is_dict() || !config->GetDict().FindDict("webgpu")) {\n'
    '    return;\n'
    '  }\n'
)
WEBGPU_CONFIG_READ = (
    '  if (command_line->HasSwitch("type")) {\n'
    '    return;\n'
    '  }\n'
    '  std::optional<base::DictValue> config =\n'
    '      blink::antidetect::ReadDeviceConfig(*command_line);\n'
    '  if (!config || !config->FindDict("webgpu")) {\n'
    '    return;\n'
    '  }\n'
)
# On a Linux host without Vulkan, Skia draws with GL, Dawn
# finds no GL adapter and gives SwiftShader (8192). With it, Dawn gives the real
# GPU, and WebGL keeps the ANGLE GL ES backend.
WEBGPU_VULKAN = (
    '  // Skia on Vulkan makes Dawn enumerate the real GPU through Vulkan.\n'
    '  AntidetectAppendToSwitchList("enable-features", "Vulkan");\n'
)
WEBGPU_CALL = (
    "std::optional<int> ChromeMainDelegate::BasicStartupComplete() {\n"
    "#if BUILDFLAG(IS_LINUX)\n"
    "  AntidetectEnableWebGPUForConfig();\n"
    "#endif\n"
)


def webgpu_switches(config_read, vulkan):
    return WEBGPU_SWITCHES.replace("{config_read}", config_read).replace(
        "{vulkan}", vulkan)


def integrate_webgpu_on_linux():
    # Hardware-leaks spec D13: the browser turns WebGPU on for a config that
    # claims an adapter, before the feature list and the GPU preferences read
    # the command line.
    insert_after(
        CHROME_MAIN_DELEGATE,
        '#include "base/command_line.h"\n',
        DEVICE_CONFIG_INCLUDE,
        marker=DEVICE_CONFIG_INCLUDE,
    )
    stock = "std::optional<int> ChromeMainDelegate::BasicStartupComplete() {\n"
    revert_edit(
        CHROME_MAIN_DELEGATE,
        webgpu_switches(WEBGPU_CONFIG_READ_ASCII, "") + WEBGPU_CALL,
        stock,
    )
    replace_once(
        CHROME_MAIN_DELEGATE,
        stock,
        webgpu_switches(WEBGPU_CONFIG_READ, WEBGPU_VULKAN) + WEBGPU_CALL,
        marker="AntidetectEnableWebGPUForConfig();",
    )


SOFTWARE_WEBGL_FALLBACK = (
    'namespace {\n'
    '\n'
    '// Chromium falls back to SwiftShader WebGL only with this switch. Without it,\n'
    '// a host whose GL the GPU blocklist refuses (llvmpipe, as in Xvfb or a VM)\n'
    '// gives no WebGL context, and the page loses the claimed WebGL. The GPU\n'
    '// process gets the switch from the browser command line.\n'
    'void AntidetectAllowSoftwareWebGL() {\n'
    '  base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();\n'
    '  if (!command_line->HasSwitch("type") &&\n'
    '      !command_line->HasSwitch("enable-unsafe-swiftshader")) {\n'
    '    command_line->AppendSwitch("enable-unsafe-swiftshader");\n'
    '  }\n'
    '}\n'
    '\n'
    '}  // namespace\n'
    '\n'
)


def integrate_software_webgl_fallback():
    # Chromium 159 has no AllowSwiftShaderFallback feature, so only the switch
    # allows the fallback. In Xvfb on a Linux host, 159 drew
    # ANGLE GL on llvmpipe, software_rendering_list.json entry 1 refused WebGL
    # and the context was null. With the switch, WebGL drew on SwiftShader.
    stock = "std::optional<int> ChromeMainDelegate::BasicStartupComplete() {\n"
    replace_once(
        CHROME_MAIN_DELEGATE,
        stock,
        SOFTWARE_WEBGL_FALLBACK + stock + "  AntidetectAllowSoftwareWebGL();\n",
        marker="AntidetectAllowSoftwareWebGL();",
    )


PLUGIN_ARRAY = "third_party/blink/renderer/modules/plugins/dom_plugin_array.cc"


def integrate_plugins():
    # Hardware-leaks spec D10. navigator.plugins and mimeTypes list the config
    # plugins, each with every config MIME type as a real Chrome PDF plugin
    # does. pdfViewerEnabled is true when the list is not empty.
    insert_after(
        PLUGIN_ARRAY,
        '#include "third_party/blink/renderer/platform/heap/garbage_collected.h"\n',
        '#include "base/values.h"\n' + DEVICE_PROFILE_INCLUDE,
        marker="platform/antidetect/device_profile.h",
    )
    replace_once(
        PLUGIN_ARRAY,
        "  return MakeGarbageCollected<DOMPlugin>(window, *plugin_info);\n}\n"
        "}  // namespace\n",
        "  return MakeGarbageCollected<DOMPlugin>(window, *plugin_info);\n}\n"
        "\n"
        "String AntidetectText(const base::DictValue& dict, const char* key) {\n"
        "  const std::string* value = dict.FindString(key);\n"
        "  return value ? String::FromUtf8(*value) : g_empty_string;\n"
        "}\n"
        "\n"
        "DOMPlugin* MakeClaimedPlugin(const base::DictValue& plugin,\n"
        "                             const base::ListValue* mime_types,\n"
        "                             LocalDOMWindow* window) {\n"
        "  auto* plugin_info = MakeGarbageCollected<PluginInfo>(\n"
        '      AntidetectText(plugin, "name"), AntidetectText(plugin, "filename"),\n'
        '      AntidetectText(plugin, "description"),\n'
        "      /*background_color=*/Color::kTransparent,\n"
        "      /*may_use_external_handler=*/false);\n"
        "  if (mime_types) {\n"
        "    for (const base::Value& item : *mime_types) {\n"
        "      const base::DictValue* mime = item.GetIfDict();\n"
        "      if (!mime) {\n"
        "        continue;\n"
        "      }\n"
        "      Vector<String> extensions;\n"
        "      for (const String& suffix :\n"
        '           AntidetectText(*mime, "suffixes").Split(\',\')) {\n'
        "        if (!suffix.empty()) {\n"
        "          extensions.push_back(suffix);\n"
        "        }\n"
        "      }\n"
        "      plugin_info->AddMimeType(MakeGarbageCollected<MimeClassInfo>(\n"
        '          AntidetectText(*mime, "type"), AntidetectText(*mime, "description"),\n'
        "          *plugin_info, extensions));\n"
        "    }\n"
        "  }\n"
        "  return MakeGarbageCollected<DOMPlugin>(window, *plugin_info);\n"
        "}\n"
        "}  // namespace\n",
        marker="MakeClaimedPlugin(const base::DictValue& plugin",
    )
    insert_after(
        PLUGIN_ARRAY,
        "DOMPluginArray::DOMPluginArray(LocalDOMWindow* window) : window_(window) {\n",
        "  const antidetect::DeviceProfile& antidetect_profile =\n"
        "      antidetect::DeviceProfile::Get();\n"
        "  if (const base::ListValue* antidetect_plugins =\n"
        '          antidetect_profile.GetList("plugins")) {\n'
        "    for (const base::Value& antidetect_item : *antidetect_plugins) {\n"
        "      if (const base::DictValue* antidetect_plugin =\n"
        "              antidetect_item.GetIfDict()) {\n"
        "        dom_plugins_.push_back(MakeClaimedPlugin(\n"
        '            *antidetect_plugin, antidetect_profile.GetList("mimeTypes"),\n'
        "            window));\n"
        "      }\n"
        "    }\n"
        "    return;\n"
        "  }\n",
        marker='antidetect_profile.GetList("plugins")',
    )
    replace_once(
        PLUGIN_ARRAY,
        "  DCHECK_EQ(dom_plugins_[0]->length(), 2u);\n"
        "  mimetypes.push_back(dom_plugins_[0]->item(0));\n"
        "  mimetypes.push_back(dom_plugins_[0]->item(1));\n",
        "  for (unsigned i = 0; i < dom_plugins_[0]->length(); ++i) {\n"
        "    mimetypes.push_back(dom_plugins_[0]->item(i));\n"
        "  }\n",
        marker="i < dom_plugins_[0]->length()",
    )
    insert_after(
        PLUGIN_ARRAY,
        "bool DOMPluginArray::IsPdfViewerAvailable() {\n",
        "  if (const base::ListValue* antidetect_plugins =\n"
        '          antidetect::DeviceProfile::Get().GetList("plugins")) {\n'
        "    return !antidetect_plugins->empty();\n"
        "  }\n",
        marker="return !antidetect_plugins->empty();",
    )


OFFLINE_AUDIO = "third_party/blink/renderer/modules/webaudio/offline_audio_context.cc"
AUDIO_RENDERED = (
    "    DCHECK(rendered_buffer);\n"
    "    if (!rendered_buffer) {\n"
    "      return;\n"
    "    }\n"
)
# The older noise added a 1e-7 offset to every sample, so a silent render read
# back non-zero and CreepJS reported "sample noise detected".
AUDIO_OFFSET_NOISE = (
    '    if (blink::antidetect::HasNoiseSeed("audio")) {\n'
    "      const std::string antidetect_audio_seed =\n"
    '          blink::antidetect::NoiseSeed("audio");\n'
    "      for (unsigned antidetect_ch = 0;\n"
    "           antidetect_ch < rendered_buffer->numberOfChannels();\n"
    "           ++antidetect_ch) {\n"
    "        base::span<float> antidetect_samples =\n"
    "            rendered_buffer->getChannelData(antidetect_ch)->AsSpan();\n"
    "        blink::antidetect::NoiseStream antidetect_stream(\n"
    "            antidetect_audio_seed);\n"
    "        antidetect_stream.Mix(antidetect_ch);\n"
    "        for (float& antidetect_sample : antidetect_samples) {\n"
    "          antidetect_sample += static_cast<float>(\n"
    "              antidetect_sample * antidetect_stream.NextSigned(1e-4) +\n"
    "              antidetect_stream.NextSigned(1e-7));\n"
    "        }\n"
    "      }\n"
    "    }\n"
)


def integrate_audio_noise():
    # Noise the OfflineAudioContext rendered buffer once, before the complete
    # event and the promise hand it to script (spec D4). getChannelData and
    # copyFromChannel then read the same stored samples, and a sample the page
    # writes later stays as written.
    revert_edit(OFFLINE_AUDIO, AUDIO_RENDERED + AUDIO_OFFSET_NOISE, AUDIO_RENDERED)
    insert_after(
        OFFLINE_AUDIO,
        '#include "third_party/blink/renderer/modules/webaudio/offline_audio_destination_node.h"\n',
        '#include "third_party/blink/renderer/platform/antidetect/noise.h"\n',
        marker="platform/antidetect/noise.h",
    )
    insert_after(
        OFFLINE_AUDIO,
        AUDIO_RENDERED,
        "    for (unsigned antidetect_ch = 0;\n"
        "         antidetect_ch < rendered_buffer->numberOfChannels(); ++antidetect_ch) {\n"
        "      blink::antidetect::MaybeNoiseRenderedAudio(\n"
        "          rendered_buffer->getChannelData(antidetect_ch)->AsSpan());\n"
        "    }\n",
        marker="MaybeNoiseRenderedAudio",
    )


REALTIME_ANALYSER = "third_party/blink/renderer/modules/webaudio/realtime_analyser.cc"
ANALYSER_FLOAT_LOOPS = (
    "      destination[i] = static_cast<float>(db_mag);\n    }\n",
    "      destination[i] = value;\n    }\n",
)
ANALYSER_NOISE = (
    "    blink::antidetect::MaybeNoiseRenderedAudio(\n"
    "        destination_array->AsSpan().first(len));\n"
)


def integrate_analyser_noise():
    # A page reads realtime AudioContext output through an AnalyserNode (spec
    # D4). Noise the getFloatFrequencyData and getFloatTimeDomainData copies
    # after Chromium fills them. The noise is a function of each value, so a
    # repeated read of one analysis gives the same values. The byte variants
    # stay stock: a 1e-4 relative change seldom moves an 8-bit step.
    insert_after(
        REALTIME_ANALYSER,
        '#include "third_party/blink/renderer/platform/audio/vector_math.h"\n',
        '#include "third_party/blink/renderer/platform/antidetect/noise.h"\n',
        marker="platform/antidetect/noise.h",
    )
    for loop in ANALYSER_FLOAT_LOOPS:
        insert_after(REALTIME_ANALYSER, loop, ANALYSER_NOISE, marker=loop + ANALYSER_NOISE)


SPEECH = "third_party/blink/renderer/modules/speech/"
SPEECH_SYNTHESIS = SPEECH + "speech_synthesis"


def integrate_speech():
    # Hardware-leaks spec D11. With a config, getVoices() lists the config
    # voices and fires voiceschanged once, and speak() runs on the silent
    # engine. No host voice and no audio device is used on any host.
    for name in ("antidetect_speech.cc", "antidetect_speech.h"):
        copy_override("blink/modules/speech/" + name, SPEECH + name)
    insert_after(
        SPEECH + "BUILD.gn",
        '  sources = [\n    "dom_window_speech.h",\n',
        '    "antidetect_speech.cc",\n    "antidetect_speech.h",\n',
        marker="antidetect_speech.cc",
    )
    insert_after(
        SPEECH_SYNTHESIS + ".h",
        '#include "third_party/blink/renderer/modules/speech/speech_synthesis_voice.h"\n',
        '#include "third_party/blink/renderer/modules/speech/antidetect_speech.h"\n',
        marker="antidetect_speech.h",
    )
    insert_after(
        SPEECH_SYNTHESIS + ".h",
        "  bool is_paused_ = false;\n",
        "  // Antidetect LW: the silent engine and whether the claimed voices are\n"
        "  // on their way (hardware-leaks spec D11).\n"
        "  Member<antidetect::SilentSpeechEngine> antidetect_engine_;\n"
        "  bool antidetect_voices_posted_ = false;\n",
        marker="antidetect_engine_",
    )
    cc = SPEECH_SYNTHESIS + ".cc"
    insert_after(
        cc,
        '#include "third_party/blink/renderer/modules/speech/speech_synthesis_voice.h"\n',
        '#include "third_party/blink/public/platform/task_type.h"\n'
        '#include "third_party/blink/renderer/platform/heap/persistent.h"\n'
        '#include "third_party/blink/renderer/platform/wtf/functional.h"\n',
        marker='#include "third_party/blink/renderer/platform/wtf/functional.h"',
    )
    insert_after(
        cc,
        "  visitor->Trace(utterance_queue_);\n",
        "  visitor->Trace(antidetect_engine_);\n",
        marker="visitor->Trace(antidetect_engine_)",
    )
    # A bound host synthesis pushes the host voice list about 12 ms after the
    # claimed list, empty on a Linux host, and that push replaced the claim. With
    # a config the window never binds it, so no host voice update arrives.
    replace_once(
        cc,
        "#else\n    std::ignore = synthesis->TryEnsureMojomSynthesis();\n#endif\n",
        "#else\n"
        "    if (!antidetect::SpeechClaimed()) {\n"
        "      std::ignore = synthesis->TryEnsureMojomSynthesis();\n"
        "    }\n"
        "#endif\n",
        marker="if (!antidetect::SpeechClaimed()) {\n      std::ignore",
    )
    insert_after(
        cc,
        "const HeapVector<Member<SpeechSynthesisVoice>>& SpeechSynthesis::getVoices() {\n",
        "  if (antidetect::SpeechClaimed()) {\n"
        "    if (!antidetect_voices_posted_) {\n"
        "      antidetect_voices_posted_ = true;\n"
        "      GetSupplementable()\n"
        "          ->GetTaskRunner(TaskType::kMiscPlatformAPI)\n"
        "          ->PostTask(FROM_HERE,\n"
        "                     BindOnce(\n"
        "                         [](SpeechSynthesis* synthesis) {\n"
        "                           auto voices = antidetect::ClaimedVoices();\n"
        "                           if (synthesis && !voices.empty()) {\n"
        "                             synthesis->OnSetVoiceList(std::move(voices));\n"
        "                           }\n"
        "                         },\n"
        "                         WrapWeakPersistent(this)));\n"
        "    }\n"
        "    return voice_list_;\n"
        "  }\n",
        marker="antidetect_voices_posted_ = true",
    )
    replace_once(
        cc,
        "  if (TryEnsureMojomSynthesis())\n    utterance->Start(this);\n}\n",
        "  if (antidetect::SpeechClaimed()) {\n"
        "    if (!antidetect_engine_) {\n"
        "      antidetect_engine_ = MakeGarbageCollected<antidetect::SilentSpeechEngine>(\n"
        "          this, GetSupplementable()->GetTaskRunner(TaskType::kMiscPlatformAPI));\n"
        "    }\n"
        "    antidetect_engine_->Speak(utterance);\n"
        "    return;\n"
        "  }\n"
        "  if (TryEnsureMojomSynthesis())\n    utterance->Start(this);\n}\n",
        marker="antidetect_engine_->Speak(utterance)",
    )
    engine_calls = [
        ("  utterance_queue_.clear();\n\n", "Cancel"),
        ("void SpeechSynthesis::pause() {\n  if (is_paused_)\n    return;\n", "Pause"),
        ("void SpeechSynthesis::resume() {\n  if (!CurrentSpeechUtterance())\n    return;\n",
         "Resume"),
    ]
    for anchor, method in engine_calls:
        insert_after(
            cc,
            anchor,
            "  if (antidetect::SpeechClaimed()) {\n"
            "    if (antidetect_engine_) {\n"
            "      antidetect_engine_->" + method + "();\n"
            "    }\n"
            "    return;\n"
            "  }\n",
            marker="antidetect_engine_->" + method + "()",
        )


PLATFORM_APIS_INCLUDE = (
    '#include "third_party/blink/public/common/antidetect/platform_apis.h"\n'
)
PLATFORM_API_STUBS_INCLUDE = (
    '#include "content/browser/antidetect/platform_api_stubs.h"\n'
)
RUNTIME_FEATURES_JSON5 = (
    "third_party/blink/renderer/platform/runtime_enabled_features.json5"
)
NETINFO = "third_party/blink/renderer/modules/netinfo/network_information.cc"
BARCODE = "third_party/blink/renderer/modules/shapedetection/barcode_detector"


def check_platform_api_features():
    # SetFeatureEnabledFromString ignores an unknown name, so a renamed
    # feature would leave its API in the host state without an error.
    table = read(os.path.join(
        OVERRIDES, "blink/public/common/antidetect/platform_apis.h"))
    names = re.findall(r'^\s*\{"(\w+)",\s+(?:true|false),', table, re.M)
    if not names:
        fail("platform_apis.h holds no feature row")
    known = set(re.findall(r'^\s*name: "(\w+)",', read(
        os.path.join(SRC, RUNTIME_FEATURES_JSON5)), re.M))
    unknown = [name for name in names if name not in known]
    if unknown:
        fail("platform_apis.h names features that " + RUNTIME_FEATURES_JSON5
             + " lacks: " + ", ".join(unknown), RUNTIME_FEATURES_JSON5,
             reason="unknown runtime features: " + ", ".join(unknown))


def integrate_platform_apis():
    # The web APIs whose availability differs per OS follow the claimed
    # platform (engine/README.md, platform APIs). The renderer sets the Blink
    # features after content applies its defaults and the command line.
    check_platform_api_features()
    copy_override(
        "blink/public/common/antidetect/platform_apis.h",
        "third_party/blink/public/common/antidetect/platform_apis.h",
    )
    copy_override(
        "blink/common/antidetect/platform_apis.cc",
        "third_party/blink/common/antidetect/platform_apis.cc",
    )
    insert_after(
        "third_party/blink/public/common/BUILD.gn",
        '    "antidetect/device_config.h",\n',
        '    "antidetect/platform_apis.h",\n',
        marker='"antidetect/platform_apis.h"',
    )
    insert_after(
        "third_party/blink/common/BUILD.gn",
        '    "antidetect/device_config.cc",\n',
        '    "antidetect/platform_apis.cc",\n',
        marker='"antidetect/platform_apis.cc"',
    )
    render_thread = "content/renderer/render_thread_impl.cc"
    insert_after(
        render_thread,
        '#include "third_party/blink/public/common/switches.h"\n',
        DEVICE_CONFIG_INCLUDE + PLATFORM_APIS_INCLUDE,
        marker=PLATFORM_APIS_INCLUDE,
    )
    insert_after(
        render_thread,
        "  SetRuntimeFeaturesDefaultsAndUpdateFromArgs(command_line);\n",
        "  if (std::optional<base::DictValue> antidetect_config =\n"
        "          blink::antidetect::ReadDeviceConfig(command_line)) {\n"
        "    for (const auto& [antidetect_feature, antidetect_enabled] :\n"
        "         blink::antidetect::ClaimedPlatformApis(*antidetect_config)) {\n"
        "      blink::WebRuntimeFeatures::EnableFeatureFromString(\n"
        "          antidetect_feature, antidetect_enabled);\n"
        "    }\n"
        "  }\n",
        marker="ClaimedPlatformApis(*antidetect_config)",
    )
    integrate_platform_api_backends()
    integrate_claimed_connection()
    integrate_claimed_barcodes()


LINUX_SHARE_STUB = (
    "#if BUILDFLAG(IS_LINUX)\n"
    "  map->Add<blink::mojom::ShareService>(\n"
    "      &antidetect::BindCanceledShareService);\n"
    "#endif\n"
)


def integrate_platform_api_backends():
    # A claimed API with no backend on the host answers as the claimed OS does
    # in its common case, instead of a killed renderer or a pending promise.
    for name in ("platform_api_stubs.cc", "platform_api_stubs.h"):
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/platform_api_stubs.cc",\n'
        '    "antidetect/platform_api_stubs.h",\n',
        marker="antidetect/platform_api_stubs.cc",
    )
    binders = "content/browser/browser_interface_binders.cc"
    insert_after(
        binders,
        '#include "content/browser/bad_message.h"\n',
        PLATFORM_API_STUBS_INCLUDE,
        marker=PLATFORM_API_STUBS_INCLUDE,
    )
    revert_edit(binders, LINUX_SHARE_STUB, "")
    insert_after(
        binders,
        "  map->Add<blink::mojom::EyeDropperChooser>(&EyeDropperChooserImpl::Create);\n",
        "#if !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_CHROMEOS)\n"
        "  map->Add<payments::mojom::DigitalGoodsFactory>(\n"
        "      &antidetect::BindUnsupportedDigitalGoodsFactory);\n"
        "#endif\n",
        marker="antidetect::BindUnsupportedDigitalGoodsFactory",
    )
    # After the embedder binders, which bind the native share sheet of Windows
    # and macOS. That sheet would show the host OS.
    insert_after(
        binders,
        "  GetContentClient()->browser()->RegisterBrowserInterfaceBindersForFrame(host,\n"
        "                                                                         map);\n",
        "  if (antidetect::HasDeviceConfig()) {\n"
        "    map->Add<blink::mojom::ShareService>(\n"
        "        &antidetect::BindCanceledShareService);\n"
        "  }\n",
        marker="antidetect::BindCanceledShareService",
    )
    # A host without a contact picker reads as a picker the user closed, the
    # empty list of Chrome Android, not the TypeError of a missing picker.
    replace_once(
        "content/browser/contacts/contacts_manager_impl.cc",
        "  } else {\n    std::move(mojom_callback).Run(std::nullopt);\n  }\n",
        "  } else {\n"
        "    std::move(mojom_callback)\n"
        "        .Run(std::vector<blink::mojom::ContactInfoPtr>());\n"
        "  }\n",
        marker="Run(std::vector<blink::mojom::ContactInfoPtr>())",
    )


def integrate_claimed_connection():
    # navigator.connection.type and downlinkMax exist only on a claim that has
    # them (Android). They report the claimed link, not the host link.
    insert_after(
        NETINFO,
        "#include \"third_party/blink/renderer/platform/antidetect/device_profile.h\"\n",
        PLATFORM_APIS_INCLUDE,
        marker=PLATFORM_APIS_INCLUDE,
    )
    insert_after(
        NETINFO,
        "V8ConnectionType NetworkInformation::type() const {\n",
        "  if (std::optional<antidetect::ClaimedConnection> antidetect_connection =\n"
        "          antidetect::ClaimedConnectionInfo(\n"
        "              antidetect::DeviceProfile::Get().config())) {\n"
        "    if (std::optional<V8ConnectionType> antidetect_type =\n"
        "            V8ConnectionType::Create(\n"
        "                String::FromUtf8(antidetect_connection->type))) {\n"
        "      return *antidetect_type;\n"
        "    }\n"
        "  }\n",
        marker="antidetect_connection->type",
    )
    insert_after(
        NETINFO,
        "double NetworkInformation::downlinkMax() const {\n",
        "  if (std::optional<antidetect::ClaimedConnection> antidetect_connection =\n"
        "          antidetect::ClaimedConnectionInfo(\n"
        "              antidetect::DeviceProfile::Get().config())) {\n"
        "    return antidetect_connection->downlink_max;\n"
        "  }\n",
        marker="antidetect_connection->downlink_max",
    )


def integrate_claimed_barcodes():
    # A claimed BarcodeDetector lists the formats of the claimed OS, also on a
    # host whose backend lists its own (macOS Vision lacks codabar and upc_a).
    # On a host without a barcode backend it finds no barcode, as on an image
    # without one, instead of the NotSupportedError of a missing backend.
    statics = BARCODE + "_statics.cc"
    insert_after(
        statics,
        '#include "third_party/blink/renderer/modules/shapedetection/barcode_detector.h"\n',
        PLATFORM_APIS_INCLUDE + DEVICE_PROFILE_INCLUDE,
        marker=PLATFORM_APIS_INCLUDE,
    )
    insert_after(
        statics,
        "  DCHECK(get_supported_format_requests_.Contains(resolver));\n"
        "  get_supported_format_requests_.erase(resolver);\n",
        "  if (std::optional<std::vector<std::string>> antidetect_formats =\n"
        "          antidetect::ClaimedBarcodeFormats(\n"
        "              antidetect::DeviceProfile::Get().config())) {\n"
        "    Vector<V8BarcodeFormat> antidetect_results;\n"
        "    for (const std::string& antidetect_name : *antidetect_formats) {\n"
        "      if (std::optional<V8BarcodeFormat> antidetect_format =\n"
        "              V8BarcodeFormat::Create(String::FromUtf8(antidetect_name))) {\n"
        "        antidetect_results.push_back(*antidetect_format);\n"
        "      }\n"
        "    }\n"
        "    resolver->Resolve(std::move(antidetect_results));\n"
        "    return;\n"
        "  }\n",
        marker="antidetect::ClaimedBarcodeFormats(",
    )
    detector = BARCODE + ".cc"
    insert_after(
        detector,
        '#include "third_party/blink/renderer/modules/shapedetection/barcode_detector_statics.h"\n',
        PLATFORM_APIS_INCLUDE + DEVICE_PROFILE_INCLUDE,
        marker=PLATFORM_APIS_INCLUDE,
    )
    replace_once(
        detector,
        "}  // anonymous namespace\n",
        "bool AntidetectFindsNoBarcode() {\n"
        "  return antidetect::ClaimedBarcodeFormats(\n"
        "             antidetect::DeviceProfile::Get().config())\n"
        "      .has_value();\n"
        "}\n"
        "\n"
        "}  // anonymous namespace\n",
        marker="bool AntidetectFindsNoBarcode()",
    )
    insert_after(
        detector,
        "  if (!service_.is_bound()) {\n",
        "    if (AntidetectFindsNoBarcode()) {\n"
        "      resolver->Resolve(HeapVector<Member<DetectedBarcode>>());\n"
        "      return promise;\n"
        "    }\n",
        marker="if (AntidetectFindsNoBarcode()) {\n      resolver->Resolve(",
    )
    insert_after(
        detector,
        "    // Enter into resolver's context to support creating DOMException.\n"
        "    ScriptState::Scope script_state_scope(resolver->GetScriptState());\n",
        "    if (AntidetectFindsNoBarcode()) {\n"
        "      resolver->DowncastTo<IDLSequence<DetectedBarcode>>()->Resolve(\n"
        "          HeapVector<Member<DetectedBarcode>>());\n"
        "      continue;\n"
        "    }\n",
        marker="DowncastTo<IDLSequence<DetectedBarcode>>()",
    )


AUTOMATION_DIR = "chrome/browser/antidetect/automation/"
AUTOMATION_FILES = [
    "automation_endpoint.cc",
    "automation_endpoint.h",
    "automation_methods.cc",
    "automation_methods.h",
    "automation_responder.cc",
    "automation_responder.h",
    "automation_session.h",
    "automation_target.cc",
    "automation_target.h",
    "automation_transport.cc",
    "automation_transport.h",
    "automation_transport_posix.cc",
    "automation_transport_win.cc",
    "ax_snapshot.cc",
    "ax_snapshot.h",
    "cookies_method.cc",
    "evaluate_method.cc",
    "file_methods.cc",
    "input_methods.cc",
    "navigate_method.cc",
    "page_recorder.cc",
    "page_recorder.h",
    "read_methods.cc",
    "screenshot_method.cc",
    "session_methods.cc",
    "snapshot_method.cc",
]
# The input replay and the file drop (agent-control spec 2.5, 2.11). A second
# list with its own BUILD.gn marker, so a tree integrated before it gains them.
AUTOMATION_INPUT_FILES = [
    "automation_session.cc",
    "drop_method.cc",
    "gesture_plan.cc",
    "gesture_plan.h",
    "input_events.cc",
    "input_events.h",
    "input_replay.cc",
    "input_replay.h",
    "input_start.cc",
    "input_start.h",
    "page_focus_hold.cc",
    "page_focus_hold.h",
]
# The held buttons and keys of input-gaps spec 2.8 and 2.9, with their own
# BUILD.gn marker.
AUTOMATION_HELD_FILES = [
    "held_input.cc",
    "held_input.h",
]
# The file chooser hooks (agent-control spec 2.6), with their own marker too.
AUTOMATION_FILE_CHOOSER_FILES = [
    "file_chooser_hook.cc",
    "file_chooser_hook.h",
    "file_chooser_slot.cc",
    "file_chooser_slot.h",
]
# The network capture of browser-client spec 2.2 and 2.3, with its own marker.
AUTOMATION_NETWORK_FILES = [
    "body_tee.cc",
    "body_tee.h",
    "capture_factory.cc",
    "capture_factory.h",
    "capture_hub.cc",
    "capture_hub.h",
    "capture_loader.cc",
    "capture_loader.h",
    "capture_log.cc",
    "capture_params.cc",
    "capture_params.h",
    "capture_record.cc",
    "capture_record.h",
    "network_capture.cc",
    "network_capture.h",
    "network_methods.cc",
    "request_body_reader.cc",
    "request_body_reader.h",
    "resource_type.cc",
    "resource_type.h",
    "response_waits.cc",
    "url_glob.cc",
    "url_glob.h",
]
# The download access subsystem: the store, its download manager delegate and
# the seven download methods. They compile in chrome/browser:core, so no
# separate BUILD.gn target is needed.
AUTOMATION_DOWNLOAD_FILES = [
    "download_delegate.cc",
    "download_delegate.h",
    "download_hub.cc",
    "download_hub.h",
    "download_methods.cc",
    "download_store.cc",
    "download_store.h",
]
# The frames, load state and cookie write of browser-client spec 2.5 to 2.7.
AUTOMATION_FRAME_FILES = [
    "cookie_write_methods.cc",
    "cursor_ring.cc",
    "cursor_ring.h",
    "frame_layout.cc",
    "frame_layout.h",
    "frame_methods.cc",
    "frame_recorder.cc",
    "frame_recorder.h",
    "method_params.cc",
    "method_params.h",
    "navigation_outcome.cc",
    "navigation_outcome.h",
]
# The dialog policy of browser-client spec 2.7 (D8).
AUTOMATION_DIALOG_FILES = [
    "dialog_manager.cc",
    "dialog_manager.h",
    "dialog_methods.cc",
]
# The tab ids, the per-tab driver and the tab methods (agent-control 2.13).
AUTOMATION_TAB_FILES = [
    "tab_driver.cc",
    "tab_driver.h",
    "tab_methods.cc",
    "tab_target.cc",
    "tab_target.h",
]
# The watch that drops a closed tab's state, with its own BUILD.gn marker.
AUTOMATION_TAB_LIFETIME_FILES = [
    "tab_lifetime.cc",
    "tab_lifetime.h",
]
# The cookie partition key and the startup cookie import of
# cookie-import-export spec 2.4 and 2.5, with their own BUILD.gn marker.
AUTOMATION_COOKIE_FILES = [
    "cookie_partition.cc",
    "cookie_partition.h",
    "cookie_startup_import.cc",
    "cookie_startup_import.h",
]
# The leader capture of window-synchronizer spec 2.3 and the history and
# window methods of its spec 2.6, with their own BUILD.gn marker.
AUTOMATION_CAPTURE_FILES = [
    "history_method.cc",
    "input_capture.cc",
    "input_capture.h",
    "input_capture_methods.cc",
    "target_probe.cc",
    "target_probe.h",
    "window_methods.cc",
]
# loadExtensions of extensions-marketplace spec 2.7, with its own BUILD.gn
# marker.
AUTOMATION_LOAD_EXTENSIONS_FILES = [
    "load_extensions_method.cc",
]
# The window draw lock and the formFill launch field (frameless-windows spec
# D1, D2, D5).
AUTOMATION_FRAMELESS_FILES = [
    "form_fill.cc",
    "form_fill.h",
    "window_draw_lock.cc",
    "window_draw_lock.h",
]
# The switch, the surfaces and the methods of extension-automation spec 2.2 to
# 2.8, with their own BUILD.gn marker.
AUTOMATION_EXTENSION_FILES = [
    "answer_extension_prompt_method.cc",
    "evaluate_extension_background_method.cc",
    "extension_automation.cc",
    "extension_automation.h",
    "extension_info.cc",
    "extension_info.h",
    "extension_menus.cc",
    "extension_menus.h",
    "extension_methods.h",
    "extension_prompts.cc",
    "extension_prompts.h",
    "extension_surfaces.cc",
    "extension_surfaces.h",
    "list_extension_menu_items_method.cc",
    "list_extensions_method.cc",
    "open_extension_page_method.cc",
    "open_extension_side_panel_method.cc",
    "read_extension_prompts_method.cc",
    "run_extension_action_method.cc",
    "run_extension_command_method.cc",
    "run_extension_menu_item_method.cc",
    "set_extension_automation_method.cc",
    "set_extension_site_access_method.cc",
    "unload_extensions_method.cc",
]
# setExtensionPolicy of extension-settings spec 2.3, with its own BUILD.gn
# marker.
AUTOMATION_EXTENSION_POLICY_FILES = [
    "set_extension_policy_method.cc",
]
# The reserved keys of one-window spec 2.9 (D9), with their own BUILD.gn
# marker.
AUTOMATION_PROFILE_BAR_FILES = [
    "profile_bar_keys.cc",
    "profile_bar_keys.h",
    "profile_bar_methods.cc",
]
# The macOS key monitor of one-window spec 2.9 (A6), listed for macOS only.
AUTOMATION_PROFILE_BAR_MAC_FILES = [
    "profile_bar_keys_mac.h",
    "profile_bar_keys_mac.mm",
]
# The show state that getWindowBounds reports for a minimized window
# (one-window-in-engine spec 2.4), with its own BUILD.gn marker.
AUTOMATION_WINDOW_SHOW_FILES = [
    "window_show_memory.cc",
    "window_show_memory.h",
]
# The window group that one-window-in-engine spec D13 removes. A build host
# reuses its integrated tree, which can still list these files and deps.
REMOVED_WINDOW_GROUP_FILES = [
    "window_group.cc",
    "window_group.h",
    "window_group_methods.cc",
    "window_group_x11.cc",
    "window_group_x11.h",
]
REMOVED_WINDOW_GROUP_MAC_FILES = [
    "window_group_mac.h",
    "window_group_mac.mm",
]
REMOVED_WINDOW_GROUP_X11_DEPS = (
    "  if (ozone_platform_x11) {\n"
    "    deps += [\n"
    '      "//ui/base/x",\n'
    '      "//ui/gfx/x",\n'
    "    ]\n"
    "  }\n"
)
# The proxy route methods, the tab menu ring and the event ring that they share
# with the profile bar keys (tab-and-domain-proxy spec 2.4, 2.10), with their
# own BUILD.gn marker.
AUTOMATION_PROXY_ROUTE_FILES = [
    "activation_event_ring.cc",
    "activation_event_ring.h",
    "proxy_route_methods.cc",
    "tab_info.h",
    "tab_proxy_requests.cc",
    "tab_proxy_requests.h",
]
EXTENSION_POPUP = "chrome/browser/ui/views/extensions/extension_popup.cc"
EXTENSION_INSTALL_PROMPT = "chrome/browser/extensions/extension_install_prompt.cc"
# Every desktop web contents builds its context menu in these two delegates.
VIEW_DELEGATE_VIEWS = (
    "chrome/browser/ui/views/tab_contents/chrome_web_contents_view_delegate_views.cc")
VIEW_DELEGATE_MAC = (
    "chrome/browser/ui/views/tab_contents/"
    "chrome_web_contents_view_delegate_views_mac.mm")
# The macOS file drag (agent-control spec 2.11), listed for macOS only.
AUTOMATION_INPUT_MAC_FILES = [
    "file_drag_mac.cc",
    "file_drag_mac.h",
]
CHROME_MAIN = "chrome/browser/chrome_browser_main.cc"
# The automation sources sit in chrome/browser:core, beside their callers
# chrome_browser_main.cc and chrome_content_browser_client.cc.
AUTOMATION_BUILD = "chrome/browser/BUILD.gn"
# The start of the macOS sources of chrome/browser:core.
AUTOMATION_BUILD_MAC = (
    '  if (is_mac) {\n    sources += [\n      "app_controller_mac.mm",\n')
RWHVM ="content/browser/renderer_host/render_widget_host_view_mac.mm"
WCVM = "content/browser/web_contents/web_contents_view_mac"
RWHVA = "content/browser/renderer_host/render_widget_host_view_aura.cc"
WCVA = "content/browser/web_contents/web_contents_view_aura.cc"
RWHI = "content/browser/renderer_host/render_widget_host_impl.cc"
INPUT_CAPTURE_INCLUDE = '#include "content/public/browser/antidetect_input_capture.h"\n'
CURSOR_SCREEN_POINT = (
    "  gfx::PointF screen_pt(display::Screen::Get()->GetCursorScreenPoint());\n"
)


def integrate_automation_endpoint():
    # Agent-control spec 2.2 (D1). The private automation endpoint lives in the
    # browser process: chrome/browser/antidetect/automation serves the engine
    # IPC contract on --antidetect-ipc-socket, and a content bridge gives it the
    # per-frame accessibility snapshot and the script run in a chosen world.
    # One method handler is one function; automation_methods.cc maps the names.
    for name in AUTOMATION_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    copy_override(
        "content/public/browser/antidetect_automation.h",
        "content/public/browser/antidetect_automation.h",
    )
    copy_override(
        "content/browser/antidetect/automation_bridge.cc",
        "content/browser/antidetect/automation_bridge.cc",
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/automation_bridge.cc",\n',
        marker="antidetect/automation_bridge.cc",
    )
    insert_after(
        "content/public/browser/BUILD.gn",
        '    "antidetect_mobile_emulation.h",\n',
        '    "antidetect_automation.h",\n',
        marker="antidetect_automation.h",
    )
    insert_after(
        AUTOMATION_BUILD,
        '    "chrome_browser_main.cc",\n',
        "".join(
            '    "//' + AUTOMATION_DIR + name + '",\n' for name in AUTOMATION_FILES
        ),
        marker="//" + AUTOMATION_DIR,
    )
    # evaluate runs in its own isolated world (spec D5). The id sits before the
    # extension worlds, which take every id from ISOLATED_WORLD_ID_EXTENSIONS up.
    insert_after(
        "chrome/common/chrome_isolated_world_ids.h",
        "#endif  // BUILDFLAG(IS_MAC)\n",
        "\n"
        "  // Isolated world ID for the Antidetect LW automation evaluate.\n"
        "  ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION,\n",
        marker="ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION",
    )
    insert_after(
        CHROME_MAIN,
        '#include "chrome/browser/chrome_browser_main.h"\n',
        '#include "chrome/browser/antidetect/automation/automation_endpoint.h"\n',
        marker="antidetect/automation/automation_endpoint.h",
    )
    insert_after(
        CHROME_MAIN,
        "void ChromeBrowserMainParts::PostBrowserStart() {\n"
        '  TRACE_EVENT0("startup", "ChromeBrowserMainParts::PostBrowserStart");\n',
        "#if !BUILDFLAG(IS_ANDROID)\n"
        "  antidetect::AutomationEndpoint::Start();\n"
        "#endif\n",
        marker="antidetect::AutomationEndpoint::Start()",
    )
    insert_after(
        CHROME_MAIN,
        '  TRACE_EVENT0("startup", "ChromeBrowserMainParts::PostMainMessageLoopRun");\n',
        "#if !BUILDFLAG(IS_ANDROID)\n"
        "  antidetect::AutomationEndpoint::Shutdown();\n"
        "#endif\n",
        marker="antidetect::AutomationEndpoint::Shutdown()",
    )
    # The console and network recorder of every tab (spec 2.3). It attaches
    # only when the browser runs with --antidetect-ipc-socket. TabModel attaches
    # the tab helpers of a new tab and of the contents that replace a
    # discarded one, after the mobile emulation.
    tab_model = "chrome/browser/ui/tabs/tab_model.cc"
    insert_after(
        tab_model,
        '#include "content/public/browser/antidetect_mobile_emulation.h"\n',
        '#include "chrome/browser/antidetect/automation/page_recorder.h"\n',
        marker="antidetect/automation/page_recorder.h",
    )
    for contents in ("contents_", "contents.get()"):
        insert_after(
            tab_model,
            "  content::AttachAntidetectMobileEmulation(" + contents + ");\n",
            "  antidetect::AttachAutomationRecorder(" + contents + ");\n",
            marker="AttachAutomationRecorder(" + contents + ")",
        )
    integrate_automation_input()
    integrate_automation_file_chooser()
    integrate_automation_network()
    integrate_automation_download()
    integrate_automation_frames()
    integrate_automation_dialogs()
    integrate_automation_tabs()
    integrate_automation_cookies()
    integrate_automation_capture()
    integrate_automation_load_extensions()
    integrate_automation_frameless()
    integrate_automation_extensions()
    integrate_automation_extension_policy()
    integrate_automation_profile_bar()


def integrate_automation_input():
    # Agent-control spec 2.5 and 2.11. The replay hands each event to the
    # handler of the tab view's window, and a file drop goes through the
    # drag-drop delegate of the tab view. The page focus hold keeps the
    # driven page focused while its window has no OS focus (D7).
    for name in AUTOMATION_INPUT_FILES + AUTOMATION_HELD_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    copy_override(
        "content/browser/antidetect/automation_input.cc",
        "content/browser/antidetect/automation_input.cc",
    )
    insert_after(
        AUTOMATION_BUILD,
        '    "//' + AUTOMATION_DIR + 'snapshot_method.cc",\n',
        "".join(
            '    "//' + AUTOMATION_DIR + name + '",\n'
            for name in AUTOMATION_INPUT_FILES
        ),
        marker="//" + AUTOMATION_DIR + AUTOMATION_INPUT_FILES[0],
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/automation_bridge.cc",\n',
        '    "antidetect/automation_input.cc",\n',
        marker="antidetect/automation_input.cc",
    )
    insert_after(
        RWHVA,
        '#include "content/browser/renderer_host/render_widget_host_view_aura.h"\n',
        '#include "content/public/browser/antidetect_automation.h"\n',
        marker="content/public/browser/antidetect_automation.h",
    )
    # dropFiles reads whether the page took the last drag over (spec 2.11):
    # it cancelled dragover, or the element under the drag accepts files.
    insert_after(
        "content/browser/web_contents/web_contents_view_aura.h",
        "  static void InstallCreateHookForTests(\n"
        "      RenderWidgetHostViewCreateFunction create_render_widget_host_view);\n",
        "\n"
        "  // Antidetect LW: true while the page handles the drag over it.\n"
        "  bool AntidetectPageHandlesDrag() const {\n"
        "    return current_drag_data_ &&\n"
        "           current_drag_data_->document_is_handling_drag;\n"
        "  }\n",
        marker="AntidetectPageHandlesDrag",
    )
    # The page focus hold keeps a covered tab visible (D7). An occluded tab
    # reads VISIBLE while held, and the hold reapplies the window's occlusion
    # when it starts and ends. A capturer would do the same, but it turns
    # requestFullscreen into fullscreen-within-tab, a state the page can read.
    insert_after(
        "content/browser/web_contents/web_contents_view_aura.h",
        "           current_drag_data_->document_is_handling_drag;\n"
        "  }\n",
        "\n"
        "  // Antidetect LW: applies a change of the page focus hold, which only\n"
        "  // changes the visibility of an occluded tab.\n"
        "  void AntidetectUpdateVisibility() {\n"
        "    if (window_ && window_->GetOcclusionState() ==\n"
        "                       aura::Window::OcclusionState::OCCLUDED) {\n"
        "      UpdateWebContentsVisibility();\n"
        "    }\n"
        "  }\n",
        marker="AntidetectUpdateVisibility",
    )
    replace_once(
        WCVA,
        "  if (window_->GetOcclusionState() == aura::Window::OcclusionState::OCCLUDED)\n"
        "    return Visibility::OCCLUDED;\n",
        "  if (window_->GetOcclusionState() ==\n"
        "      aura::Window::OcclusionState::OCCLUDED) {\n"
        "    // Antidetect LW: a held tab stays visible under a covering window.\n"
        "    return AntidetectPageVisibilityHeld(web_contents_)\n"
        "               ? Visibility::VISIBLE\n"
        "               : Visibility::OCCLUDED;\n"
        "  }\n",
        marker="AntidetectPageVisibilityHeld(web_contents_)",
    )
    # A null gained_focus means the OS window lost focus. Focus that moves to
    # another view of the window, such as the omnibox, blurs the page.
    revert_edit(
        RWHVA,
        "  // Antidetect LW: an agent session keeps the driven page focused while\n"
        "  // its window has no OS focus (agent-control spec D7).\n"
        "  if (!AntidetectPageFocusHeld(host())) {\n"
        "    UpdateActiveState(false);\n"
        "    host()->LostFocus();\n"
        "  }\n",
        "  UpdateActiveState(false);\n  host()->LostFocus();\n",
    )
    replace_once(
        RWHVA,
        "  UpdateActiveState(false);\n  host()->LostFocus();\n",
        "  // Antidetect LW: an agent session keeps the driven page focused while\n"
        "  // its window has no OS focus (agent-control spec D7).\n"
        "  if (gained_focus || !AntidetectPageFocusHeld(host())) {\n"
        "    UpdateActiveState(false);\n"
        "    host()->LostFocus();\n"
        "  }\n",
        marker="gained_focus || !AntidetectPageFocusHeld(host())",
    )
    # No OS cursor moves in a replayed drag, so its drag enter and drop read
    # the screen point of their own event, as the drag over does (spec 2.11).
    insert_after(
        WCVA,
        '#include "content/browser/web_contents/web_contents_view_aura.h"\n',
        '#include "content/public/browser/antidetect_automation.h"\n',
        marker="content/public/browser/antidetect_automation.h",
    )
    replace_once(
        WCVA,
        CURSOR_SCREEN_POINT + "  current_rwh_for_drag_->DragTargetDragEnter(\n",
        "  // Antidetect LW: a replayed drag enter reads its own screen point.\n"
        "  gfx::PointF screen_pt =\n"
        "      AntidetectDragScreenPoint(web_contents_, drop_metadata.root_location);\n"
        "  current_rwh_for_drag_->DragTargetDragEnter(\n",
        marker="a replayed drag enter reads its own screen point",
    )
    replace_once(
        WCVA,
        CURSOR_SCREEN_POINT + "  if (target_rwh != current_rwh_for_drag_.get()) {\n",
        "  // Antidetect LW: a replayed drop reads its own screen point.\n"
        "  gfx::PointF screen_pt =\n"
        "      AntidetectDragScreenPoint(web_contents_, drop_metadata.root_location);\n"
        "  if (target_rwh != current_rwh_for_drag_.get()) {\n",
        marker="a replayed drop reads its own screen point",
    )
    # The drop hit test of a cross-site frame answers after the replay ends,
    # so the drag mark lasts until the drop exits.
    insert_after(
        WCVA,
        "void WebContentsViewAura::OnDropExit(uint64_t drag_session_id) {\n",
        "  // Antidetect LW: a replayed drop keeps its drag mark until here.\n"
        "  AntidetectSetAutomationDropPending(web_contents_, false);\n",
        marker="AntidetectSetAutomationDropPending(web_contents_, false)",
    )
    integrate_page_drag()
    integrate_automation_input_mac()


def integrate_page_drag():
    # Input-gaps spec 2.11 (D10). A drag that the page starts during a
    # replayed pointer gesture goes to automation_page_drag.cc in place of the
    # OS drag loop. The replay plays the rest of its path as drag events, and
    # the source hears of the end at the replay's point, as after the loop.
    # WebContentsViewMac skips its Cocoa drag session the same way; a Linux
    # tree takes that edit and compiles none of it.
    insert_after(
        WCVM + ".mm",
        "  [drag_dest_ initiateDragWithRenderWidgetHost:source_rwh dropData:drop_data];\n"
        "  drag_source_start_rwh_ = source_rwh->GetWeakPtr();\n",
        "\n"
        "  // Antidetect LW: a replayed pointer gesture takes the page's drag in\n"
        "  // place of the Cocoa drag session (input-gaps spec 2.11).\n"
        "  if (AntidetectWantsPageDrag(\n"
        "          web_contents_,\n"
        "          event_info.source == ui::mojom::DragEventSource::kMouse)) {\n"
        "    AntidetectTakeMacPageDrag(\n"
        "        web_contents_, drop_data, static_cast<uint32_t>(mask),\n"
        "        base::BindOnce(&WebContentsViewMac::EndDrag,\n"
        "                       deferred_close_weak_ptr_factory_.GetWeakPtr()));\n"
        "    return;\n"
        "  }\n",
        marker="AntidetectTakeMacPageDrag(",
    )
    for name in ("automation_page_drag.cc", "automation_page_drag.h"):
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/automation_input.cc",\n',
        '    "antidetect/automation_page_drag.cc",\n'
        '    "antidetect/automation_page_drag.h",\n',
        marker="antidetect/automation_page_drag.cc",
    )
    insert_after(
        "content/browser/web_contents/web_contents_view_aura.h",
        "      UpdateWebContentsVisibility();\n"
        "    }\n"
        "  }\n",
        "\n"
        "  // Antidetect LW: the drag operation that the page chose last.\n"
        "  ui::mojom::DragOperation AntidetectDragOperation() const {\n"
        "    return current_drag_data_ ? current_drag_data_->operation\n"
        "                              : ui::mojom::DragOperation::kNone;\n"
        "  }\n"
        "\n"
        "  // Antidetect LW: ends a page drag that a replay took, at the screen\n"
        "  // point of its release (input-gaps spec 2.11).\n"
        "  void AntidetectEndPageDrag(\n"
        "      base::WeakPtr<RenderWidgetHostImpl> source_rwh_weak_ptr,\n"
        "      ui::mojom::DragOperation op,\n"
        "      const gfx::PointF& screen_point);\n",
        marker="void AntidetectEndPageDrag(",
    )
    insert_after(
        "content/browser/web_contents/web_contents_view_aura.h",
        "  bool drag_in_progress_;\n",
        "\n"
        "  // Antidetect LW: the screen point where EndDrag ends a replayed page\n"
        "  // drag, in place of the OS cursor.\n"
        "  std::optional<gfx::PointF> antidetect_drag_end_point_;\n",
        marker="antidetect_drag_end_point_",
    )
    replace_once(
        WCVA,
        "  if (!aura::client::GetDragDropClient(root_window)) {\n"
        "    web_contents_->SystemDragEnded(source_rwh);\n",
        "  // Antidetect LW: a replayed pointer gesture takes the page's drag,\n"
        "  // which needs no drag client (input-gaps spec 2.11).\n"
        "  const bool antidetect_page_drag = AntidetectWantsPageDrag(\n"
        "      web_contents_, event_info.source == ui::mojom::DragEventSource::kMouse);\n"
        "  if (!antidetect_page_drag &&\n"
        "      !aura::client::GetDragDropClient(root_window)) {\n"
        "    web_contents_->SystemDragEnded(source_rwh);\n",
        marker="const bool antidetect_page_drag = AntidetectWantsPageDrag(",
    )
    insert_after(
        WCVA,
        "  if (!image.isNull())\n"
        "    data->provider().SetDragImage(image, cursor_offset);\n",
        "\n"
        "  if (antidetect_page_drag) {\n"
        "    AntidetectTakePageDrag(\n"
        "        web_contents_, std::move(data),\n"
        "        ConvertFromDragOperationsMask(operations),\n"
        "        base::BindOnce(&WebContentsViewAura::AntidetectEndPageDrag,\n"
        "                       weak_this, source_rwh_weak_ptr));\n"
        "    return;\n"
        "  }\n",
        marker="AntidetectTakePageDrag(",
    )
    replace_once(
        WCVA,
        "  gfx::PointF screen_loc =\n"
        "      gfx::PointF(display::Screen::Get()->GetCursorScreenPoint());\n",
        "  // Antidetect LW: a page drag that a replay took ends at its own point.\n"
        "  gfx::PointF screen_loc = antidetect_drag_end_point_.value_or(\n"
        "      gfx::PointF(display::Screen::Get()->GetCursorScreenPoint()));\n"
        "  antidetect_drag_end_point_.reset();\n",
        marker="antidetect_drag_end_point_.value_or(",
    )
    insert_after(
        WCVA,
        "  web_contents_->SystemDragEnded(source_rwh);\n}\n",
        "\n"
        "// Antidetect LW: as after the OS drag loop, the source hears of the end\n"
        "// once the drop completes.\n"
        "void WebContentsViewAura::AntidetectEndPageDrag(\n"
        "    base::WeakPtr<RenderWidgetHostImpl> source_rwh_weak_ptr,\n"
        "    DragOperation op,\n"
        "    const gfx::PointF& screen_point) {\n"
        "  antidetect_drag_end_point_ = screen_point;\n"
        "  EndDragAfterNativeLoop(std::move(source_rwh_weak_ptr), op);\n"
        "}\n",
        marker="void WebContentsViewAura::AntidetectEndPageDrag(",
    )


def integrate_automation_input_mac():
    # Agent-control spec 2.5 and 2.11 on macOS (R35). The replay hands each
    # event to RenderWidgetHostViewMac and each file drag to
    # WebContentsViewMac, as their Cocoa views do for an NSEvent. The sources
    # sit in the macOS lists, so a Linux tree takes the edits and compiles none.
    for name in AUTOMATION_INPUT_MAC_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    for name in ("automation_input_mac.h", "automation_input_mac.mm"):
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    insert_after(
        AUTOMATION_BUILD,
        AUTOMATION_BUILD_MAC,
        "".join('      "//' + AUTOMATION_DIR + name + '",\n'
                for name in AUTOMATION_INPUT_MAC_FILES),
        marker="//" + AUTOMATION_DIR + AUTOMATION_INPUT_MAC_FILES[0],
    )
    insert_after(
        "content/browser/BUILD.gn",
        '      "web_contents/web_drag_dest_mac.h",\n'
        '      "web_contents/web_drag_dest_mac.mm",\n',
        '      "antidetect/automation_input_mac.h",\n'
        '      "antidetect/automation_input_mac.mm",\n',
        marker="antidetect/automation_input_mac.mm",
    )
    # The page focus hold (D7): a held page gets no blur when its window
    # loses key status. Focus that moves to another view of the window, such
    # as the omnibox, changes the first responder and still blurs the page.
    insert_after(
        RWHVM,
        '#include "content/browser/renderer_host/render_widget_host_view_mac.h"\n',
        '#include "content/public/browser/antidetect_automation.h"\n',
        marker="content/public/browser/antidetect_automation.h",
    )
    window_key_stock = (
        "  accessibility_focus_overrider_.SetWindowIsKey(is_window_key_);\n"
        "  if (!is_window_key_) {\n"
        "    DismissUnboundedSurface();\n"
        "  }\n"
        "  if (is_first_responder_)\n"
        "    SetActive(is_key);\n"
    )
    revert_edit(
        RWHVM,
        "  accessibility_focus_overrider_.SetWindowIsKey(is_window_key_);\n"
        "  // Antidetect LW: an agent session keeps the driven page focused while\n"
        "  // its window is not key (agent-control spec D7).\n"
        "  if (is_first_responder_ && (is_key || !AntidetectPageFocusHeld(host())))\n"
        "    SetActive(is_key);\n",
        window_key_stock,
    )
    # SetActive(false) is where stock Chrome ends a pointer lock, so the lock
    # ends with the key status also while the hold skips SetActive.
    replace_once(
        RWHVM,
        window_key_stock,
        "  accessibility_focus_overrider_.SetWindowIsKey(is_window_key_);\n"
        "  if (!is_window_key_) {\n"
        "    DismissUnboundedSurface();\n"
        "  }\n"
        "  // Antidetect LW: while an agent holds the page focus (agent-control\n"
        "  // spec D7), a window that stops being key leaves the page focused. A\n"
        "  // pointer lock still ends there, as SetActive(false) ends it.\n"
        "  if (is_first_responder_ && (is_key || !AntidetectPageFocusHeld(host())))\n"
        "    SetActive(is_key);\n"
        "  if (!is_key)\n"
        "    UnlockPointer();\n",
        marker="pointer lock still ends there",
    )
    # A held tab stays visible under a covering window, as on aura. The hold
    # reapplies the occlusion of the window when it starts and ends, at once:
    # WebContentsViewCocoa reports an occluded window only after 1 s.
    drag_dest_getter = "  WebDragDest* drag_dest() const { return drag_dest_; }\n"
    revert_edit(
        WCVM + ".h",
        drag_dest_getter + "\n"
        "  // Antidetect LW: applies a change of the page focus hold, which only\n"
        "  // changes the visibility of an occluded tab.\n"
        "  void AntidetectUpdateVisibility() {\n"
        "    if (antidetect_window_visibility_ ==\n"
        "        remote_cocoa::mojom::Visibility::kOccluded) {\n"
        "      OnWindowVisibilityChanged(antidetect_window_visibility_);\n"
        "    }\n"
        "  }\n",
        drag_dest_getter,
    )
    insert_after(
        WCVM + ".h",
        drag_dest_getter,
        "\n"
        "  // Antidetect LW: applies a change of the page focus hold, which only\n"
        "  // changes the visibility of an occluded tab. `window_occluded` is\n"
        "  // the state of the window now.\n"
        "  void AntidetectUpdateVisibility(bool window_occluded) {\n"
        "    if (window_occluded || antidetect_window_visibility_ ==\n"
        "                               remote_cocoa::mojom::Visibility::kOccluded) {\n"
        "      OnWindowVisibilityChanged(remote_cocoa::mojom::Visibility::kOccluded);\n"
        "    }\n"
        "  }\n",
        marker="AntidetectUpdateVisibility(bool window_occluded)",
    )
    insert_after(
        WCVM + ".h",
        "  WebDragDest* __strong drag_dest_;\n",
        "\n"
        "  // Antidetect LW: the last visibility of the window, for the hold.\n"
        "  remote_cocoa::mojom::Visibility antidetect_window_visibility_ =\n"
        "      remote_cocoa::mojom::Visibility::kVisible;\n",
        marker="Visibility antidetect_window_visibility_",
    )
    wcvm_import = '#import "content/browser/web_contents/web_contents_view_mac.h"\n'
    revert_edit(
        WCVM + ".mm",
        wcvm_import + '#include "content/public/browser/antidetect_automation.h"\n',
        wcvm_import,
    )
    insert_after(
        WCVM + ".mm",
        wcvm_import,
        '#include "content/browser/antidetect/automation_input_mac.h"\n',
        marker="content/browser/antidetect/automation_input_mac.h",
    )
    insert_after(
        WCVM + ".mm",
        "void WebContentsViewMac::OnWindowVisibilityChanged(\n"
        "    remote_cocoa::mojom::Visibility mojo_visibility) {\n",
        "  antidetect_window_visibility_ = mojo_visibility;\n",
        marker="antidetect_window_visibility_ = mojo_visibility;",
    )
    occluded_stock = (
        "    case remote_cocoa::mojom::Visibility::kOccluded:\n"
        "      visibility = Visibility::OCCLUDED;\n"
    )
    revert_edit(
        WCVM + ".mm",
        "    case remote_cocoa::mojom::Visibility::kOccluded:\n"
        "      // Antidetect LW: a held tab stays visible under a covering window.\n"
        "      visibility = AntidetectPageVisibilityHeld(web_contents_)\n"
        "                       ? Visibility::VISIBLE\n"
        "                       : Visibility::OCCLUDED;\n",
        occluded_stock,
    )
    # A minimized window, and every window while the displays sleep, also
    # reads occluded; the hold keeps those occluded.
    replace_once(
        WCVM + ".mm",
        occluded_stock,
        "    case remote_cocoa::mojom::Visibility::kOccluded:\n"
        "      // Antidetect LW: a held tab stays visible under a covering window.\n"
        "      visibility = AntidetectMacHoldKeepsVisible(web_contents_)\n"
        "                       ? Visibility::VISIBLE\n"
        "                       : Visibility::OCCLUDED;\n",
        marker="AntidetectMacHoldKeepsVisible(web_contents_)",
    )


def integrate_automation_file_chooser():
    # Agent-control spec 2.6 (D9, D13). The armed file slot answers the page's
    # own chooser: FileSelectHelper for an input, FileSystemChooser for
    # showOpenFilePicker. Content cannot reach chrome, so chrome installs the
    # second answer through SetAntidetectFilePickerHook.
    for name in AUTOMATION_FILE_CHOOSER_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    for name in ("automation_file_picker.cc", "automation_file_picker.h"):
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    insert_after(
        AUTOMATION_BUILD,
        '    "//' + AUTOMATION_DIR + 'snapshot_method.cc",\n',
        "".join(
            '    "//' + AUTOMATION_DIR + name + '",\n'
            for name in AUTOMATION_FILE_CHOOSER_FILES
        ),
        marker="//" + AUTOMATION_DIR + AUTOMATION_FILE_CHOOSER_FILES[0],
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/automation_input.cc",\n',
        '    "antidetect/automation_file_picker.cc",\n'
        '    "antidetect/automation_file_picker.h",\n',
        marker="antidetect/automation_file_picker.cc",
    )
    select_helper = "chrome/browser/file_select_helper.cc"
    insert_after(
        select_helper,
        '#include "chrome/browser/file_select_helper.h"\n',
        '#include "chrome/browser/antidetect/automation/file_chooser_hook.h"\n',
        marker="antidetect/automation/file_chooser_hook.h",
    )
    insert_after(
        select_helper,
        "void FileSelectHelper::RunFileChooser(\n"
        "    content::RenderFrameHost* render_frame_host,\n"
        "    scoped_refptr<content::FileSelectListener> listener,\n"
        "    const FileChooserParams& params) {\n",
        "#if !BUILDFLAG(IS_ANDROID)\n"
        "  // Antidetect LW: an armed agent file slot answers the chooser with no\n"
        "  // dialog (agent-control spec 2.6).\n"
        "  if (antidetect::AnswerFileChooser(render_frame_host, listener, params)) {\n"
        "    return;\n"
        "  }\n"
        "#endif\n",
        marker="antidetect::AnswerFileChooser",
    )
    chooser = "content/browser/file_system_access/file_system_chooser.cc"
    insert_after(
        chooser,
        '#include "content/browser/file_system_access/file_system_chooser.h"\n',
        '#include "content/browser/antidetect/automation_file_picker.h"\n',
        marker="antidetect/automation_file_picker.h",
    )
    insert_after(
        chooser,
        "  WebContents* web_contents =\n"
        "      WebContents::FromRenderFrameHost(render_frame_host);\n",
        "  // Antidetect LW: an armed agent file slot answers an open picker with\n"
        "  // no dialog (agent-control spec 2.6, D13).\n"
        "  if (AntidetectAnswerFilePicker(web_contents, options.type(), callback)) {\n"
        "    return;\n"
        "  }\n",
        marker="AntidetectAnswerFilePicker",
    )


DEVTOOLS_OBSERVER = "content/browser/devtools/network_service_devtools_observer.cc"
CHROME_CLIENT = "chrome/browser/chrome_content_browser_client.cc"


def integrate_automation_network():
    # Browser-client spec D1 and D2. A URLLoaderFactory proxy joins each
    # factory chain that ChromeContentBrowserClient builds, after the stock
    # interceptors, so it sees each request as it goes to the network.
    # The network service observer hands the raw headers of adx- requests to
    # the capture before it looks for a DevTools agent, so none attaches.
    for name in AUTOMATION_NETWORK_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    for name in ("automation_wire_headers.cc", "automation_wire_headers.h"):
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    insert_after(
        AUTOMATION_BUILD,
        '    "//' + AUTOMATION_DIR + 'snapshot_method.cc",\n',
        "".join(
            '    "//' + AUTOMATION_DIR + name + '",\n'
            for name in AUTOMATION_NETWORK_FILES
        ),
        marker="//" + AUTOMATION_DIR + AUTOMATION_NETWORK_FILES[0],
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/automation_file_picker.h",\n',
        '    "antidetect/automation_wire_headers.cc",\n'
        '    "antidetect/automation_wire_headers.h",\n',
        marker="antidetect/automation_wire_headers.cc",
    )
    insert_after(
        DEVTOOLS_OBSERVER,
        '#include "content/browser/devtools/network_service_devtools_observer.h"\n',
        '#include "content/browser/antidetect/automation_wire_headers.h"\n',
        marker="antidetect/automation_wire_headers.h",
    )
    insert_after(
        DEVTOOLS_OBSERVER,
        "    const std::optional<base::UnguessableToken>&\n"
        "        applied_network_conditions_id) {\n",
        "  // Antidetect LW: the wire headers of an automation capture (D2).\n"
        "  if (AntidetectReportWireHeaders(devtools_request_id,\n"
        "                                  /*response=*/false, request_headers)) {\n"
        "    return;\n"
        "  }\n",
        marker="/*response=*/false, request_headers",
    )
    insert_after(
        DEVTOOLS_OBSERVER,
        "    const std::optional<net::CookiePartitionKey>& cookie_partition_key) {\n",
        "  // Antidetect LW: the wire headers of an automation capture (D2).\n"
        "  if (AntidetectReportWireHeaders(devtools_request_id,\n"
        "                                  /*response=*/true, response_headers)) {\n"
        "    return;\n"
        "  }\n",
        marker="/*response=*/true, response_headers",
    )
    insert_after(
        CHROME_CLIENT,
        '#include "chrome/browser/chrome_content_browser_client.h"\n',
        '#include "chrome/browser/antidetect/automation/capture_hub.h"\n',
        marker="antidetect/automation/capture_hub.h",
    )
    replace_once(
        CHROME_CLIENT,
        "  // WARNING: This must be the last wrapper in the chain for\n",
        "#if !BUILDFLAG(IS_ANDROID)\n"
        "  // Antidetect LW: the network capture proxy of the automation\n"
        "  // endpoint (browser-client spec D1).\n"
        "  antidetect::MaybeProxyURLLoaderFactory(frame, type, navigation_id,\n"
        "                                         factory_builder);\n"
        "#endif\n"
        "\n"
        "  // WARNING: This must be the last wrapper in the chain for\n",
        marker="antidetect::MaybeProxyURLLoaderFactory",
    )


def integrate_automation_download():
    # The download access subsystem. The download store, its download manager
    # delegate and the seven download methods join chrome/browser:core. The
    # store attaches to the profile's download manager the first time a policy
    # or a startDownload needs it, so no stock file changes to install it. A
    # startDownload routes through the tab proxy rule that
    # content/browser/antidetect/download_rule.cc already reads, which the proxy
    # routes step integrates.
    for name in AUTOMATION_DOWNLOAD_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    insert_after(
        AUTOMATION_BUILD,
        '    "//' + AUTOMATION_DIR + 'snapshot_method.cc",\n',
        "".join(
            '    "//' + AUTOMATION_DIR + name + '",\n'
            for name in AUTOMATION_DOWNLOAD_FILES
        ),
        marker="//" + AUTOMATION_DIR + AUTOMATION_DOWNLOAD_FILES[0],
    )


def add_automation_sources(names, after):
    # Lists `names` in the chrome/browser:core sources after the entry `after`.
    insert_after(
        AUTOMATION_BUILD,
        '    "//' + AUTOMATION_DIR + after + '",\n',
        "".join('    "//' + AUTOMATION_DIR + name + '",\n' for name in names),
        marker="//" + AUTOMATION_DIR + names[0],
    )


def integrate_automation_frames():
    # Browser-client spec D5 to D7: the frame list with boxes, the frame
    # events and the load state from WebContentsObserver callbacks, and the
    # cookie write. They need no edit of a stock file.
    for name in AUTOMATION_FRAME_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_FRAME_FILES, AUTOMATION_NETWORK_FILES[-1])


def integrate_automation_dialogs():
    # Browser-client spec D8. With the automation socket, the dialogs of every
    # browser tab go to the automation dialog manager, which answers per
    # policy or gives the dialog to the stock tab-modal manager.
    for name in AUTOMATION_DIALOG_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_DIALOG_FILES, AUTOMATION_FRAME_FILES[-1])
    # BrowserWebContentsDelegate answers the WebContentsDelegate calls of
    # every tab of a Browser.
    delegate = ("chrome/browser/ui/browser_web_contents_delegate/"
                "browser_web_contents_delegate.cc")
    insert_after(
        delegate,
        '#include "components/javascript_dialogs/tab_modal_dialog_manager.h"\n',
        '#include "chrome/browser/antidetect/automation/dialog_manager.h"\n',
        marker="antidetect/automation/dialog_manager.h",
    )
    replace_once(
        delegate,
        "    return interceptor;\n"
        "  }\n"
        "  return javascript_dialogs::TabModalDialogManager::FromWebContents(source);\n"
        "}\n",
        "    return interceptor;\n"
        "  }\n"
        "  // Antidetect LW: the automation dialog policy (browser-client D8).\n"
        "  return antidetect::AutomationDialogManagerOr(\n"
        "      source,\n"
        "      javascript_dialogs::TabModalDialogManager::FromWebContents(source));\n"
        "}\n",
        marker="antidetect::AutomationDialogManagerOr",
    )


def integrate_automation_tabs():
    # Agent-control spec 2.13 (D15 to D17). Every tab-scoped method resolves
    # its tab param to a tab, and each tab keeps its own replay, page focus
    # hold and armed file selection.
    for name in AUTOMATION_TAB_FILES + AUTOMATION_TAB_LIFETIME_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_TAB_FILES, AUTOMATION_DIALOG_FILES[-1])
    add_automation_sources(AUTOMATION_TAB_LIFETIME_FILES,
                           AUTOMATION_TAB_FILES[-1])


def integrate_automation_cookies():
    # Cookie-import-export spec 2.5 (D2). With --antidetect-cookie-import,
    # the browser writes the handoff cookies after PreBrowserStart and before
    # browser_creator_->Start, which runs session restore. The call spins a
    # RunLoop until the cookie store confirms every write, so the first
    # request of a restored tab carries the imported jar (engine/channel.md).
    for name in AUTOMATION_COOKIE_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_COOKIE_FILES,
                           AUTOMATION_TAB_LIFETIME_FILES[-1])
    insert_after(
        CHROME_MAIN,
        '#include "chrome/browser/chrome_browser_main.h"\n',
        '#include "chrome/browser/antidetect/automation/cookie_startup_import.h"\n',
        marker="antidetect/automation/cookie_startup_import.h",
    )
    insert_after(
        CHROME_MAIN,
        "  PreBrowserStart();\n",
        "#if !BUILDFLAG(IS_ANDROID)\n"
        "  antidetect::RunStartupCookieImport(profile);\n"
        "#endif\n",
        marker="antidetect::RunStartupCookieImport(profile)",
    )


def integrate_automation_load_extensions():
    # Extensions-marketplace spec 2.7 (D6, R10). loadExtensions gives each
    # folder to UnpackedInstaller::LoadFromCommandLine, the entry that
    # --load-extension uses. It needs no edit of a stock file.
    for name in AUTOMATION_LOAD_EXTENSIONS_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_LOAD_EXTENSIONS_FILES,
                           AUTOMATION_CAPTURE_FILES[-1])


def integrate_automation_extensions():
    # Extension-automation spec 2.2 to 2.8. The methods use stock extension
    # classes. Three stock edits: a toolbar popup that an agent opened ignores
    # the loss of focus (D6), as a popup under DevTools inspection does; the
    # chrome.permissions.request dialog shows through the held-prompt callback
    # (D11); and a context menu that an agent's right click opened goes to the
    # menu tools and never shows (D13).
    for name in AUTOMATION_EXTENSION_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_EXTENSION_FILES,
                           AUTOMATION_FRAMELESS_FILES[-1])
    insert_after(
        EXTENSION_POPUP,
        '#include "chrome/browser/ui/views/extensions/extension_popup.h"\n',
        '\n#include "chrome/browser/antidetect/automation/extension_surfaces.h"\n',
        marker="antidetect/automation/extension_surfaces.h",
    )
    insert_after(
        EXTENSION_POPUP,
        "void ExtensionPopup::CloseUnlessBlockedByInspectionOrJSDialog() {\n"
        "  if (!browser_ || !host_) {\n"
        "    return;\n"
        "  }\n",
        "\n"
        "  // Antidetect LW: a popup that an agent opened stays open\n"
        "  // (extension-automation spec D6).\n"
        "  if (antidetect::AgentKeepsPopupOpen(host_->host_contents())) {\n"
        "    return;\n"
        "  }\n",
        marker="antidetect::AgentKeepsPopupOpen",
    )
    insert_after(
        EXTENSION_INSTALL_PROMPT,
        '#include "chrome/browser/extensions/extension_install_prompt.h"\n',
        '\n#include "chrome/browser/antidetect/automation/extension_prompts.h"\n',
        marker="antidetect/automation/extension_prompts.h",
    )
    replace_once(
        EXTENSION_INSTALL_PROMPT,
        "  ShowDialog(std::move(done_callback), extension, nullptr,\n"
        "             std::move(custom_permissions), GetDefaultShowDialogCallback());\n",
        "  // Antidetect LW: an agent reads and answers the prompt\n"
        "  // (extension-automation spec D11).\n"
        "  const ShowDialogCallback show_dialog =\n"
        "      antidetect::HoldPermissionPrompt(*extension, *custom_permissions);\n"
        "  ShowDialog(std::move(done_callback), extension, nullptr,\n"
        "             std::move(custom_permissions), show_dialog);\n",
        marker="antidetect::HoldPermissionPrompt",
    )
    for delegate, header in (
            (VIEW_DELEGATE_VIEWS,
             '#include "chrome/browser/ui/views/tab_contents/'
             'chrome_web_contents_view_delegate_views.h"\n'),
            (VIEW_DELEGATE_MAC,
             '#import "chrome/browser/ui/views/tab_contents/'
             'chrome_web_contents_view_delegate_views_mac.h"\n')):
        insert_after(
            delegate,
            header,
            '\n#include "chrome/browser/antidetect/automation/extension_menus.h"\n',
            marker="antidetect/automation/extension_menus.h",
        )
        insert_after(
            delegate,
            "::ShowMenu(\n"
            "    std::unique_ptr<RenderViewContextMenuBase> menu) {\n",
            "  // Antidetect LW: the menu of an agent's right click goes to the\n"
            "  // menu tools (extension-automation spec D13).\n"
            "  if (antidetect::TakeAgentContextMenu(menu)) {\n"
            "    return;\n"
            "  }\n",
            marker="antidetect::TakeAgentContextMenu",
        )


def integrate_automation_extension_policy():
    # Extension-settings spec 2.3 (D3). setExtensionPolicy replaces the bundle
    # of the provider that integrate_extension_policy adds. It needs no edit
    # of a stock file.
    for name in AUTOMATION_EXTENSION_POLICY_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_EXTENSION_POLICY_FILES,
                           AUTOMATION_EXTENSION_FILES[-1])


def integrate_automation_profile_bar():
    # One-window spec 2.9 (D9, A6). The keys take a pre-target handler of
    # aura::Env, and on macOS an NSEvent local monitor, so they need no edit
    # of a stock file.
    for name in AUTOMATION_PROFILE_BAR_FILES + AUTOMATION_PROFILE_BAR_MAC_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_PROFILE_BAR_FILES,
                           AUTOMATION_EXTENSION_POLICY_FILES[-1])
    insert_after(
        AUTOMATION_BUILD,
        AUTOMATION_BUILD_MAC,
        "".join('      "//' + AUTOMATION_DIR + name + '",\n'
                for name in AUTOMATION_PROFILE_BAR_MAC_FILES),
        marker="//" + AUTOMATION_DIR + AUTOMATION_PROFILE_BAR_MAC_FILES[0],
    )
    revert_automation_window_group()
    one_window_integrate.integrate(sys.modules[__name__])
    integrate_automation_window_show()


def revert_automation_window_group():
    # One-window-in-engine spec D13. A build host reuses its integrated tree,
    # so the BUILD.gn lines of the window group go, and so do its copies.
    for name in REMOVED_WINDOW_GROUP_FILES:
        revert_edit(AUTOMATION_BUILD,
                    '\n    "//' + AUTOMATION_DIR + name + '",\n', "\n")
    for name in REMOVED_WINDOW_GROUP_MAC_FILES:
        revert_edit(AUTOMATION_BUILD,
                    '\n      "//' + AUTOMATION_DIR + name + '",\n', "\n")
    revert_edit(AUTOMATION_BUILD, REMOVED_WINDOW_GROUP_X11_DEPS, "")
    for name in REMOVED_WINDOW_GROUP_FILES + REMOVED_WINDOW_GROUP_MAC_FILES:
        path = os.path.join(SRC, AUTOMATION_DIR + name)
        if os.path.isfile(path):
            os.remove(path)
            print("removed " + AUTOMATION_DIR + name)


def integrate_automation_window_show():
    # One-window-in-engine spec 2.4. The memory watches the browser windows
    # itself, so it needs no edit of a stock file.
    for name in AUTOMATION_WINDOW_SHOW_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_WINDOW_SHOW_FILES,
                           AUTOMATION_PROFILE_BAR_FILES[-1])


PROXY_ROUTE_KEYS = "content/browser/antidetect/proxy_route_keys"
PROXY_ROUTES_INCLUDE = '#include "net/antidetect/proxy_routes.h"\n'
PROXY_ROUTE_TABLE_INCLUDE = '#include "net/antidetect/proxy_route_table.h"\n'
TAB_PROXY_RULE = "chrome/browser/antidetect/tab_proxy_rule"
DOWNLOAD_RULE = "content/browser/antidetect/download_rule"
NEW_TOKEN = "base::UnguessableToken::Create()"
NOOP_ID = "network::GetNoOpNetworkRestrictionsId()"


def replace_each(rel, old, new, marker, times):
    # replace_once for a text that the file holds `times` times.
    path = os.path.join(SRC, rel)
    if not os.path.isfile(path):
        return fail("target missing: " + rel, rel, "replace_each", marker, "target missing", old)
    text = read(path)
    if marker in text:
        print("skip (already integrated): " + rel)
        return
    count = text.count(old)
    if count != times:
        return fail(f"replace anchor found {count} times, not {times}, in {rel}: {old!r}",
                    rel, "replace_each", marker, f"anchor found {count} times, not {times}", old)
    write(path, text.replace(old, new))
    print("edited " + rel)


def include_after_own_header(rel, include):
    # The include goes after the own header of a source file.
    insert_after(rel, '#include "' + rel.replace(".cc", ".h") + '"\n', "\n" + include,
                 marker=include)


def include_route_keys(rel):
    include_after_own_header(rel, '#include "' + PROXY_ROUTE_KEYS + '.h"\n')


def integrate_proxy_routes():
    # Tab-and-domain-proxy spec 2.4 to 2.6 and 2.10. A request names its tab
    # with the network restrictions id, which Chromium already carries from
    # each frame, worker, WebSocket, WebTransport, preconnect and host lookup
    # to the network service. The browser process puts a route key in that id
    # (net/antidetect/proxy_routes.h), so no request interface changes. The
    # network service holds the table for all its network contexts, and
    # HttpStreamFactory asks it in place of the proxy resolution.
    integrate_proxy_routes_net()
    integrate_proxy_routes_network_service()
    integrate_proxy_routes_network_context()
    integrate_proxy_routes_webrtc_sockets()
    integrate_proxy_routes_cert_fetches()
    integrate_proxy_routes_frames()
    integrate_proxy_routes_browser_requests()
    integrate_proxy_routes_payments()
    integrate_proxy_routes_downloads()
    integrate_proxy_routes_workers()
    integrate_proxy_routes_web_contents()
    integrate_proxy_routes_opened_pages()
    integrate_proxy_routes_chrome()
    integrate_proxy_routes_session()
    integrate_proxy_routes_tab_menu()


def integrate_proxy_routes_net():
    # The table, and the route key of a request from URLRequest to the proxy
    # step of its stream.
    for name in ("proxy_route_table.cc", "proxy_route_table.h", "proxy_routes.cc",
                 "proxy_routes.h"):
        copy_override("net/antidetect/" + name, "net/antidetect/" + name)
    insert_after(
        "net/BUILD.gn",
        'component("net") {\n  sources = [\n',
        '    "antidetect/proxy_route_table.cc",\n'
        '    "antidetect/proxy_route_table.h",\n'
        '    "antidetect/proxy_routes.cc",\n'
        '    "antidetect/proxy_routes.h",\n',
        marker='"antidetect/proxy_route_table.cc"',
    )
    for rel, indent in (("net/http/http_request_info.h", "  "),
                        ("net/http/http_stream_factory.h", "    ")):
        insert_after(rel, '#include "base/memory/raw_ptr.h"\n', PROXY_ROUTE_TABLE_INCLUDE,
                     marker=PROXY_ROUTE_TABLE_INCLUDE)
        insert_after(
            rel,
            "handles::NetworkHandle target_network = handles::kInvalidNetworkHandle;\n",
            "\n" + indent + "// Antidetect LW: the tab or the worker of the request.\n"
            + indent + "antidetect::RouteKey antidetect_route_key;\n",
            marker="antidetect::RouteKey antidetect_route_key",
        )
    replace_once(
        "net/http/http_stream_factory.cc",
        "      target_network(http_request_info.target_network) {}\n",
        "      target_network(http_request_info.target_network),\n"
        "      antidetect_route_key(http_request_info.antidetect_route_key) {}\n",
        marker="antidetect_route_key(http_request_info.antidetect_route_key)",
    )
    url_request = "net/url_request/url_request"
    insert_after(url_request + ".h", '#include "base/values.h"\n',
                 PROXY_ROUTE_TABLE_INCLUDE, marker=PROXY_ROUTE_TABLE_INCLUDE)
    insert_after(
        url_request + ".h",
        "  void set_is_shared_resource(bool value) { is_shared_resource_ = value; }\n",
        "\n"
        "  // Antidetect LW: the tab or the worker of the request.\n"
        "  const antidetect::RouteKey& antidetect_route_key() const {\n"
        "    return antidetect_route_key_;\n"
        "  }\n"
        "  void set_antidetect_route_key(const antidetect::RouteKey& key) {\n"
        "    antidetect_route_key_ = key;\n"
        "  }\n",
        marker="void set_antidetect_route_key(",
    )
    insert_after(
        url_request + ".h",
        "  bool is_shared_resource_ = false;\n",
        "  antidetect::RouteKey antidetect_route_key_;\n",
        marker="antidetect::RouteKey antidetect_route_key_;",
    )
    insert_after(
        url_request + "_http_job.cc",
        "  request_info_.target_network = request_->target_network();\n",
        "  request_info_.antidetect_route_key = request_->antidetect_route_key();\n",
        marker="request_info_.antidetect_route_key",
    )
    job_controller = "net/http/http_stream_factory_job_controller.cc"
    include_after_own_header(job_controller, PROXY_ROUTES_INCLUDE)
    replace_once(
        job_controller,
        "  CompletionOnceCallback io_callback =\n"
        "      base::BindOnce(&JobController::OnIOComplete, base::Unretained(this));\n"
        "  return session_->proxy_resolution_service()->ResolveProxy(\n",
        "  // Antidetect LW: a proxy rule takes the place of the whole resolution, so\n"
        "  // no launch proxy, no extension proxy setting, no loopback bypass and no\n"
        "  // fallback list applies (tab-and-domain-proxy spec D1, D6).\n"
        "  if (std::optional<Error> routed = antidetect::ProxyRoutes::Get().Apply(\n"
        "          request_info_.url.host(), request_info_.antidetect_route_key,\n"
        "          /*prefetch=*/(request_info_.load_flags & LOAD_PREFETCH) != 0,\n"
        "          &proxy_info_)) {\n"
        "    // The fetch of a certificate that the server names has no tab, so it\n"
        "    // would go out of the launch route.\n"
        "    request_info_.load_flags |= LOAD_DISABLE_CERT_NETWORK_FETCHES;\n"
        "    return *routed;\n"
        "  }\n"
        "\n"
        "  CompletionOnceCallback io_callback =\n"
        "      base::BindOnce(&JobController::OnIOComplete, base::Unretained(this));\n"
        "  return session_->proxy_resolution_service()->ResolveProxy(\n",
        marker="antidetect::ProxyRoutes::Get().Apply(",
    )
    # The route is known after the copy of the request, and it sets a load flag.
    replace_once(
        "net/http/http_stream_factory_job_controller.h",
        "  const StreamRequestInfo request_info_;\n",
        "  StreamRequestInfo request_info_;  // Antidetect LW: not const.\n",
        marker="StreamRequestInfo request_info_;  // Antidetect LW: not const.",
    )
    # Network Error Logging uploads go out of the launch proxy later, so a
    # request of a tab with a rule makes no report (spec 2.5).
    transaction = "net/http/http_network_transaction"
    include_after_own_header(transaction + ".cc", PROXY_ROUTES_INCLUDE)
    insert_after(
        transaction + ".h",
        "  int request_reporting_upload_depth_ = 0;\n",
        "  // Antidetect LW: true for a request of a tab with a proxy rule.\n"
        "  bool antidetect_mutes_reports_ = false;\n",
        marker="antidetect_mutes_reports_",
    )
    insert_after(
        transaction + ".cc",
        "  request_reporting_upload_depth_ = request_->reporting_upload_depth;\n",
        "  antidetect_mutes_reports_ =\n"
        "      antidetect::ProxyRoutes::Get().table().KeyRuleOf(\n"
        "          request_->antidetect_route_key) != 0;\n",
        marker="antidetect_mutes_reports_ =",
    )
    insert_after(
        transaction + ".cc",
        "  network_error_logging_report_generated_ = true;\n",
        "\n"
        "  // Antidetect LW: the upload would show the address of the launch proxy.\n"
        "  if (antidetect_mutes_reports_) {\n"
        "    return;\n"
        "  }\n",
        marker="if (antidetect_mutes_reports_)",
    )


def integrate_proxy_routes_network_service():
    # setProxyRoutes and setTabProxy reach the network service as one message
    # with the whole state. The bodies of the new methods sit in the override.
    copy_override("services/network/antidetect/proxy_route_changes.cc",
                  "services/network/antidetect/proxy_route_changes.cc")
    insert_after(
        "services/network/BUILD.gn",
        'component("network_service") {\n  sources = [\n',
        '    "antidetect/proxy_route_changes.cc",\n',
        marker='"antidetect/proxy_route_changes.cc"',
    )
    service_mojom = "services/network/public/mojom/network_service.mojom"
    insert_after(
        service_mojom,
        "  bool basic_over_http_enabled = true;\n"
        "};\n",
        "\n"
        "// Antidetect LW: one domain of a proxy rule.\n"
        "struct AntidetectProxyDomain {\n"
        "  string domain;\n"
        "  uint32 rule;\n"
        "};\n"
        "\n"
        "// Antidetect LW: the rule of a tab or of a worker, and the count of its\n"
        "// changes. A closed tab keeps its rule for its late requests.\n"
        "struct AntidetectProxyKey {\n"
        "  int32 key;\n"
        "  uint32 epoch;\n"
        "  uint32 rule;\n"
        "  bool open;\n"
        "};\n"
        "\n"
        "// Antidetect LW: the proxy rules of the browser (tab-and-domain-proxy spec\n"
        "// 2.4). A rule is a number that the browser process gives to a rule id.\n"
        "struct AntidetectProxyRoutes {\n"
        "  // The port of each rule on 127.0.0.1. A rule with no port is missing.\n"
        "  map<uint32, uint16> ports;\n"
        "  array<AntidetectProxyDomain> domains;\n"
        "  array<AntidetectProxyKey> keys;\n"
        "  // The pages that send no report.\n"
        "  array<mojo_base.mojom.UnguessableToken> muted_reporting_sources;\n"
        "};\n",
        marker="struct AntidetectProxyRoutes",
    )
    insert_after(
        service_mojom,
        "  // Sets the parameters and initializes the service.\n"
        "  SetParams(NetworkServiceParams params);\n",
        "\n"
        "  // Antidetect LW: replaces the proxy rules. The answer comes once each open\n"
        "  // connection whose route changed has ended.\n"
        "  SetAntidetectProxyRoutes(AntidetectProxyRoutes routes) => ();\n",
        marker="SetAntidetectProxyRoutes(",
    )
    insert_after(
        "services/network/network_service.h",
        "  void SetSSLKeyLogFile(base::File file) override;\n",
        "  void SetAntidetectProxyRoutes(\n"
        "      mojom::AntidetectProxyRoutesPtr routes,\n"
        "      SetAntidetectProxyRoutesCallback callback) override;\n",
        marker="SetAntidetectProxyRoutes(",
    )
    loader_util = "services/network/url_loader_util.cc"
    include_after_own_header(loader_util, PROXY_ROUTES_INCLUDE)
    insert_after(
        loader_util,
        "          ? net::DeviceBoundSessionMode::kAllowed\n"
        "          : net::DeviceBoundSessionMode::kDisabled);\n",
        "\n"
        "  // Antidetect LW: the tab or the worker of the request. The registration\n"
        "  // and the refresh of a device bound session name no tab, so they would show\n"
        "  // the site another address than the tab does.\n"
        "  const net::antidetect::RouteKey antidetect_route_key =\n"
        "      net::antidetect::RouteKeyOf(factory_params.network_restrictions_id);\n"
        "  url_request.set_antidetect_route_key(antidetect_route_key);\n"
        "  if (net::antidetect::ProxyRoutes::Get().table().KeyRuleOf(\n"
        "          antidetect_route_key) != 0) {\n"
        "    url_request.set_device_bound_session_mode(\n"
        "        net::DeviceBoundSessionMode::kDisabled);\n"
        "  }\n",
        marker="url_request.set_antidetect_route_key(",
    )
    insert_after(
        "services/network/url_loader.h",
        "  // Gets the URLLoader associated with this request.\n"
        "  static URLLoader* ForRequest(const net::URLRequest& request);\n",
        "\n"
        "  // Antidetect LW: ends the load, whose proxy route changed, with `error`.\n"
        "  void AntidetectEnd(int error) { NotifyCompleted(error); }\n"
        "  base::WeakPtr<URLLoader> AntidetectWeakPtr() {\n"
        "    return weak_ptr_factory_.GetWeakPtr();\n"
        "  }\n",
        marker="void AntidetectEnd(int error)",
    )
    # A WebSocket outlives its URLRequest, so it keeps its own key.
    websocket = "services/network/websocket"
    insert_after(websocket + ".h", '#include "mojo/public/cpp/bindings/remote.h"\n',
                 PROXY_ROUTE_TABLE_INCLUDE, marker=PROXY_ROUTE_TABLE_INCLUDE)
    insert_after(websocket + ".h", "#include <string>\n", "#include <string_view>\n",
                 marker="#include <string_view>\n")
    replace_once(
        websocket + ".h",
        "      mojom::IPAddressSpace required_ip_address_space,\n"
        "      net::handles::NetworkHandle target_network);\n",
        "      mojom::IPAddressSpace required_ip_address_space,\n"
        "      net::handles::NetworkHandle target_network,\n"
        "      const net::antidetect::RouteKey& antidetect_route_key);\n",
        marker="const net::antidetect::RouteKey& antidetect_route_key);",
    )
    insert_after(
        websocket + ".h",
        "  ~WebSocket() override;\n",
        "\n"
        "  // Antidetect LW: the proxy route of the connection, and its end once that\n"
        "  // route changed. AntidetectEnd() deletes this.\n"
        "  std::string_view antidetect_host() const { return url_.host(); }\n"
        "  const net::antidetect::RouteKey& antidetect_route_key() const {\n"
        "    return antidetect_route_key_;\n"
        "  }\n"
        "  void AntidetectEnd() { Reset(); }\n",
        marker="void AntidetectEnd()",
    )
    insert_after(
        websocket + ".h",
        "  const net::handles::NetworkHandle target_network_ =\n"
        "      net::handles::kInvalidNetworkHandle;\n",
        "\n"
        "  const net::antidetect::RouteKey antidetect_route_key_;\n",
        marker="const net::antidetect::RouteKey antidetect_route_key_;",
    )
    replace_once(
        websocket + ".cc",
        "    mojom::IPAddressSpace required_ip_address_space,\n"
        "    net::handles::NetworkHandle target_network)\n",
        "    mojom::IPAddressSpace required_ip_address_space,\n"
        "    net::handles::NetworkHandle target_network,\n"
        "    const net::antidetect::RouteKey& antidetect_route_key)\n",
        marker="const net::antidetect::RouteKey& antidetect_route_key)",
    )
    insert_after(
        websocket + ".cc",
        "      target_network_(target_network),\n",
        "      antidetect_route_key_(antidetect_route_key),\n",
        marker="antidetect_route_key_(antidetect_route_key)",
    )
    insert_after(
        websocket + ".cc",
        "  url_request->SetUserData(WebSocket::kUserDataKey,\n"
        "                           std::make_unique<UnownedPointer>(impl_));\n",
        "  url_request->set_antidetect_route_key(impl_->antidetect_route_key_);\n",
        marker="url_request->set_antidetect_route_key(",
    )
    insert_after(
        websocket + "_factory.h",
        "  // Removes and deletes |impl|.\n"
        "  void Remove(WebSocket* impl);\n",
        "\n"
        "  // Antidetect LW: ends each connection whose proxy route differs from the\n"
        "  // one in `before`.\n"
        "  void AntidetectEndChangedRoutes(\n"
        "      const net::antidetect::ProxyRouteTable& before);\n",
        marker="AntidetectEndChangedRoutes(",
    )
    include_after_own_header(websocket + "_factory.cc", PROXY_ROUTES_INCLUDE)
    replace_once(
        websocket + "_factory.cc",
        "      target_address_space, target_network));\n",
        "      target_address_space, target_network,\n"
        "      net::antidetect::RouteKeyOf(network_restrictions_id)));\n",
        marker="net::antidetect::RouteKeyOf(network_restrictions_id)",
    )


def integrate_proxy_routes_network_context():
    context = "services/network/network_context"
    insert_after(context + ".h", '#include "mojo/public/cpp/bindings/unique_receiver_set.h"\n',
                 PROXY_ROUTE_TABLE_INCLUDE, marker=PROXY_ROUTE_TABLE_INCLUDE)
    insert_after(
        context + ".h",
        "  net::URLRequestContext* url_request_context() { return url_request_context_; }\n",
        "\n"
        "  // Antidetect LW: ends each open load, WebSocket, WebTransport and WebRTC\n"
        "  // socket whose proxy route differs from the one in `before`.\n"
        "  void AntidetectEndChangedRoutes(\n"
        "      const net::antidetect::ProxyRouteTable& before);\n",
        marker="AntidetectEndChangedRoutes(",
    )
    include_after_own_header(context + ".cc", PROXY_ROUTES_INCLUDE)
    insert_after(
        context + ".cc",
        "void NetworkContext::QueueReportInternal(\n"
        "    const std::string& type,\n"
        "    const std::string& group,\n"
        "    const GURL& url,\n"
        "    const std::optional<base::UnguessableToken>& reporting_source,\n"
        "    const net::NetworkAnonymizationKey& network_anonymization_key,\n"
        "    base::DictValue body,\n"
        "    net::ReportingTargetType target_type) {\n",
        "  // Antidetect LW: the upload of a report names no tab, so it would show the\n"
        "  // address of the launch proxy (tab-and-domain-proxy spec 2.5).\n"
        "  if (net::antidetect::ProxyRoutes::Get().MutesReport(reporting_source)) {\n"
        "    return;\n"
        "  }\n"
        "\n",
        marker=".MutesReport(reporting_source)",
    )
    # A lookup of a host that a rule relay resolves would show the host to the
    # local resolver.
    replace_once(
        context + ".cc",
        "  if (optional_parameters && optional_parameters->direct_only) {\n",
        "  // Antidetect LW: the relay of a rule resolves the hosts of its route. A DNS\n"
        "  // prefetch of an unknown tab does not start while a tab has a rule.\n"
        "  const net::antidetect::ProxyRoutes& antidetect_routes =\n"
        "      net::antidetect::ProxyRoutes::Get();\n"
        "  const net::antidetect::RouteKey antidetect_route_key =\n"
        "      net::antidetect::RouteKeyOf(\n"
        "          optional_parameters ? optional_parameters->network_restrictions_id\n"
        "                              : std::nullopt);\n"
        "  if (antidetect_routes.table()\n"
        "          .Resolve(url.host(), antidetect_route_key)\n"
        "          .routed() ||\n"
        "      (optional_parameters && optional_parameters->is_speculative &&\n"
        "       !antidetect_routes.AllowsSpeculative(url.host(),\n"
        "                                            antidetect_route_key))) {\n"
        "    mojo::Remote<mojom::ResolveHostClient> remote_response_client(\n"
        "        std::move(response_client));\n"
        "    remote_response_client->OnComplete(\n"
        "        net::ERR_DNS_DIRECT_ONLY,\n"
        "        net::ResolveErrorInfo(net::ERR_DNS_DIRECT_ONLY),\n"
        "        /*resolved_addresses=*/{},\n"
        "        /*alternative_endpoints=*/{});\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  if (optional_parameters && optional_parameters->direct_only) {\n",
        marker="antidetect_routes.AllowsSpeculative(",
    )
    replace_once(
        context + ".cc",
        "          network_restrictions_id, url, network_anonymization_key)) {\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  std::string user_agent;\n",
        "          network_restrictions_id, url, network_anonymization_key)) {\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  // Antidetect LW: the preconnect takes the route of its request, or does\n"
        "  // not start (tab-and-domain-proxy spec 2.5).\n"
        "  const net::antidetect::RouteKey antidetect_route_key =\n"
        "      net::antidetect::RouteKeyOf(network_restrictions_id);\n"
        "  if (!net::antidetect::ProxyRoutes::Get().AllowsSpeculative(\n"
        "          url.host(), antidetect_route_key)) {\n"
        "    return;\n"
        "  }\n"
        "\n"
        "  std::string user_agent;\n",
        marker="net::antidetect::ProxyRoutes::Get().AllowsSpeculative(",
    )
    insert_after(
        context + ".cc",
        "  request_info.traffic_annotation = traffic_annotation;\n",
        "  request_info.antidetect_route_key = antidetect_route_key;\n",
        marker="request_info.antidetect_route_key",
    )
    # A rule relay carries no UDP, so a WebTransport session of a route fails as
    # it does with a launch proxy.
    web_transport = "services/network/web_transport.h"
    insert_after(web_transport, '#include "mojo/public/cpp/bindings/remote.h"\n',
                 PROXY_ROUTE_TABLE_INCLUDE, marker=PROXY_ROUTE_TABLE_INCLUDE)
    insert_after(
        web_transport,
        "  void NetworkConditionsUpdated(\n"
        "      const base::UnguessableToken& throttling_profile_id);\n",
        "\n"
        "  // Antidetect LW: the tab or the worker of the session, and the end of the\n"
        "  // session once a proxy rule takes its route.\n"
        "  void set_antidetect_route_key(const net::antidetect::RouteKey& key) {\n"
        "    antidetect_route_key_ = key;\n"
        "  }\n"
        "  void AntidetectEndIfRouted();\n",
        marker="void AntidetectEndIfRouted();",
    )
    insert_after(
        web_transport,
        "  const raw_ptr<NetworkContext> context_;  // outlives |this|.\n",
        "  net::antidetect::RouteKey antidetect_route_key_;\n",
        marker="net::antidetect::RouteKey antidetect_route_key_;",
    )
    replace_once(
        context + ".cc",
        "  web_transports_.insert(std::make_unique<WebTransport>(\n",
        "  // Antidetect LW: QUIC has no way through the relay of a proxy rule.\n"
        "  const net::antidetect::RouteKey antidetect_route_key =\n"
        "      net::antidetect::RouteKeyOf(network_restrictions_id);\n"
        "  if (net::antidetect::ProxyRoutes::Get()\n"
        "          .table()\n"
        "          .Resolve(url.host(), antidetect_route_key)\n"
        "          .routed()) {\n"
        "    mojo::Remote<mojom::WebTransportHandshakeClient> remote_handshake_client(\n"
        "        std::move(pending_handshake_client));\n"
        "    remote_handshake_client->OnHandshakeFailed(\n"
        "        net::WebTransportError(net::ERR_TUNNEL_CONNECTION_FAILED));\n"
        "    return;\n"
        "  }\n"
        "  auto antidetect_session = std::make_unique<WebTransport>(\n",
        marker="auto antidetect_session = std::make_unique<WebTransport>(",
    )
    replace_once(
        context + ".cc",
        "      std::move(pending_handshake_client),\n"
        "      std::move(url_loader_network_observer),\n"
        "      std::move(client_security_state)));\n"
        "}\n",
        "      std::move(pending_handshake_client),\n"
        "      std::move(url_loader_network_observer),\n"
        "      std::move(client_security_state));\n"
        "  antidetect_session->set_antidetect_route_key(antidetect_route_key);\n"
        "  web_transports_.insert(std::move(antidetect_session));\n"
        "}\n",
        marker="web_transports_.insert(std::move(antidetect_session))",
    )


def integrate_proxy_routes_webrtc_sockets():
    # Spec 2.5: the WebRTC sockets of a page take the rule of the page's own
    # domain, then the tab. The network service refuses UDP for such a page, so
    # a renderer with an old policy sends no packet either.
    context = "services/network/network_context"
    context_mojom = "services/network/public/mojom/network_context.mojom"
    insert_after(
        context_mojom,
        "struct IdAndAllowlistedPatterns {\n"
        "  mojo_base.mojom.UnguessableToken network_restrictions_id;\n"
        "  ConnectionAllowlists allowlists;\n"
        "};\n",
        "\n"
        "// Antidetect LW: the page of a P2PSocketManager, for its proxy rule.\n"
        "struct AntidetectP2PRoute {\n"
        "  // The host of the main frame.\n"
        "  string page_host;\n"
        "  // Names the tab (net/antidetect/proxy_routes.h).\n"
        "  mojo_base.mojom.UnguessableToken route_token;\n"
        "};\n",
        marker="struct AntidetectP2PRoute",
    )
    replace_once(
        context_mojom,
        "      pending_receiver<P2PTrustedSocketManager> trusted_socket_manager,\n"
        "      pending_receiver<P2PSocketManager> socket_manager);\n",
        "      pending_receiver<P2PTrustedSocketManager> trusted_socket_manager,\n"
        "      pending_receiver<P2PSocketManager> socket_manager,\n"
        "      AntidetectP2PRoute? antidetect_route);\n",
        marker="AntidetectP2PRoute? antidetect_route",
    )
    replace_once(
        context + ".h",
        "      mojo::PendingReceiver<mojom::P2PSocketManager> socket_manager_receiver)\n"
        "      override;\n",
        "      mojo::PendingReceiver<mojom::P2PSocketManager> socket_manager_receiver,\n"
        "      mojom::AntidetectP2PRoutePtr antidetect_route) override;\n",
        marker="mojom::AntidetectP2PRoutePtr antidetect_route",
    )
    replace_once(
        context + ".cc",
        "    mojo::PendingReceiver<mojom::P2PSocketManager> socket_manager_receiver) {\n",
        "    mojo::PendingReceiver<mojom::P2PSocketManager> socket_manager_receiver,\n"
        "    mojom::AntidetectP2PRoutePtr antidetect_route) {\n",
        marker="mojom::AntidetectP2PRoutePtr antidetect_route",
    )
    replace_once(
        context + ".cc",
        "  socket_managers_[socket_manager.get()] = std::move(socket_manager);\n",
        "  if (antidetect_route) {\n"
        "    socket_manager->AntidetectSetPage(\n"
        "        antidetect_route->page_host,\n"
        "        net::antidetect::RouteKeyOf(antidetect_route->route_token));\n"
        "  }\n"
        "  socket_managers_[socket_manager.get()] = std::move(socket_manager);\n",
        marker="socket_manager->AntidetectSetPage(",
    )
    manager = "services/network/p2p/socket_manager"
    insert_after(manager + ".h", '#include "mojo/public/cpp/bindings/remote.h"\n',
                 PROXY_ROUTE_TABLE_INCLUDE, marker=PROXY_ROUTE_TABLE_INCLUDE)
    insert_after(
        manager + ".h",
        "  ~P2PSocketManager() override;\n",
        "\n"
        "  // Antidetect LW: the page of the sockets, set before the first message of\n"
        "  // the renderer, and the end of the sockets once the route of the page\n"
        "  // differs from the one in `before`.\n"
        "  void AntidetectSetPage(std::string page_host,\n"
        "                         const net::antidetect::RouteKey& key);\n"
        "  void AntidetectEndChangedRoutes(\n"
        "      const net::antidetect::ProxyRouteTable& before);\n",
        marker="void AntidetectSetPage(",
    )
    insert_after(
        manager + ".h",
        "  static net::NetworkInterfaceList DoGetNetworkList();\n",
        "\n"
        "  // Antidetect LW: true while a proxy rule takes the route of the page.\n"
        "  bool AntidetectRouted() const;\n",
        marker="bool AntidetectRouted() const;",
    )
    insert_after(
        manager + ".h",
        "  const net::NetworkAnonymizationKey network_anonymization_key_;\n",
        "  std::string antidetect_page_host_;\n"
        "  net::antidetect::RouteKey antidetect_route_key_;\n",
        marker="std::string antidetect_page_host_;",
    )
    insert_after(
        manager + ".cc",
        "    bool enable_mdns,\n"
        "    mojom::P2PSocketManager::GetHostAddressCallback callback) {\n",
        "  // Antidetect LW: no local lookup for a page with a route. TURN over TCP\n"
        "  // then gives the host name to the proxy.\n"
        "  if (AntidetectRouted()) {\n"
        "    std::move(callback).Run(net::IPAddressList());\n"
        "    return;\n"
        "  }\n",
        marker="// Antidetect LW: no local lookup for a page with a route.",
    )
    insert_after(
        manager + ".cc",
        "    mojo::PendingRemote<mojom::P2PSocketClient> client,\n"
        "    mojo::PendingReceiver<mojom::P2PSocket> receiver) {\n",
        "  // Antidetect LW: a page with a route sends no UDP past its proxy. The\n"
        "  // closed pipes fail the socket in the renderer.\n"
        "  if (type == P2P_SOCKET_UDP && AntidetectRouted()) {\n"
        "    return;\n"
        "  }\n",
        marker="type == P2P_SOCKET_UDP && AntidetectRouted()",
    )
    insert_after(
        manager + ".cc",
        "        std::make_unique<ProxyResolvingClientSocketFactory>(\n"
        "            url_request_context_);\n",
        "    proxy_resolving_socket_factory_->AntidetectSetPage(antidetect_page_host_,\n"
        "                                                       antidetect_route_key_);\n",
        marker="proxy_resolving_socket_factory_->AntidetectSetPage(",
    )
    # The other users of this socket, such as GCM, take a domain rule by the
    # host of their URL.
    socket = "services/network/proxy_resolving_client_socket"
    for header in (socket + ".h", socket + "_factory.h"):
        insert_after(header, "#include <memory>\n",
                     "#include <optional>\n#include <string>\n",
                     marker="#include <optional>")
    insert_after(socket + ".h", '#include "base/memory/weak_ptr.h"\n',
                 PROXY_ROUTE_TABLE_INCLUDE, marker=PROXY_ROUTE_TABLE_INCLUDE)
    insert_after(
        socket + ".h",
        "  ~ProxyResolvingClientSocket() override;\n",
        "\n"
        "  // Antidetect LW: the socket takes the proxy rule of a page, not the rule\n"
        "  // of its own host.\n"
        "  void AntidetectSetPage(const std::string& page_host,\n"
        "                         const net::antidetect::RouteKey& key) {\n"
        "    antidetect_page_host_ = page_host;\n"
        "    antidetect_route_key_ = key;\n"
        "  }\n",
        marker="void AntidetectSetPage(",
    )
    insert_after(
        socket + ".h",
        "  const GURL url_;\n",
        "  std::optional<std::string> antidetect_page_host_;\n"
        "  net::antidetect::RouteKey antidetect_route_key_;\n"
        "  bool antidetect_routed_ = false;\n",
        marker="std::optional<std::string> antidetect_page_host_;",
    )
    include_after_own_header(socket + ".cc", PROXY_ROUTES_INCLUDE)
    insert_after(
        socket + ".cc",
        "  next_state_ = STATE_PROXY_RESOLVE_COMPLETE;\n",
        "  // Antidetect LW: a proxy rule takes the place of the whole resolution.\n"
        "  if (std::optional<net::Error> routed =\n"
        "          net::antidetect::ProxyRoutes::Get().Apply(\n"
        "              antidetect_page_host_ ? std::string_view(*antidetect_page_host_)\n"
        "                                    : url_.host(),\n"
        "              antidetect_route_key_, /*prefetch=*/false, &proxy_info_)) {\n"
        "    antidetect_routed_ = true;\n"
        "    return *routed;\n"
        "  }\n",
        marker="net::antidetect::ProxyRoutes::Get().Apply(",
    )
    insert_after(socket + "_factory.h", '#include "base/memory/raw_ptr.h"\n',
                 PROXY_ROUTE_TABLE_INCLUDE, marker=PROXY_ROUTE_TABLE_INCLUDE)
    insert_after(
        socket + "_factory.h",
        "  ~ProxyResolvingClientSocketFactory();\n",
        "\n"
        "  // Antidetect LW: each later socket takes the proxy rule of this page.\n"
        "  void AntidetectSetPage(const std::string& page_host,\n"
        "                         const net::antidetect::RouteKey& key) {\n"
        "    antidetect_page_host_ = page_host;\n"
        "    antidetect_route_key_ = key;\n"
        "  }\n",
        marker="void AntidetectSetPage(",
    )
    insert_after(
        socket + "_factory.h",
        "  raw_ptr<net::URLRequestContext> request_context_;\n",
        "  std::optional<std::string> antidetect_page_host_;\n"
        "  net::antidetect::RouteKey antidetect_route_key_;\n",
        marker="std::optional<std::string> antidetect_page_host_;",
    )
    replace_once(
        socket + "_factory.cc",
        "  return std::make_unique<ProxyResolvingClientSocket>(\n"
        "      network_session_.get(), common_connect_job_params_.get(), url,\n"
        "      network_anonymization_key, use_tls, connect_job_factory_.get());\n",
        "  auto socket = std::make_unique<ProxyResolvingClientSocket>(\n"
        "      network_session_.get(), common_connect_job_params_.get(), url,\n"
        "      network_anonymization_key, use_tls, connect_job_factory_.get());\n"
        "  if (antidetect_page_host_) {\n"
        "    socket->AntidetectSetPage(*antidetect_page_host_, antidetect_route_key_);\n"
        "  }\n"
        "  return socket;\n",
        marker="socket->AntidetectSetPage(",
    )
    dispatcher = "content/browser/renderer_host/p2p/socket_dispatcher_host.cc"
    include_route_keys(dispatcher)
    replace_once(
        dispatcher,
        "      pending_trusted_socket_manager.InitWithNewPipeAndPassReceiver(),\n"
        "      std::move(receiver));\n",
        "      pending_trusted_socket_manager.InitWithNewPipeAndPassReceiver(),\n"
        "      std::move(receiver), AntidetectP2PRouteOf(render_frame_host_id));\n",
        marker="AntidetectP2PRouteOf(render_frame_host_id)",
    )


def integrate_proxy_routes_cert_fetches():
    # A server can name the URL of an issuer certificate. CertNetFetcher loads it
    # with no tab, so the launch route would show the site its address. The HTTP
    # half sets a load flag in HttpStreamFactory (integrate_proxy_routes_net).
    # This is the TLS socket of TURN, and a signed exchange, whose check names no
    # tab: no such fetch runs while a rule exists.
    socket = "services/network/proxy_resolving_client_socket.cc"
    insert_after(socket, '#include "net/traffic_annotation/network_traffic_annotation.h"\n',
                 '#include "url/scheme_host_port.h"\n#include "url/url_constants.h"\n',
                 marker='#include "url/scheme_host_port.h"')
    replace_once(
        socket,
        "  connect_job_ = connect_job_factory_->CreateConnectJob(\n"
        "      use_tls_, net::HostPortPair::FromURL(url_), proxy_info_.proxy_chain(),\n",
        "  // Antidetect LW: the stock overload below cannot turn off the fetch of a\n"
        "  // certificate that the server names. That fetch takes the launch route.\n"
        "  if (antidetect_routed_ && use_tls_) {\n"
        "    connect_job_ = connect_job_factory_->CreateConnectJob(\n"
        "        url::SchemeHostPort(url::kHttpsScheme, url_.host(),\n"
        "                            url_.EffectiveIntPort()),\n"
        "        proxy_info_.proxy_chain(), proxy_annotation_tag,\n"
        "        /*allowed_bad_certs=*/{}, net::ConnectJobFactory::AlpnMode::kDisabled,\n"
        "        /*force_tunnel=*/true, net::PRIVACY_MODE_DISABLED,\n"
        "        net::OnHostResolutionCallback(), net::MAXIMUM_PRIORITY,\n"
        "        net::SocketTag(), network_anonymization_key_,\n"
        "        net::SecureDnsPolicy::kAllow,\n"
        "        /*disable_cert_network_fetches=*/true, common_connect_job_params_,\n"
        "        net::handles::kInvalidNetworkHandle, this);\n"
        "    return connect_job_->Connect();\n"
        "  }\n"
        "\n"
        "  connect_job_ = connect_job_factory_->CreateConnectJob(\n"
        "      use_tls_, net::HostPortPair::FromURL(url_), proxy_info_.proxy_chain(),\n",
        marker="if (antidetect_routed_ && use_tls_) {",
    )
    insert_after(
        "services/network/network_context.cc",
        "      flags = net::CertVerifier::VERIFY_SXG_CT_REQUIREMENTS;\n"
        "      break;\n"
        "  }\n",
        "  // Antidetect LW: this check names no tab, and the fetch of a certificate\n"
        "  // that a site names would take the launch route.\n"
        "  if (net::antidetect::ProxyRoutes::Get().table().AnyRule()) {\n"
        "    flags |= net::CertVerifier::VERIFY_DISABLE_NETWORK_FETCHES;\n"
        "  }\n",
        marker="ProxyRoutes::Get().table().AnyRule()",
    )


def integrate_proxy_routes_frames():
    # The route key of each document and each navigation.
    copy_override("content/public/browser/antidetect_proxy_routes.h",
                  "content/public/browser/antidetect_proxy_routes.h")
    for suffix in (".h", ".cc"):
        copy_override(PROXY_ROUTE_KEYS + suffix, PROXY_ROUTE_KEYS + suffix)
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/proxy_route_keys.cc",\n    "antidetect/proxy_route_keys.h",\n',
        marker="antidetect/proxy_route_keys.cc",
    )
    insert_after(
        "content/public/browser/BUILD.gn",
        '    "antidetect_mobile_emulation.h",\n',
        '    "antidetect_proxy_routes.h",\n',
        marker="antidetect_proxy_routes.h",
    )
    # SetParams is the first message to a new network service, also after a
    # crash. The rules follow it before any network context exists.
    instance = "content/browser/network_service_instance_impl.cc"
    include_route_keys(instance)
    insert_after(
        instance,
        "      g_observed_network_service->remote()->SetParams(\n"
        "          CreateNetworkServiceParams());\n",
        "      AntidetectSendProxyRoutes(g_observed_network_service->remote().get());\n",
        marker="AntidetectSendProxyRoutes(",
    )
    throttle = "content/browser/renderer_host/network_restrictions_navigation_throttle.cc"
    include_route_keys(throttle)
    replace_once(
        throttle,
        "  navigation_request->set_network_restrictions_id(\n"
        "      " + NEW_TOKEN + ");\n",
        "  // Antidetect LW: the id names the tab, for its proxy rule.\n"
        "  navigation_request->set_network_restrictions_id(AntidetectFrameToken(\n"
        "      navigation_request->frame_tree_node()->current_frame_host()));\n",
        marker="set_network_restrictions_id(AntidetectFrameToken(",
    )
    # A document that commits with no throttle, such as a synchronous
    # about:blank, has the no-op id. These two reads give it the key of its tab.
    frame_host = "content/browser/renderer_host/render_frame_host_impl.cc"
    include_route_keys(frame_host)
    replace_once(
        frame_host,
        "    result.network_restrictions_id_ =\n"
        "        frame.document_associated_data_->NetworkRestrictionsId();\n",
        "    result.network_restrictions_id_ = AntidetectFrameToken(\n"
        "        &frame, frame.document_associated_data_->NetworkRestrictionsId());\n",
        marker="&frame, frame.document_associated_data_->NetworkRestrictionsId()",
    )
    replace_once(
        frame_host,
        "    result.network_restrictions_id_ =\n"
        "        navigation_request.network_restrictions_id();\n",
        "    result.network_restrictions_id_ = AntidetectFrameToken(\n"
        "        navigation_request.frame_tree_node()->current_frame_host(),\n"
        "        navigation_request.network_restrictions_id());\n",
        marker="        navigation_request.network_restrictions_id());\n",
    )
    params_helper = "content/browser/url_loader_factory_params_helper.cc"
    include_route_keys(params_helper)
    replace_once(
        params_helper,
        "      " + NOOP_ID + ",\n"
        "      has_effective_top_frame_for_storage_partitioning,\n",
        "      AntidetectFrameToken(frame),\n"
        "      has_effective_top_frame_for_storage_partitioning,\n",
        marker="      AntidetectFrameToken(frame),\n",
    )
    replace_once(
        params_helper,
        "      /*network_restrictions_id=*/" + NOOP_ID + ",\n",
        "      /*network_restrictions_id=*/\n"
        "      AntidetectFrameToken(\n"
        "          navigation_request.frame_tree_node()->current_frame_host()),\n",
        marker="          navigation_request.frame_tree_node()->current_frame_host()),\n",
    )
    navigation_loader = "content/browser/loader/navigation_url_loader_impl.cc"
    include_route_keys(navigation_loader)
    replace_once(
        navigation_loader,
        "            std::move(cookie_overrides),\n"
        "            " + NOOP_ID + "));\n",
        "            std::move(cookie_overrides),\n"
        "            AntidetectFrameToken(frame_tree_node->current_frame_host())));\n",
        marker="AntidetectFrameToken(frame_tree_node->current_frame_host())));",
    )
    replace_once(
        navigation_loader,
        "    if (!devtools_cookie_overrides.empty() || !cookie_overrides.empty() ||\n"
        "        factory_builder.RequiresFreshFactory()) {\n"
        "      network::mojom::URLLoaderFactoryParamsPtr params =\n"
        "          storage_partition->CreateURLLoaderFactoryParams();\n",
        "    // Antidetect LW: while a proxy rule exists, the factory of a navigation\n"
        "    // names its tab. The shared factory of the browser process names none.\n"
        "    const std::optional<base::UnguessableToken> antidetect_token =\n"
        "        AntidetectNavigationToken(frame_tree_node->current_frame_host());\n"
        "    if (!devtools_cookie_overrides.empty() || !cookie_overrides.empty() ||\n"
        "        factory_builder.RequiresFreshFactory() || antidetect_token) {\n"
        "      network::mojom::URLLoaderFactoryParamsPtr params =\n"
        "          storage_partition->CreateURLLoaderFactoryParams();\n"
        "      if (antidetect_token) {\n"
        "        params->network_restrictions_id = *antidetect_token;\n"
        "      }\n",
        marker="AntidetectNavigationToken(",
    )
    early_hints = "content/browser/loader/navigation_early_hints_manager.cc"
    include_route_keys(early_hints)
    replace_once(
        early_hints,
        "      /*network_restrictions_id=*/" + NOOP_ID + ",\n",
        "      /*network_restrictions_id=*/\n"
        "      AntidetectFrameTreeNodeToken(frame_tree_node_id_),\n",
        marker="AntidetectFrameTreeNodeToken(frame_tree_node_id_)",
    )
    navigation_request = "content/browser/renderer_host/navigation_request.cc"
    include_route_keys(navigation_request)
    replace_once(
        navigation_request,
        "          GetIsolationInfo().network_anonymization_key(),\n"
        "          " + NOOP_ID + ",\n",
        "          GetIsolationInfo().network_anonymization_key(),\n"
        "          AntidetectFrameToken(frame_tree_node_->current_frame_host()),\n",
        marker="AntidetectFrameToken(frame_tree_node_->current_frame_host())",
    )
    # WebContentsObserver::ReadyToCommitNavigation comes before this token.
    insert_after(
        navigation_request,
        "  document_token_.emplace(token_to_reuse ? *token_to_reuse\n"
        "                                         : blink::DocumentToken());\n",
        "  // Antidetect LW: a tab with a proxy rule sends no network error report.\n"
        "  AntidetectDocumentCommits(this);\n",
        marker="AntidetectDocumentCommits(this)",
    )


def integrate_proxy_routes_browser_requests():
    # Requests that the browser process makes for one page: FedCM, WebAuthn, a
    # saved page, the preload report and the search prefetch.
    for rel in ("content/browser/webid/idp_network_request_manager.cc",
                "content/browser/webid/delegation/email_verifier_network_request_manager.cc"):
        include_route_keys(rel)
        replace_once(
            rel,
            "      host->GetStoragePartition()->GetURLLoaderFactoryForBrowserProcess(),\n",
            "      AntidetectPageRequestFactory(host),\n",
            marker="AntidetectPageRequestFactory(host)",
        )
    webauthn = "content/browser/webauth/webauth_request_security_checker_impl.cc"
    include_route_keys(webauthn)
    replace_once(
        webauthn,
        "    url_loader_factory = render_frame_host_->GetStoragePartition()\n"
        "                             ->GetURLLoaderFactoryForBrowserProcess();\n",
        "    url_loader_factory = AntidetectPageRequestFactory(render_frame_host_);\n",
        marker="AntidetectPageRequestFactory(render_frame_host_)",
    )
    save_file = "content/browser/download/save_file_manager.cc"
    include_route_keys(save_file)
    replace_once(
        save_file,
        "    } else {\n"
        "      factory = storage_partition->GetURLLoaderFactoryForBrowserProcess().get();\n"
        "    }\n",
        "    } else if (mojo::PendingRemote<network::mojom::URLLoaderFactory>\n"
        "                   antidetect_remote = AntidetectPageRequestRemote(rfh)) {\n"
        "      factory_remote.Bind(std::move(antidetect_remote));\n"
        "      factory = factory_remote.get();\n"
        "    } else {\n"
        "      factory = storage_partition->GetURLLoaderFactoryForBrowserProcess().get();\n"
        "    }\n",
        marker="AntidetectPageRequestRemote(rfh)",
    )
    # On macOS, Okta single sign-on hands a page's requests to Apple's
    # URLSession, which skips the network service: no route of a tab or a
    # domain, and no profile proxy. Every request stays in the network service.
    replace_once(
        CHROME_CLIENT,
        "  enterprise_auth::ProxyingURLLoaderFactory::MaybeProxyRequest(\n"
        "      request_initiator, type, browser_context, factory_builder);\n",
        "  // Antidetect LW: no request leaves the network service, which applies the\n"
        "  // profile proxy and the proxy routes (tab-and-domain-proxy spec 2.5).\n",
        marker="  // Antidetect LW: no request leaves the network service, which applies the\n",
    )
    preload_report = "content/browser/preloading/preload_activation_report_manager.cc"
    include_route_keys(preload_report)
    replace_once(
        preload_report,
        "  } else if (base::FeatureList::IsEnabled(\n"
        "                 features::kPreloadActivationReportWithExtensionInterception)) {\n",
        "  } else if (AntidetectTabHasRule(WebContents::FromRenderFrameHost(rfh)) ||\n"
        "             base::FeatureList::IsEnabled(\n"
        "                 features::kPreloadActivationReportWithExtensionInterception)) {\n",
        marker="AntidetectTabHasRule(",
    )


    # The search prefetch of the address bar goes through the shared factory of
    # the browser process with no prefetch flag, and its answer then shows in
    # the tab. A tab with a rule skips it.
    search_prefetch = (
        "chrome/browser/preloading/prefetch/search_prefetch/search_prefetch_service.cc")
    include_after_own_header(search_prefetch,
                             '#include "content/public/browser/antidetect_proxy_routes.h"\n')
    replace_once(
        search_prefetch,
        "  if (!SearchPrefetchServicePrefetchingIsEnabled())\n"
        "    return false;\n"
        "\n"
        "  SearchPrefetchEligibilityReasonRecorder recorder(navigation_prefetch);\n",
        "  if (!SearchPrefetchServicePrefetchingIsEnabled())\n"
        "    return false;\n"
        "\n"
        "  // Antidetect LW: the prefetch would go out of another proxy than the tab.\n"
        "  if (!content::AntidetectTabRuleOf(web_contents).empty()) {\n"
        "    return false;\n"
        "  }\n"
        "\n"
        "  SearchPrefetchEligibilityReasonRecorder recorder(navigation_prefetch);\n",
        marker="content::AntidetectTabRuleOf(web_contents)",
    )


def integrate_proxy_routes_payments():
    # PaymentRequest loads the manifest of a payment method, at a URL that the
    # page picks, and can register the service worker of that site.
    finder = "components/payments/content/service_worker_payment_app_finder.cc"
    include_after_own_header(finder,
                             '#include "content/public/browser/antidetect_proxy_routes.h"\n')
    replace_once(
        finder,
        "        render_frame_host()\n"
        "            .GetBrowserContext()\n"
        "            ->GetDefaultStoragePartition()\n"
        "            ->GetURLLoaderFactoryForBrowserProcess(),\n",
        "        content::AntidetectPageRequestFactory(&render_frame_host()),\n",
        marker="content::AntidetectPageRequestFactory(&render_frame_host())",
    )
    installer = "content/browser/payments/payment_app_installer.cc"
    include_route_keys(installer)
    replace_once(
        installer,
        "    service_worker_context_->RegisterServiceWorker(\n"
        "        sw_url_,\n",
        "    // Antidetect LW: no tab shows the site of this worker yet.\n"
        "    AntidetectStartServiceWorker(\n"
        "        blink::StorageKey::CreateFirstParty(url::Origin::Create(option.scope)),\n"
        "        requesting_frame_id_);\n"
        "    service_worker_context_->RegisterServiceWorker(\n"
        "        sw_url_,\n",
        marker="AntidetectStartServiceWorker(",
    )


def integrate_proxy_routes_downloads():
    # A download starts with the key of its tab. A resume and a retry name no
    # frame: they take the rule in the embedder data of the download
    # (content/browser/antidetect/download_rule.h).
    for suffix in (".h", ".cc"):
        copy_override(DOWNLOAD_RULE + suffix, DOWNLOAD_RULE + suffix)
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/download_rule.cc",\n    "antidetect/download_rule.h",\n',
        marker="antidetect/download_rule.cc",
    )
    insert_after(
        "content/browser/download/embedder_download_data.proto",
        "  optional StoragePartitionConfig storage_partition_config = 1;\n",
        "  // Antidetect LW: the proxy rule of the tab that started the download. The\n"
        "  // number is far from those that Chromium will add.\n"
        "  optional string antidetect_proxy_rule = 1000;\n",
        marker="antidetect_proxy_rule",
    )
    params = "components/download/public/common/download_url_parameters.h"
    insert_after(
        params,
        "  void set_render_process_host_id(int render_process_host_id) {\n"
        "    render_process_host_id_ = render_process_host_id;\n"
        "  }\n",
        "\n"
        "  // Antidetect LW: the proxy rule of a resume or a retry, or \"\".\n"
        "  void set_antidetect_proxy_rule(const std::string& rule) {\n"
        "    antidetect_proxy_rule_ = rule;\n"
        "  }\n"
        "  const std::string& antidetect_proxy_rule() const {\n"
        "    return antidetect_proxy_rule_;\n"
        "  }\n",
        marker="void set_antidetect_proxy_rule(",
    )
    insert_after(
        params,
        "  bool skip_service_worker_interception_;\n",
        "  std::string antidetect_proxy_rule_;\n",
        marker="std::string antidetect_proxy_rule_;",
    )
    manager = "content/browser/download/download_manager_impl.cc"
    include_route_keys(manager)
    include_after_own_header(
        manager,
        '#include "' + DOWNLOAD_RULE + '.h"\n'
        '#include "content/public/browser/antidetect_proxy_routes.h"\n')
    replace_once(
        manager,
        "CreatePendingSharedURLLoaderFactory(StoragePartitionImpl* storage_partition,\n"
        "                                    RenderFrameHost* rfh) {\n",
        "CreatePendingSharedURLLoaderFactory(\n"
        "    StoragePartitionImpl* storage_partition,\n"
        "    RenderFrameHost* rfh,\n"
        "    const std::string& antidetect_rule = std::string()) {\n",
        marker="const std::string& antidetect_rule = std::string()",
    )
    replace_once(
        manager,
        "  if (factory_builder.RequiresFreshFactory()) {\n"
        "    network::mojom::URLLoaderFactoryParamsPtr params =\n"
        "        storage_partition->CreateURLLoaderFactoryParams();\n",
        "  // Antidetect LW: while a proxy rule exists, the factory names the tab. The\n"
        "  // factory of a resume or a retry names the rule of the download.\n"
        "  std::optional<base::UnguessableToken> antidetect_token;\n"
        "  if (!antidetect_rule.empty()) {\n"
        "    antidetect_token = AntidetectRuleToken(antidetect_rule);\n"
        "  } else if (rfh) {\n"
        "    antidetect_token = AntidetectNavigationToken(rfh);\n"
        "  }\n"
        "  if (factory_builder.RequiresFreshFactory() || antidetect_token) {\n"
        "    network::mojom::URLLoaderFactoryParamsPtr params =\n"
        "        storage_partition->CreateURLLoaderFactoryParams();\n"
        "    if (antidetect_token) {\n"
        "      params->network_restrictions_id = *antidetect_token;\n"
        "    }\n",
        marker="AntidetectNavigationToken(",
    )
    replace_once(
        manager,
        "CreatePendingSharedURLLoaderFactory(storage_partition, rfh));\n",
        "CreatePendingSharedURLLoaderFactory(\n"
        "                      storage_partition, rfh,\n"
        "                      params->antidetect_proxy_rule()));\n",
        marker="                      params->antidetect_proxy_rule()));\n",
    )
    replace_each(
        manager,
        "        CreatePendingSharedURLLoaderFactory(storage_partition, rfh);\n",
        "        CreatePendingSharedURLLoaderFactory(storage_partition, rfh,\n"
        "                                            params->antidetect_proxy_rule());\n",
        marker="                                            params->antidetect_proxy_rule());\n",
        times=2,
    )
    replace_each(
        manager,
        "  in_progress_manager_->BeginDownload(\n"
        "      std::move(params), std::move(pending_url_loader_factory), is_new_download,\n"
        "      StoragePartitionConfigToSerializedEmbedderDownloadData(\n"
        "          storage_partition_config),\n",
        "  const std::string antidetect_rule = AntidetectDownloadRule(*params);\n"
        "  in_progress_manager_->BeginDownload(\n"
        "      std::move(params), std::move(pending_url_loader_factory), is_new_download,\n"
        "      AntidetectDownloadData(\n"
        "          StoragePartitionConfigToSerializedEmbedderDownloadData(\n"
        "              storage_partition_config),\n"
        "          antidetect_rule),\n",
        marker="AntidetectDownloadRule(*params)", times=2,
    )
    replace_once(
        manager,
        "      std::move(resource_request), render_process_id, render_frame_id,\n"
        "      StoragePartitionConfigToSerializedEmbedderDownloadData(\n"
        "          storage_partition_config),\n",
        "      std::move(resource_request), render_process_id, render_frame_id,\n"
        "      AntidetectDownloadData(\n"
        "          StoragePartitionConfigToSerializedEmbedderDownloadData(\n"
        "              storage_partition_config),\n"
        "          AntidetectInterceptedDownloadRule(render_frame_host)),\n",
        marker="AntidetectInterceptedDownloadRule(render_frame_host)",
    )
    replace_once(
        manager,
        "  BeginDownloadInternal(std::move(params),\n"
        "                        nullptr /* blob_url_loader_factory */, false,\n",
        "  // Antidetect LW: the resume takes the proxy rule of the download.\n"
        "  if (const download::DownloadItem* item = GetDownloadByGuid(params->guid())) {\n"
        "    params->set_antidetect_proxy_rule(AntidetectDownloadRuleOf(*item));\n"
        "  }\n"
        "  BeginDownloadInternal(std::move(params),\n"
        "                        nullptr /* blob_url_loader_factory */, false,\n",
        marker="params->set_antidetect_proxy_rule(",
    )
    history = "chrome/browser/download/download_history.cc"
    retries = (
        ("chrome/browser/download/bubble/download_bubble_ui_controller.cc",
         "      download::DownloadSource::RETRY_FROM_BUBBLE);\n",
         "  if (const download::DownloadItem* item = model->GetDownloadItem()) {\n"
         "    download_url_params->set_antidetect_proxy_rule(\n"
         "        content::AntidetectDownloadRuleOf(*item));\n"
         "  }\n"),
        ("chrome/browser/ui/webui/downloads/downloads_dom_handler.cc",
         "  dl_params->set_download_source(download::DownloadSource::RETRY);\n",
         "  dl_params->set_antidetect_proxy_rule(\n"
         "      content::AntidetectDownloadRuleOf(*file));\n"),
    )
    for rel in (history, *(retry[0] for retry in retries)):
        include_after_own_header(
            rel, '#include "content/public/browser/antidetect_proxy_routes.h"\n')
    insert_after(
        history,
        "    if (item == nullptr) {\n"
        "      ScheduleRemoveDownload(row.id);\n"
        "      continue;\n"
        "    }\n",
        "    // Antidetect LW: the item has no embedder data of its row.\n"
        "    content::RestoreAntidetectDownloadRule(item, row.embedder_download_data);\n",
        marker="content::RestoreAntidetectDownloadRule(",
    )
    for rel, anchor, addition in retries:
        insert_after(rel, anchor,
                     "  // Antidetect LW: the retry takes the proxy rule of the download.\n" + addition,
                     marker="set_antidetect_proxy_rule(")


def integrate_proxy_routes_workers():
    # Spec 2.5. A dedicated worker has the key of its tab. A shared worker and
    # the service workers of a storage key have keys of their own, whose rule
    # follows their client tabs. The reporting source of a worker names the same
    # key, so the network service drops its reports with the rule.
    dedicated = "content/browser/worker_host/dedicated_worker_host.cc"
    include_route_keys(dedicated)
    for member in ("reporting_source_", "network_restrictions_id_"):
        replace_once(
            dedicated,
            "      " + member + "(" + NEW_TOKEN + "),\n",
            "      " + member + "(AntidetectFrameToken(\n"
            "          ancestor_document_.AsRenderFrameHostIfValid())),\n",
            marker="      " + member + "(AntidetectFrameToken(",
        )
    shared = "content/browser/worker_host/shared_worker_host.cc"
    include_route_keys(shared)
    replace_once(
        shared,
        "      reporting_source_(" + NEW_TOKEN + "),\n",
        "      reporting_source_(AntidetectSharedWorkerToken(token_)),\n",
        marker="reporting_source_(AntidetectSharedWorkerToken(token_))",
    )
    replace_once(
        shared,
        "      network_restrictions_id_(" + NEW_TOKEN + ") {\n",
        "      network_restrictions_id_(AntidetectSharedWorkerToken(token_)) {\n",
        marker="network_restrictions_id_(AntidetectSharedWorkerToken(token_))",
    )
    # A worker with extendedLifetime outlives its last client, and a later page
    # can connect to it, so only the end of the host forgets the worker.
    insert_after(
        shared,
        "  service_->NotifyBeforeWorkerDestroyed(token_);\n",
        "  AntidetectSharedWorkerDestroyed(token_);\n",
        marker="AntidetectSharedWorkerDestroyed(token_)",
    )
    # The token names the rule before the script loads. The rule in the table
    # comes on another pipe than the first request of the worker.
    shared_header = "content/browser/worker_host/shared_worker_host.h"
    insert_after(
        shared_header,
        "  const base::UnguessableToken& network_restrictions_id() const {\n"
        "    return network_restrictions_id_;\n"
        "  }\n",
        "  // Antidetect LW: the id with the proxy rule of the creator.\n"
        "  void set_antidetect_network_restrictions_id(\n"
        "      const base::UnguessableToken& id) {\n"
        "    network_restrictions_id_ = id;\n"
        "  }\n",
        marker="void set_antidetect_network_restrictions_id(",
    )
    replace_once(
        shared_header,
        "  const base::UnguessableToken network_restrictions_id_;\n",
        "  base::UnguessableToken network_restrictions_id_;  // Antidetect LW: not const.\n",
        marker="base::UnguessableToken network_restrictions_id_;  // Antidetect LW: not const.",
    )
    shared_service = "content/browser/worker_host/shared_worker_service_impl.cc"
    include_route_keys(shared_service)
    insert_after(
        shared_service,
        "  shared_worker_hosts_[host->token()] = host;\n",
        "  host->set_antidetect_network_restrictions_id(\n"
        "      AntidetectSharedWorkerToken(host->token(), creator.GetGlobalId()));\n",
        marker="host->set_antidetect_network_restrictions_id(",
    )
    insert_after(
        shared_service,
        "  int& count = insertion_result.first->second;\n"
        "  ++count;\n",
        "  AntidetectSharedWorkerClientAdded(token, client_render_frame_host_id);\n",
        marker="AntidetectSharedWorkerClientAdded(",
    )
    insert_after(
        shared_service,
        "  CHECK_GT(count, 0, base::NotFatalUntil::M160);\n"
        "  --count;\n",
        "  AntidetectSharedWorkerClientRemoved(token, client_render_frame_host_id);\n",
        marker="AntidetectSharedWorkerClientRemoved(",
    )
    background_fetch = "content/browser/background_fetch/background_fetch_job_controller.cc"
    include_route_keys(background_fetch)
    insert_after(
        background_fetch,
        "      storage_partition->CreateURLLoaderFactoryParams();\n",
        "  // Antidetect LW: the requests of the service worker that started the fetch.\n"
        "  factory_params->network_restrictions_id =\n"
        "      AntidetectServiceWorkerToken(registration_id_.storage_key());\n",
        marker="AntidetectServiceWorkerToken(registration_id_.storage_key())",
    )
    version = "content/browser/service_worker/service_worker_version.cc"
    include_route_keys(version)
    replace_once(
        version,
        "      reporting_source_(" + NEW_TOKEN + "),\n",
        "      reporting_source_(AntidetectServiceWorkerToken(key_)),\n",
        marker="reporting_source_(AntidetectServiceWorkerToken(key_))",
    )
    replace_once(
        version,
        "          network_restrictions_id.value_or(" + NEW_TOKEN + ")) {\n",
        "          network_restrictions_id.value_or(\n"
        "              AntidetectServiceWorkerToken(key_))) {\n",
        marker="              AntidetectServiceWorkerToken(key_))) {\n",
    )
    register_job = "content/browser/service_worker/service_worker_register_job.cc"
    include_route_keys(register_job)
    replace_each(
        register_job,
        "              ? " + NEW_TOKEN + "\n",
        "              ? AntidetectServiceWorkerToken(key_)\n",
        marker="              ? AntidetectServiceWorkerToken(key_)\n", times=2,
    )
    replace_each(
        register_job,
        "      network_restrictions_id_(" + NEW_TOKEN + ") {\n",
        "      network_restrictions_id_(AntidetectServiceWorkerToken(key_)) {\n",
        marker="      network_restrictions_id_(AntidetectServiceWorkerToken(key_)) {\n", times=2,
    )
    # The no-op id of a creator with no allowlist stays in the job, which
    # compares it. The script fetches get the key of the worker.
    replace_each(
        register_job,
        "          creator_network_restrictions_id_);\n",
        "          AntidetectServiceWorkerToken(key_,\n"
        "                                       creator_network_restrictions_id_));\n",
        marker="                                       creator_network_restrictions_id_));\n",
        times=2,
    )
    # A tab with a rule bypasses service workers. WebContents::PrivilegedParams
    # already has that effect: a navigation skips the worker, and the client can
    # never get a controller, also not through clients.claim(). A privileged page
    # also matches no registration, so navigator.serviceWorker.ready never
    # resolves there. A tab with a rule matches them, as after a hard reload.
    client = "content/browser/service_worker/service_worker_client.cc"
    include_route_keys(client)
    replace_once(
        client,
        "            privileged_params->disallow_service_worker_control) {\n"
        "          SetDisallowsServiceWorkerControl();\n"
        "        }\n",
        "            privileged_params->disallow_service_worker_control) {\n"
        "          SetDisallowsServiceWorkerControl();\n"
        "        } else if (AntidetectTabHasRule(web_contents)) {\n"
        "          SetDisallowsServiceWorkerControl();\n"
        "          antidetect_matches_registrations_ = true;\n"
        "        }\n",
        marker="AntidetectTabHasRule(web_contents)",
    )
    replace_once(
        client,
        "  DCHECK(registration->key() == key());\n"
        "  if (!IsEligibleForServiceWorkerController()) {\n",
        "  DCHECK(registration->key() == key());\n"
        "  if (!AntidetectMatchesRegistrations()) {\n",
        marker="  DCHECK(registration->key() == key());\n"
        "  if (!AntidetectMatchesRegistrations()) {\n",
    )
    replace_once(
        client,
        "    SetControllerRegistration(nullptr, /*notify_controllerchange=*/false);\n"
        "    RemoveAllMatchingRegistrations();\n",
        "    SetControllerRegistration(nullptr, /*notify_controllerchange=*/false);\n"
        "    if (!AntidetectMatchesRegistrations()) {\n"
        "      RemoveAllMatchingRegistrations();\n"
        "    }\n",
        marker="    if (!AntidetectMatchesRegistrations()) {\n"
        "      RemoveAllMatchingRegistrations();\n",
    )
    replace_once(
        client,
        "  if (disallows_service_worker_control_) {\n"
        "    return false;\n"
        "  }\n",
        "  if (disallows_service_worker_control_) {\n"
        "    return false;\n"
        "  }\n"
        "  return AntidetectMatchesRegistrations();\n"
        "}\n"
        "\n"
        "bool ServiceWorkerClient::AntidetectMatchesRegistrations() const {\n"
        "  if (disallows_service_worker_control_ &&\n"
        "      !antidetect_matches_registrations_) {\n"
        "    return false;\n"
        "  }\n",
        marker="bool ServiceWorkerClient::AntidetectMatchesRegistrations() const {",
    )
    client_header = "content/browser/service_worker/service_worker_client.h"
    insert_after(
        client_header,
        "  bool IsEligibleForServiceWorkerController() const;\n",
        "\n"
        "  // Antidetect LW: whether a registration can match this client, for\n"
        "  // navigator.serviceWorker.ready. True for each eligible client, and for a\n"
        "  // page that has no controller only because its tab has a proxy rule.\n"
        "  bool AntidetectMatchesRegistrations() const;\n",
        marker="bool AntidetectMatchesRegistrations() const;",
    )
    insert_after(
        client_header,
        "  bool disallows_service_worker_control_ = false;\n",
        "  bool antidetect_matches_registrations_ = false;\n",
        marker="bool antidetect_matches_registrations_ = false;",
    )
    # A worker of such a page has its own client, which the script URL could
    # bring under a service worker.
    interceptor = (
        "content/browser/service_worker/service_worker_main_resource_loader_interceptor.cc")
    insert_after(
        interceptor,
        "          tentative_resource_request),\n"
        "      /*client_for_prefetch=*/nullptr));\n",
        "\n"
        "  // Antidetect LW: a worker of a page that bypasses service workers, for the\n"
        "  // proxy rule of its tab, does too.\n"
        "  if (base::WeakPtr<ServiceWorkerClient> creator =\n"
        "          handle_->parent_service_worker_client();\n"
        "      creator && creator->disallows_service_worker_control()) {\n"
        "    handle_->service_worker_client()->SetDisallowsServiceWorkerControl();\n"
        "  }\n",
        marker="creator && creator->disallows_service_worker_control()",
    )
    insert_after(
        interceptor,
        "  bool skip_service_worker =\n",
        "      handle_->service_worker_client()->disallows_service_worker_control() ||\n",
        marker="handle_->service_worker_client()->disallows_service_worker_control() ||",
    )


def integrate_proxy_routes_web_contents():
    contents = "content/browser/web_contents/web_contents_impl.cc"
    include_after_own_header(
        contents,
        '#include "' + PROXY_ROUTE_KEYS + '.h"\n'
        '#include "content/public/browser/antidetect_proxy_routes.h"\n')
    # A page opens a tab with window.open, target=_blank or a prerender in a new
    # tab: each one makes its contents here, with the frame of the page. The
    # rule must be there before Init() makes the first renderer objects.
    replace_once(
        contents,
        "  new_contents->Init(params, frame_policy);\n"
        "  if (outer_web_contents) {\n",
        "  // Antidetect LW: a tab that a page opens takes the proxy rule of the page's\n"
        "  // tab (tab-and-domain-proxy spec D8).\n"
        "  InheritAntidetectTabRule(new_contents.get(), opener_rfh);\n"
        "\n"
        "  new_contents->Init(params, frame_policy);\n"
        "  if (outer_web_contents) {\n",
        marker="InheritAntidetectTabRule(new_contents.get(), opener_rfh)",
    )
    replace_once(
        contents,
        "  RenderViewHostImpl::GetPlatformSpecificPrefs(&renderer_preferences_);\n"
        "  return renderer_preferences_;\n",
        "  RenderViewHostImpl::GetPlatformSpecificPrefs(&renderer_preferences_);\n"
        "  // Antidetect LW: the WebRTC policy of a page with a proxy rule.\n"
        "  return AntidetectRendererPrefs(this, renderer_preferences_);\n",
        marker="AntidetectRendererPrefs(this, renderer_preferences_)",
    )
    replace_once(
        contents,
        "bool WebContentsImpl::DoesWebContentsDisallowServiceWorkerControl() {\n"
        "  return privileged_params_ &&\n"
        "         privileged_params_->disallow_service_worker_control;\n",
        "bool WebContentsImpl::DoesWebContentsDisallowServiceWorkerControl() {\n"
        "  // Antidetect LW: a tab with a proxy rule bypasses service workers.\n"
        "  return AntidetectTabHasRule(this) ||\n"
        "         (privileged_params_ &&\n"
        "          privileged_params_->disallow_service_worker_control);\n",
        marker="return AntidetectTabHasRule(this) ||",
    )


def integrate_proxy_routes_opened_pages():
    # The first document of window.open('') is one that the opener writes. Stock
    # gives it the network id and the loaders of the opener, so its requests
    # would follow the tab of the opener when one of the two tabs gets a rule.
    # It gets an id and a loader factory of its own tab.
    frame_host = "content/browser/renderer_host/render_frame_host_impl.cc"
    replace_once(
        frame_host,
        "  if (creator_rfh) {\n"
        "    document_associated_data_->ShareNetworkRestrictionsId(\n",
        "  if (creator_rfh && creator_rfh->delegate_ != delegate_) {\n"
        "    // Antidetect LW: the id names the new tab and has the same allowlist.\n"
        "    document_associated_data_->SetNetworkRestrictionsId(\n"
        "        AntidetectFrameToken(this));\n"
        "    network::ConnectionAllowlists allowlists =\n"
        "        policy_container_host->policies().connection_allowlists;\n"
        "    if (allowlists.enforced || allowlists.report_only) {\n"
        "      allowlists.reporting_source = GetReportingSource();\n"
        "      GetStoragePartition()->RestrictNetworkForIdsInNetworkContext(\n"
        "          {{document_associated_data_->NetworkRestrictionsId(), allowlists}},\n"
        "          base::DoNothing());\n"
        "    }\n"
        "  } else if (creator_rfh) {\n"
        "    document_associated_data_->ShareNetworkRestrictionsId(\n",
        marker="creator_rfh->delegate_ != delegate_",
    )
    insert_after(
        "content/common/frame.mojom",
        "  gfx.mojom.Rect? window_screen_rect;\n",
        "\n"
        "  // Antidetect LW: the loaders of the new tab, which has a proxy rule of its\n"
        "  // own. Absent for a WebUI opener, whose loaders stay.\n"
        "  blink.mojom.URLLoaderFactoryBundle? antidetect_loader_factories;\n",
        marker="antidetect_loader_factories",
    )
    replace_once(
        frame_host,
        "      /*window_screen_rect=*/std::nullopt);\n",
        "      /*window_screen_rect=*/std::nullopt,\n"
        "      // Antidetect LW: see CreateNewWindowReply.\n"
        "      web_ui() ? nullptr\n"
        "               : new_main_rfh\n"
        "                     ->CreateSubresourceLoaderFactoriesForInitialEmptyDocument());\n",
        marker="// Antidetect LW: see CreateNewWindowReply.",
    )
    insert_after(
        "content/renderer/render_frame_impl.cc",
        "              ? CloneLoaderFactoryBundle().release()\n"
        "              : CloneLoaderFactories()->Clone().release()));\n",
        "  // Antidetect LW: the loader of the new tab takes the place of the network\n"
        "  // loaders of this frame. The loaders of other schemes stay.\n"
        "  if (reply->antidetect_loader_factories) {\n"
        "    reply->antidetect_loader_factories->pending_scheme_specific_factories() =\n"
        "        std::move(main_frame_params->subresource_loader_factories\n"
        "                      ->pending_scheme_specific_factories());\n"
        "    main_frame_params->subresource_loader_factories =\n"
        "        std::move(reply->antidetect_loader_factories);\n"
        "  }\n",
        marker="reply->antidetect_loader_factories",
    )
    # Such a document has no fetchLater loader. The stock code expects one.
    replace_once(
        "third_party/blink/renderer/platform/loader/child_url_loader_factory_bundle.cc",
        "  fetch_later_loader_factory_->CreateLoader(\n",
        "  // Antidetect LW: the closed pipe of `loader` ends the request.\n"
        "  if (!fetch_later_loader_factory_) {\n"
        "    return;\n"
        "  }\n"
        "  fetch_later_loader_factory_->CreateLoader(\n",
        marker="// Antidetect LW: the closed pipe of `loader` ends the request.",
    )


def integrate_proxy_routes_chrome():
    for suffix in (".h", ".cc"):
        copy_override(TAB_PROXY_RULE + suffix, TAB_PROXY_RULE + suffix)
    for name in AUTOMATION_PROXY_ROUTE_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_PROXY_ROUTE_FILES, AUTOMATION_PROFILE_BAR_FILES[-1])
    insert_after(
        AUTOMATION_BUILD,
        '    "//' + AUTOMATION_DIR + AUTOMATION_PROXY_ROUTE_FILES[-1] + '",\n',
        '    "//' + TAB_PROXY_RULE + '.cc",\n    "//' + TAB_PROXY_RULE + '.h",\n',
        marker="//" + TAB_PROXY_RULE,
    )
    # Before any thread, so before the network service starts and a tab loads.
    insert_after(
        CHROME_MAIN,
        '#include "chrome/browser/chrome_browser_main.h"\n',
        '#include "' + TAB_PROXY_RULE + '.h"\n',
        marker=TAB_PROXY_RULE + ".h",
    )
    insert_after(
        CHROME_MAIN,
        "int ChromeBrowserMainParts::PreCreateThreadsImpl() {\n"
        '  TRACE_EVENT0("startup", "ChromeBrowserMainParts::PreCreateThreadsImpl");\n',
        "\n"
        "#if !BUILDFLAG(IS_ANDROID)\n"
        "  // Antidetect LW: a route table that does not parse stops the launch, since\n"
        "  // a tab could then load through another exit.\n"
        "  if (!antidetect::LoadProxyRoutesFile(\n"
        "          *base::CommandLine::ForCurrentProcess())) {\n"
        "    return CHROME_RESULT_CODE_MISSING_DATA;\n"
        "  }\n"
        "#endif\n",
        marker="antidetect::LoadProxyRoutesFile(",
    )
    # A middle click, a ctrl click and "Open link in new tab" make the new tab
    # here, with the frame of the page as the initiator.
    navigator = "chrome/browser/ui/navigator/browser_navigator.cc"
    insert_after(
        navigator,
        '#include "chrome/browser/ui/navigator/browser_navigator.h"\n',
        '\n#include "' + TAB_PROXY_RULE + '.h"\n',
        marker=TAB_PROXY_RULE + ".h",
    )
    replace_once(
        navigator,
        "  return WebContents::Create(create_params);\n",
        "  // Antidetect LW: the proxy rule of the new tab (tab-and-domain-proxy D8).\n"
        "  std::unique_ptr<WebContents> new_contents =\n"
        "      WebContents::Create(create_params);\n"
        "  antidetect::StartTabProxyRule(params, new_contents.get());\n"
        "  return new_contents;\n",
        marker="antidetect::StartTabProxyRule(",
    )


def integrate_proxy_routes_session():
    # Spec 2.8 (D9): the rule id in the session data of the tab. The service
    # writes it again when a window takes the tab and when it rebuilds its file.
    service = "chrome/browser/sessions/session_service_base.cc"
    include_after_own_header(
        service,
        '#include "' + TAB_PROXY_RULE + '.h"\n'
        '#include "content/public/browser/antidetect_proxy_routes.h"\n')
    insert_after(
        service,
        "  if (!app_id.empty()) {\n"
        "    SetTabExtensionAppID(session_tab_helper->window_id(),\n"
        "                         session_tab_helper->session_id(), app_id);\n"
        "  }\n",
        "  // Antidetect LW: the proxy rule of the tab.\n"
        "  if (const std::string rule = content::AntidetectTabRuleOf(contents);\n"
        "      !rule.empty()) {\n"
        "    ScheduleCommand(sessions::CreateAddTabExtraDataCommand(\n"
        "        session_tab_helper->session_id(), antidetect::kTabProxySessionKey,\n"
        "        rule));\n"
        "  }\n",
        marker="content::AntidetectTabRuleOf(contents)",
    )
    insert_after(
        service,
        "  if (!app_id.empty()) {\n"
        "    command_storage_manager()->AppendRebuildCommand(\n"
        "        sessions::CreateSetTabExtensionAppIDCommand(session_id, app_id));\n"
        "  }\n",
        "  // Antidetect LW: the proxy rule of the tab.\n"
        "  if (const std::string rule = content::AntidetectTabRuleOf(tab);\n"
        "      !rule.empty()) {\n"
        "    command_storage_manager()->AppendRebuildCommand(\n"
        "        sessions::CreateAddTabExtraDataCommand(\n"
        "            session_id, antidetect::kTabProxySessionKey, rule));\n"
        "  }\n",
        marker="content::AntidetectTabRuleOf(tab)",
    )
    restore = "chrome/browser/ui/browser_tabrestore.cc"
    insert_after(
        restore,
        '#include "chrome/browser/ui/browser_tabrestore.h"\n',
        '\n#include "' + TAB_PROXY_RULE + '.h"\n',
        marker=TAB_PROXY_RULE + ".h",
    )
    insert_after(
        restore,
        "  glic::RestoreGlicStateFromExtraData(web_contents.get(), extra_data);\n",
        "  antidetect::RestoreTabProxyRule(web_contents.get(), extra_data);\n",
        marker="antidetect::RestoreTabProxyRule(",
    )
    # The data of a closed tab, for "Reopen closed tab".
    live_context = "chrome/browser/ui/browser_live_tab_context.cc"
    insert_after(
        live_context,
        '#include "chrome/browser/ui/browser_live_tab_context.h"\n',
        '\n#include "' + TAB_PROXY_RULE + '.h"\n',
        marker=TAB_PROXY_RULE + ".h",
    )
    insert_after(
        live_context,
        "  glic::PopulateGlicExtraData(tab, &extra_data);\n",
        "  antidetect::AddTabProxyExtraData(tab->GetContents(), &extra_data);\n",
        marker="antidetect::AddTabProxyExtraData(",
    )


def integrate_proxy_routes_tab_menu():
    # Spec 2.10 (D12). The item sits below Pin. It reports the click and the
    # app opens its dialog.
    include = '\n#include "' + AUTOMATION_DIR + 'tab_proxy_requests.h"\n'
    insert_after(
        "components/tabs/public/tab_context_menu_command.h",
        "  CommandToggleFocusGroup,\n",
        "  // Antidetect LW: Proxy for this tab.\n"
        "  CommandAntidetectTabProxy,\n",
        marker="CommandAntidetectTabProxy",
    )
    menu = "chrome/browser/ui/tabs/tab_menu_model.cc"
    insert_after(menu, '#include "chrome/browser/ui/tabs/tab_menu_model.h"\n', include,
                 marker="antidetect/automation/tab_proxy_requests.h")
    insert_after(
        menu,
        "      will_pin ? IDS_TAB_CXMENU_PIN_TAB : IDS_TAB_CXMENU_UNPIN_TAB);\n",
        "\n"
        "  // Antidetect LW: the proxy of the tab (tab-and-domain-proxy spec 2.10).\n"
        "  if (antidetect::ShowsTabProxyMenuItem()) {\n"
        "    AddItem(TabStripModel::CommandAntidetectTabProxy,\n"
        '            u"Proxy for this tab");\n'
        "  }\n",
        marker="antidetect::ShowsTabProxyMenuItem()",
    )
    strip = "chrome/browser/ui/tabs/tab_strip_model.cc"
    insert_after(strip, '#include "chrome/browser/ui/tabs/tab_strip_model.h"\n', include,
                 marker="antidetect/automation/tab_proxy_requests.h")
    replace_once(
        strip,
        "    case TabStripModel::CommandCloseAllTabs:\n"
        "      return false;\n",
        "    case TabStripModel::CommandCloseAllTabs:\n"
        "    case TabStripModel::CommandAntidetectTabProxy:\n"
        "      return false;\n",
        marker="case TabStripModel::CommandAntidetectTabProxy:",
    )
    insert_after(
        strip,
        "    case CommandTogglePinned:\n"
        "      return true;\n",
        "\n"
        "    case CommandAntidetectTabProxy:\n"
        "      return antidetect::TabsTakeProxyRule(\n"
        "          delegate()->GetBrowserWindowInterface());\n",
        marker="antidetect::TabsTakeProxyRule(",
    )
    replace_once(
        strip,
        "    case CommandTogglePinned: {\n",
        "    case CommandAntidetectTabProxy:\n"
        "      antidetect::ReportTabProxyRequest(context_tab_ptr->GetContents());\n"
        "      break;\n"
        "\n"
        "    case CommandTogglePinned: {\n",
        marker="antidetect::ReportTabProxyRequest(",
    )


def integrate_automation_frameless():
    # Frameless-windows spec D1, D2 and D5. The lock is a stock aura class.
    # formFill false sets stock prefs, and one profile pref of its own stops
    # the password fill, which no stock pref turns off.
    for name in AUTOMATION_FRAMELESS_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_FRAMELESS_FILES,
                           AUTOMATION_LOAD_EXTENSIONS_FILES[-1])
    form_fill_include = (
        '#include "chrome/browser/antidetect/automation/form_fill.h"\n')
    browser_prefs = "chrome/browser/prefs/browser_prefs.cc"
    insert_after(
        browser_prefs,
        '#include "chrome/browser/about_flags.h"\n',
        form_fill_include,
        marker="antidetect/automation/form_fill.h",
    )
    insert_after(
        browser_prefs,
        "  autofill::prefs::RegisterProfilePrefs(registry);\n",
        "  registry->RegisterBooleanPref(antidetect::kFormFillOffPref, false);\n",
        marker="antidetect::kFormFillOffPref",
    )
    password_client = (
        "chrome/browser/password_manager/chrome_password_manager_client.cc")
    insert_after(
        password_client,
        '#include "chrome/browser/affiliations/affiliation_service_factory.h"\n',
        form_fill_include,
        marker="antidetect/automation/form_fill.h",
    )
    insert_after(
        password_client,
        "  // Filling is impossible if password store in unavailable.\n"
        "  if (!GetProfilePasswordStore()) {\n"
        "    return false;\n"
        "  }\n",
        "\n"
        "  // Antidetect LW: a launch with formFill false fills no password.\n"
        "  if (antidetect::FormFillOff(profile->GetPrefs())) {\n"
        "    return false;\n"
        "  }\n",
        marker="antidetect::FormFillOff",
    )


def integrate_automation_capture():
    # Window-synchronizer spec 2.3 (D1, D11). The capture observes the widgets
    # of each tab from chrome. Content gets two read-only hooks: the IME
    # commit, whose stock observers run on Android only, and the file drop of
    # the tab view's drop delegate. Chrome installs both while a capture runs.
    for name in AUTOMATION_CAPTURE_FILES:
        copy_override(AUTOMATION_DIR + name, AUTOMATION_DIR + name)
    add_automation_sources(AUTOMATION_CAPTURE_FILES,
                           AUTOMATION_TAB_LIFETIME_FILES[-1])
    add_automation_sources(AUTOMATION_HELD_FILES, AUTOMATION_INPUT_FILES[-1])
    copy_override(
        "content/public/browser/antidetect_input_capture.h",
        "content/public/browser/antidetect_input_capture.h",
    )
    copy_override(
        "content/browser/antidetect/input_capture_hook.cc",
        "content/browser/antidetect/input_capture_hook.cc",
    )
    insert_after(
        "content/public/browser/BUILD.gn",
        '    "antidetect_automation.h",\n',
        '    "antidetect_input_capture.h",\n',
        marker="antidetect_input_capture.h",
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/automation_wire_headers.h",\n',
        '    "antidetect/input_capture_hook.cc",\n',
        marker="antidetect/input_capture_hook.cc",
    )
    insert_after(
        RWHI,
        '#include "content/browser/renderer_host/render_widget_host_impl.h"\n',
        INPUT_CAPTURE_INCLUDE,
        marker="content/public/browser/antidetect_input_capture.h",
    )
    insert_after(
        RWHI,
        "  GetWidgetInputHandler()->ImeCommitText(\n"
        "      text, ime_text_spans, replacement_range, relative_cursor_pos,\n"
        "      /*target_dom_node_id=*/blink::DOMNodeIdType(), base::OnceClosure());\n",
        "  // Antidetect LW: the leader capture reads each IME commit on every\n"
        "  // desktop platform (window-synchronizer spec 2.3).\n"
        "  AntidetectNotifyImeCommit(this, text);\n",
        marker="AntidetectNotifyImeCommit(this, text)",
    )
    insert_after(
        WCVA,
        '#include "content/browser/web_contents/web_contents_view_aura.h"\n',
        INPUT_CAPTURE_INCLUDE,
        marker="content/public/browser/antidetect_input_capture.h",
    )
    insert_after(
        WCVA,
        "void WebContentsViewAura::CompleteDrop(OnPerformingDropContext drop_context) {\n"
        "  web_contents_->Focus();\n",
        "  // Antidetect LW: the leader capture reports a file drop\n"
        "  // (window-synchronizer spec 2.3).\n"
        "  if (!drop_context.drop_data->filenames.empty()) {\n"
        "    AntidetectNotifyDrop(web_contents_);\n"
        "  }\n",
        marker="AntidetectNotifyDrop(web_contents_)",
    )


def integrate_accept_languages():
    # Spec D41. Stock --accept-lang fills intl.selected_languages, but the
    # desktop Accept-Language header is built from intl.accept_languages, so the
    # header kept only the first language. Map the switch to both prefs, so the
    # header carries the whole profile language list, as a real Chrome with
    # those languages in its settings does.
    insert_after(
        "chrome/browser/prefs/chrome_command_line_pref_store.cc",
        "        {switches::kAcceptLang, language::prefs::kSelectedLanguages},\n",
        "        {switches::kAcceptLang, language::prefs::kAcceptLanguages},\n",
        marker="{switches::kAcceptLang, language::prefs::kAcceptLanguages}",
    )


SLOW_PREFS = "content/browser/web_contents/slow_web_preference_cache.cc"


def integrate_mobile_emulation():
    # Spec D38. A mobile config makes every tab a phone: the browser sends the
    # phone viewport to each primary main frame widget, turns mouse input into
    # touch input, and reports a coarse pointer with no hover.
    copy_override(
        "content/browser/antidetect/mobile_emulation.h",
        "content/browser/antidetect/mobile_emulation.h",
    )
    copy_override(
        "content/browser/antidetect/mobile_emulation.cc",
        "content/browser/antidetect/mobile_emulation.cc",
    )
    copy_override(
        "content/public/browser/antidetect_mobile_emulation.h",
        "content/public/browser/antidetect_mobile_emulation.h",
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "about_url_loader_factory.cc",\n    "about_url_loader_factory.h",\n',
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        marker="antidetect/mobile_emulation.cc",
    )
    insert_after(
        "content/public/browser/BUILD.gn",
        'source_set("browser_sources") {\n'
        '  # External code should depend on via ":browser" above.\n'
        '  visibility = [ "//content/*" ]\n'
        "  sources = [\n",
        '    "antidetect_mobile_emulation.h",\n',
        marker="antidetect_mobile_emulation.h",
    )
    insert_after(
        SLOW_PREFS,
        '#include "base/trace_event/optional_trace_event.h"\n',
        '#include "content/browser/antidetect/mobile_emulation.h"\n',
        marker="antidetect/mobile_emulation.h",
    )
    insert_after(
        SLOW_PREFS,
        "  pointer_events_max_touch_points_ = ui::MaxTouchPoints();\n",
        "  if (const antidetect::MobileProfile* antidetect_mobile =\n"
        "          antidetect::GetMobileProfile()) {\n"
        "    touch_event_feature_detection_enabled_ = true;\n"
        "    available_pointer_types_ = ui::POINTER_TYPE_COARSE;\n"
        "    available_hover_types_ = ui::HOVER_TYPE_NONE;\n"
        "    primary_pointer_type_ = blink::mojom::PointerType::kPointerCoarseType;\n"
        "    primary_hover_type_ = blink::mojom::HoverType::kHoverNone;\n"
        "    pointer_events_max_touch_points_ = antidetect_mobile->max_touch_points;\n"
        "  }\n",
        marker="antidetect_mobile",
    )
    # Fingerprint-consistency spec 2.4 (D4). A desktop config reports the
    # pointers of the claimed device and not those of the host: a mouse, and a
    # touch screen when navigator.maxTouchPoints is above 0. A Windows Chrome
    # with a mouse and a touch screen reports the hover type of the mouse only.
    insert_after(
        SLOW_PREFS,
        "    pointer_events_max_touch_points_ = antidetect_mobile->max_touch_points;\n"
        "  }\n",
        "  if (std::optional<int> antidetect_touch_points =\n"
        "          antidetect::GetDesktopMaxTouchPoints()) {\n"
        "    const bool antidetect_touch = *antidetect_touch_points > 0;\n"
        "    available_pointer_types_ =\n"
        "        ui::POINTER_TYPE_FINE |\n"
        "        (antidetect_touch ? ui::POINTER_TYPE_COARSE : 0);\n"
        "    available_hover_types_ = ui::HOVER_TYPE_HOVER;\n"
        "    primary_pointer_type_ = blink::mojom::PointerType::kPointerFineType;\n"
        "    primary_hover_type_ = blink::mojom::HoverType::kHoverHoverType;\n"
        "    pointer_events_max_touch_points_ = *antidetect_touch_points;\n"
        "  }\n",
        marker="antidetect::GetDesktopMaxTouchPoints()",
    )
    # A new tab and the replacement contents of a discarded tab.
    tab_model = "chrome/browser/ui/tabs/tab_model.cc"
    insert_after(
        tab_model,
        '#include "chrome/browser/ui/tabs/tab_model.h"\n',
        '#include "content/public/browser/antidetect_mobile_emulation.h"\n',
        marker="antidetect_mobile_emulation.h",
    )
    for contents in ("contents_", "contents.get()"):
        insert_after(
            tab_model,
            "  CreateSessionServiceTabHelper(" + contents + ");\n",
            "  content::AttachAntidetectMobileEmulation(" + contents + ");\n",
            marker="AttachAntidetectMobileEmulation(" + contents + ")",
        )
    # Contents that load before they become a tab: a prerender for a new tab
    # and a no-state prefetch.
    preloads = (
        ("chrome/browser/preloading/prerender/prerender_web_contents_delegate.cc",
         '#include "components/optimization_guide/core/optimization_guide_features.h"\n',
         "void PrerenderWebContentsDelegateImpl::PrerenderWebContentsCreated(\n"
         "    content::WebContents* prerender_web_contents) {\n",
         "prerender_web_contents"),
        ("chrome/browser/preloading/prefetch/no_state_prefetch/"
         "chrome_no_state_prefetch_contents_delegate.cc",
         '#include "components/no_state_prefetch/browser/no_state_prefetch_manager.h"\n',
         "void ChromeNoStatePrefetchContentsDelegate::OnNoStatePrefetchContentsCreated(\n"
         "    content::WebContents* web_contents) {\n"
         "  CHECK(web_contents, base::NotFatalUntil::M163);\n",
         "web_contents"),
    )
    for path, include_anchor, body_anchor, contents in preloads:
        insert_after(
            path,
            include_anchor,
            '#include "content/public/browser/antidetect_mobile_emulation.h"\n',
            marker="antidetect_mobile_emulation.h",
        )
        insert_after(
            path,
            body_anchor,
            "  content::AttachAntidetectMobileEmulation(" + contents + ");\n",
            marker="AttachAntidetectMobileEmulation(" + contents + ")",
        )
    # The emulated ratio is stored as a float quotient of the config ratio and
    # the host scale, so on a 1.25 host the page reads 2.6249998807907104
    # instead of 2.625. A cross-site iframe runs in a process with no
    # emulation and reads the host ratio. Every config returns its own ratio
    # in every frame (hardware-leaks spec D3; the mobile-only form came first).
    add_include(
        "third_party/blink/renderer/core/frame/local_frame.cc",
        '#include "third_party/blink/renderer/platform/back_forward_cache_utils.h"\n',
    )
    revert_edit(
        "third_party/blink/renderer/core/frame/local_frame.cc",
        "  const auto& antidetect_profile = blink::antidetect::DeviceProfile::Get();\n"
        '  if (antidetect_profile.GetBool("navigator.userAgentData.mobile", false)) {\n'
        "    const double antidetect_dpr =\n"
        '        antidetect_profile.GetDouble("screen.devicePixelRatio", -1);\n'
        "    if (antidetect_dpr > 0) {\n"
        "      return antidetect_dpr;\n"
        "    }\n"
        "  }\n",
        "",
    )
    insert_after(
        "third_party/blink/renderer/core/frame/local_frame.cc",
        "  double ratio = page_->InspectorDeviceScaleFactorOverride();\n",
        "  const double antidetect_config_dpr =\n"
        "      blink::antidetect::DeviceProfile::Get().GetDouble(\n"
        '          "screen.devicePixelRatio", -1);\n'
        "  if (antidetect_config_dpr > 0) {\n"
        "    return antidetect_config_dpr;\n"
        "  }\n",
        marker="antidetect_config_dpr",
    )
    integrate_desktop_emulation()


def integrate_desktop_emulation():
    # Hardware-leaks spec D1, D3. mobile_emulation.cc sends a desktop
    # emulation for a desktop config. The renderer keeps the window rect
    # inside the claimed available screen, and every frame, a cross-site
    # iframe included, reads the claimed screen in the device-width and
    # device-height media features. Sec-CH-DPR of a navigation reads the
    # claimed ratio in the browser.
    emulator = "third_party/blink/renderer/core/frame/screen_metrics_emulator.cc"
    add_include(
        emulator,
        '#include "third_party/blink/renderer/core/frame/screen_metrics_emulator.h"\n',
    )
    replace_once(
        emulator,
        "  const display::ScreenInfo& original_screen_info =\n"
        "      original_screen_infos_.current();\n"
        "  gfx::Rect screen_rect = original_screen_info.rect;\n",
        "  // Antidetect LW: a desktop config keeps the window inside the claimed\n"
        "  // available screen (hardware-leaks spec 2.2).\n"
        "  const auto& antidetect_profile = blink::antidetect::DeviceProfile::Get();\n"
        "  const gfx::Size antidetect_available(\n"
        '      antidetect_profile.GetInt("screen.availWidth", -1),\n'
        '      antidetect_profile.GetInt("screen.availHeight", -1));\n'
        "  if (emulating_desktop() && antidetect_available.width() > 0 &&\n"
        "      antidetect_available.height() > 0) {\n"
        "    const gfx::Vector2d antidetect_inset = widget_pos - window_pos;\n"
        "    window_size.SetToMin(antidetect_available);\n"
        "    window_pos.SetToMin(\n"
        "        gfx::Point(antidetect_available.width() - window_size.width(),\n"
        "                   antidetect_available.height() - window_size.height()));\n"
        "    window_pos.SetToMax(gfx::Point());\n"
        "    widget_pos = window_pos + antidetect_inset;\n"
        "  }\n"
        "\n"
        "  const display::ScreenInfo& original_screen_info =\n"
        "      original_screen_infos_.current();\n"
        "  gfx::Rect screen_rect = original_screen_info.rect;\n",
        marker="antidetect_available",
    )
    # Agent-display spec 2.6. A desktop page whose area is not the real one
    # reads the outer size of its own area plus the browser frame. The scale
    # does not tell: a held page in a larger window draws at scale 1.
    insert_after(
        emulator,
        "  if (!emulating_desktop())\n"
        "    window_size = widget_size;\n",
        "\n"
        "  // Antidetect LW: a desktop page with an area of its own keeps the outer\n"
        "  // size of that area (agent-display spec 2.6).\n"
        "  if (emulating_desktop() && !emulation_params_.view_size.IsEmpty() &&\n"
        "      emulation_params_.view_size != original_view_rect().size()) {\n"
        "    window_size =\n"
        "        emulation_params_.view_size +\n"
        "        (original_window_rect().size() - original_view_rect().size());\n"
        "  }\n",
        marker="a desktop page with an area of its own keeps the outer",
    )
    integrate_held_window_rect()
    media_values = "third_party/blink/renderer/core/css/media_values.cc"
    add_include(
        media_values,
        '#include "third_party/blink/renderer/core/css/media_values_cached.h"\n',
    )
    for side in ("Width", "Height"):
        key = "screen." + side.lower()
        insert_after(
            media_values,
            "int MediaValues::CalculateDevice" + side + "(LocalFrame* frame) {\n",
            "  const int antidetect_device_" + side.lower() + " =\n"
            '      blink::antidetect::DeviceProfile::Get().GetInt("' + key + '", -1);\n'
            "  if (antidetect_device_" + side.lower() + " > 0) {\n"
            "    return antidetect_device_" + side.lower() + ";\n"
            "  }\n",
            marker="antidetect_device_" + side.lower(),
        )
    client_hints = "content/browser/client_hints/client_hints.cc"
    insert_after(
        client_hints,
        '#include "content/browser/client_hints/client_hints.h"\n',
        '#include "content/browser/antidetect/mobile_emulation.h"\n',
        marker="antidetect/mobile_emulation.h",
    )
    insert_after(
        client_hints,
        "double GetDeviceScaleFactor() {\n",
        "  if (std::optional<double> antidetect_dpr =\n"
        "          antidetect::GetConfigDevicePixelRatio()) {\n"
        "    return *antidetect_dpr;\n"
        "  }\n",
        marker="antidetect::GetConfigDevicePixelRatio()",
    )
    integrate_child_frame_screen_infos()


def integrate_held_window_rect():
    # Agent-display spec 2.6. A move of the window keeps the outer size that a
    # page reads, also when the desktop drops the shadow margin of the frame.
    insert_after(
        RWHI,
        '#include "content/browser/renderer_host/render_widget_host_impl.h"\n',
        '#include "content/browser/antidetect/mobile_emulation.h"\n',
        marker="antidetect/mobile_emulation.h",
    )
    replace_once(
        RWHI,
        "  if (last_view_screen_rect_ == view_->GetViewBoundsWithoutTransform() &&\n"
        "      last_window_screen_rect_ == view_->GetBoundsInScreenWithoutTransform()) {\n",
        "  const gfx::Rect antidetect_window = antidetect::PageWindowRect(\n"
        "      this, view_->GetBoundsInScreenWithoutTransform());\n"
        "  if (last_view_screen_rect_ == view_->GetViewBoundsWithoutTransform() &&\n"
        "      last_window_screen_rect_ == antidetect_window) {\n",
        marker="last_window_screen_rect_ == antidetect_window)",
    )
    replace_once(
        RWHI,
        "  last_window_screen_rect_ = view_->GetBoundsInScreenWithoutTransform();\n",
        "  last_window_screen_rect_ = antidetect_window;\n",
        marker="last_window_screen_rect_ = antidetect_window;",
    )
    replace_once(
        RWHI,
        "      view_->GetBoundsInScreenWithoutTransform() == last_window_screen_rect_) {\n",
        "      antidetect::PageWindowRect(\n"
        "          this, view_->GetBoundsInScreenWithoutTransform()) ==\n"
        "          last_window_screen_rect_) {\n",
        marker="this, view_->GetBoundsInScreenWithoutTransform()) ==",
    )


def integrate_child_frame_screen_infos():
    # Chromium 159 gives a cross-process child frame the emulated screen infos.
    # The browser divides the frame rect, in pixels of the real scale, by the
    # emulated ratio, so the frame view moves (100 CSS px to 66 at a 1.5
    # config) and a file drag never reaches the frame. The child frames take
    # the real infos again, as on 141.
    widget = "third_party/blink/renderer/core/frame/web_frame_widget_impl.cc"
    replace_once(
        widget,
        "  if (previous_effective_screen_infos != effective_screen_infos) {\n"
        "    // Propagate changes down to child local root RenderWidgets and\n"
        "    // BrowserPlugins in other frame trees/processes.\n"
        "    ForEachRemoteFrameControlledByWidget(\n"
        "        [&effective_screen_infos](RemoteFrame* remote_frame) {\n"
        "          remote_frame->DidChangeScreenInfos(effective_screen_infos);\n"
        "        });\n"
        "  }\n",
        "  // Antidetect LW: a child frame in another process takes the real screen\n"
        "  // infos. The browser divides its frame rect by their scale factor.\n"
        "  if (previous_original_screen_infos != original_screen_infos) {\n"
        "    // Propagate changes down to child local root RenderWidgets and\n"
        "    // BrowserPlugins in other frame trees/processes.\n"
        "    ForEachRemoteFrameControlledByWidget(\n"
        "        [&original_screen_infos](RemoteFrame* remote_frame) {\n"
        "          remote_frame->DidChangeScreenInfos(original_screen_infos);\n"
        "        });\n"
        "  }\n",
        marker="a child frame in another process takes the real screen",
    )
    replace_once(
        "third_party/blink/renderer/core/frame/web_remote_frame_impl.cc",
        "  visual_properties.screen_infos = ancestor_widget->GetScreenInfos();\n",
        "  // Antidetect LW: the real screen infos, as DidUpdateSurfaceAndScreen sends.\n"
        "  visual_properties.screen_infos = ancestor_widget->GetOriginalScreenInfos();\n",
        marker="ancestor_widget->GetOriginalScreenInfos()",
    )


DEVICE_SERVICE = "content/browser/device/device_service.cc"


def integrate_config_geolocation():
    # A config `geolocation` object answers navigator.geolocation with a fixed
    # fix. The device service already asks the embedder for a custom location
    # provider before it builds the network one; the config provider answers
    # that call first. The permission check runs before any provider, so the
    # prompt stays stock.
    copy_override(
        "content/browser/antidetect/config_location_provider.h",
        "content/browser/antidetect/config_location_provider.h",
    )
    copy_override(
        "content/browser/antidetect/config_location_provider.cc",
        "content/browser/antidetect/config_location_provider.cc",
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/config_location_provider.cc",\n'
        '    "antidetect/config_location_provider.h",\n',
        marker="antidetect/config_location_provider.cc",
    )
    insert_after(
        DEVICE_SERVICE,
        '#include "base/threading/sequence_local_storage_slot.h"\n',
        '#include "content/browser/antidetect/config_location_provider.h"\n',
        marker="antidetect/config_location_provider.h",
    )
    replace_once(
        DEVICE_SERVICE,
        "  params->custom_location_provider_callback =\n"
        "      base::BindRepeating(&ContentBrowserClient::OverrideSystemLocationProvider,\n"
        "                          base::Unretained(GetContentClient()->browser()));\n",
        "  params->custom_location_provider_callback = base::BindRepeating(\n"
        "      [](ContentBrowserClient* client)\n"
        "          -> std::unique_ptr<device::LocationProvider> {\n"
        "        if (std::unique_ptr<device::LocationProvider> antidetect_provider =\n"
        "                antidetect::CreateConfigLocationProvider()) {\n"
        "          return antidetect_provider;\n"
        "        }\n"
        "        return client->OverrideSystemLocationProvider();\n"
        "      },\n"
        "      base::Unretained(GetContentClient()->browser()));\n",
        marker="CreateConfigLocationProvider",
    )


COLOR_MIXERS = "chrome/browser/ui/color/chrome_color_mixers.cc"


def integrate_profile_frame_color():
    # Spec D37, revised by D40. With --antidetect-profile-color=#RRGGBB, only the
    # window frame and the tab strip take a tint of the profile color: 55 percent
    # over the theme's header color while focused, 35 percent while not. The
    # toolbar, the pages and the New Tab page keep the default theme, so text
    # contrast stays as stock. A profile that an earlier build started with
    # --install-autogenerated-theme kept that full-color theme; the switch also
    # drops it back to the default theme.
    insert_after(
        COLOR_MIXERS,
        '#include "base/no_destructor.h"\n',
        '#include "base/command_line.h"\n'
        '#include "base/strings/string_number_conversions.h"\n'
        '#include "ui/color/color_mixer.h"\n'
        '#include "ui/color/color_provider.h"\n'
        '#include "ui/color/color_transform.h"\n',
        marker='#include "base/strings/string_number_conversions.h"',
    )
    insert_after(
        COLOR_MIXERS,
        '#include "ui/color/color_provider.h"\n',
        '#include "ui/color/color_recipe.h"\n',
        marker='#include "ui/color/color_recipe.h"',
    )
    insert_after(
        COLOR_MIXERS,
        '#include "ui/color/color_recipe.h"\n',
        '#include "chrome/browser/ui/color/chrome_color_id.h"\n',
        marker='#include "chrome/browser/ui/color/chrome_color_id.h"',
    )
    replace_once(
        COLOR_MIXERS,
        "  if (key.app_controller) {\n"
        "    key.app_controller->AddColorMixers(provider, key);\n"
        "  }\n"
        "}\n",
        "  if (key.app_controller) {\n"
        "    key.app_controller->AddColorMixers(provider, key);\n"
        "  }\n"
        "\n"
        "  const base::CommandLine* antidetect_command_line =\n"
        "      base::CommandLine::ForCurrentProcess();\n"
        "  const std::string antidetect_color =\n"
        '      antidetect_command_line->GetSwitchValueASCII("antidetect-profile-color");\n'
        "  uint32_t antidetect_rgb = 0;\n"
        "  if (antidetect_color.size() == 7 && antidetect_color[0] == '#' &&\n"
        "      base::HexStringToUInt(antidetect_color.substr(1), &antidetect_rgb)) {\n"
        "    const SkColor antidetect_tint = SkColorSetA(antidetect_rgb, SK_AlphaOPAQUE);\n"
        "    ui::ColorMixer& antidetect_mixer = provider->AddMixer();\n"
        "    antidetect_mixer[ui::kColorFrameActive] = ui::AlphaBlend(\n"
        "        {antidetect_tint}, {ui::kColorSysHeader}, 0x8C);\n"
        "    antidetect_mixer[ui::kColorFrameInactive] = ui::AlphaBlend(\n"
        "        {antidetect_tint}, {ui::kColorSysHeaderInactive}, 0x59);\n"
        "    antidetect_mixer[kColorTabBackgroundInactiveFrameActive] = {\n"
        "        ui::kColorFrameActive};\n"
        "    antidetect_mixer[kColorTabBackgroundInactiveFrameInactive] = {\n"
        "        ui::kColorFrameInactive};\n"
        "  }\n"
        "}\n",
        marker='"antidetect-profile-color"',
    )
    insert_after(
        "chrome/browser/themes/theme_service.cc",
        "#endif\n"
        "  }\n"
        "\n"
        "  InitFromPrefs();\n",
        "\n"
        "  if (base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
        '          "antidetect-profile-color") &&\n'
        "      UsingAutogeneratedTheme()) {\n"
        "    UseDefaultTheme();\n"
        "  }\n",
        marker='"antidetect-profile-color"',
    )


BROWSER_WINDOW_STATE = "chrome/browser/ui/browser_window_state.cc"
WINDOW_SIZE_FROM_COMMAND_LINE = (
    "  internal::UpdateWindowBoundsAndShowStateFromCommandLine(parsed_command_line,\n"
    "                                                          bounds, show_state);\n"
)


def integrate_popup_window_size():
    # Spec D43. Stock Chromium applies --window-size to every new window, so a
    # chrome.windows.create or window.open popup opened at the profile window
    # size. Only a tabbed window takes it, as Chromium already does for
    # --start-maximized in WindowSizer::GetWindowDefaultShowState.
    replace_once(
        BROWSER_WINDOW_STATE,
        WINDOW_SIZE_FROM_COMMAND_LINE,
        "  // Antidetect LW: a popup keeps the bounds its opener asked for (D43).\n"
        "  if (browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL) {\n"
        "    internal::UpdateWindowBoundsAndShowStateFromCommandLine(\n"
        "        parsed_command_line, bounds, show_state);\n"
        "  }\n",
        marker="a popup keeps the bounds its opener asked for",
    )


def integrate_profile_window_title():
    # Spec D37. With --antidetect-profile-name, every browser window title ends
    # in the profile name instead of "Chromium", so the task switcher and the
    # overview tell profiles apart. A window title never reaches a web page.
    title_source = "chrome/browser/ui/window_metadata/window_metadata_controller.cc"
    insert_after(
        title_source,
        "#include <string>\n\n",
        '#include "base/command_line.h"\n'
        '#include "base/strings/strcat.h"\n',
        marker='#include "base/strings/strcat.h"',
    )
    stock_return = (
        "  return ((browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL ||\n"
        "           browser_->GetType() == BrowserWindowInterface::Type::TYPE_POPUP) &&\n"
        "          include_app_name)\n"
        "             ? l10n_util::GetStringFUTF16(IDS_BROWSER_WINDOW_TITLE_FORMAT,\n"
        "                                          title)\n"
        "             : title;\n"
    )
    replace_once(
        title_source,
        stock_return,
        "  const base::CommandLine* antidetect_command_line =\n"
        "      base::CommandLine::ForCurrentProcess();\n"
        "  if ((browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL ||\n"
        "       browser_->GetType() == BrowserWindowInterface::Type::TYPE_POPUP) &&\n"
        "      include_app_name &&\n"
        '      antidetect_command_line->HasSwitch("antidetect-profile-name")) {\n'
        "    return base::StrCat(\n"
        "        {title, u\" - \",\n"
        "         base::UTF8ToUTF16(antidetect_command_line->GetSwitchValueUTF8(\n"
        '             "antidetect-profile-name"))});\n'
        "  }\n" + stock_return,
        marker="antidetect-profile-name",
    )


STARTUP_INFOBARS = "chrome/browser/ui/startup/infobar_utils.cc"


def integrate_quiet_startup_infobars():
    # The engine runs with flags Chrome calls unsupported (--no-sandbox) and with
    # no Google API keys by design, so both startup warnings are noise.
    replace_once(
        STARTUP_INFOBARS,
        "  if (show_bad_flags_security_warnings) {\n"
        "    ShowBadFlagsPrompt(web_contents);\n"
        "  }\n",
        "  // Antidetect LW: no unsupported-flag infobar.\n",
        marker="no unsupported-flag infobar",
    )
    replace_once(
        STARTUP_INFOBARS,
        "  if (!google_apis::HasAPIKeyConfigured()) {\n"
        "    if (infobars::IsInfoBarMigrated(\n"
        "            infobars::InfoBarDelegate::GOOGLE_API_KEYS_INFOBAR_DELEGATE)) {\n"
        "      if (auto* manager =\n"
        "              infobars::BrowserInfoBarManager::From(g_browser_process)) {\n"
        "        manager->Show(\n"
        "            tabs::TabInterface::GetFromContents(web_contents),\n"
        "            infobars::InfoBarDelegate::GOOGLE_API_KEYS_INFOBAR_DELEGATE);\n"
        "      }\n"
        "    } else {\n"
        "      GoogleApiKeysInfoBarDelegate::Create(infobar_manager);\n"
        "    }\n"
        "  }\n",
        "  // Antidetect LW: no missing-API-keys infobar.\n",
        marker="no missing-API-keys infobar",
    )


GOOGLE_OFF_SWITCH = "antidetect-google-services-off"
GAIA_COOKIE_MANAGER = "components/signin/internal/identity_manager/gaia_cookie_manager_service.cc"
FM_TOKEN_UPLOADER_FACTORY = "chrome/browser/policy/cloud/user_fm_registration_token_uploader_factory.cc"
NTP_HANDLER = "chrome/browser/ui/webui/new_tab_page/new_tab_page_handler.cc"
HAS_GOOGLE_OFF_SWITCH = (
    "base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
    '          "' + GOOGLE_OFF_SWITCH + '")'
)


def integrate_google_services_off():
    # App spec D44. The core passes --antidetect-google-services-off only when a
    # profile turns Google services off. Under it the browser skips three calls
    # that no feature switch stops: /ListAccounts, the two policy FCM
    # registrations that start the GCM checkin, and the New Tab doodle fetch.
    # A page that loads Google, or that subscribes to Web Push, still does so.
    insert_after(
        GAIA_COOKIE_MANAGER,
        "#include <vector>\n\n",
        '#include "base/command_line.h"\n',
        marker='#include "base/command_line.h"',
    )
    insert_after(
        GAIA_COOKIE_MANAGER,
        "void GaiaCookieManagerService::TriggerListAccounts() {\n",
        "  // Antidetect LW: no /ListAccounts with Google services off (D44).\n"
        "  if (" + HAS_GOOGLE_OFF_SWITCH + ") {\n"
        "    return;\n"
        "  }\n",
        marker=GOOGLE_OFF_SWITCH,
    )
    insert_after(
        FM_TOKEN_UPLOADER_FACTORY,
        '#include "build/build_config.h"\n',
        '#include "base/command_line.h"\n',
        marker='#include "base/command_line.h"',
    )
    replace_once(
        FM_TOKEN_UPLOADER_FACTORY,
        "  if (!policy_manager) {\n"
        "    return nullptr;\n"
        "  }\n",
        "  // Antidetect LW: no policy FCM token with Google services off (D44).\n"
        "  if (!policy_manager || " + HAS_GOOGLE_OFF_SWITCH + ") {\n"
        "    return nullptr;\n"
        "  }\n",
        marker=GOOGLE_OFF_SWITCH,
    )
    insert_after(
        NTP_HANDLER,
        "void NewTabPageHandler::GetDoodle(GetDoodleCallback callback) {\n",
        "  // Antidetect LW: no doodle fetch with Google services off (D44).\n"
        "  if (" + HAS_GOOGLE_OFF_SWITCH + ") {\n"
        "    std::move(callback).Run(nullptr);\n"
        "    return;\n"
        "  }\n",
        marker=GOOGLE_OFF_SWITCH,
    )


WAR_INFO = "extensions/common/manifest_handlers/web_accessible_resources_info"
WAR_INCLUDE = '#include "' + WAR_INFO + '.h"\n'
HIDES = "WebAccessibleResourcesInfo::AntidetectHidesExtensions()"


def integrate_hide_extensions():
    # Spec D30. With --antidetect-hide-extensions, every web-accessible resource
    # acts as use_dynamic_url: chrome.runtime.getURL() gives the per-session guid
    # URL, and a page load by the fixed extension id fails like a missing one.
    # Web pages also lose externally_connectable access, so no extension puts
    # chrome.runtime on a page.
    insert_after(
        "content/browser/renderer_host/render_process_host_impl.cc",
        "static const char* const kSwitchNames[] = {\n",
        '      "antidetect-hide-extensions",\n',
        marker="antidetect-hide-extensions",
    )
    insert_after(
        WAR_INFO + ".h",
        "  static bool ShouldUseDynamicUrl(const Extension* extension,\n"
        "                                  const std::string& resource);\n",
        "\n"
        "  // True when the browser runs with --antidetect-hide-extensions (spec D30).\n"
        "  static bool AntidetectHidesExtensions();\n",
        marker="AntidetectHidesExtensions",
    )
    insert_after(
        WAR_INFO + ".cc",
        '#include "base/feature_list.h"\n',
        '#include "base/command_line.h"\n',
        marker="base/command_line.h",
    )
    replace_once(
        WAR_INFO + ".cc",
        "// static\n"
        "bool WebAccessibleResourcesInfo::ShouldUseDynamicUrl(",
        "// static\n"
        "bool " + HIDES + " {\n"
        "  static const bool hides = base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
        '      "antidetect-hide-extensions");\n'
        "  return hides;\n"
        "}\n"
        "\n"
        "// static\n"
        "bool WebAccessibleResourcesInfo::ShouldUseDynamicUrl(",
        marker="bool " + HIDES,
    )
    replace_once(
        WAR_INFO + ".cc",
        "    if (matches && entry.use_dynamic_url) {\n",
        "    if (matches && (entry.use_dynamic_url || AntidetectHidesExtensions())) {\n",
        marker="(entry.use_dynamic_url || AntidetectHidesExtensions())",
    )
    # Only the access check needs the guid. IsResourceWebAccessible, the CORS
    # header path, runs after the access check and keeps stock behavior.
    insert_after(
        WAR_INFO + ".cc",
        "    const GURL& upstream_url) {\n"
        "  CHECK(extension);\n"
        "  CHECK(target_url.SchemeIs(kExtensionScheme));\n",
        "\n"
        "  if (AntidetectHidesExtensions() &&\n"
        "      target_url.host() != extension->guid() &&\n"
        "      upstream_url.host() != extension->guid()) {\n"
        "    return false;\n"
        "  }\n",
        marker="target_url.host() != extension->guid()",
    )
    insert_after(
        "extensions/renderer/native_extension_bindings_system.cc",
        '#include "extensions/common/manifest_handlers/externally_connectable.h"\n',
        WAR_INCLUDE,
        marker=WAR_INCLUDE,
    )
    insert_after(
        "extensions/renderer/native_extension_bindings_system.cc",
        "bool CanWebpageContextConnectExternally(ScriptContext* context) {\n",
        "  if (" + HIDES + ") {\n"
        "    return false;\n"
        "  }\n",
        marker="if (" + HIDES + ")",
    )
    insert_after(
        "extensions/browser/api/messaging/message_service.cc",
        '#include "extensions/common/manifest_handlers/externally_connectable.h"\n',
        WAR_INCLUDE,
        marker=WAR_INCLUDE,
    )
    replace_once(
        "extensions/browser/api/messaging/message_service.cc",
        "        is_externally_connectable = externally_connectable->matches.MatchesURL(\n"
        "            util::GetURLForExtensionPermissionCheck(source_render_frame_host));\n",
        "        is_externally_connectable =\n"
        "            !" + HIDES + " &&\n"
        "            externally_connectable->matches.MatchesURL(\n"
        "                util::GetURLForExtensionPermissionCheck(\n"
        "                    source_render_frame_host));\n",
        marker="!" + HIDES,
    )


EXTENSION_SERVICE = "chrome/browser/extensions/extension_service.cc"
EXTENSION_PURGE = "chrome/browser/antidetect/extension_data_purge"


def integrate_load_extension_gate():
    # Profile-extensions spec 2.2 (D1, R2). A profile that turns on Enhanced
    # Safe Browsing keeps every --load-extension extension. The policy gate
    # (ExtensionInstallTypeBlocklist) stays: the engine runs no policy.
    replace_once(
        EXTENSION_SERVICE,
        "    if (safe_browsing::IsEnhancedProtectionEnabled(*profile_->GetPrefs())) {\n"
        '      VLOG(1) << "--load-extension is not allowed for users opted into "\n'
        '              << "Enhanced Safe Browsing, ignoring.";\n'
        "      return;\n"
        "    }\n",
        "    // Antidetect LW: Enhanced Safe Browsing keeps --load-extension.\n",
        marker="Enhanced Safe Browsing keeps --load-extension",
    )


def integrate_remove_extension_data():
    # Profile-extensions spec 2.10 (D9, R12). With
    # --antidetect-remove-extension-data=<id>,<id>, ExtensionService::Init
    # clears the data of each id first and loads --load-extension after it.
    # Without the switch the load runs at its stock place, in the same task.
    for suffix in (".h", ".cc"):
        copy_override(EXTENSION_PURGE + suffix, EXTENSION_PURGE + suffix)
    insert_after(
        "chrome/browser/extensions/BUILD.gn",
        '    "data_deleter.cc",\n    "data_deleter.h",\n',
        '    "//' + EXTENSION_PURGE + '.cc",\n'
        '    "//' + EXTENSION_PURGE + '.h",\n',
        marker="//" + EXTENSION_PURGE,
    )
    insert_after(
        EXTENSION_SERVICE,
        '#include "build/chromeos_buildflags.h"\n',
        '#include "' + EXTENSION_PURGE + '.h"\n',
        marker=EXTENSION_PURGE + ".h",
    )
    replace_once(
        EXTENSION_SERVICE,
        "  if (load_command_line_extensions) {\n"
        "    LoadExtensionsFromCommandLineFlag(switches::kLoadExtension);\n"
        "  }\n",
        "  // Antidetect LW: the extension data purge runs before --load-extension\n"
        "  // (profile-extensions spec 2.10).\n"
        "  antidetect::PurgeExtensionDataThen(\n"
        "      profile_,\n"
        "      base::BindOnce(\n"
        "          [](base::WeakPtr<ExtensionService> service, bool load) {\n"
        "            if (service && load) {\n"
        "              service->LoadExtensionsFromCommandLineFlag(\n"
        "                  switches::kLoadExtension);\n"
        "            }\n"
        "          },\n"
        "          weak_ptr_factory_.GetWeakPtr(), load_command_line_extensions));\n",
        marker="antidetect::PurgeExtensionDataThen",
    )


LOAD_RECORD = "extensions/browser/antidetect/command_line_install_record"
LAZY_EVENT_DISPATCH = "extensions/browser/events/lazy_event_dispatch_util.cc"


def integrate_command_line_install_event():
    # Each launch installs a --load-extension extension again, and stock
    # Chromium then fires runtime.onInstalled "install" at every launch.
    # LazyEventDispatchUtil stores the pending event of runtime.onInstalled and
    # runtime.onExtensionLoaded. It now stores none when the profile loaded the
    # same version before, and the recorded version as previousVersion of an
    # update.
    for suffix in (".h", ".cc"):
        copy_override(LOAD_RECORD + suffix, LOAD_RECORD + suffix)
    insert_after(
        "extensions/browser/BUILD.gn",
        '    "events/lazy_event_dispatch_util.h",\n',
        '    "//' + LOAD_RECORD + '.cc",\n'
        '    "//' + LOAD_RECORD + '.h",\n',
        marker="//" + LOAD_RECORD,
    )
    insert_after(
        LAZY_EVENT_DISPATCH,
        '#include "content/public/browser/browser_context.h"\n',
        '#include "' + LOAD_RECORD + '.h"\n',
        marker=LOAD_RECORD + ".h",
    )
    insert_after(
        LAZY_EVENT_DISPATCH,
        "  base::Version previous_version = ExtensionRegistry::Get(browser_context_)\n"
        "                                       ->GetStoredVersion(extension->id());\n",
        "  // Antidetect LW: no install event for a launch that loads the same\n"
        "  // --load-extension version again.\n"
        "  if (!RecordCommandLineLoad(*prefs, *extension, previous_version)) {\n"
        "    RemovePendingOnInstallInfoFromPref(extension->id());\n"
        "    return;\n"
        "  }\n",
        marker="RecordCommandLineLoad",
    )


EXTENSION_POLICY = "chrome/browser/antidetect/extension_policy_provider"
EXTENSION_POLICY_SNAPSHOT = "chrome/browser/antidetect/extension_policy_snapshot"
POLICY_CONNECTOR = "chrome/browser/policy/chrome_browser_policy_connector.cc"
PROFILE_POLICY_CONNECTOR = "chrome/browser/policy/profile_policy_connector.cc"
MANAGED_STORE_CACHE = "chrome/browser/extensions/api/storage/managed_value_store_cache.cc"


def integrate_extension_policy():
    # Extension-settings spec 2.2 (D1, D2, D6). The provider reads the file of
    # --antidetect-extension-policy in CreatePolicyProviders, before any
    # extension loads. Managed storage reads the profile policy service, which
    # takes only the providers that ProfilePolicyConnector::Init names, so a
    # second edit adds it there behind a SchemaRegistryTrackingPolicyProvider,
    # as the platform provider. That wrapper drops each value that the
    # extension's storage.managed_schema does not declare.
    for suffix in (".h", ".cc"):
        copy_override(EXTENSION_POLICY + suffix, EXTENSION_POLICY + suffix)
    insert_after(
        "chrome/browser/policy/BUILD.gn",
        '    "chrome_browser_policy_connector.cc",\n',
        '    "//' + EXTENSION_POLICY + '.cc",\n'
        '    "//' + EXTENSION_POLICY + '.h",\n',
        marker="//" + EXTENSION_POLICY,
    )
    for connector in (POLICY_CONNECTOR, PROFILE_POLICY_CONNECTOR):
        header = connector.replace(".cc", ".h")
        insert_after(
            connector,
            '#include "' + header + '"\n',
            '\n#include "' + EXTENSION_POLICY + '.h"\n',
            marker=EXTENSION_POLICY + ".h",
        )
    # D6 on 159.0.8154.58: LocalBrowserManagementStatusProvider and
    # LocalDomainBrowserManagementStatusProvider answer COMPUTER_LOCAL, the
    # "Managed by your organization" line, when HasMachineLevelPolicies() is
    # true. That counts every namespace of the platform provider, the
    # machine-level cloud manager and the command-line provider. The new
    # provider is none of them, and the other status providers read the cloud
    # store or POLICY_DOMAIN_CHROME only.
    insert_after(
        POLICY_CONNECTOR,
        "    providers.push_back(std::move(command_line_provider));\n"
        "  }\n",
        "\n"
        "  // Antidetect LW: the managed storage values of\n"
        "  // --antidetect-extension-policy (extension-settings spec 2.2). Not\n"
        "  // platform_provider_ or command_line_provider_: HasMachineLevelPolicies()\n"
        "  // counts their extension values, and its answer shows \"Managed by your\n"
        "  // organization\" (spec D6).\n"
        "  providers.push_back(\n"
        "      antidetect::ExtensionPolicyProvider::CreateFromCommandLine(\n"
        "          *base::CommandLine::ForCurrentProcess()));\n",
        marker="antidetect::ExtensionPolicyProvider::CreateFromCommandLine",
    )
    insert_after(
        PROFILE_POLICY_CONNECTOR,
        "    AppendPolicyProviderWithSchemaTracking(platform_provider, schema_registry);\n"
        "  }\n",
        "  // Antidetect LW: managed storage reads this policy service\n"
        "  // (extension-settings spec 2.2).\n"
        "  if (ConfigurationPolicyProvider* extension_policy =\n"
        "          antidetect::ExtensionPolicyProvider::Get()) {\n"
        "    AppendPolicyProviderWithSchemaTracking(extension_policy, schema_registry);\n"
        "  }\n",
        marker="antidetect::ExtensionPolicyProvider::Get()",
    )
    integrate_managed_storage_first_read()


def integrate_managed_storage_first_read():
    # Extension-settings spec 3.3, R6. ManagedValueStoreCache queues each read
    # until the profile policy service is ready, about 3.4 s into a launch on
    # the Mac 159 build. Authenticator waits 10 ms, then opens its help page.
    # A read for an id that the provider holds values for gets them at once.
    # //chrome/browser/policy:impl depends on //chrome/browser/extensions, so
    # the snapshot sits in the extensions target and the cache needs no new dep.
    for suffix in (".h", ".cc"):
        copy_override(EXTENSION_POLICY_SNAPSHOT + suffix,
                      EXTENSION_POLICY_SNAPSHOT + suffix)
    insert_after(
        "chrome/browser/extensions/BUILD.gn",
        '    "api/storage/managed_value_store_cache.cc",\n'
        '    "api/storage/managed_value_store_cache.h",\n',
        '    "//' + EXTENSION_POLICY_SNAPSHOT + '.cc",\n'
        '    "//' + EXTENSION_POLICY_SNAPSHOT + '.h",\n',
        marker="//" + EXTENSION_POLICY_SNAPSHOT,
    )
    insert_after(
        MANAGED_STORE_CACHE,
        '#include "build/chromeos_buildflags.h"\n',
        '#include "' + EXTENSION_POLICY_SNAPSHOT + '.h"\n',
        marker=EXTENSION_POLICY_SNAPSHOT + ".h",
    )
    replace_once(
        MANAGED_STORE_CACHE,
        "  if (is_policy_service_initialized_) {\n"
        "    std::move(callback).Run(&GetOrCreateStore(extension->id()));\n"
        "  } else {\n",
        "  if (is_policy_service_initialized_) {\n"
        "    std::move(callback).Run(&GetOrCreateStore(extension->id()));\n"
        "  } else if (policy::PolicyMap antidetect_policy =\n"
        "                 antidetect::ExtensionPolicySnapshot(extension->id());\n"
        "             !antidetect_policy.empty()) {\n"
        "    // Antidetect LW: the values of --antidetect-extension-policy answer\n"
        "    // before the policy service is ready (extension-settings spec 3.3).\n"
        "    // OnPolicyServiceInitialized then writes them filtered by the schema.\n"
        "    PolicyValueStore& store = GetOrCreateStore(extension->id());\n"
        "    store.SetCurrentPolicy(antidetect_policy);\n"
        "    std::move(callback).Run(&store);\n"
        "  } else {\n",
        marker="antidetect::ExtensionPolicySnapshot(",
    )


FONTS = "third_party/blink/renderer/platform/fonts/"
FONT_CACHE = FONTS + "font_cache.cc"
FONT_POLICY_INCLUDE = (
    '#include "third_party/blink/renderer/platform/antidetect/font_policy.h"\n'
)
FONT_SET_INCLUDE = '#include "content/browser/antidetect/font_set.h"\n'


STORAGE_PARTITION = "content/browser/storage_partition_impl.cc"
BLUETOOTH_SERVICE = "content/browser/bluetooth/web_bluetooth_service_impl.cc"
BLUETOOTH_CHOOSER = "content/browser/bluetooth/bluetooth_device_chooser_controller.cc"
CLAIMED_DISK_INCLUDE = '#include "content/browser/antidetect/claimed_disk.h"\n'
CLAIMED_BLUETOOTH_INCLUDE = (
    '#include "content/browser/antidetect/claimed_bluetooth.h"\n'
)


def integrate_host_signals():
    # The storage quota and the Bluetooth adapter follow the device config on
    # every host (docs/specs/2026-11-23-host-signal-consistency.md, D1, D4).
    # A config without storage.volumeBytes or bluetooth.adapterPresent keeps
    # the stock reading of that surface.
    names = ("claimed_bluetooth.cc", "claimed_bluetooth.h",
             "claimed_disk.cc", "claimed_disk.h")
    for name in names:
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/platform_api_stubs.cc",\n'
        '    "antidetect/platform_api_stubs.h",\n',
        "".join(f'    "antidetect/{name}",\n' for name in names),
        marker="antidetect/claimed_disk.cc",
    )
    insert_after(
        STORAGE_PARTITION,
        '#include "content/browser/background_fetch/background_fetch_context.h"\n',
        CLAIMED_DISK_INCLUDE,
        marker=CLAIMED_DISK_INCLUDE,
    )
    replace_once(
        STORAGE_PARTITION,
        "      storage::GetDefaultDeviceInfoHelper(), std::move(callback));\n",
        "      antidetect::QuotaDiskHelper(), std::move(callback));\n",
        marker="antidetect::QuotaDiskHelper()",
    )
    insert_after(
        BLUETOOTH_SERVICE,
        '#include "content/browser/bluetooth/advertisement_client.h"\n',
        CLAIMED_BLUETOOTH_INCLUDE,
        marker=CLAIMED_BLUETOOTH_INCLUDE,
    )
    # After the GetBluetoothAllowed check, so a blocked origin reads false.
    insert_after(
        BLUETOOTH_SERVICE,
        "void WebBluetoothServiceImpl::GetAvailability(\n"
        "    GetAvailabilityCallback callback) {\n"
        "  if (GetBluetoothAllowed() != blink::mojom::WebBluetoothResult::SUCCESS) {\n"
        "    std::move(callback).Run(/*result=*/false);\n"
        "    return;\n"
        "  }\n",
        "\n"
        "  if (std::optional<bool> antidetect_adapter =\n"
        "          antidetect::ClaimedBluetoothAdapter()) {\n"
        "    std::move(callback).Run(*antidetect_adapter);\n"
        "    return;\n"
        "  }\n",
        marker="std::move(callback).Run(*antidetect_adapter)",
    )
    insert_after(
        BLUETOOTH_SERVICE,
        "  RecordRequestDeviceOptions(options);\n",
        "\n"
        "  if (std::optional<blink::mojom::WebBluetoothResult> antidetect_result =\n"
        "          antidetect::ClaimedRequestDeviceResult(\n"
        "              options->filters && BluetoothBlocklist::Get().IsExcluded(\n"
        "                                      options->filters.value()),\n"
        "              GetBluetoothAllowed(),\n"
        "              BluetoothAdapterFactoryWrapper::Get()\n"
        "                  .IsLowEnergySupported())) {\n"
        "    std::move(callback).Run(*antidetect_result, nullptr /* device */);\n"
        "    return;\n"
        "  }\n",
        marker="antidetect::ClaimedRequestDeviceResult(",
    )
    insert_after(
        BLUETOOTH_CHOOSER,
        '#include "content/browser/bluetooth/bluetooth_blocklist.h"\n',
        CLAIMED_BLUETOOTH_INCLUDE,
        marker=CLAIMED_BLUETOOTH_INCLUDE,
    )
    # A host with Low Energy and no adapter: a claimed adapter reads as a
    # chooser that the user closed.
    replace_once(
        BLUETOOTH_CHOOSER,
        "    PostErrorCallback(WebBluetoothResult::NO_BLUETOOTH_ADAPTER);\n",
        "    PostErrorCallback(\n"
        "        antidetect::ClaimedBluetoothAdapter().value_or(false)\n"
        "            ? WebBluetoothResult::CHOOSER_CANCELLED\n"
        "            : WebBluetoothResult::NO_BLUETOOTH_ADAPTER);\n",
        marker="antidetect::ClaimedBluetoothAdapter().value_or(false)",
    )


DESKTOP_PRESENCE_INCLUDE = '#include "ui/base/antidetect/desktop_presence.h"\n'
# One module per system holds the window edits of a move off the desktop.
PRESENCE_SYSTEMS = (presence_linux, presence_win, presence_mac)


def integrate_desktop_presence():
    # A running browser leaves the desktop and comes back with no restart. The
    # state is one per browser process, and each window system reads it.
    for name in ("desktop_presence.cc", "desktop_presence.h"):
        copy_override("ui/base/antidetect/" + name,
                      "ui/base/antidetect/" + name)
    insert_after(
        "ui/base/BUILD.gn",
        '    "accelerators/command.cc",\n',
        '    "antidetect/desktop_presence.cc",\n'
        '    "antidetect/desktop_presence.h",\n',
        marker="antidetect/desktop_presence.cc",
    )
    for system in PRESENCE_SYSTEMS:
        system.integrate(sys.modules[__name__])


FRAME_SINK = "components/viz/service/frame_sinks/root_compositor_frame_sink_impl.cc"
GPU_PROCESS_HOST = "content/browser/gpu/gpu_process_host.cc"
# The frame interval of the --antidetect-frame-rate that the browser gives the
# GPU process. Zero with no usable value.
FRAME_INTERVAL = """\
namespace {

// Antidetect LW: the frame interval of the claimed rate, zero with none.
base::TimeDelta AntidetectFrameInterval() {
  static const base::TimeDelta interval = [] {
    double rate = 0;
    const std::string value =
        base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
            "antidetect-frame-rate");
    return base::StringToDouble(value, &rate) && rate >= 1
               ? base::Seconds(1 / rate)
               : base::TimeDelta();
  }();
  return interval;
}

}  // namespace
\n"""
# A claimed rate takes a timer source on every system. Windows and macOS
# otherwise pace on an external source that follows the monitor.
CLAIMED_BEGIN_FRAME_SOURCE = """\
    if (AntidetectFrameInterval().is_positive() &&
        !params->disable_frame_rate_limit) {
      synthetic_begin_frame_source =
          std::make_unique<DelayBasedBeginFrameSource>(
              std::make_unique<DelayBasedTimeSource>(
                  base::SingleThreadTaskRunner::GetCurrentDefault().get()),
              restart_id);
    } else if (params->disable_frame_rate_limit) {\n"""


def integrate_claimed_display_signals():
    # Agent-display spec 2.5. The frame rate and prefers-reduced-motion follow
    # the launch and not the monitor or the desktop settings of the host.
    integrate_claimed_frame_rate()
    contents = "content/browser/web_contents/web_contents_impl.cc"
    insert_after(
        contents,
        '#include "content/browser/web_contents/web_contents_impl.h"\n',
        '#include "content/browser/antidetect/mobile_emulation.h"\n',
        marker="antidetect/mobile_emulation.h",
    )
    replace_once(
        contents,
        "  prefs.prefers_reduced_motion = gfx::Animation::PrefersReducedMotion();\n",
        "  prefs.prefers_reduced_motion =\n"
        "      antidetect::GetConfigPrefersReducedMotion().value_or(\n"
        "          gfx::Animation::PrefersReducedMotion());\n",
        marker="antidetect::GetConfigPrefersReducedMotion()",
    )


def integrate_claimed_frame_rate():
    # The browser caps the claimed rate at the fastest monitor and passes it to
    # the GPU process. Viz paces every root compositor at that rate from the
    # first frame, and drops the vsync timing of the host monitor.
    for name in ("monitor_rate.cc", "monitor_rate.h"):
        copy_override("ui/base/antidetect/" + name, "ui/base/antidetect/" + name)
    insert_after(
        "ui/base/BUILD.gn",
        '    "accelerators/command.cc",\n',
        '    "antidetect/monitor_rate.cc",\n'
        '    "antidetect/monitor_rate.h",\n',
        marker="antidetect/monitor_rate.cc",
    )
    output = presence_linux.WAYLAND_HOST + "wayland_output.cc"
    insert_after(
        output,
        '#include "ui/display/display.h"\n',
        '#include "ui/base/antidetect/monitor_rate.h"\n',
        marker="antidetect/monitor_rate.h",
    )
    insert_after(
        output,
        "  if (self && (flags & WL_OUTPUT_MODE_CURRENT)) {\n"
        "    self->physical_size_ = gfx::Size(width, height);\n",
        "    // The refresh of wl_output.mode is in mHz.\n"
        "    ui::antidetect::NoteMonitorRate(refresh / 1000.0f);\n",
        marker="ui::antidetect::NoteMonitorRate(",
    )
    for name in ("claimed_frame_rate.cc", "claimed_frame_rate.h"):
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/claimed_frame_rate.cc",\n'
        '    "antidetect/claimed_frame_rate.h",\n',
        marker="antidetect/claimed_frame_rate.cc",
    )
    insert_after(
        GPU_PROCESS_HOST,
        '#include "content/browser/gpu/gpu_process_host.h"\n',
        '#include "content/browser/antidetect/claimed_frame_rate.h"\n',
        marker="antidetect/claimed_frame_rate.h",
    )
    insert_after(
        GPU_PROCESS_HOST,
        "  cmd_line->CopySwitchesFrom(browser_command_line, kSwitchNames);\n",
        "  antidetect::AppendClaimedFrameRate(*cmd_line);\n",
        marker="antidetect::AppendClaimedFrameRate(",
    )
    integrate_frame_sink_rate()


def integrate_frame_sink_rate():
    insert_after(
        FRAME_SINK,
        '#include "base/containers/flat_set.h"\n',
        '#include "base/command_line.h"\n'
        '#include "base/strings/string_number_conversions.h"\n',
        marker="base/command_line.h",
    )
    replace_once(
        FRAME_SINK,
        "std::unique_ptr<RootCompositorFrameSinkImpl>\n"
        "RootCompositorFrameSinkImpl::Create(\n",
        FRAME_INTERVAL
        + "std::unique_ptr<RootCompositorFrameSinkImpl>\n"
        "RootCompositorFrameSinkImpl::Create(\n",
        marker="base::TimeDelta AntidetectFrameInterval()",
    )
    replace_once(
        FRAME_SINK,
        "    if (params->disable_frame_rate_limit) {\n",
        CLAIMED_BEGIN_FRAME_SOURCE,
        marker="!params->disable_frame_rate_limit) {",
    )
    replace_once(
        FRAME_SINK,
        "  return impl;\n",
        "  if (AntidetectFrameInterval().is_positive()) {\n"
        "    impl->SetDisplayVSyncParameters(base::TimeTicks::Now(),\n"
        "                                    AntidetectFrameInterval());\n"
        "  }\n"
        "\n"
        "  return impl;\n",
        marker="impl->SetDisplayVSyncParameters(base::TimeTicks::Now(),",
    )
    insert_after(
        FRAME_SINK,
        "void RootCompositorFrameSinkImpl::SetDisplayVSyncParameters(\n"
        "    base::TimeTicks timebase,\n"
        "    base::TimeDelta interval) {\n",
        "  // The first call sets the claimed rate. A later call carries the timing\n"
        "  // of the host monitor.\n"
        "  if (AntidetectFrameInterval().is_positive()) {\n"
        "    if (!display_frame_timebase_.is_null()) {\n"
        "      return;\n"
        "    }\n"
        "    interval = AntidetectFrameInterval();\n"
        "  }\n"
        "\n",
        marker="if (!display_frame_timebase_.is_null())",
    )


def add_font_policy_include(rel, anchor):
    insert_after(rel, anchor, FONT_POLICY_INCLUDE,
                 marker="platform/antidetect/font_policy.h")


def integrate_fonts():
    # Hardware-leaks spec D4, D6. The renderer accepts a system family only
    # when the config lists it, maps the CSS generic families, system-ui and
    # emoji to the OS profile, and tries the store-manifest aliases of a listed
    # family. The browser reads the --antidetect-font-set file, passes the
    # aliases to each renderer, and on Windows and macOS loads the set's files.
    for name in ("font_policy.h", "font_policy.cc", "font_set_mac.h", "font_set_mac.mm",
                 "font_match_mac.h", "font_match_mac.mm"):
        copy_override("blink/platform/antidetect/" + name,
                      "third_party/blink/renderer/platform/antidetect/" + name)
    for name in ("font_set.h", "font_set.cc", "font_set_win.h", "font_set_win.cc"):
        copy_override("content/browser/antidetect/" + name,
                      "content/browser/antidetect/" + name)
    for name in ("dwrite_font_set_win.h", "dwrite_font_set_win.cc"):
        copy_override("content/common/antidetect/" + name,
                      "content/common/antidetect/" + name)
    insert_after(
        "third_party/blink/renderer/platform/BUILD.gn",
        '    "antidetect/noise.cc",\n    "antidetect/noise.h",\n',
        '    "antidetect/font_policy.cc",\n    "antidetect/font_policy.h",\n',
        marker="antidetect/font_policy.cc",
    )
    insert_after(
        "third_party/blink/renderer/platform/BUILD.gn",
        '      "fonts/mac/font_cache_mac.mm",\n',
        '      "antidetect/font_match_mac.h",\n      "antidetect/font_match_mac.mm",\n'
        '      "antidetect/font_set_mac.h",\n      "antidetect/font_set_mac.mm",\n',
        marker="antidetect/font_match_mac.mm",
    )
    insert_after(
        "content/browser/BUILD.gn",
        '    "antidetect/mobile_emulation.cc",\n    "antidetect/mobile_emulation.h",\n',
        '    "antidetect/font_set.cc",\n    "antidetect/font_set.h",\n',
        marker='"antidetect/font_set.cc"',
    )
    insert_after(
        "content/browser/BUILD.gn",
        '      "renderer_host/dwrite_font_proxy_impl_win.cc",\n'
        '      "renderer_host/dwrite_font_proxy_impl_win.h",\n',
        '      "antidetect/font_set_win.cc",\n      "antidetect/font_set_win.h",\n',
        marker="antidetect/font_set_win.cc",
    )
    insert_after(
        "content/common/BUILD.gn",
        '      "font_cache_dispatcher_win.cc",\n',
        '      "antidetect/dwrite_font_set_win.cc",\n'
        '      "antidetect/dwrite_font_set_win.h",\n',
        marker="antidetect/dwrite_font_set_win.cc",
    )
    integrate_font_lookup()
    integrate_font_metrics()
    integrate_dwrite_glyph_bounds()
    integrate_windows_style_names()
    integrate_windows_variable_advances()
    integrate_font_platforms()
    integrate_font_browser()


def integrate_font_lookup():
    # The page lookups: a named family in a font-family list, the generic
    # families, system-ui, document.fonts.check, local() and emoji fallback.
    add_font_policy_include(
        FONTS + "font_fallback_list.cc",
        '#include "third_party/blink/renderer/platform/fonts/font_cache.h"\n',
    )
    replace_once(
        FONTS + "font_fallback_list.cc",
        "      if (!curr_family->FamilyName().empty()) {\n",
        "      if (!curr_family->FamilyName().empty() &&\n"
        "          antidetect::FontFamilyAllowed(curr_family->FamilyName())) {\n",
        marker="antidetect::FontFamilyAllowed(curr_family->FamilyName())) {\n"
        "        if (auto*",
    )
    replace_once(
        FONTS + "font_fallback_list.cc",
        "    if (!result && !curr_family->FamilyName().empty()) {\n",
        "    if (!result && !curr_family->FamilyName().empty() &&\n"
        "        antidetect::FontFamilyAllowed(curr_family->FamilyName())) {\n",
        marker="    if (!result && !curr_family->FamilyName().empty() &&\n",
    )
    add_font_policy_include(
        FONTS + "font_selector.cc",
        '#include "third_party/blink/renderer/platform/fonts/font_cache.h"\n',
    )
    replace_once(
        FONTS + "font_selector.cc",
        "    return g_empty_atom;\n  }\n#if BUILDFLAG(IS_ANDROID)\n",
        "    return g_empty_atom;\n  }\n"
        "  const AtomicString antidetect_generic =\n"
        "      antidetect::GenericFontFamily(font_description, generic_family_name);\n"
        "  if (!antidetect_generic.empty()) {\n"
        "    return antidetect_generic;\n"
        "  }\n"
        "#if BUILDFLAG(IS_ANDROID)\n",
        marker="antidetect_generic",
    )
    add_font_policy_include(
        FONT_CACHE,
        '#include "third_party/blink/renderer/platform/fonts/font_cache.h"\n',
    )
    insert_after(
        FONT_CACHE,
        "    const FontDescription& font_description) {\n"
        "  const AtomicString& family = FontCache::SystemFontFamily();\n",
        "  const AtomicString antidetect_system_ui = antidetect::SystemUiFontFamily();\n"
        "  if (!antidetect_system_ui.empty()) {\n"
        "    return GetFontPlatformData(font_description,\n"
        "                               FontFaceCreationParams(antidetect_system_ui),\n"
        "                               AlternateFontName::kNoAlternate);\n"
        "  }\n",
        marker="antidetect_system_ui",
    )
    replace_once(
        FONT_CACHE,
        "  return font_platform_data_cache_.GetOrCreateFontPlatformData(\n"
        "      this, font_description, creation_params, alternate_font_name);\n",
        "  const FontPlatformData* antidetect_platform_data =\n"
        "      font_platform_data_cache_.GetOrCreateFontPlatformData(\n"
        "          this, font_description, creation_params, alternate_font_name);\n"
        "  if (antidetect_platform_data &&\n"
        "      alternate_font_name == AlternateFontName::kLocalUniqueFace &&\n"
        "      !antidetect::TypefaceFamilyAllowed(\n"
        "          antidetect_platform_data->Typeface())) {\n"
        "    return nullptr;\n"
        "  }\n"
        "  return antidetect_platform_data;\n",
        marker="antidetect_platform_data",
    )
    replace_once(
        FONT_CACHE,
        "  return nullptr;\n}\n\nconst SimpleFontData* FontCache::FontDataFromFontPlatformData(",
        "  if (altername_font_name != AlternateFontName::kLocalUniqueFace) {\n"
        "    for (const AtomicString& antidetect_alias :\n"
        "         antidetect::FontFamilyAliases(family)) {\n"
        "      if (const FontPlatformData* alias_data = GetFontPlatformData(\n"
        "              font_description, FontFaceCreationParams(antidetect_alias),\n"
        "              AlternateFontName::kNoAlternate)) {\n"
        "        return FontDataFromFontPlatformData(\n"
        "            alias_data, font_description.SubpixelAscentDescent());\n"
        "      }\n"
        "    }\n"
        "  }\n"
        "  return nullptr;\n}\n\nconst SimpleFontData* FontCache::FontDataFromFontPlatformData(",
        marker="antidetect_alias",
    )
    insert_after(
        FONT_CACHE,
        "bool FontCache::IsPlatformFamilyMatchAvailable(\n"
        "    const FontDescription& font_description,\n"
        "    const AtomicString& family) {\n",
        "  if (antidetect::FontPolicyActive()) {\n"
        "    return antidetect::FontFamilyAllowed(family) &&\n"
        "           GetFontData(font_description, family);\n"
        "  }\n",
        marker="antidetect::FontPolicyActive()) {\n    return antidetect::FontFamilyAllowed(family)",
    )
    insert_after(
        FONT_CACHE,
        "      unicode::IsNonCharacter(lookup_char)) {\n    return nullptr;\n  }\n",
        "  if (const SimpleFontData* antidetect_emoji =\n"
        "          antidetect::EmojiFallbackFontData(*this, description, lookup_char,\n"
        "                                            fallback_priority)) {\n"
        "    return antidetect_emoji;\n"
        "  }\n",
        marker="antidetect_emoji",
    )
    insert_after(
        FONT_CACHE,
        "    return antidetect_emoji;\n  }\n",
        "  if (const SimpleFontData* antidetect_fallback =\n"
        "          antidetect::ClaimedFallbackFontData(*this, description,\n"
        "                                              lookup_char)) {\n"
        "    return antidetect_fallback;\n"
        "  }\n",
        marker="antidetect_fallback",
    )
    replace_once(
        FONTS + "font_fallback_list.cc",
        "        if (auto* result = FontCache::Get().GetFontData(\n"
        "                font_description, curr_family->FamilyName())) {\n",
        "        if (auto* result = FontCache::Get().GetFontData(\n"
        "                font_description,\n"
        "                antidetect::PageFontFamily(curr_family->FamilyName()))) {\n",
        marker="antidetect::PageFontFamily(curr_family->FamilyName()))) {",
    )
    replace_once(
        FONTS + "font_fallback_list.cc",
        "      result = FontCache::Get().GetFontData(font_description,\n"
        "                                            curr_family->FamilyName());\n",
        "      result = FontCache::Get().GetFontData(\n"
        "          font_description,\n"
        "          antidetect::PageFontFamily(curr_family->FamilyName()));\n",
        marker="          antidetect::PageFontFamily(curr_family->FamilyName()));",
    )
    add_font_policy_include(
        "third_party/blink/renderer/modules/font_access/font_access.cc",
        '#include "third_party/blink/renderer/modules/font_access/font_metadata.h"\n',
    )
    insert_after(
        "third_party/blink/renderer/modules/font_access/font_access.cc",
        "  for (const auto& element : table.fonts()) {\n",
        "    if (!antidetect::FontFamilyAllowedUtf8(element.family())) {\n"
        "      continue;\n"
        "    }\n",
        marker="antidetect::FontFamilyAllowedUtf8(element.family())",
    )


FONTATIONS = "third_party/skia/src/ports/SkTypeface_fontations.cpp"


def integrate_font_metrics():
    # Exact metrics of the claimed OS (amendment A3). Ascent, descent and line
    # gap follow DirectWrite or CoreText, glyph advances stay linear as on both,
    # and an sbix emoji sits where CoreText draws it.
    metrics = FONTS + "font_metrics.cc"
    add_font_policy_include(
        metrics,
        '#include "third_party/blink/renderer/platform/fonts/font_platform_data.h"\n',
    )
    insert_after(
        metrics,
        "  SkFontMetrics metrics;\n  font.getMetrics(&metrics);\n",
        "  antidetect::ApplyClaimedFontMetrics(*face, font.getSize(), metrics);\n",
        marker="antidetect::ApplyClaimedFontMetrics",
    )
    replace_once(
        metrics,
        "    if (descent < metrics.fDescent &&\n",
        "    if (antidetect::GetClaimedFontBackend() ==\n"
        "            antidetect::ClaimedFontBackend::kHost &&\n"
        "        descent < metrics.fDescent &&\n",
        marker="antidetect::ClaimedFontBackend::kHost &&\n        descent",
    )
    insert_after(
        metrics,
        "    ascent += floorf(((ascent + descent) * 0.15f) + 0.5f);\n#endif\n",
        "#if !BUILDFLAG(IS_MAC)\n"
        "  if (antidetect::GetClaimedFontBackend() ==\n"
        "      antidetect::ClaimedFontBackend::kCoreText) {\n"
        "    ascent = antidetect::ClaimedAscent(platform_data.FontFamilyName(),\n"
        "                                       ascent, descent);\n"
        "  }\n"
        "#endif\n",
        marker="antidetect::ClaimedAscent",
    )
    simple = FONTS + "simple_font_data.cc"
    add_font_policy_include(
        simple, '#include "third_party/blink/renderer/platform/font_family_names.h"\n')
    insert_after(
        simple,
        "  SkFontMetrics metrics;\n\n  font_.getMetrics(&metrics);\n",
        "  antidetect::ApplyClaimedFontMetrics(*font_.getTypeface(), font_.getSize(),\n"
        "                                      metrics);\n",
        marker="antidetect::ApplyClaimedFontMetrics",
    )
    style = FONTS + "web_font_render_style.cc"
    add_font_policy_include(
        style, '#include "third_party/blink/renderer/platform/fonts/font_cache.h"\n')
    replace_once(
        style,
        "  font->setLinearMetrics(use_subpixel_positioning == 1);\n",
        "  font->setLinearMetrics(use_subpixel_positioning == 1 ||\n"
        "                         antidetect::GetClaimedFontBackend() !=\n"
        "                             antidetect::ClaimedFontBackend::kHost);\n",
        marker="antidetect::GetClaimedFontBackend() !=",
    )
    bounds = FONTS + "skia/skia_text_metrics.cc"
    add_font_policy_include(
        bounds,
        '#include "third_party/blink/renderer/platform/fonts/shaping/harfbuzz_face.h"\n',
    )
    replace_once(
        bounds,
        "#else\n  sk_bounds = font.getBounds(glyph, nullptr);\n#endif\n",
        "#else\n  sk_bounds = antidetect::ClaimedGlyphBounds(font, glyph);\n#endif\n",
        marker="sk_bounds = antidetect::ClaimedGlyphBounds(font, glyph);",
    )
    replace_once(
        bounds,
        "#else\n  *bounds = font.getBounds(glyph, nullptr);\n\n  if (!font.isSubpixel()) {\n",
        "#else\n  *bounds = antidetect::ClaimedGlyphBounds(font, glyph);\n\n"
        "  if (!font.isSubpixel()) {\n",
        marker="*bounds = antidetect::ClaimedGlyphBounds(font, glyph);",
    )
    replace_once(
        bounds,
        "  font.getBounds(glyphs, {bounds.data(), glyphs.size()}, nullptr);\n",
        "  if (antidetect::GetClaimedFontBackend() !=\n"
        "      antidetect::ClaimedFontBackend::kHost) {\n"
        "    for (unsigned i = 0; i < glyphs.size(); i++) {\n"
        "      bounds[i] = antidetect::ClaimedGlyphBounds(font, glyphs[i]);\n"
        "    }\n"
        "  } else {\n"
        "    font.getBounds(glyphs, {bounds.data(), glyphs.size()}, nullptr);\n"
        "  }\n",
        marker="bounds[i] = antidetect::ClaimedGlyphBounds(font, glyphs[i]);",
    )
    # A hinting-reliant face (PMingLiU-ExtB, a FreeType "tricky" font) keeps
    # its hinted outlines, and its advances stay linear when the font asks for
    # linear metrics: DirectWrite reports 585.47 px for the 48 px test string,
    # the hinted advances add up to 588.
    replace_once(
        FONTATIONS,
        "            fHintingInstance = fontations_ffi::make_mono_hinting_instance(\n"
        "                    *fOutlines, fScale.y(), *fBridgeNormalizedCoords);\n"
        "            fDoLinearMetrics = false;\n"
        "        } else {\n"
        "            if (SkMask::kBW_Format == fRec.fMaskFormat) {\n",
        "            fHintingInstance = fontations_ffi::make_mono_hinting_instance(\n"
        "                    *fOutlines, fScale.y(), *fBridgeNormalizedCoords);\n"
        "            fDoLinearMetrics = this->isLinearMetrics();  // antidetect\n"
        "        } else {\n"
        "            if (SkMask::kBW_Format == fRec.fMaskFormat) {\n",
        marker="fDoLinearMetrics = this->isLinearMetrics();  // antidetect",
    )
    # CoreText draws an sbix image 1/8 em below the origin that the sbix table
    # gives: CTFontGetBoundingRectsForGlyphs reports y -4, -8 and -12 for
    # Apple Color Emoji at 32, 64 and 96 px (macOS 26).
    replace_once(
        FONTATIONS,
        "            matrix.preTranslate( bitmapMetrics.bearing_x * fontUnitsToSize,\n"
        "                                -bitmapMetrics.bearing_y * fontUnitsToSize);\n",
        "            matrix.preTranslate( bitmapMetrics.bearing_x * fontUnitsToSize,\n"
        "                                -bitmapMetrics.bearing_y * fontUnitsToSize +\n"
        "                                AntidetectSbixDrop(bitmapMetrics, fScale.y()));\n",
        marker="AntidetectSbixDrop(bitmapMetrics, fScale.y()));\n            matrix.preScale",
    )
    replace_once(
        FONTATIONS,
        "        canvas.translate( bitmapMetrics.bearing_x * fontUnitsToSize,\n"
        "                         -bitmapMetrics.bearing_y * fontUnitsToSize);\n",
        "        canvas.translate( bitmapMetrics.bearing_x * fontUnitsToSize,\n"
        "                         -bitmapMetrics.bearing_y * fontUnitsToSize +\n"
        "                         AntidetectSbixDrop(bitmapMetrics, fScale.y()));\n",
        marker="AntidetectSbixDrop(bitmapMetrics, fScale.y()));\n        canvas.scale",
    )
    insert_after(
        FONTATIONS,
        "#include <utility>\n\nnamespace {\n",
        "// The sbix offset of CoreText, see integrate.py.\n"
        "float AntidetectSbixDrop(const fontations_ffi::BitmapMetrics& metrics,\n"
        "                         float size) {\n"
        "    return metrics.placement_origin_bottom_left ? size / 8 : 0;\n"
        "}\n\n",
        marker="float AntidetectSbixDrop(",
    )

    # The DirectWrite glyph path of Skia: an sbix image sits 1/8 em lower, as
    # in CoreText and in the Fontations path above.
    dw = "third_party/skia/src/ports/SkScalerContext_win_dw.cpp"
    insert_after(
        dw,
        "    ctx->fontFace4->ReleaseGlyphImageData("
        "ctx->glyphDataContext.ExtractAsDangling());\n"
        "    delete ctx;\n"
        "}\n",
        "\n"
        "// The sbix offset of CoreText, see integrate.py.\n"
        "SkScalar AntidetectSbixDrop(IDWriteFontFace4* face, SkScalar size) {\n"
        "    const void* data;\n"
        "    UINT32 tableSize;\n"
        "    void* tableContext;\n"
        "    BOOL exists = FALSE;\n"
        "    if (FAILED(face->TryGetFontTable(DWRITE_MAKE_OPENTYPE_TAG('s', 'b', 'i', 'x'),\n"
        "                                     &data, &tableSize, &tableContext, &exists)) ||\n"
        "        !exists) {\n"
        "        return 0;\n"
        "    }\n"
        "    face->ReleaseFontTable(tableContext);\n"
        "    return size / 8;\n"
        "}\n",
        marker="SkScalar AntidetectSbixDrop(",
    )
    replace_once(
        dw,
        "    SkMatrix matrix = fSkXform;\n"
        "    SkScalar scale = fTextSizeRender / glyphData.pixelsPerEm;\n"
        "    matrix.preScale(scale, scale);\n",
        "    SkMatrix matrix = fSkXform;\n"
        "    matrix.preTranslate(0, AntidetectSbixDrop(fontFace4, fTextSizeRender));\n"
        "    SkScalar scale = fTextSizeRender / glyphData.pixelsPerEm;\n"
        "    matrix.preScale(scale, scale);\n",
        marker="matrix.preTranslate(0, AntidetectSbixDrop(",
    )
    replace_once(
        dw,
        "    canvas.concat(fSkXform);\n"
        "    SkScalar ratio = fTextSizeRender / glyphData.pixelsPerEm;\n",
        "    canvas.concat(fSkXform);\n"
        "    canvas.translate(0, AntidetectSbixDrop(fontFace4, fTextSizeRender));\n"
        "    SkScalar ratio = fTextSizeRender / glyphData.pixelsPerEm;\n",
        marker="canvas.translate(0, AntidetectSbixDrop(",
    )


DW_SCALER = "third_party/skia/src/ports/SkScalerContext_win_dw.cpp"

DW_GLYF_BOX_FLAG = """\
#include <atomic>

// Antidetect: glyph metric bounds from the glyf box, see integrate.py. Blink
// declares the setter itself, so no public Skia header changes.
static std::atomic<bool> gAntidetectGlyfBoxBounds{false};
SK_API void SkDWrite_SetGlyfBoxGlyphBounds(bool enabled);
void SkDWrite_SetGlyfBoxGlyphBounds(bool enabled) {
    gAntidetectGlyfBoxBounds.store(enabled, std::memory_order_relaxed);
}""" + "\n"

DW_GLYF_BOX = r"""
// The glyf header box of `glyph` in font units, y up: xMin, yMin, xMax, yMax.
static bool AntidetectGlyfBox(IDWriteFontFace* face, UINT16 glyph, int box[4], UINT16* upem) {
    struct Table {
        IDWriteFontFace* face;
        const uint8_t* data = nullptr;
        UINT32 size = 0;
        void* context = nullptr;
        ~Table() {
            if (context) {
                face->ReleaseFontTable(context);
            }
        }
        bool read(UINT32 tag) {
            const void* bytes = nullptr;
            BOOL exists = FALSE;
            if (FAILED(face->TryGetFontTable(tag, &bytes, &size, &context, &exists)) || !exists) {
                return false;
            }
            data = static_cast<const uint8_t*>(bytes);
            return true;
        }
    };
    Table head{face}, loca{face}, glyf{face};
    if (!head.read(DWRITE_MAKE_OPENTYPE_TAG('h', 'e', 'a', 'd')) || head.size < 54 ||
        !loca.read(DWRITE_MAKE_OPENTYPE_TAG('l', 'o', 'c', 'a')) ||
        !glyf.read(DWRITE_MAKE_OPENTYPE_TAG('g', 'l', 'y', 'f'))) {
        return false;
    }
    auto u16 = [](const uint8_t* p) { return static_cast<uint32_t>((p[0] << 8) | p[1]); };
    auto u32 = [&](const uint8_t* p) { return (u16(p) << 16) | u16(p + 2); };
    *upem = static_cast<UINT16>(u16(head.data + 18));
    uint32_t start, end;
    if (u16(head.data + 50) != 0) {
        if ((glyph + 2u) * 4u > loca.size) {
            return false;
        }
        start = u32(loca.data + glyph * 4u);
        end = u32(loca.data + glyph * 4u + 4u);
    } else {
        if ((glyph + 2u) * 2u > loca.size) {
            return false;
        }
        start = u16(loca.data + glyph * 2u) * 2u;
        end = u16(loca.data + glyph * 2u + 2u) * 2u;
    }
    if (*upem == 0 || end > glyf.size || start > end || end - start < 10) {
        return false;
    }
    for (int i = 0; i < 4; ++i) {
        box[i] = static_cast<int16_t>(u16(glyf.data + start + 2 + 2 * i));
    }
    return box[0] < box[2] && box[1] < box[3];
}""" + "\n"

DW_GLYF_BOX_METRICS = """\
    if (gAntidetectGlyfBoxBounds.load(std::memory_order_relaxed) &&
        fGridFitMode == DWRITE_GRID_FIT_MODE_DISABLED &&
        typeface->fDWriteFontFace->GetSimulations() == DWRITE_FONT_SIMULATIONS_NONE) {
        GaspRange gasp(0, 0xFFFF, 0, GaspRange::Behavior());
        SkTScopedComPtr<IDWriteFontFace5> fontFace5;
        int box[4];
        UINT16 upem = 0;
        if ((!get_gasp_range(typeface, SkScalarRoundToInt(fTextSizeRender), &gasp) ||
             gasp.fFlags.field.DoGray) &&
            !(SUCCEEDED(typeface->fDWriteFontFace->QueryInterface(&fontFace5)) &&
              fontFace5->HasVariations()) &&
            AntidetectGlyfBox(typeface->fDWriteFontFace.get(), glyph.getGlyphID(), box, &upem)) {
            const SkScalar scale = fTextSizeRender / upem;
            const SkRect outline = fSkXform.mapRect(SkRect::MakeLTRB(
                    box[0] * scale, -box[3] * scale, box[2] * scale, -box[1] * scale));
            mx.bounds = SkRect::Make(outline.roundOut()).makeOutset(2, 2);
            mx.extraBits = ScalerContextBits::DW;
            return mx;
        }
    }""" + "\n"


def integrate_dwrite_glyph_bounds():
    # A CoreText claim on a Windows host draws unhinted, as CoreText does, and
    # takes each glyph's metric bounds from its glyf box instead of a
    # DirectWrite glyph run analysis. The analysis rasterizes the glyph: up to
    # 2 ms a glyph for the complex macOS outlines (Chalkduster). 182 DOM width
    # measurements of the macOS families took 1.2 s with the analysis and 65 ms
    # with the glyf box, and the busy page sent speak() events after the 6 s
    # probe limit on a Windows host. Unhinted, the mask lies inside the
    # glyf box outset by 2 px: 1 px of antialiasing and 1 px of subpixel offset.
    # A face with variations, simulations, no glyf table, or a gasp range
    # without gray keeps the analysis. 910 canvas texts of those families at 11
    # to 150 px drew the same pixels with both bounds. With hinting on, a 2 px
    # outset clipped Bodoni 72 and Bradley Hand, so the box needs hinting off.
    insert_after(DW_SCALER, "#include <dwrite_3.h>\n", DW_GLYF_BOX_FLAG,
                 marker="gAntidetectGlyfBoxBounds{false}")
    insert_after(
        DW_SCALER,
        "    ctx->fontFace4->ReleaseGlyphImageData("
        "ctx->glyphDataContext.ExtractAsDangling());\n"
        "    delete ctx;\n"
        "}\n",
        DW_GLYF_BOX,
        marker="static bool AntidetectGlyfBox(",
    )
    replace_once(
        DW_SCALER,
        "    if (this->generateDWMetrics(glyph, fRenderingMode, fTextureType, &mx.bounds)) {\n",
        DW_GLYF_BOX_METRICS
        + "    if (this->generateDWMetrics(glyph, fRenderingMode, fTextureType, &mx.bounds)) {\n",
        marker="gAntidetectGlyfBoxBounds.load(",
    )
    # Blink on Windows builds its SkFont here, not through WebFontRenderStyle.
    win_platform_data = FONTS + "win/font_platform_data_win.cc"
    add_font_policy_include(
        win_platform_data,
        '#include "third_party/blink/renderer/platform/fonts/font_cache.h"\n',
    )
    replace_once(
        win_platform_data,
        "  font.setEmbeddedBitmaps(!avoid_embedded_bitmaps_);\n  return font;\n",
        "  font.setEmbeddedBitmaps(!avoid_embedded_bitmaps_);\n"
        "  font.setHinting(antidetect::ClaimedFontHinting(font.getHinting()));\n"
        "  return font;\n",
        marker="antidetect::ClaimedFontHinting(font.getHinting())",
    )


def integrate_windows_style_names():
    # An Android style name such as "Roboto Condensed Light" (fonts.xml alias
    # sans-serif-condensed-light) names a weight and a width of the one
    # variable Roboto of Android 12 and later. On Linux the private fonts.conf
    # maps it (fontSet.ts, styleRule). On Windows the DirectWrite set has one
    # family, Roboto, and Blink strips one suffix only: weight or stretch. So
    # "Roboto Condensed Light" became "Roboto Condensed" at weight 300, which
    # no family matches, and the lookup failed on a Windows host. A
    # claim that is not Windows also strips the stretch suffix that remains.
    win_cache = FONTS + "win/font_cache_skia_win.cc"
    add_font_policy_include(
        win_cache,
        '#include "third_party/blink/renderer/platform/fonts/font_cache.h"\n',
    )
    replace_once(
        win_cache,
        "        FontFaceCreationParams adjusted_params(adjusted_name);\n"
        "        FontDescription adjusted_font_description = font_description;\n"
        "        adjusted_font_description.SetWeight(variant_weight);\n"
        "        typeface =\n"
        "            CreateTypeface(adjusted_font_description, adjusted_params, name);\n",
        "        FontFaceCreationParams adjusted_params(adjusted_name);\n"
        "        FontDescription adjusted_font_description = font_description;\n"
        "        adjusted_font_description.SetWeight(variant_weight);\n"
        "        typeface =\n"
        "            CreateTypeface(adjusted_font_description, adjusted_params, name);\n"
        "        AtomicString antidetect_stretch_name;\n"
        "        if ((!typeface ||\n"
        "             !TypefacesMatchesFamily(typeface.get(), adjusted_name)) &&\n"
        "            antidetect::StripStretchAfterWeightSuffix() &&\n"
        "            TypefacesHasStretchSuffix(adjusted_name, antidetect_stretch_name,\n"
        "                                      variant_stretch)) {\n"
        "          adjusted_font_description.SetStretch(variant_stretch);\n"
        "          typeface = CreateTypeface(\n"
        "              adjusted_font_description,\n"
        "              FontFaceCreationParams(antidetect_stretch_name), name);\n"
        "          adjusted_name = antidetect_stretch_name;\n"
        "        }\n",
        marker="antidetect::StripStretchAfterWeightSuffix()",
    )


HB_FACE = FONTS + "shaping/harfbuzz_face.cc"


def integrate_windows_variable_advances():
    # The advances of a variable face on a Windows host come from DirectWrite,
    # which applies HVAR otherwise than FreeType: Roboto at weight 300, width
    # 75 measured 1070.23 px for the 48 px test string where the phones and
    # the Linux engine measure 1071.02 (Pixel 8, on a Windows host).
    # HarfBuzz advances give the phone values, so a claim that is not Windows
    # or macOS takes them for a variable face, as Blink on macOS does for a
    # trak face.
    add_font_policy_include(
        HB_FACE,
        '#include "third_party/blink/renderer/platform/fonts/font_cache.h"\n',
    )
    replace_once(
        HB_FACE,
        "#else\n"
        "  ~HarfBuzzSkiaFontFuncs() {\n"
        "    hb_font_funcs_destroy(hb_font_funcs_skia_advances_);\n"
        "  }\n"
        "\n"
        "  hb_font_funcs_t* GetFunctions(SkTypeface*) {\n"
        "    return hb_font_funcs_skia_advances_;\n"
        "  }\n"
        "#endif\n",
        "#else\n"
        "  ~HarfBuzzSkiaFontFuncs() {\n"
        "    hb_font_funcs_destroy(hb_font_funcs_skia_advances_);\n"
        "    hb_font_funcs_destroy(hb_font_funcs_harfbuzz_advances_);\n"
        "  }\n"
        "\n"
        "  hb_font_funcs_t* GetFunctions(SkTypeface* typeface) {\n"
        "    return antidetect::HarfBuzzVariableAdvances(typeface)\n"
        "               ? hb_font_funcs_harfbuzz_advances_\n"
        "               : hb_font_funcs_skia_advances_;\n"
        "  }\n"
        "#endif\n",
        marker="antidetect::HarfBuzzVariableAdvances(typeface)",
    )
    replace_once(
        HB_FACE,
        "    kSkiaHorizontalAdvances,\n"
        "#if BUILDFLAG(IS_APPLE)\n"
        "    kHarfBuzzHorizontalAdvances,\n"
        "#endif\n",
        "    kSkiaHorizontalAdvances,\n"
        "    kHarfBuzzHorizontalAdvances,  // antidetect: on every platform\n",
        marker="kHarfBuzzHorizontalAdvances,  // antidetect",
    )
    replace_once(
        HB_FACE,
        "          CreateFontFunctions(kSkiaHorizontalAdvances);\n"
        "#if BUILDFLAG(IS_APPLE)\n"
        "  const raw_ptr<hb_font_funcs_t,\n"
        "                UnprotectedInReleaseForPerformance | DanglingUntriaged>\n"
        "      hb_font_funcs_harfbuzz_advances_ =\n"
        "          CreateFontFunctions(kHarfBuzzHorizontalAdvances);\n"
        "#endif\n",
        "          CreateFontFunctions(kSkiaHorizontalAdvances);\n"
        "  const raw_ptr<hb_font_funcs_t,\n"
        "                UnprotectedInReleaseForPerformance | DanglingUntriaged>\n"
        "      hb_font_funcs_harfbuzz_advances_ =  // antidetect: every platform\n"
        "          CreateFontFunctions(kHarfBuzzHorizontalAdvances);\n",
        marker="hb_font_funcs_harfbuzz_advances_ =  // antidetect",
    )


def integrate_font_platforms():
    # macOS: the renderer registers the set's files once, and system-ui reads
    # the config family before the host system font. A macOS claim keeps the
    # host system font: CoreText gives the hidden .SFNS faces only to
    # CTFontCreateUIFontForLanguage, and a lookup by name gets Times New Roman
    # (macOS 26). A claim of another OS takes faces from the font set
    # only (font_match_mac.h). The Windows proxy is in integrate_font_browser.
    mac_cache = FONTS + "mac/font_cache_mac.mm"
    add_font_policy_include(
        mac_cache,
        '#include "third_party/blink/renderer/platform/fonts/simple_font_data.h"\n',
    )
    insert_after(
        mac_cache,
        '#include "third_party/blink/renderer/platform/antidetect/font_policy.h"\n',
        '#include "third_party/blink/renderer/platform/antidetect/font_set_mac.h"\n',
        marker="platform/antidetect/font_set_mac.h",
    )
    insert_after(
        mac_cache,
        '#include "third_party/blink/renderer/platform/antidetect/font_set_mac.h"\n',
        '#include "third_party/blink/renderer/platform/antidetect/font_match_mac.h"\n',
        marker="platform/antidetect/font_match_mac.h",
    )
    # Every first lookup of a family misses the platform data cache and lands
    # here, before CoreText matches a name.
    insert_after(
        mac_cache,
        "    float size,\n"
        "    AlternateFontName alternate_name) {\n",
        "  [[maybe_unused]] static const bool antidetect_fonts_registered =\n"
        "      (antidetect::RegisterFontSetFiles(), true);\n",
        marker="antidetect_fonts_registered",
    )
    replace_once(
        mac_cache,
        "  } else if (creation_params.Family() == font_family_names::kSystemUi) {\n"
        "    matched_font =\n"
        "        MatchSystemUIFont(font_description.Weight(), font_description.Style(),\n"
        "                          font_description.Stretch(), size);\n",
        "  } else if (creation_params.Family() == font_family_names::kSystemUi) {\n"
        "    const AtomicString antidetect_system_ui =\n"
        "        antidetect::SystemUiFontFamily();\n"
        "    if (!antidetect_system_ui.empty()) {\n"
        "      matched_font = antidetect::MatchFontSetFamilyOrAlias(\n"
        "          antidetect_system_ui, font_description.Weight(),\n"
        "          font_description.Style(), font_description.Stretch(), size);\n"
        "    }\n"
        "    if (!matched_font) {\n"
        "      matched_font = MatchSystemUIFont(\n"
        "          font_description.Weight(), font_description.Style(),\n"
        "          font_description.Stretch(), size);\n"
        "    }\n",
        marker="antidetect_system_ui",
    )
    revert_edit(
        mac_cache,
        "  } else {\n"
        "    matched_font = antidetect::MatchNamedInstance(\n"
        "        creation_params.Family(), font_description.Weight(),\n"
        "        font_description.Style(), size);\n"
        "    if (!matched_font) {\n"
        "      matched_font = MatchFontFamily(\n"
        "          creation_params.Family(), font_description.Weight(),\n"
        "          font_description.Style(), font_description.Stretch(), size);\n"
        "    }\n"
        "  }\n",
        "  } else {\n"
        "    matched_font = MatchFontFamily(\n"
        "        creation_params.Family(), font_description.Weight(),\n"
        "        font_description.Style(), font_description.Stretch(), size);\n"
        "  }\n",
    )
    # The set goes first: AppKit finds "Sitka Display" by its full name and then
    # takes the regular face of the family "Sitka". CoreText reads no CBDT font.
    replace_once(
        mac_cache,
        "  } else {\n"
        "    matched_font = MatchFontFamily(\n"
        "        creation_params.Family(), font_description.Weight(),\n"
        "        font_description.Style(), font_description.Stretch(), size);\n"
        "  }\n",
        "  } else {\n"
        "    matched_font = antidetect::MatchFontSetFamily(\n"
        "        creation_params.Family(), font_description.Weight(),\n"
        "        font_description.Style(), font_description.Stretch(), size);\n"
        "    if (!matched_font) {\n"
        "      if (sk_sp<SkTypeface> antidetect_typeface =\n"
        "              antidetect::FontSetSkiaTypeface(creation_params.Family())) {\n"
        "        return MakeGarbageCollected<FontPlatformData>(\n"
        "            std::move(antidetect_typeface), std::string(), size,\n"
        "            /*synthetic_bold=*/false, /*synthetic_italic=*/false,\n"
        "            font_description.TextRendering(), ResolvedFontFeatures(),\n"
        "            font_description.Orientation());\n"
        "      }\n"
        "      if (!antidetect::FontSetOnly()) {\n"
        "        matched_font = MatchFontFamily(\n"
        "            creation_params.Family(), font_description.Weight(),\n"
        "            font_description.Style(), font_description.Stretch(), size);\n"
        "      }\n"
        "    }\n"
        "  }\n",
        marker="antidetect::MatchFontSetFamily(\n        creation_params",
    )
    replace_once(
        mac_cache,
        "  if (!matched_font)\n    return nullptr;\n",
        "  if (!matched_font)\n    return nullptr;\n"
        "  matched_font = antidetect::PinClaimedOpticalSize(std::move(matched_font));\n",
        marker="antidetect::PinClaimedOpticalSize(std::move(matched_font))",
    )
    replace_once(
        mac_cache,
        "  return FontPlatformDataFromCTFont(\n      substitute_font.get(),",
        "  substitute_font =\n"
        "      antidetect::PinClaimedOpticalSize(std::move(substitute_font));\n"
        "  return FontPlatformDataFromCTFont(\n      substitute_font.get(),",
        marker="antidetect::PinClaimedOpticalSize(std::move(substitute_font))",
    )
    replace_once(
        mac_cache,
        "      platform_data.Orientation(), font_description.FontOpticalSizing(),\n",
        "      platform_data.Orientation(),\n"
        "      antidetect::ClaimedOpticalSizing(font_description.FontOpticalSizing()),\n",
        marker="      platform_data.Orientation(),\n      antidetect::ClaimedOpticalSizing(",
    )
    replace_once(
        mac_cache,
        "      font_description.FontOpticalSizing(),\n"
        "      font_description.VariationSettings());\n",
        "      antidetect::ClaimedOpticalSizing(font_description.FontOpticalSizing()),\n"
        "      font_description.VariationSettings());\n",
        marker="      antidetect::ClaimedOpticalSizing(font_description.FontOpticalSizing()),\n"
        "      font_description.VariationSettings());\n",
    )


def integrate_font_named_instances():
    # A Linux host resolves a Windows instance family, such as "Sitka Banner",
    # to the named instance of the variable font that fontconfig lists.
    for name in ("antidetect_named_instance.h", "antidetect_named_instance.cc"):
        copy_override("components/services/font/" + name,
                      "components/services/font/" + name)
    insert_after(
        "components/services/font/BUILD.gn",
        '    "fontconfig_matching.cc",\n    "fontconfig_matching.h",\n',
        '    "antidetect_named_instance.cc",\n    "antidetect_named_instance.h",\n',
        marker="antidetect_named_instance.cc",
    )
    service = "components/services/font/font_service_app.cc"
    insert_after(
        service,
        '#include "components/services/font/fontconfig_matching.h"\n',
        '#include "components/services/font/antidetect_named_instance.h"\n',
        marker="antidetect_named_instance.h",
    )
    replace_once(
        service,
        "  const bool r =\n"
        "      fc->matchFamilyName(family_name.data(), font_style, &result_identity,\n"
        "                          &result_family, &result_style);\n",
        "  bool r =\n"
        "      fc->matchFamilyName(family_name.data(), font_style, &result_identity,\n"
        "                          &result_family, &result_style);\n"
        "  if (!r) {\n"
        "    r = antidetect::MatchNamedInstance(family_name, font_style,\n"
        "                                       &result_identity, &result_family,\n"
        "                                       &result_style);\n"
        "  }\n",
        marker="antidetect::MatchNamedInstance",
    )
    insert_after(
        service,
        "    r = antidetect::MatchNamedInstance(family_name, font_style,\n"
        "                                       &result_identity, &result_family,\n"
        "                                       &result_style);\n"
        "  }\n",
        "  if (r) {\n"
        "    antidetect::PreferStyleNamedWeight(result_family.c_str(), font_style,\n"
        "                                       &result_identity, &result_style);\n"
        "  }\n",
        marker="antidetect::PreferStyleNamedWeight",
    )
    # From 159 a Linux renderer asks FontDataServiceImpl by default. It matches
    # through SkFontConfigInterfaceDirect and skips the two calls above, so
    # "Sitka Banner" measures as the default opsz instance and "SignPainter"
    # 1.3 px wide on a Linux host. The renderer keeps the 141 font service.
    replace_once(
        "content/common/features.cc",
        "BASE_FEATURE(kFontDataServiceLinux, base::FEATURE_ENABLED_BY_DEFAULT);\n",
        "BASE_FEATURE(kFontDataServiceLinux, base::FEATURE_DISABLED_BY_DEFAULT);\n",
        marker="kFontDataServiceLinux, base::FEATURE_DISABLED_BY_DEFAULT",
    )
    # A Windows renderer of 159 always asks FontDataServiceImpl, which skips the
    # font set of the DirectWrite proxy: on a Windows host the 36
    # non-Windows devices lost every claimed family. The renderer and the
    # browser keep the 141 DirectWrite proxy, which 159 still binds.
    replace_once(
        "content/common/features.cc",
        "#if BUILDFLAG(IS_WIN)\n"
        "  return true;\n"
        "#elif BUILDFLAG(IS_LINUX)\n",
        "#if BUILDFLAG(IS_WIN)\n"
        "  // Antidetect LW: the DirectWrite proxy serves the claimed font set.\n"
        "  return false;\n"
        "#elif BUILDFLAG(IS_LINUX)\n",
        marker="the DirectWrite proxy serves the claimed font set",
    )
    # A 159 renderer starts the DirectWrite proxy only in single-process mode,
    # so the flag above alone left a sandboxed renderer with no font manager:
    # every width 0 on all 49 devices on a Windows host. The renderer
    # starts the proxy before the sandbox lowers its token, as 141 did.
    renderer_win = "content/renderer/renderer_main_platform_delegate_win.cc"
    insert_after(
        renderer_win,
        '#include "content/child/font_warmup_win.h"\n',
        '#include "content/common/features.h"\n',
        marker='#include "content/common/features.h"',
    )
    replace_once(
        renderer_win,
        "  if (command_line.HasSwitch(switches::kSingleProcess)) {\n"
        "    InitializeDWriteFontProxy();\n",
        "  if (!features::IsFontDataServiceEnabled() ||\n"
        "      command_line.HasSwitch(switches::kSingleProcess)) {\n"
        "    InitializeDWriteFontProxy();\n",
        marker="!features::IsFontDataServiceEnabled() ||\n"
        "      command_line.HasSwitch(switches::kSingleProcess)",
    )


def integrate_font_browser():
    # The browser passes the alias map to each renderer. A Windows host serves
    # only the set through the DirectWrite proxy. A macOS renderer may read the
    # store folder of the set.
    integrate_font_named_instances()
    rph = "content/browser/renderer_host/render_process_host_impl.cc"
    insert_after(
        rph,
        '#include "content/browser/renderer_host/render_process_host_impl.h"\n',
        FONT_SET_INCLUDE,
        marker="content/browser/antidetect/font_set.h",
    )
    insert_after(
        rph,
        "  renderer_cmd->CopySwitchesFrom(browser_cmd, kSwitchNames);\n",
        "  antidetect::AppendRendererFontSwitches(*renderer_cmd);\n",
        marker="AppendRendererFontSwitches",
    )
    dwrite = "content/browser/renderer_host/dwrite_font_proxy_impl_win.cc"
    insert_after(
        dwrite,
        '#include "content/browser/renderer_host/dwrite_font_file_util_win.h"\n',
        FONT_SET_INCLUDE
        + '#include "content/browser/antidetect/font_set_win.h"\n',
        marker="content/browser/antidetect/font_set_win.h",
    )
    insert_after(
        dwrite,
        "HRESULT GetLocalFontCollection(mswr::ComPtr<IDWriteFactory3>& factory,\n"
        "                               IDWriteFontCollection** collection) {\n",
        "  if (const antidetect::FontSet* antidetect_font_set =\n"
        "          antidetect::GetFontSet()) {\n"
        "    return antidetect::CreateFontSetCollection(\n"
        "        factory.Get(), *antidetect_font_set, collection);\n"
        "  }\n",
        marker="antidetect_font_set",
    )
    # A renderer that claims macOS groups the files of a family by their
    # CoreText family names, as the browser collection does.
    proxy = "content/child/dwrite_font_proxy/dwrite_font_proxy_win.cc"
    insert_after(
        proxy,
        '#include "content/child/dwrite_font_proxy/dwrite_localized_strings_win.h"\n',
        '#include "content/common/antidetect/dwrite_font_set_win.h"\n',
        marker="content/common/antidetect/dwrite_font_set_win.h",
    )
    insert_after(
        proxy,
        "  uint32_t index = family_index;\n",
        "  if (antidetect::ChildClaimsCoreTextNaming()) {\n"
        "    return SUCCEEDED(antidetect::CreateCoreTextCollection(\n"
        "        factory_.Get(), this, &index, sizeof(index), containing_collection));\n"
        "  }\n",
        marker="antidetect::ChildClaimsCoreTextNaming()",
    )
    sandbox_params = "content/browser/sandbox_parameters_mac.mm"
    insert_after(
        sandbox_params,
        '#include "content/browser/mac_helpers.h"\n',
        FONT_SET_INCLUDE,
        marker="content/browser/antidetect/font_set.h",
    )
    insert_after(
        sandbox_params,
        "  CHECK(serializer->SetParameter(sandbox::policy::kParamHomedirAsLiteral,\n"
        "                                 homedir));\n",
        "  const antidetect::FontSet* antidetect_font_set = antidetect::GetFontSet();\n"
        "  CHECK(serializer->SetParameter(\n"
        '      "ANTIDETECT_FONT_DIR",\n'
        "      antidetect_font_set\n"
        "          ? sandbox::policy::GetCanonicalPath(antidetect_font_set->directory)\n"
        "                .value()\n"
        '          : std::string("/dev/null")));\n',
        marker="ANTIDETECT_FONT_DIR",
    )
    insert_after(
        "sandbox/policy/mac/renderer.sb",
        "; Needed for Fonts.\n(allow-font-access)\n",
        "\n; Antidetect LW: the store folder of the launch font set.\n"
        '(allow file-read-data file-read-metadata file-read-xattr\n'
        '  (subpath (param "ANTIDETECT_FONT_DIR")))\n',
        marker="ANTIDETECT_FONT_DIR",
    )


STEPS = [
    integrate_core,
    integrate_hide_extensions,
    integrate_load_extension_gate,
    integrate_remove_extension_data,
    integrate_command_line_install_event,
    integrate_extension_policy,
    integrate_quiet_startup_infobars,
    integrate_google_services_off,
    integrate_profile_window_title,
    integrate_popup_window_size,
    integrate_mobile_emulation,
    integrate_config_geolocation,
    integrate_profile_frame_color,
    integrate_accept_languages,
    integrate_automation_endpoint,
    integrate_proxy_routes,
    integrate_webgl_profile,
    integrate_webgpu_profile,
    integrate_webgpu_on_linux,
    integrate_software_webgl_fallback,
    integrate_plugins,
    integrate_speech,
    integrate_audio_noise,
    integrate_analyser_noise,
    integrate_platform_apis,
    integrate_host_signals,
    integrate_desktop_presence,
    integrate_claimed_display_signals,
    integrate_fonts,
]


def run_step(step):
    if REPORT is None:
        step()
        return
    # In report mode a failed edit returns, and code after it in the same step
    # can then meet a state the step never planned for. That error becomes one
    # entry, and the next step still runs.
    try:
        step()
    except Exception as error:  # noqa: BLE001 - recorded as a report entry
        reason = f"step stopped: {type(error).__name__}: {error}"
        fail(f"{step.__name__}: {reason}", edit="step", marker=step.__name__, reason=reason)


def read_report(path):
    if not os.path.exists(path):
        return []
    entries = json.loads(read(path) or "[]")
    if not isinstance(entries, list):
        sys.exit(f"integrate: the report file {path} holds no JSON array")
    return entries


def main(argv=None):
    global REPORT
    names = [step.__name__ for step in STEPS]
    parser = argparse.ArgumentParser(description="Integrate the hooks into CHROMIUM_SRC.")
    parser.add_argument("--report", metavar="FILE",
                        help="run every edit and write each failure to FILE as a JSON array")
    parser.add_argument("--only", action="append", choices=names, metavar="STEP",
                        help=f"run only this step; repeat for more ({', '.join(names)})")
    args = parser.parse_args(argv)
    if not SRC or not os.path.isdir(SRC):
        fail("CHROMIUM_SRC is not a directory: " + repr(SRC))
    if args.report:
        earlier = read_report(args.report)
        REPORT = []
    for step in STEPS:
        if not args.only or step.__name__ in args.only:
            run_step(step)
    if args.report:
        entries = earlier + REPORT
        write(args.report, json.dumps(entries, indent=1) + "\n")
        print(f"integrate: {len(REPORT)} failed edits, report in {args.report}")
        sys.exit(1 if entries else 0)
    print("integrate: done")


if __name__ == "__main__":
    main()
