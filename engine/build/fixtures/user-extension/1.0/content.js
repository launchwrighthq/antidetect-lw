// Marks every page with the extension version (the page change of R2), then
// runs the command of the page query, such as ?cmd=write&token=a, in the
// service worker and puts the answer in data-ext-result.

const root = document.documentElement;
root.dataset.userExtension = chrome.runtime.getManifest().version;

const query = new URLSearchParams(location.search);
const cmd = query.get("cmd");
if (cmd) {
  chrome.runtime
    .sendMessage({ cmd, token: query.get("token"), url: query.get("url") })
    .then(
      (answer) => { root.dataset.extResult = JSON.stringify(answer); },
      (error) => { root.dataset.extResult = JSON.stringify({ error: String(error) }); },
    );
}
