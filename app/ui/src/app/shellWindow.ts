// The main window of the desktop shell, as a page asks for it (one-window spec D7,
// tab-and-domain-proxy spec 2.10). The shell catches a navigation to SHOW_MAIN_PATH, refuses it
// and brings the window to the front (app/shell/src-tauri/src/show_main.rs).

export const SHOW_MAIN_PATH = "/__antidetect-shell/show-main";
// The shell catches this navigation and posts an activation token of the last input of the main
// window to the core, which a switch of the profile group then uses (one-window-in-engine 2.4).
export const ACTIVATION_TOKEN_PATH = "/__antidetect-shell/activation-token";

export function showMainPath(activationToken?: string): string {
  return activationToken === undefined ? SHOW_MAIN_PATH : `${SHOW_MAIN_PATH}?token=${encodeURIComponent(activationToken)}`;
}

// Does nothing in a plain browser: no shell catches the navigation there, so it would leave the app.
export function raiseAppWindow(activationToken?: string): void {
  if (window.__ANTIDETECT_SHELL__ === undefined) return;
  window.location.assign(showMainPath(activationToken));
}

// Call it before a core write that brings a profile window to the front. Does nothing in a plain
// browser, as raiseAppWindow.
export function askActivationToken(): void {
  if (window.__ANTIDETECT_SHELL__ === undefined) return;
  window.location.assign(ACTIVATION_TOKEN_PATH);
}
