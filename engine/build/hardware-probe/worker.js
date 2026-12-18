// Entry of the dedicated and the shared worker. The page posts {families, full, canvasFont}.
importScripts("/common.js");

function answer(port, data) {
  workerProbe(data.families || [], data.full, data.canvasFont).then((r) => port.postMessage(r),
    (e) => port.postMessage({ error: String(e) }));
}

if (typeof SharedWorkerGlobalScope !== "undefined" && self instanceof SharedWorkerGlobalScope) {
  self.onconnect = (e) => {
    const port = e.ports[0];
    port.onmessage = (m) => answer(port, m.data);
  };
} else {
  self.onmessage = (m) => answer(self, m.data);
}
