#ifndef CHROME_BROWSER_ANTIDETECT_EXTENSION_POLICY_SNAPSHOT_H_
#define CHROME_BROWSER_ANTIDETECT_EXTENSION_POLICY_SNAPSHOT_H_

#include <string_view>

#include "components/policy/core/common/policy_bundle.h"
#include "components/policy/core/common/policy_map.h"

namespace antidetect {

// A copy of the bundle of ExtensionPolicyProvider that any sequence may read.
// It lives in //chrome/browser/extensions, beside managed storage, because
// //chrome/browser/policy:impl depends on that target. The provider writes it.
void SetExtensionPolicySnapshot(const policy::PolicyBundle& bundle);

// The POLICY_DOMAIN_EXTENSIONS values of `extension_id`, or an empty map.
policy::PolicyMap ExtensionPolicySnapshot(std::string_view extension_id);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_EXTENSION_POLICY_SNAPSHOT_H_
