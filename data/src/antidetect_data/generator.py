"""The device profile generator (spec section 2.3, D3, D4).

It samples a device class, draws one GPU, OS, model and locale from that class,
and assembles an internally consistent DeviceConfig. The GPU carries its WebGL
strings and driver, the OS carries its fonts and UA, and the model carries its
screen and pixel ratio, so the assembled config agrees with itself. Fresh noise
seeds and a presentable Chrome version complete the profile.
"""

import random
from dataclasses import dataclass
from datetime import UTC, datetime

from antidetect_data.device_config import (
    BatteryConfig,
    Brand,
    DeviceConfig,
    MediaDevice,
    MimeTypeConfig,
    NavigatorConfig,
    NetworkInfo,
    NoiseSeeds,
    PluginConfig,
    ScreenConfig,
    ScreenOrientationConfig,
    SensorConfig,
    TlsConfig,
    UserAgentData,
    WebglConfig,
)
from antidetect_data.device_profile import DeviceProfileRecord
from antidetect_data.joint_model import JointModel
from antidetect_data.samples import ModelComponent, OsComponent
from antidetect_data.version import ChromeVersionRange, default_version_range

_PDF = "Portable Document Format"
_PDF_VIEWER = "internal-pdf-viewer"
_PDF_PLUGINS = [
    PluginConfig(name="PDF Viewer", description=_PDF, filename=_PDF_VIEWER),
    PluginConfig(name="Chrome PDF Viewer", description=_PDF, filename=_PDF_VIEWER),
]
_PDF_MIME_TYPES = [
    MimeTypeConfig(type="application/pdf", description="Portable Document Format", suffixes="pdf"),
    MimeTypeConfig(type="text/pdf", description="Portable Document Format", suffixes="pdf"),
]


@dataclass(frozen=True)
class GeneratedProfile:
    profile_id: str
    device_class: str
    os_name: str
    config: DeviceConfig


def _rng_hex(rng: random.Random, n_bytes: int = 16) -> str:
    return rng.getrandbits(n_bytes * 8).to_bytes(n_bytes, "big").hex()


# Chrome derives the GREASE brand and the brand order from the major version
# (GetGreasedUserAgentBrandVersion and ShuffleBrandList in
# components/embedder_support/user_agent_utils.cc). A list that differs from
# real Chrome of that version is a fingerprint tell.
_GREASEY_CHARS = (" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_")
_GREASED_VERSIONS = ("8", "99", "24")
_ORDERS_OF_THREE = ((0, 1, 2), (0, 2, 1), (1, 0, 2), (1, 2, 0), (2, 0, 1), (2, 1, 0))


def _brand_list(major: int, chrome_version: str, grease_version: str) -> list[Brand]:
    grease = Brand(
        brand="Not" + _GREASEY_CHARS[major % 11] + "A" + _GREASEY_CHARS[(major + 1) % 11] + "Brand",
        version=grease_version,
    )
    items = [
        grease,
        Brand(brand="Chromium", version=chrome_version),
        Brand(brand="Google Chrome", version=chrome_version),
    ]
    shuffled = list(items)
    for index, position in enumerate(_ORDERS_OF_THREE[major % 6]):
        shuffled[position] = items[index]
    return shuffled


def _brands(major: int) -> list[Brand]:
    return _brand_list(major, str(major), _GREASED_VERSIONS[major % 3])


def _full_version_list(version: str) -> list[Brand]:
    major = int(version.split(".")[0])
    return _brand_list(major, version, _GREASED_VERSIONS[major % 3] + ".0.0.0")


def _user_agent(os: OsComponent, model: ModelComponent, version: str) -> str:
    major = version.split(".")[0]
    osver = (os.platform_version or "0").split(".")[0]
    return os.ua_template.format(major=major, osver=osver, model=model.model)


class Generator:
    def __init__(self, model: JointModel, version_range: ChromeVersionRange) -> None:
        self._model = model
        self._version_range = version_range

    @classmethod
    def from_reference(cls) -> "Generator":
        return cls(JointModel.from_reference(), default_version_range())

    def generate(self, rng: random.Random) -> GeneratedProfile:
        pools = self._model.sample_class(rng)
        gpu = rng.choice(pools.gpus)
        os = rng.choice(pools.oses)
        model = rng.choice(pools.models)
        locale = rng.choice(pools.locales)
        version = self._version_range.sample(rng)
        config = self._assemble(rng, gpu, os, model, locale, version)
        return GeneratedProfile(
            profile_id=_rng_hex(rng),
            device_class=pools.device_class,
            os_name=os.os_name,
            config=config,
        )

    def _assemble(self, rng, gpu, os, model, locale, version) -> DeviceConfig:
        major = int(version.split(".")[0])
        user_agent = _user_agent(os, model, version)
        return DeviceConfig(
            chrome_version=version,
            navigator=self._navigator(os, model, locale, version, major, user_agent),
            screen=self._screen(model),
            webgl=WebglConfig(
                unmasked_vendor=gpu.vendor,
                unmasked_renderer=gpu.renderer,
                parameters=dict(gpu.parameters),
                extensions=list(gpu.extensions),
            ),
            noise_seeds=NoiseSeeds(
                canvas=_rng_hex(rng), audio=_rng_hex(rng), webgl=_rng_hex(rng), rects=_rng_hex(rng)
            ),
            fonts=list(os.fonts),
            timezone=locale.timezone,
            locale=locale.locale,
            first_day_of_week=locale.first_day_of_week,
            media_devices=_media_devices(rng),
            network_info=NetworkInfo(
                effective_type="4g", downlink=model.downlink, rtt=model.rtt, save_data=False
            ),
            sensors=_sensors(model),
            plugins=list(_PDF_PLUGINS) if os.has_pdf_viewer else [],
            mime_types=list(_PDF_MIME_TYPES) if os.has_pdf_viewer else [],
            battery=_battery(os.mobile),
            tls=TlsConfig(template_id=os.tls_template.format(major=major)),
        )

    def _navigator(self, os, model, locale, version, major, user_agent) -> NavigatorConfig:
        return NavigatorConfig(
            user_agent=user_agent,
            app_version=user_agent.removeprefix("Mozilla/"),
            platform=os.nav_platform,
            vendor=os.vendor,
            hardware_concurrency=model.hardware_concurrency,
            device_memory=model.device_memory,
            languages=list(locale.languages),
            max_touch_points=model.max_touch_points,
            user_agent_data=UserAgentData(
                brands=_brands(major),
                mobile=os.mobile,
                model=model.model,
                platform=os.ua_data_platform,
                platform_version=os.platform_version,
                full_version_list=_full_version_list(version),
                architecture=os.architecture,
                bitness=os.bitness,
                wow64=os.wow64,
            ),
        )

    def _screen(self, model: ModelComponent) -> ScreenConfig:
        return ScreenConfig(
            width=model.width,
            height=model.height,
            avail_width=model.avail_width,
            avail_height=model.avail_height,
            color_depth=model.color_depth,
            pixel_depth=model.color_depth,
            device_pixel_ratio=model.device_pixel_ratio,
            orientation=ScreenOrientationConfig(
                type=model.orientation_type, angle=model.orientation_angle
            ),
        )


def _media_devices(rng: random.Random) -> list[MediaDevice]:
    group_a = _rng_hex(rng, 8)
    group_b = _rng_hex(rng, 8)
    return [
        MediaDevice(kind="audioinput", label="", group_id=group_a),
        MediaDevice(kind="audiooutput", label="", group_id=group_a),
        MediaDevice(kind="videoinput", label="", group_id=group_b),
    ]


def _sensors(model: ModelComponent) -> SensorConfig:
    on = model.sensors_available
    return SensorConfig(
        available=on,
        sample_rate_hz=model.sample_rate_hz,
        device_motion=on,
        device_orientation=on,
        accelerometer=on,
        gyroscope=on,
        magnetometer=on,
    )


def _battery(mobile: bool) -> BatteryConfig:
    if mobile:
        return BatteryConfig(charging=False, level=0.85, charging_time=0, discharging_time=14400)
    return BatteryConfig(charging=True, level=1.0, charging_time=0, discharging_time=0)


def build_record(
    generated: GeneratedProfile,
    version_range: ChromeVersionRange,
    *,
    source: str = "generator",
    collected_at: str | None = None,
) -> DeviceProfileRecord:
    stamp = collected_at or datetime.now(UTC).isoformat()
    return DeviceProfileRecord(
        id=generated.profile_id,
        device_class=generated.device_class,
        os=generated.os_name,
        chrome_version=generated.config.chrome_version,
        valid_version_min=version_range.valid_min,
        valid_version_max=version_range.valid_max,
        source=source,
        collected_at=stamp,
        config_json=generated.config.to_json(),
    )
