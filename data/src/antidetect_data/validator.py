"""The consistency validator (spec section 2.8, D13).

It reads a DeviceConfig and refuses a self-contradiction before the config
reaches the engine. Each case of the spec 2.8 table is one check: OS and fonts,
OS and UA, GPU and WebGL, version coherence, IP and clock, and mobile coherence.
A report lists every failing case by name.
"""

from dataclasses import dataclass, field

from antidetect_data import knowledge
from antidetect_data.device_config import DeviceConfig
from antidetect_data.version import ChromeVersionRange, default_version_range

CASE_OS_FONTS = "os-and-fonts"
CASE_OS_UA = "os-and-ua"
CASE_GPU_WEBGL = "gpu-and-webgl"
CASE_VERSION = "version-coherence"
CASE_IP_CLOCK = "ip-and-clock"
CASE_MOBILE = "mobile-coherence"


@dataclass(frozen=True)
class ConsistencyError:
    case: str
    message: str


@dataclass
class ConsistencyReport:
    errors: list[ConsistencyError] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors

    def cases(self) -> set[str]:
        return {error.case for error in self.errors}

    def add(self, case: str, message: str) -> None:
        self.errors.append(ConsistencyError(case, message))


def _claimed_os(config: DeviceConfig) -> str | None:
    data_os = knowledge.os_from_ua_data_platform(config.navigator.user_agent_data.platform)
    return data_os or knowledge.os_from_user_agent(config.navigator.user_agent)


def _check_os_and_ua(config: DeviceConfig, report: ConsistencyReport) -> None:
    nav = config.navigator
    data_os = knowledge.os_from_ua_data_platform(nav.user_agent_data.platform)
    ua_os = knowledge.os_from_user_agent(nav.user_agent)
    if data_os is None:
        report.add(CASE_OS_UA, f"unknown userAgentData.platform: {nav.user_agent_data.platform!r}")
        return
    if ua_os != data_os:
        report.add(CASE_OS_UA, f"userAgent names {ua_os}, userAgentData names {data_os}")
    if not knowledge.platform_matches_os(nav.platform, data_os):
        report.add(CASE_OS_UA, f"navigator.platform {nav.platform!r} does not match {data_os}")


def _check_os_and_fonts(
    config: DeviceConfig, os_name: str | None, report: ConsistencyReport
) -> None:
    if os_name is None:
        return
    claimed_family = knowledge.OS_FONT_FAMILY.get(os_name)
    for font in config.fonts:
        for family, fonts in knowledge.EXCLUSIVE_FONTS.items():
            if font in fonts and family != claimed_family:
                report.add(CASE_OS_FONTS, f"font {font!r} belongs to {family}, not {os_name}")


def _check_gpu_and_webgl(
    config: DeviceConfig, os_name: str | None, report: ConsistencyReport
) -> None:
    vendor = config.webgl.unmasked_vendor
    renderer = config.webgl.unmasked_renderer
    renderer_family = knowledge.gpu_family("", renderer)
    vendor_family = knowledge.gpu_family(vendor, "")
    if renderer_family is None:
        report.add(CASE_GPU_WEBGL, f"renderer names no known GPU: {renderer!r}")
        return
    if vendor_family is not None and vendor_family != renderer_family:
        report.add(
            CASE_GPU_WEBGL, f"vendor names {vendor_family}, renderer names {renderer_family}"
        )
    api_os = knowledge.graphics_api_os(renderer)
    if api_os is not None and os_name is not None and api_os != os_name:
        report.add(CASE_GPU_WEBGL, f"renderer graphics API is {api_os}, OS is {os_name}")
    mobile = config.navigator.user_agent_data.mobile
    if mobile and renderer_family not in knowledge.MOBILE_GPU_FAMILIES:
        report.add(CASE_GPU_WEBGL, f"mobile profile with desktop GPU {renderer_family}")
    if not mobile and renderer_family not in knowledge.DESKTOP_GPU_FAMILIES:
        report.add(CASE_GPU_WEBGL, f"desktop profile with mobile GPU {renderer_family}")


def _check_version(
    config: DeviceConfig, version_range: ChromeVersionRange, report: ConsistencyReport
) -> None:
    if not version_range.contains(config.chrome_version):
        report.add(
            CASE_VERSION,
            f"chrome version {config.chrome_version} outside range "
            f"{version_range.valid_min}..{version_range.valid_max}",
        )


def _check_ip_and_clock(
    config: DeviceConfig,
    proxy_exit_country: str | None,
    timezone_override: str | None,
    report: ConsistencyReport,
) -> None:
    if proxy_exit_country is None or timezone_override is not None:
        return
    tz_country = knowledge.timezone_country(config.timezone)
    if tz_country is not None and tz_country != proxy_exit_country:
        report.add(
            CASE_IP_CLOCK,
            f"timezone {config.timezone} is {tz_country}, proxy exit is {proxy_exit_country}",
        )


def _check_mobile(config: DeviceConfig, report: ConsistencyReport) -> None:
    nav = config.navigator
    sensors = config.sensors
    if nav.user_agent_data.mobile:
        if nav.max_touch_points < 1:
            report.add(CASE_MOBILE, "mobile profile has no touch points")
        live_stream = (
            sensors.available
            and sensors.device_motion
            and sensors.accelerometer
            and sensors.gyroscope
        )
        if not live_stream:
            report.add(CASE_MOBILE, "mobile profile has no live sensor stream")
        if nav.hardware_concurrency > knowledge.MOBILE_MAX_CORES:
            report.add(CASE_MOBILE, f"mobile profile has {nav.hardware_concurrency} cores")
        if nav.device_memory > knowledge.MOBILE_MAX_MEMORY_GB:
            report.add(CASE_MOBILE, f"mobile profile has {nav.device_memory} GB memory")
        return
    if sensors.available:
        report.add(CASE_MOBILE, "desktop profile exposes a motion sensor stream")
    if nav.max_touch_points != 0:
        report.add(CASE_MOBILE, "desktop profile reports touch points")


def validate_consistency(
    config: DeviceConfig,
    *,
    version_range: ChromeVersionRange | None = None,
    proxy_exit_country: str | None = None,
    timezone_override: str | None = None,
) -> ConsistencyReport:
    report = ConsistencyReport()
    os_name = _claimed_os(config)
    _check_os_and_ua(config, report)
    _check_os_and_fonts(config, os_name, report)
    _check_gpu_and_webgl(config, os_name, report)
    _check_version(config, version_range or default_version_range(), report)
    _check_ip_and_clock(config, proxy_exit_country, timezone_override, report)
    _check_mobile(config, report)
    return report
