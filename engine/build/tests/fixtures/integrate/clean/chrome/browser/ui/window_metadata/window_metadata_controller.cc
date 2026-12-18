// Fixture: the window title format of
// chrome/browser/ui/window_metadata/window_metadata_controller.cc.
#include <string>

std::u16string WindowMetadataController::GetWindowTitleForTab(
    bool include_app_name) const {
  return ((browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL ||
           browser_->GetType() == BrowserWindowInterface::Type::TYPE_POPUP) &&
          include_app_name)
             ? l10n_util::GetStringFUTF16(IDS_BROWSER_WINDOW_TITLE_FORMAT,
                                          title)
             : title;
}
