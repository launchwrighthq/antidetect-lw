// Presence of the web APIs whose availability differs per OS in Chrome 141
// (engine/overrides/blink/common/antidetect/platform_apis.cc). Each test is a
// cheap check that a page can run. checks.py holds the expected value per OS.

const PLATFORM_API_TESTS = {
  share: (w, n) => typeof n.share === "function",
  canShare: (w, n) => typeof n.canShare === "function",
  bluetooth: (w, n) => "bluetooth" in n,
  BarcodeDetector: (w) => "BarcodeDetector" in w,
  ContactsManager: (w, n) => "contacts" in n && "ContactsManager" in w,
  ContentIndex: (w) => "ContentIndex" in w,
  downlinkMax: (w, n) => !!n.connection && "downlinkMax" in n.connection,
  getDigitalGoodsService: (w) => "getDigitalGoodsService" in w,
  NDEFReader: (w) => "NDEFReader" in w,
  windowOrientation: (w) => "orientation" in w && "onorientationchange" in w,
  inputCapture: (w) => "capture" in w.HTMLInputElement.prototype,
  notificationImage: (w) => "Notification" in w && "image" in w.Notification.prototype,
  notificationConstructor: (w) => {
    if (!("Notification" in w) || w.Notification.permission === "granted") return null;
    try {
      new w.Notification("");
      return true;
    } catch (e) {
      return false;
    }
  },
  SharedWorker: (w) => "SharedWorker" in w,
  hid: (w, n) => "hid" in n,
  queryLocalFonts: (w) => "queryLocalFonts" in w,
  EyeDropper: (w) => "EyeDropper" in w,
  getDisplayMedia: (w, n) => !!n.mediaDevices && "getDisplayMedia" in n.mediaDevices,
  CaptureController: (w) => "CaptureController" in w,
  setCaptureHandleConfig: (w, n) => !!n.mediaDevices && "setCaptureHandleConfig" in n.mediaDevices,
  documentPictureInPicture: (w) => "documentPictureInPicture" in w,
  PressureObserver: (w) => "PressureObserver" in w,
  registerProtocolHandler: (w, n) => "registerProtocolHandler" in n,
  sinkId: (w) => "sinkId" in w.HTMLMediaElement.prototype,
  Summarizer: (w) => "Summarizer" in w,
  Translator: (w) => "Translator" in w,
  LanguageDetector: (w) => "LanguageDetector" in w,
  // The APIs below have one status on Windows, macOS, Android and Linux, or one
  // on the three desktops. The rows guard against a change of the stock state.
  serial: (w, n) => "serial" in n,
  usb: (w, n) => "usb" in n,
  IdleDetector: (w) => "IdleDetector" in w,
  windowControlsOverlay: (w, n) => "windowControlsOverlay" in n,
  getInstalledRelatedApps: (w, n) => "getInstalledRelatedApps" in n,
  setAppBadge: (w, n) => "setAppBadge" in n,
  launchQueue: (w) => "launchQueue" in w,
  showOpenFilePicker: (w) => "showOpenFilePicker" in w,
  getScreenDetails: (w) => "getScreenDetails" in w,
  keyboard: (w, n) => "keyboard" in n,
  webkitSpeechRecognition: (w) => "webkitSpeechRecognition" in w,
  createHandwritingRecognizer: (w, n) => "createHandwritingRecognizer" in n,
  managed: (w, n) => "managed" in n,
};

function platformApis(w) {
  const c = w.navigator.connection;
  const out = { connectionType: c ? String(c.type) : null, downlinkMaxValue: c ? String(c.downlinkMax) : null };
  for (const [key, test] of Object.entries(PLATFORM_API_TESTS)) {
    try {
      out[key] = test(w, w.navigator);
    } catch (e) {
      out[key] = "error " + e;
    }
  }
  return out;
}

// One call of a claimed API, with or without a user activation (run.py sets
// it). Each call must settle: a pending promise after 5 s is a "timeout".
const PLATFORM_API_CALLS = {
  share: () => navigator.share({ title: "probe", url: location.href }),
  digitalGoods: () => window.getDigitalGoodsService("https://play.google.com/billing"),
  contacts: () => navigator.contacts.select(["name"]),
  barcodeFormats: () => BarcodeDetector.getSupportedFormats(),
  barcodeDetect: () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    canvas.getContext("2d").fillRect(0, 0, 8, 8);
    return new BarcodeDetector().detect(canvas);
  },
  nfcScan: () => new NDEFReader().scan(),
  bluetoothAvailability: () => navigator.bluetooth.getAvailability(),
  bluetoothRequestDevice: () => navigator.bluetooth.requestDevice({ acceptAllDevices: true }),
};

window.__platformCall = async (name) => {
  const settle = (async () => {
    try {
      const value = await PLATFORM_API_CALLS[name]();
      return { outcome: "resolved", value: Array.isArray(value) ? value.map(String) : value };
    } catch (e) {
      return { outcome: "rejected", name: e && e.name, message: e && e.message };
    }
  })();
  return withTimeout(settle, 5000, name).then((r) => (r.error ? { outcome: "timeout" } : r));
};
