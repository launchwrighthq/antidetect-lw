"""Cross-field reference tables (spec section 2.8).

The generator and the consistency validator share these facts: which OS a signal
names, which fonts belong to one OS only, which GPU family a renderer names, and
which country a timezone sits in. One source keeps the generator and the
validator in agreement.
"""

WINDOWS = "Windows"
MACOS = "macOS"
LINUX = "Linux"
ANDROID = "Android"
IOS = "iOS"

DESKTOP_CLASSES = ("windows-desktop", "mac-laptop", "linux-desktop")
MOBILE_CLASSES = ("android-phone", "iphone")

CLASS_OS = {
    "windows-desktop": WINDOWS,
    "mac-laptop": MACOS,
    "linux-desktop": LINUX,
    "android-phone": ANDROID,
    "iphone": IOS,
}

# navigator.platform tokens each OS may report. Android reports a Linux token.
PLATFORM_TOKENS = {
    WINDOWS: ("Win32", "Win64"),
    MACOS: ("MacIntel",),
    LINUX: ("Linux x86_64", "Linux i686"),
    ANDROID: ("Linux armv8l", "Linux armv7l", "Linux aarch64"),
    IOS: ("iPhone", "iPad"),
}

# Apple ships one font set across macOS and iOS, so they share a family.
OS_FONT_FAMILY = {
    WINDOWS: "windows",
    MACOS: "apple",
    IOS: "apple",
    LINUX: "linux",
    ANDROID: "android",
}

# Fonts that one font family ships and no other does. A font from another family
# on a given OS is a mismatch.
EXCLUSIVE_FONTS = {
    "windows": {"Segoe UI", "Calibri", "Cambria", "Consolas", "Tahoma", "Candara"},
    "apple": {"San Francisco", "SF Pro", "Helvetica Neue", "Menlo", "Geneva", "Lucida Grande"},
    "linux": {"DejaVu Sans", "Liberation Sans", "Ubuntu", "Cantarell", "Noto Sans CJK"},
    "android": {"Roboto", "Noto Color Emoji", "Google Sans", "Product Sans"},
}

DESKTOP_GPU_FAMILIES = ("nvidia", "amd", "intel", "apple")
MOBILE_GPU_FAMILIES = ("adreno", "mali", "apple", "powervr")

# Direct3D in the renderer names Windows. Metal and OpenGL run on more than one
# OS, so only the Direct3D token constrains the OS.
API_OS = {
    "Direct3D": WINDOWS,
    "D3D11": WINDOWS,
    "D3D9": WINDOWS,
}

# Timezone to ISO country, for the IP-and-clock case. Unknown zones stay out and
# the validator cannot contradict them.
TIMEZONE_COUNTRY = {
    "America/New_York": "US",
    "America/Chicago": "US",
    "America/Los_Angeles": "US",
    "America/Denver": "US",
    "Europe/London": "GB",
    "Europe/Paris": "FR",
    "Europe/Berlin": "DE",
    "Europe/Madrid": "ES",
    "Europe/Warsaw": "PL",
    "Europe/Amsterdam": "NL",
    "Asia/Tokyo": "JP",
    "Asia/Singapore": "SG",
    "Australia/Sydney": "AU",
    "America/Sao_Paulo": "BR",
    "America/Toronto": "CA",
}

MOBILE_MAX_CORES = 8
MOBILE_MAX_MEMORY_GB = 8.0


def os_from_ua_data_platform(platform: str) -> str | None:
    table = {
        "windows": WINDOWS,
        "macos": MACOS,
        "linux": LINUX,
        "android": ANDROID,
        "ios": IOS,
    }
    return table.get(platform.strip().lower())


def os_from_user_agent(user_agent: str) -> str | None:
    if "Android" in user_agent:
        return ANDROID
    if "iPhone" in user_agent or "iPad" in user_agent:
        return IOS
    if "Windows NT" in user_agent:
        return WINDOWS
    if "Mac OS X" in user_agent or "Macintosh" in user_agent:
        return MACOS
    if "X11" in user_agent or "Linux" in user_agent:
        return LINUX
    return None


def platform_matches_os(platform: str, os_name: str) -> bool:
    tokens = PLATFORM_TOKENS.get(os_name, ())
    return any(token in platform for token in tokens)


def gpu_family(vendor: str, renderer: str) -> str | None:
    text = f"{vendor} {renderer}".lower()
    for family in ("adreno", "mali", "powervr", "nvidia", "amd", "radeon", "intel", "apple"):
        if family in text:
            return "amd" if family == "radeon" else family
    return None


def graphics_api_os(renderer: str) -> str | None:
    for token, os_name in API_OS.items():
        if token in renderer:
            return os_name
    return None


def timezone_country(timezone: str) -> str | None:
    return TIMEZONE_COUNTRY.get(timezone)


def classify_device(ua_data_platform: str, mobile: bool) -> str:
    os_name = os_from_ua_data_platform(ua_data_platform)
    if os_name == ANDROID:
        return "android-phone"
    if os_name == IOS:
        return "iphone"
    if os_name == MACOS:
        return "mac-laptop"
    if os_name == LINUX:
        return "linux-desktop"
    if os_name == WINDOWS:
        return "windows-desktop"
    return "android-phone" if mobile else "windows-desktop"
