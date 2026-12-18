// The service worker of the verify-user-extensions.sh fixture. content.js
// sends one command per page load; the answer goes back onto the page.

const DB = "probe";

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idb(mode, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const store = db.transaction("kv", mode).objectStore("kv");
    const request = mode === "readwrite" ? store.put(value, "token") : store.get("token");
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

function loaded(tabId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the extension page did not load")), 10000);
    chrome.tabs.onUpdated.addListener(function listener(id, change) {
      if (id !== tabId || change.status !== "complete") return;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    });
  });
}

async function handle(message) {
  switch (message.cmd) {
    case "write":
      await chrome.storage.local.set({ token: message.token }); // publish-audit: allow Chrome API name
      await idb("readwrite", message.token);
      return { written: message.token };
    case "read": {
      const { token } = await chrome.storage.local.get("token"); // publish-audit: allow Chrome API name
      return { local: token ?? null, idb: await idb("readonly") };
    }
    case "fetch": {
      const response = await fetch(message.url, { cache: "no-store" });
      return { status: response.status, body: await response.text() };
    }
    case "open": {
      const tab = await chrome.tabs.create({ url: "page.html", active: true });
      await loaded(tab.id);
      return { tabId: tab.id, tabCount: (await chrome.tabs.query({})).length };
    }
    default:
      throw new Error("unknown command " + message.cmd);
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message).then(reply, (error) => reply({ error: String(error) }));
  return true;
});
