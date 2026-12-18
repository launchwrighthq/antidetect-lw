#ifndef CHROME_BROWSER_ANTIDETECT_EXTENSION_POLICY_PROVIDER_H_
#define CHROME_BROWSER_ANTIDETECT_EXTENSION_POLICY_PROVIDER_H_

#include <memory>
#include <string>
#include <vector>

#include "base/values.h"
#include "components/policy/core/common/configuration_policy_provider.h"
#include "components/policy/core/common/policy_bundle.h"

namespace base {
class CommandLine;
}

namespace antidetect {

// --antidetect-extension-policy=<file> (extension-settings spec 2.2, D2).
inline constexpr char kExtensionPolicySwitch[] = "antidetect-extension-policy";

// The bundle of `policy`, { "<extension id>": { "<key>": <value> } }: one
// POLICY_DOMAIN_EXTENSIONS namespace per id, mandatory, user scope. Each id
// that is not 32 letters a to p, or whose value is no object, goes to
// `skipped` and gets no namespace.
policy::PolicyBundle ExtensionPolicyBundle(const base::DictValue& policy,
                                           std::vector<std::string>* skipped);

// Serves managed storage values to the extensions of this process only. It
// holds no POLICY_DOMAIN_CHROME value. UI thread only. Each bundle also goes
// to SetExtensionPolicySnapshot, which managed storage reads before the
// profile policy service is ready (spec 3.3).
class ExtensionPolicyProvider : public policy::ConfigurationPolicyProvider {
 public:
  // Reads the file that the switch names, at once. No switch, a missing file
  // or a file that does not parse gives an empty bundle.
  static std::unique_ptr<ExtensionPolicyProvider> CreateFromCommandLine(
      const base::CommandLine& command_line);

  // The provider of this process. Null before the policy connector made it
  // and after it was deleted.
  static ExtensionPolicyProvider* Get();

  ExtensionPolicyProvider(const ExtensionPolicyProvider&) = delete;
  ExtensionPolicyProvider& operator=(const ExtensionPolicyProvider&) = delete;
  ~ExtensionPolicyProvider() override;

  // Replaces the whole bundle (spec 2.3, D3) and the snapshot, and notifies
  // the observers.
  void Replace(policy::PolicyBundle bundle);

  // policy::ConfigurationPolicyProvider:
  void RefreshPolicies(policy::PolicyFetchReason reason) override;

 private:
  explicit ExtensionPolicyProvider(policy::PolicyBundle bundle);
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_EXTENSION_POLICY_PROVIDER_H_
