#include "chrome/browser/antidetect/automation/resource_type.h"

#include "services/network/public/cpp/request_destination.h"

namespace antidetect {

std::string ResourceTypeName(network::mojom::RequestDestination destination) {
  if (destination == network::mojom::RequestDestination::kEmpty) {
    return "fetch";
  }
  return network::RequestDestinationToString(destination);
}

}  // namespace antidetect
