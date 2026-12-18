importScripts("/common.js");

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => {
  const port = e.ports[0];
  workerProbe([], false).then((r) => port.postMessage(r), (err) => port.postMessage({ error: String(err) }));
});
