"""Reference real-device samples and their component schema (spec section 2.3).

A real device reads as one coherent bundle of components: a GPU with its WebGL
strings, an OS with its fonts and UA template, a model with its screen, and a
locale. The generator draws from the joint distribution of these samples. Each
component carries its dependent fields, so a draw cannot mix a Windows UA with a
macOS font. The collector fills the real pool at run time; this seed set lets the
generator and the tests run before any collection.
"""

from dataclasses import dataclass, field
from typing import Any

from antidetect_data import knowledge


@dataclass(frozen=True)
class GpuComponent:
    vendor: str
    renderer: str
    parameters: dict[str, Any] = field(default_factory=dict)
    extensions: tuple[str, ...] = ()


@dataclass(frozen=True)
class OsComponent:
    os_name: str
    nav_platform: str
    vendor: str
    ua_data_platform: str
    platform_version: str
    architecture: str
    bitness: str
    wow64: bool
    mobile: bool
    fonts: tuple[str, ...]
    ua_template: str
    tls_template: str
    has_pdf_viewer: bool


@dataclass(frozen=True)
class ModelComponent:
    model: str
    width: int
    height: int
    avail_width: int
    avail_height: int
    color_depth: int
    device_pixel_ratio: float
    orientation_type: str
    orientation_angle: int
    max_touch_points: int
    hardware_concurrency: int
    device_memory: float
    sensors_available: bool
    sample_rate_hz: float
    downlink: float
    rtt: int


@dataclass(frozen=True)
class LocaleComponent:
    timezone: str
    locale: str
    languages: tuple[str, ...]
    first_day_of_week: int


@dataclass(frozen=True)
class DeviceSample:
    device_class: str
    gpu: GpuComponent
    os: OsComponent
    model: ModelComponent
    locale: LocaleComponent


_WIN_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36"
)
_MAC_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36"
)
_LINUX_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36"
)
_ANDROID_UA = (
    "Mozilla/5.0 (Linux; Android {osver}; {model}) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/{major}.0.0.0 Mobile Safari/537.36"
)

_WIN_OS = OsComponent(
    os_name=knowledge.WINDOWS,
    nav_platform="Win32",
    vendor="Google Inc.",
    ua_data_platform="Windows",
    platform_version="15.0.0",
    architecture="x86",
    bitness="64",
    wow64=False,
    mobile=False,
    fonts=("Arial", "Calibri", "Segoe UI", "Tahoma", "Times New Roman", "Verdana", "Consolas"),
    ua_template=_WIN_UA,
    tls_template="chrome-{major}-win-x64",
    has_pdf_viewer=True,
)
_MAC_OS = OsComponent(
    os_name=knowledge.MACOS,
    nav_platform="MacIntel",
    vendor="Google Inc.",
    ua_data_platform="macOS",
    platform_version="14.6.1",
    architecture="arm",
    bitness="64",
    wow64=False,
    mobile=False,
    fonts=("Helvetica Neue", "Menlo", "San Francisco", "Geneva", "Arial", "Times New Roman"),
    ua_template=_MAC_UA,
    tls_template="chrome-{major}-mac-arm64",
    has_pdf_viewer=True,
)
_LINUX_OS = OsComponent(
    os_name=knowledge.LINUX,
    nav_platform="Linux x86_64",
    vendor="Google Inc.",
    ua_data_platform="Linux",
    platform_version="",
    architecture="x86",
    bitness="64",
    wow64=False,
    mobile=False,
    fonts=("DejaVu Sans", "Liberation Sans", "Ubuntu", "Cantarell", "Noto Sans CJK"),
    ua_template=_LINUX_UA,
    tls_template="chrome-{major}-linux-x64",
    has_pdf_viewer=True,
)
_ANDROID_OS = OsComponent(
    os_name=knowledge.ANDROID,
    nav_platform="Linux armv8l",
    vendor="Google Inc.",
    ua_data_platform="Android",
    platform_version="15.0.0",
    architecture="arm",
    bitness="64",
    wow64=False,
    mobile=True,
    fonts=("Roboto", "Noto Sans", "Noto Color Emoji", "Google Sans"),
    ua_template=_ANDROID_UA,
    tls_template="chrome-{major}-android-arm64",
    has_pdf_viewer=False,
)

_D3D_PARAMS = {
    "MAX_TEXTURE_SIZE": 16384,
    "MAX_RENDERBUFFER_SIZE": 16384,
    "MAX_VIEWPORT_DIMS": [32767, 32767],
}
_MOBILE_PARAMS = {
    "MAX_TEXTURE_SIZE": 16384,
    "MAX_RENDERBUFFER_SIZE": 16384,
    "MAX_VIEWPORT_DIMS": [16384, 16384],
}
_GL_EXT = ("EXT_color_buffer_float", "OES_texture_float", "WEBGL_debug_renderer_info")

_GPU_NVIDIA = GpuComponent(
    vendor="Google Inc. (NVIDIA)",
    renderer="ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    parameters=_D3D_PARAMS,
    extensions=_GL_EXT,
)
_GPU_INTEL_WIN = GpuComponent(
    vendor="Google Inc. (Intel)",
    renderer="ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    parameters=_D3D_PARAMS,
    extensions=_GL_EXT,
)
_GPU_APPLE = GpuComponent(
    vendor="Google Inc. (Apple)",
    renderer="ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
    parameters=_MOBILE_PARAMS,
    extensions=_GL_EXT,
)
_GPU_INTEL_LINUX = GpuComponent(
    vendor="Google Inc. (Intel)",
    renderer="ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)",
    parameters=_MOBILE_PARAMS,
    extensions=_GL_EXT,
)
_GPU_NVIDIA_LINUX = GpuComponent(
    vendor="Google Inc. (NVIDIA)",
    renderer="ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3060/PCIe/SSE2, OpenGL 4.6)",
    parameters=_D3D_PARAMS,
    extensions=_GL_EXT,
)
_GPU_ADRENO = GpuComponent(
    vendor="Qualcomm",
    renderer="ANGLE (Qualcomm, Adreno (TM) 735, OpenGL ES 3.2)",
    parameters=_MOBILE_PARAMS,
    extensions=_GL_EXT,
)
_GPU_MALI = GpuComponent(
    vendor="ARM",
    renderer="ANGLE (ARM, Mali-G720 MC12, OpenGL ES 3.2)",
    parameters=_MOBILE_PARAMS,
    extensions=_GL_EXT,
)

_DESKTOP_1080 = ModelComponent(
    model="", width=1920, height=1080, avail_width=1920, avail_height=1040,
    color_depth=24, device_pixel_ratio=1.0, orientation_type="landscape-primary",
    orientation_angle=0, max_touch_points=0, hardware_concurrency=8, device_memory=8.0,
    sensors_available=False, sample_rate_hz=0.0, downlink=10.0, rtt=50,
)
_DESKTOP_1440 = ModelComponent(
    model="", width=2560, height=1440, avail_width=2560, avail_height=1400,
    color_depth=24, device_pixel_ratio=1.0, orientation_type="landscape-primary",
    orientation_angle=0, max_touch_points=0, hardware_concurrency=12, device_memory=16.0,
    sensors_available=False, sample_rate_hz=0.0, downlink=10.0, rtt=40,
)
_MAC_SCREEN = ModelComponent(
    model="", width=1512, height=982, avail_width=1512, avail_height=944,
    color_depth=24, device_pixel_ratio=2.0, orientation_type="landscape-primary",
    orientation_angle=0, max_touch_points=0, hardware_concurrency=8, device_memory=8.0,
    sensors_available=False, sample_rate_hz=0.0, downlink=10.0, rtt=45,
)
_PIXEL_9 = ModelComponent(
    model="Pixel 9", width=412, height=915, avail_width=412, avail_height=915,
    color_depth=24, device_pixel_ratio=2.625, orientation_type="portrait-primary",
    orientation_angle=0, max_touch_points=5, hardware_concurrency=8, device_memory=8.0,
    sensors_available=True, sample_rate_hz=60.0, downlink=8.0, rtt=100,
)
_GALAXY_S24 = ModelComponent(
    model="SM-S921B", width=384, height=832, avail_width=384, avail_height=832,
    color_depth=24, device_pixel_ratio=3.0, orientation_type="portrait-primary",
    orientation_angle=0, max_touch_points=5, hardware_concurrency=8, device_memory=8.0,
    sensors_available=True, sample_rate_hz=60.0, downlink=9.0, rtt=90,
)

_US_EAST = LocaleComponent("America/New_York", "en-US", ("en-US", "en"), 0)
_US_WEST = LocaleComponent("America/Los_Angeles", "en-US", ("en-US", "en"), 0)
_UK = LocaleComponent("Europe/London", "en-GB", ("en-GB", "en"), 1)
_DE = LocaleComponent("Europe/Berlin", "de-DE", ("de-DE", "de", "en"), 1)
_UTC = LocaleComponent("UTC", "en-US", ("en-US", "en"), 0)


def reference_samples() -> list[DeviceSample]:
    return [
        DeviceSample("windows-desktop", _GPU_NVIDIA, _WIN_OS, _DESKTOP_1080, _US_EAST),
        DeviceSample("windows-desktop", _GPU_NVIDIA, _WIN_OS, _DESKTOP_1440, _UK),
        DeviceSample("windows-desktop", _GPU_INTEL_WIN, _WIN_OS, _DESKTOP_1080, _US_WEST),
        DeviceSample("mac-laptop", _GPU_APPLE, _MAC_OS, _MAC_SCREEN, _US_WEST),
        DeviceSample("mac-laptop", _GPU_APPLE, _MAC_OS, _MAC_SCREEN, _DE),
        DeviceSample("linux-desktop", _GPU_INTEL_LINUX, _LINUX_OS, _DESKTOP_1080, _UTC),
        DeviceSample("linux-desktop", _GPU_NVIDIA_LINUX, _LINUX_OS, _DESKTOP_1440, _US_EAST),
        DeviceSample("android-phone", _GPU_ADRENO, _ANDROID_OS, _PIXEL_9, _UK),
        DeviceSample("android-phone", _GPU_ADRENO, _ANDROID_OS, _PIXEL_9, _US_EAST),
        DeviceSample("android-phone", _GPU_MALI, _ANDROID_OS, _GALAXY_S24, _DE),
    ]
