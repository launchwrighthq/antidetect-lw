// Fixture: the two startup infobar calls of chrome/browser/ui/startup/infobar_utils.cc.
void AddInfoBarsIfNecessary() {
  if (show_bad_flags_security_warnings) {
    ShowBadFlagsPrompt(web_contents);
  }
  if (!google_apis::HasAPIKeyConfigured()) {
    if (infobars::IsInfoBarMigrated(
            infobars::InfoBarDelegate::GOOGLE_API_KEYS_INFOBAR_DELEGATE)) {
      if (auto* manager =
              infobars::BrowserInfoBarManager::From(g_browser_process)) {
        manager->Show(
            tabs::TabInterface::GetFromContents(web_contents),
            infobars::InfoBarDelegate::GOOGLE_API_KEYS_INFOBAR_DELEGATE);
      }
    } else {
      GoogleApiKeysInfoBarDelegate::Create(infobar_manager);
    }
  }
}
