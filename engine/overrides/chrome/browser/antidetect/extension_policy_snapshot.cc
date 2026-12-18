#include "chrome/browser/antidetect/extension_policy_snapshot.h"

#include <string>
#include <utility>

#include "base/no_destructor.h"
#include "base/synchronization/lock.h"
#include "base/thread_annotations.h"
#include "components/policy/core/common/policy_namespace.h"

namespace antidetect {

namespace {

struct Snapshot {
  base::Lock lock;
  policy::PolicyBundle bundle GUARDED_BY(lock);
};

Snapshot& GetSnapshot() {
  static base::NoDestructor<Snapshot> snapshot;
  return *snapshot;
}

}  // namespace

void SetExtensionPolicySnapshot(const policy::PolicyBundle& bundle) {
  policy::PolicyBundle copy = bundle.Clone();
  Snapshot& snapshot = GetSnapshot();
  base::AutoLock hold(snapshot.lock);
  snapshot.bundle = std::move(copy);
}

policy::PolicyMap ExtensionPolicySnapshot(std::string_view extension_id) {
  const policy::PolicyNamespace ns(policy::POLICY_DOMAIN_EXTENSIONS,
                                   std::string(extension_id));
  Snapshot& snapshot = GetSnapshot();
  base::AutoLock hold(snapshot.lock);
  // The const Get gives an empty map and adds no namespace.
  return std::as_const(snapshot.bundle).Get(ns).Clone();
}

}  // namespace antidetect
