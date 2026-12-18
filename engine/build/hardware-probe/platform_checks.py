"""Platform API rows: the presence of each platform-apis.js key and the outcome
of each claimed call, compared with real Chrome 141 of the claimed OS.

The table is read from the Chromium 141.0.7390.54 source, as the engine table
engine/overrides/blink/public/common/antidetect/platform_apis.h is. A key that
no OS column changes guards the stock state of the engine.
"""

from checks import g, os_family

COLUMNS = ("windows", "mac", "android", "linux")
ANDROID_ONLY = (False, False, True, False)
NOT_ANDROID = (True, True, False, True)
EVERYWHERE = (True, True, True, True)

PLATFORM_APIS = {
    "share": (True, True, True, False),
    "canShare": (True, True, True, False),
    "bluetooth": (True, True, True, False),
    "BarcodeDetector": (False, True, True, False),
    "notificationImage": (True, False, True, True),
    "EyeDropper": (True, True, False, False),
    **{key: ANDROID_ONLY for key in (
        "ContactsManager", "ContentIndex", "downlinkMax", "getDigitalGoodsService", "NDEFReader",
        "windowOrientation", "inputCapture")},
    **{key: NOT_ANDROID for key in (
        "notificationConstructor", "SharedWorker", "hid", "queryLocalFonts", "getDisplayMedia",
        "CaptureController", "setCaptureHandleConfig", "documentPictureInPicture", "PressureObserver",
        "registerProtocolHandler", "sinkId", "Summarizer", "Translator", "LanguageDetector")},
    **{key: EVERYWHERE for key in (
        "serial", "usb", "IdleDetector", "windowControlsOverlay", "getInstalledRelatedApps", "setAppBadge",
        "launchQueue", "showOpenFilePicker", "getScreenDetails", "keyboard", "webkitSpeechRecognition",
        "managed")},
    "createHandwritingRecognizer": (False, False, False, False),
}

# services/shape_detection, sorted by the mojom BarcodeFormat order.
BARCODE_FORMATS = {
    "mac": ["aztec", "code_128", "code_39", "code_93", "data_matrix", "ean_13", "ean_8", "itf", "pdf417",
            "qr_code", "upc_e"],
    "android": ["aztec", "code_128", "code_39", "code_93", "codabar", "data_matrix", "ean_13", "ean_8", "itf",
                "pdf417", "qr_code", "upc_a", "upc_e"],
}


def rejected(name):
    return lambda got: isinstance(got, dict) and got.get("outcome") == "rejected" and got.get("name") == name


def resolved(value):
    return lambda got: isinstance(got, dict) and got.get("outcome") == "resolved" and got.get("value") == value


def call_rows(os_name, claims, calls):
    """The common outcome on the claimed OS: no user at the share sheet, the
    contact picker or the NFC prompt, a page outside a Trusted Web Activity.
    host_signal_checks.py holds the Bluetooth calls."""
    formats = BARCODE_FORMATS.get(os_name)
    want = {"shareNoActivation": ("share", "rejected NotAllowedError", rejected("NotAllowedError")),
            "share": ("share", "rejected AbortError", rejected("AbortError")),
            "digitalGoods": ("getDigitalGoodsService", "rejected OperationError", rejected("OperationError")),
            "contacts": ("ContactsManager", "resolved []", resolved([])),
            "barcodeFormats": ("BarcodeDetector", formats, resolved(formats)),
            "barcodeDetect": ("BarcodeDetector", "resolved []", resolved([])),
            "nfcScan": ("NDEFReader", "rejected NotAllowedError", rejected("NotAllowedError"))}
    return [("platform", f"call {name}", text, calls.get(name), "rule", pred)
            for name, (key, text, pred) in want.items() if claims(key)]


def platform_api_rows(cfg, r):
    os_name = os_family(cfg)
    column = COLUMNS.index(os_name)
    present = g(r, "platformApis") or {}
    rows = [("platform", f"{key} present", want[column], present.get(key), "rule")
            for key, want in PLATFORM_APIS.items()]
    android = os_name == "android"
    net = cfg.get("networkInfo") or {}
    rows += [("platform", "connection.type", net.get("type", "wifi") if android else "undefined",
              present.get("connectionType"), "rule"),
             ("platform", "connection.downlinkMax", str(net.get("downlinkMax", "Infinity")) if android
              else "undefined", present.get("downlinkMaxValue"), "rule")]
    rows += call_rows(os_name, lambda key: PLATFORM_APIS[key][column], g(r, "platformCalls") or {})
    return rows
