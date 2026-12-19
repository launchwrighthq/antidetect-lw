#include "chrome/browser/antidetect/automation/automation_methods.h"

#include <utility>

#include "chrome/browser/antidetect/automation/extension_methods.h"

namespace antidetect {

namespace {

struct MethodEntry {
  std::string_view name;
  AutomationMethod run;
};

// The same order as ENGINE_METHODS in contracts/src/engineIpc.ts.
constexpr MethodEntry kMethods[] = {
    {"launch", &Launch},
    {"navigate", &Navigate},
    {"snapshot", &Snapshot},
    {"screenshot", &Screenshot},
    {"click", &Click},
    {"hover", &Hover},
    {"type", &Type},
    {"press", &Press},
    {"scroll", &Scroll},
    {"readConsole", &ReadConsole},
    {"readNetwork", &ReadNetwork},
    {"evaluate", &Evaluate},
    {"readFingerprint", &ReadFingerprint},
    {"close", &Close},
    {"dispatchGesture", &DispatchGesture},
    {"armFileChooser", &ArmFileChooser},
    {"fileChooserOutcome", &FileChooserOutcome},
    {"dropFiles", &DropFiles},
    {"getCookies", &GetCookies},
    {"listTabs", &ListTabs},
    {"newTab", &NewTab},
    {"closeTab", &CloseTab},
    {"pinTab", &PinTab},
    {"moveTab", &MoveTab},
    {"startNetworkCapture", &StartNetworkCapture},
    {"stopNetworkCapture", &StopNetworkCapture},
    {"readCapturedRequests", &ReadCapturedRequests},
    {"readResponseBody", &ReadResponseBody},
    {"armResponseWait", &ArmResponseWait},
    {"responseWaitOutcome", &ResponseWaitOutcome},
    {"setDownloadPolicy", &SetDownloadPolicy},
    {"clearDownloadPolicy", &ClearDownloadPolicy},
    {"startDownload", &StartDownload},
    {"readDownloads", &ReadDownloads},
    {"readDownloadBody", &ReadDownloadBody},
    {"waitForDownload", &WaitForDownload},
    {"cancelDownload", &CancelDownload},
    {"listFrames", &ListFrames},
    {"readFrameEvents", &ReadFrameEvents},
    {"readLoadState", &ReadLoadState},
    {"waitForLoadState", &WaitForLoadState},
    {"setCookies", &SetCookies},
    {"clearCookies", &ClearCookies},
    {"setDialogPolicy", &SetDialogPolicy},
    {"readDialogs", &ReadDialogs},
    {"startInputCapture", &StartInputCapture},
    {"readInputEvents", &ReadInputEvents},
    {"stopInputCapture", &StopInputCapture},
    {"goHistory", &GoHistory},
    {"getWindowBounds", &GetWindowBounds},
    {"setWindowBounds", &SetWindowBounds},
    {"setDesktopPresence", &SetDesktopPresence},
    {"activateWindow", &ActivateWindow},
    {"setOneWindow", &SetOneWindow},
    {"setProfileBarKeys", &SetProfileBarKeys},
    {"readProfileBarKeys", &ReadProfileBarKeys},
    {"loadExtensions", &LoadExtensions},
    {"setExtensionAutomation", &SetExtensionAutomation},
    {"listExtensions", &ListExtensions},
    {"runExtensionAction", &RunExtensionAction},
    {"openExtensionPage", &OpenExtensionPage},
    {"openExtensionSidePanel", &OpenExtensionSidePanel},
    {"evaluateExtensionBackground", &EvaluateExtensionBackground},
    {"readExtensionPrompts", &ReadExtensionPrompts},
    {"answerExtensionPrompt", &AnswerExtensionPrompt},
    {"setExtensionSiteAccess", &SetExtensionSiteAccess},
    {"runExtensionCommand", &RunExtensionCommand},
    {"listExtensionMenuItems", &ListExtensionMenuItems},
    {"runExtensionMenuItem", &RunExtensionMenuItem},
    {"unloadExtensions", &UnloadExtensions},
    {"setExtensionPolicy", &SetExtensionPolicy},
    {"setProxyRoutes", &SetProxyRoutes},
    {"setTabProxy", &SetTabProxy},
    {"readTabProxyRequests", &ReadTabProxyRequests},
};

}  // namespace

AutomationMethod FindAutomationMethod(std::string_view name) {
  for (const MethodEntry& entry : kMethods) {
    if (entry.name == name) {
      return entry.run;
    }
  }
  return nullptr;
}

}  // namespace antidetect
