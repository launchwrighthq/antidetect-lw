#include "chrome/browser/antidetect/automation/automation_transport.h"

#include <utility>

namespace antidetect {

AutomationTransport::Callbacks::Callbacks(ClientCallback connected,
                                          LineCallback line,
                                          ClientCallback disconnected)
    : connected(std::move(connected)),
      line(std::move(line)),
      disconnected(std::move(disconnected)) {}

AutomationTransport::Callbacks::Callbacks(Callbacks&&) = default;
AutomationTransport::Callbacks& AutomationTransport::Callbacks::operator=(
    Callbacks&&) = default;
AutomationTransport::Callbacks::~Callbacks() = default;

}  // namespace antidetect
