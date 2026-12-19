#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_METHODS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_METHODS_H_

#include <string_view>

#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"

namespace antidetect {

// One handler per method of ENGINE_METHODS in contracts/src/engineIpc.ts. A
// handler runs on the UI thread, never blocks it, and answers through the
// responder, at once or from its own async callback. The endpoint checks
// launch-first before it calls any handler but Launch.
using AutomationMethod = void (*)(const base::DictValue& params,
                                  AutomationResponder responder);

// The handler of `name`, or null for a method the contract does not define.
AutomationMethod FindAutomationMethod(std::string_view name);

// session_methods.cc
void Launch(const base::DictValue& params, AutomationResponder responder);
void Close(const base::DictValue& params, AutomationResponder responder);
void ReadFingerprint(const base::DictValue& params,
                     AutomationResponder responder);

// navigate_method.cc
void Navigate(const base::DictValue& params, AutomationResponder responder);

// snapshot_method.cc
void Snapshot(const base::DictValue& params, AutomationResponder responder);

// screenshot_method.cc
void Screenshot(const base::DictValue& params, AutomationResponder responder);

// read_methods.cc
void ReadConsole(const base::DictValue& params,
                 AutomationResponder responder);
void ReadNetwork(const base::DictValue& params,
                 AutomationResponder responder);

// evaluate_method.cc
void Evaluate(const base::DictValue& params, AutomationResponder responder);

// cookies_method.cc
void GetCookies(const base::DictValue& params, AutomationResponder responder);

// tab_methods.cc
void ListTabs(const base::DictValue& params, AutomationResponder responder);
void NewTab(const base::DictValue& params, AutomationResponder responder);
void CloseTab(const base::DictValue& params, AutomationResponder responder);
void PinTab(const base::DictValue& params, AutomationResponder responder);
void MoveTab(const base::DictValue& params, AutomationResponder responder);

// input_methods.cc
void Click(const base::DictValue& params, AutomationResponder responder);
void Hover(const base::DictValue& params, AutomationResponder responder);
void Type(const base::DictValue& params, AutomationResponder responder);
void Press(const base::DictValue& params, AutomationResponder responder);
void Scroll(const base::DictValue& params, AutomationResponder responder);
void DispatchGesture(const base::DictValue& params,
                     AutomationResponder responder);

// file_methods.cc
void ArmFileChooser(const base::DictValue& params,
                    AutomationResponder responder);
void FileChooserOutcome(const base::DictValue& params,
                        AutomationResponder responder);

// drop_method.cc
void DropFiles(const base::DictValue& params, AutomationResponder responder);

// network_methods.cc
void StartNetworkCapture(const base::DictValue& params,
                         AutomationResponder responder);
void StopNetworkCapture(const base::DictValue& params,
                        AutomationResponder responder);
void ReadCapturedRequests(const base::DictValue& params,
                          AutomationResponder responder);
void ReadResponseBody(const base::DictValue& params,
                      AutomationResponder responder);
void ArmResponseWait(const base::DictValue& params,
                     AutomationResponder responder);
void ResponseWaitOutcome(const base::DictValue& params,
                         AutomationResponder responder);

// download_methods.cc
void SetDownloadPolicy(const base::DictValue& params,
                       AutomationResponder responder);
void ClearDownloadPolicy(const base::DictValue& params,
                         AutomationResponder responder);
void StartDownload(const base::DictValue& params,
                   AutomationResponder responder);
void ReadDownloads(const base::DictValue& params,
                   AutomationResponder responder);
void ReadDownloadBody(const base::DictValue& params,
                      AutomationResponder responder);
void WaitForDownload(const base::DictValue& params,
                     AutomationResponder responder);
void CancelDownload(const base::DictValue& params,
                    AutomationResponder responder);

// frame_methods.cc
void ListFrames(const base::DictValue& params, AutomationResponder responder);
void ReadFrameEvents(const base::DictValue& params,
                     AutomationResponder responder);
void ReadLoadState(const base::DictValue& params,
                   AutomationResponder responder);
void WaitForLoadState(const base::DictValue& params,
                      AutomationResponder responder);

// cookie_write_methods.cc
void SetCookies(const base::DictValue& params, AutomationResponder responder);
void ClearCookies(const base::DictValue& params,
                  AutomationResponder responder);

// dialog_methods.cc
void SetDialogPolicy(const base::DictValue& params,
                     AutomationResponder responder);
void ReadDialogs(const base::DictValue& params,
                 AutomationResponder responder);

// input_capture_methods.cc
void StartInputCapture(const base::DictValue& params,
                       AutomationResponder responder);
void ReadInputEvents(const base::DictValue& params,
                     AutomationResponder responder);
void StopInputCapture(const base::DictValue& params,
                      AutomationResponder responder);

// history_method.cc
void GoHistory(const base::DictValue& params, AutomationResponder responder);

// window_methods.cc
void GetWindowBounds(const base::DictValue& params,
                     AutomationResponder responder);
void SetWindowBounds(const base::DictValue& params,
                     AutomationResponder responder);
void SetDesktopPresence(const base::DictValue& params,
                        AutomationResponder responder);
void ActivateWindow(const base::DictValue& params,
                    AutomationResponder responder);

// one_window/one_window_methods.cc
void SetOneWindow(const base::DictValue& params, AutomationResponder responder);

// proxy_route_methods.cc
void SetProxyRoutes(const base::DictValue& params,
                    AutomationResponder responder);
void SetTabProxy(const base::DictValue& params, AutomationResponder responder);
void ReadTabProxyRequests(const base::DictValue& params,
                          AutomationResponder responder);

// profile_bar_methods.cc
void SetProfileBarKeys(const base::DictValue& params,
                       AutomationResponder responder);
void ReadProfileBarKeys(const base::DictValue& params,
                        AutomationResponder responder);

// load_extensions_method.cc
void LoadExtensions(const base::DictValue& params,
                    AutomationResponder responder);

// The extension methods are in extension_methods.h.

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_METHODS_H_
