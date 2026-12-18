#include "chrome/browser/antidetect/extension_policy_provider.h"

#include <optional>
#include <string_view>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/memory/ptr_util.h"
#include "chrome/browser/antidetect/extension_policy_snapshot.h"
#include "components/policy/core/common/policy_map.h"
#include "components/policy/core/common/policy_namespace.h"
#include "components/policy/core/common/policy_types.h"

namespace antidetect {

namespace {

ExtensionPolicyProvider* g_provider = nullptr;

// The form of crx_file::id_util::IdIsValid: 32 letters a to p.
bool IsExtensionId(std::string_view id) {
  if (id.size() != 32) {
    return false;
  }
  for (char letter : id) {
    if (letter < 'a' || letter > 'p') {
      return false;
    }
  }
  return true;
}

// Runs in CreatePolicyProviders, before the thread pool starts, where the
// platform provider reads its policy files the same way.
policy::PolicyBundle ReadPolicyFile(const base::FilePath& path) {
  std::string text;
  if (!base::ReadFileToString(path, &text)) {
    LOG(ERROR) << "antidetect: extension policy: cannot read " << path
               << "; extensions get no managed values";
    return policy::PolicyBundle();
  }
  std::optional<base::DictValue> policy =
      base::JSONReader::ReadDict(text, base::JSON_PARSE_RFC);
  if (!policy) {
    LOG(ERROR) << "antidetect: extension policy: " << path
               << " is not a JSON object; extensions get no managed values";
    return policy::PolicyBundle();
  }
  std::vector<std::string> skipped;
  return ExtensionPolicyBundle(*policy, &skipped);
}

}  // namespace

policy::PolicyBundle ExtensionPolicyBundle(const base::DictValue& policy,
                                           std::vector<std::string>* skipped) {
  policy::PolicyBundle bundle;
  for (const auto [id, values] : policy) {
    const base::DictValue* dict = values.GetIfDict();
    if (!IsExtensionId(id) || !dict) {
      LOG(WARNING) << "antidetect: extension policy: skipped \"" << id
                   << "\": the key is no extension id or the value is no "
                      "JSON object";
      skipped->push_back(id);
      continue;
    }
    policy::PolicyMap& map = bundle.Get(
        policy::PolicyNamespace(policy::POLICY_DOMAIN_EXTENSIONS, id));
    for (const auto [key, value] : *dict) {
      map.Set(key, policy::POLICY_LEVEL_MANDATORY, policy::POLICY_SCOPE_USER,
              policy::POLICY_SOURCE_COMMAND_LINE, value.Clone(), nullptr);
    }
  }
  return bundle;
}

// static
std::unique_ptr<ExtensionPolicyProvider>
ExtensionPolicyProvider::CreateFromCommandLine(
    const base::CommandLine& command_line) {
  policy::PolicyBundle bundle;
  if (command_line.HasSwitch(kExtensionPolicySwitch)) {
    bundle = ReadPolicyFile(
        command_line.GetSwitchValuePath(kExtensionPolicySwitch));
  }
  return base::WrapUnique(new ExtensionPolicyProvider(std::move(bundle)));
}

// static
ExtensionPolicyProvider* ExtensionPolicyProvider::Get() {
  return g_provider;
}

// The base class answers true to IsInitializationComplete and
// IsFirstPolicyLoadComplete, so the first load is complete here.
ExtensionPolicyProvider::ExtensionPolicyProvider(policy::PolicyBundle bundle) {
  Replace(std::move(bundle));
  g_provider = this;
}

ExtensionPolicyProvider::~ExtensionPolicyProvider() {
  if (g_provider == this) {
    g_provider = nullptr;
    SetExtensionPolicySnapshot(policy::PolicyBundle());
  }
}

void ExtensionPolicyProvider::Replace(policy::PolicyBundle bundle) {
  UpdatePolicy(std::move(bundle));
  SetExtensionPolicySnapshot(policies());
}

// The profile's SchemaRegistryTrackingPolicyProvider calls this when an
// extension registers its schema, and waits for the next OnUpdatePolicy.
void ExtensionPolicyProvider::RefreshPolicies(
    policy::PolicyFetchReason reason) {
  UpdatePolicy(policies().Clone());
}

}  // namespace antidetect
