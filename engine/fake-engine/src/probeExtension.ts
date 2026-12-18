// The probe extension of extension-automation spec 3.3 for fake engine tests:
// an action popup, an options page, a side panel, a service worker, an
// offscreen document, two commands, a context menu item and host and optional
// permissions. A core or MCP test loads its folder into a fake engine.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extensionIdOfKey } from "./loadedExtensions.ts";

// A fixed manifest key, so the probe has one id in every folder.
const PROBE_KEY = Buffer.from("antidetect fake engine probe extension").toString("base64");
export const PROBE_EXTENSION_ID = extensionIdOfKey(PROBE_KEY);

export interface ProbeExtension {
  id: string;
  folder: string;
}

export interface ProbeOptions {
  // False gives an action with no popup, so a click fires action.onClicked.
  popup?: boolean;
}

const PAGES = ["popup.html", "options.html", "panel.html", "offscreen.html"];

export function writeProbeExtension(folder: string, options: ProbeOptions = {}): ProbeExtension {
  const manifest = {
    manifest_version: 3,
    name: "Antidetect probe",
    version: "1.0.0",
    key: PROBE_KEY,
    action: { default_title: "Probe", ...(options.popup === false ? {} : { default_popup: "popup.html" }) },
    side_panel: { default_path: "panel.html" },
    background: { service_worker: "worker.js" },
    options_ui: { page: "options.html" },
    permissions: ["contextMenus", "offscreen", "storage", "sidePanel"],
    optional_permissions: ["tabs"],
    host_permissions: ["https://*.example.com/*"],
    commands: {
      _execute_action: { suggested_key: { default: "Ctrl+Shift+Y" } },
      "probe-command": { description: "Probe command", suggested_key: { default: "Ctrl+Shift+U" } },
    },
  };
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(join(folder, "worker.js"), "");
  for (const page of PAGES) writeFileSync(join(folder, page), `<!doctype html><title>${page}</title>`);
  return { id: PROBE_EXTENSION_ID, folder };
}
