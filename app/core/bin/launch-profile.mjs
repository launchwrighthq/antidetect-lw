// Launch one profile through the core HTTP API. A profile's desktop entry runs it
// when the user clicks the profile in the dock or in Activities (spec R59, A28).
// A 409 means the profile already runs, so its window is open: that is success.
// The entry of a one-window group passes --profile-bar, which shows the group.
//
//   node launch-profile.mjs <profileId | --profile-bar> <coreUrl>

import { spawn } from "node:child_process";

const [profileId, coreUrl = "http://127.0.0.1:4765"] = process.argv.slice(2);

function fail(message) {
  process.stderr.write(`launch-profile: ${message}\n`);
  const notifier = spawn("notify-send", ["--app-name=Antidetect LW", "Antidetect LW", message], {
    stdio: "ignore",
    detached: true,
  });
  notifier.on("error", (error) => {
    process.stderr.write(`launch-profile: no notification (${error.message})\n`);
    process.exit(1);
  });
  notifier.on("close", () => process.exit(1));
}

function reasonOf(text, status) {
  try {
    const parsed = JSON.parse(text);
    return typeof parsed.message === "string" ? parsed.message : `HTTP ${status}`;
  } catch {
    return text.trim() || `HTTP ${status}`;
  }
}

if (!profileId) {
  process.stderr.write("usage: launch-profile.mjs <profileId | --profile-bar> <coreUrl>\n");
  process.exit(2);
}

let response;
try {
  const path = profileId === "--profile-bar" ? "/api/profile-bar/show" : `/api/profiles/${encodeURIComponent(profileId)}/launch`;
  response = await fetch(new URL(path, coreUrl), { method: "POST" });
} catch (error) {
  fail(`The app is not running at ${coreUrl}. Open Antidetect LW and try again. (${error.message})`);
}
if (response) {
  if (response.ok || response.status === 409) process.exit(0);
  fail(`The profile did not start: ${reasonOf(await response.text(), response.status)}`);
}
