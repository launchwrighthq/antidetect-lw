// The tools that change a page or a tab of a profile (window-synchronizer spec
// 2.11, D14). While a sync runs, the dispatcher refuses them on a sync profile
// with sync_active. Every other tool reads and runs as before.

import { locatorActionTools } from "./locator/locatorActionTools.ts";

export const INPUT_TOOLS: ReadonlySet<string> = new Set([
  "click",
  "double_click",
  "hover",
  "type",
  "press_key",
  "keyboard_type",
  "keyboard_press",
  "scroll",
  "mouse_move",
  "click_at",
  "double_click_at",
  "mouse_drag",
  "mouse_press",
  "mouse_down",
  "mouse_up",
  "keyboard_down",
  "keyboard_up",
  "keyboard_insert_text",
  "touch_pinch",
  "touch_rotate",
  "set_input_files",
  "drop_files",
  ...Object.keys(locatorActionTools),
  "navigate",
  "go_back",
  "go_forward",
  "reload",
  "new_tab",
  "close_tab",
  "pin_tab",
  "unpin_tab",
  "move_tab",
  "set_tab_proxy",
  "clear_tab_proxy",
  "set_dialog_policy",
  "solve_captcha",
  "click_extension_action",
  "open_extension_page",
  "open_extension_side_panel",
  "run_extension_command",
  "list_extension_menu_items",
  "run_extension_menu_item",
]);

export function isInputTool(name: string): boolean {
  return INPUT_TOOLS.has(name);
}
