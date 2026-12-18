"""Storage quota and Bluetooth rows (host-signal-consistency spec 2.8, D8).

The wanted values come from the storage and bluetooth blocks that launch-plan.ts
gave the launch (launch.hostSignals), never from the host. A launch without the
blocks fails each row.
"""

from checks import g, os_family
from platform_checks import COLUMNS, PLATFORM_APIS, rejected, resolved

# Chromium 141 quota_settings.cc: kPoolSizeRatio and kDefaultPerStorageKeyRatio.
POOL_SIZE_RATIO = 0.8
PER_STORAGE_KEY_RATIO = 0.75
NO_ADAPTER = "Bluetooth adapter not available."
CHOOSER_CANCELLED = "User cancelled the requestDevice() chooser."


# Chromium 159 quota_features.cc turns kStaticStorageQuota on (141 has it off). The
# reported quota is then usage plus 10 GiB, or usage plus the volume rounded up to
# whole GiB on a volume below 10 GiB (quota_manager_impl.cc CalculateReportedQuota).
STATIC_QUOTA_MAJOR = 159
GIB = 1024 ** 3


def claimed_quota(volume_bytes, major):
    """The quota above usage for a claimed volume. Before STATIC_QUOTA_MAJOR it is
    GetNominalDynamicSettings: two truncations (spec 2.2)."""
    if not isinstance(volume_bytes, int):
        return None
    if major >= STATIC_QUOTA_MAJOR:
        return min(10 * GIB, -(-volume_bytes // GIB) * GIB)
    return int(int(volume_bytes * POOL_SIZE_RATIO) * PER_STORAGE_KEY_RATIO)


def quota_above_usage(storage, quota_key, usage_key, major):
    """A static quota counts from the usage, so the row reads quota minus usage."""
    quota, usage = storage.get(quota_key), storage.get(usage_key)
    if major >= STATIC_QUOTA_MAJOR and isinstance(quota, int) and isinstance(usage, int):
        return quota - usage
    return quota


def rejected_with(message):
    reject = rejected("NotFoundError")
    return lambda got: reject(got) and got.get("message") == message


def request_device_row(adapter):
    """The requestDevice() outcome of spec 2.5. A claimed adapter on a host with
    one opens the chooser, which waits for a user, so the call times out."""
    if adapter is None:
        return "a bluetooth block", None
    if not adapter:
        return f"rejected NotFoundError {NO_ADAPTER}", rejected_with(NO_ADAPTER)
    cancelled = rejected_with(CHOOSER_CANCELLED)
    return (f"rejected NotFoundError {CHOOSER_CANCELLED} (no host adapter), or the chooser waits",
            lambda got: cancelled(got) or (isinstance(got, dict) and got.get("outcome") == "timeout"))


def host_signal_rows(cfg, r):
    signals = g(r, "launch.hostSignals") or {}
    major = int(str(cfg.get("chromeVersion", "0")).split(".")[0])
    quota = claimed_quota(g(signals, "storage.volumeBytes"), major)
    want_quota = quota if quota is not None else "a storage.volumeBytes"
    storage = g(r, "storage") or {}
    rows = [("storage", "storage quota", want_quota,
             quota_above_usage(storage, "quota", "usage", major), "rule"),
            ("storage", "storage quota (temporary)", want_quota,
             quota_above_usage(storage, "temporaryQuota", "temporaryUsage", major), "rule"),
            ("storage", "storage quota (bucket)", want_quota,
             quota_above_usage(storage, "bucketQuota", "bucketUsage", major), "rule")]
    if not PLATFORM_APIS["bluetooth"][COLUMNS.index(os_family(cfg))]:
        return rows
    adapter = g(signals, "bluetooth.adapterPresent")
    calls = g(r, "platformCalls") or {}
    want_text, pred = request_device_row(adapter)
    rows += [("platform", "call bluetoothAvailability", adapter if adapter is not None else "a bluetooth block",
              calls.get("bluetoothAvailability"), "rule", resolved(adapter) if adapter is not None else None),
             ("platform", "call bluetoothRequestDevice", want_text, calls.get("bluetoothRequestDevice"), "rule",
              pred)]
    return rows
