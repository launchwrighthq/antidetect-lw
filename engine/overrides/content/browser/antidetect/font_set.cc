// The private font set of a launch in the browser (hardware-leaks spec 2.4).

#include "content/browser/antidetect/font_set.h"

#include <map>
#include <optional>
#include <set>
#include <string_view>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/strings/string_util.h"
#include "build/build_config.h"
#include "content/browser/antidetect/mobile_emulation.h"
#include "content/public/common/content_switches.h"

namespace content::antidetect {

namespace {

constexpr char kFontSetSwitch[] = "antidetect-font-set";
constexpr char kFontAliasesSwitch[] = "antidetect-font-aliases";
#if BUILDFLAG(IS_MAC)
constexpr char kFontFilesSwitch[] = "antidetect-font-files";
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
constexpr char kFontFallbackSwitch[] = "antidetect-font-fallback";
#endif
constexpr char kManifestName[] = "manifest.json";
constexpr char kFontAccessFeature[] = "FontAccess";
// A TTC can carry dozens of localized names; the renderer tries them in
// order, and the first few hold the names that resolve.
constexpr size_t kMaxAliasesPerFamily = 16;

[[noreturn]] void FailFontSet(const base::FilePath& path,
                              std::string_view reason) {
  LOG(FATAL) << "antidetect: font set " << path << " " << reason
             << "; the core writes it for each launch (hardware-leaks spec"
                " 2.4)";
}

std::optional<base::DictValue> ReadJsonDict(const base::FilePath& path) {
  std::string text;
  if (!base::ReadFileToString(path, &text)) {
    return std::nullopt;
  }
  std::optional<base::Value> parsed =
      base::JSONReader::Read(text, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed || !parsed->is_dict()) {
    return std::nullopt;
  }
  return std::move(*parsed).TakeDict();
}

std::vector<std::string> StringList(const base::DictValue& dict,
                                    std::string_view key) {
  std::vector<std::string> out;
  if (const base::ListValue* list = dict.FindList(key)) {
    for (const base::Value& item : *list) {
      if (const std::string* text = item.GetIfString()) {
        out.push_back(*text);
      }
    }
  }
  return out;
}

void AddUnique(base::ListValue& out,
               const std::string& name,
               const std::string& self) {
  if (out.size() >= kMaxAliasesPerFamily ||
      base::EqualsCaseInsensitiveASCII(name, self)) {
    return;
  }
  for (const base::Value& present : out) {
    if (base::EqualsCaseInsensitiveASCII(present.GetString(), name)) {
      return;
    }
  }
  out.Append(name);
}

// Each lower-case family name to the family lists of the manifest entries in
// the set that carry it.
using FamilyIndex =
    std::map<std::string, std::vector<std::vector<std::string>>>;

FamilyIndex IndexManifest(const base::DictValue& manifest,
                          const FontSet& set) {
  std::set<std::string> in_set;
  for (const base::FilePath& file : set.files) {
    in_set.insert(file.BaseName().AsUTF8Unsafe());
  }
  FamilyIndex index;
  const base::ListValue* entries = manifest.FindList("files");
  if (!entries) {
    return index;
  }
  for (const base::Value& entry : *entries) {
    const base::DictValue* dict = entry.GetIfDict();
    const std::string* file = dict ? dict->FindString("file") : nullptr;
    if (!file || !in_set.contains(*file)) {
      continue;
    }
    std::vector<std::string> families = StringList(*dict, "families");
    for (const std::string& family : families) {
      index[base::ToLowerASCII(family)].push_back(families);
    }
  }
  return index;
}

void AddFileMates(const FamilyIndex& index,
                  const std::string& name,
                  const std::string& self,
                  base::ListValue& out) {
  auto it = index.find(base::ToLowerASCII(name));
  if (it == index.end()) {
    return;
  }
  for (const std::vector<std::string>& families : it->second) {
    for (const std::string& family : families) {
      AddUnique(out, family, self);
    }
  }
}

const std::string* AliasTarget(const base::DictValue* aliases,
                               const std::string& family) {
  if (!aliases) {
    return nullptr;
  }
  for (const auto [name, target] : *aliases) {
    if (base::EqualsCaseInsensitiveASCII(name, family)) {
      return target.GetIfString();
    }
  }
  return nullptr;
}

base::DictValue BuildAliases(const base::DictValue& manifest,
                               const FontSet& set) {
  const FamilyIndex index = IndexManifest(manifest, set);
  const base::DictValue* manifest_aliases = manifest.FindDict("aliases");
  base::DictValue aliases;
  for (const std::string& family : set.families) {
    base::ListValue out;
    AddFileMates(index, family, family, out);
    if (const std::string* target = AliasTarget(manifest_aliases, family)) {
      AddUnique(out, *target, family);
      AddFileMates(index, *target, family, out);
    }
    if (!out.empty()) {
      aliases.Set(base::ToLowerASCII(family), std::move(out));
    }
  }
  return aliases;
}

std::optional<FontSet> ReadFontSet() {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (!command_line.HasSwitch(kFontSetSwitch)) {
    return std::nullopt;
  }
  const base::FilePath path = command_line.GetSwitchValuePath(kFontSetSwitch);
  std::optional<base::DictValue> json = ReadJsonDict(path);
  if (!json) {
    FailFontSet(path, "is unreadable or not a JSON object");
  }
  FontSet set;
  if (const std::string* os_key = json->FindString("osKey")) {
    set.os_key = *os_key;
  }
  for (const std::string& file : StringList(*json, "files")) {
    set.files.emplace_back(base::FilePath::FromUTF8Unsafe(file));
  }
  set.families = StringList(*json, "families");
  set.fallback_families = StringList(*json, "fallbackFamilies");
  if (set.files.empty()) {
    FailFontSet(path, "lists no font file");
  }
  set.directory = set.files.front().DirName();
  const base::FilePath manifest_path = set.directory.AppendASCII(kManifestName);
  std::optional<base::DictValue> manifest = ReadJsonDict(manifest_path);
  if (!manifest) {
    FailFontSet(manifest_path, "is unreadable or not a JSON object");
  }
  set.aliases = BuildAliases(*manifest, set);
  return set;
}

void DisableBlinkFeature(base::CommandLine& command_line,
                         std::string_view feature) {
  std::string value =
      command_line.GetSwitchValueASCII(switches::kDisableBlinkFeatures);
  if (!value.empty()) {
    value += ",";
  }
  value += feature;
  command_line.AppendSwitchASCII(switches::kDisableBlinkFeatures, value);
}

}  // namespace

FontSet::FontSet() = default;
FontSet::FontSet(FontSet&&) = default;
FontSet& FontSet::operator=(FontSet&&) = default;
FontSet::~FontSet() = default;

const FontSet* GetFontSet() {
  static const base::NoDestructor<std::optional<FontSet>> set(ReadFontSet());
  return set->has_value() ? &set->value() : nullptr;
}

void AppendRendererFontSwitches(base::CommandLine& renderer_command_line) {
  if (GetMobileProfile()) {
    DisableBlinkFeature(renderer_command_line, kFontAccessFeature);
  }
  const FontSet* set = GetFontSet();
  if (!set) {
    return;
  }
  if (!set->aliases.empty()) {
    renderer_command_line.AppendSwitchUTF8(
        kFontAliasesSwitch, base::WriteJson(set->aliases).value_or("{}"));
  }
#if BUILDFLAG(IS_MAC)
  // A macOS renderer registers the files itself, with process scope.
  base::ListValue files;
  for (const base::FilePath& file : set->files) {
    files.Append(file.AsUTF8Unsafe());
  }
  renderer_command_line.AppendSwitchUTF8(
      kFontFilesSwitch, base::WriteJson(files).value_or("[]"));
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  // A Linux host gets the fallback order from fonts.conf.
  if (!set->fallback_families.empty()) {
    base::ListValue fallback;
    for (const std::string& family : set->fallback_families) {
      fallback.Append(family);
    }
    renderer_command_line.AppendSwitchUTF8(
        kFontFallbackSwitch, base::WriteJson(fallback).value_or("[]"));
  }
#endif
}

}  // namespace content::antidetect
