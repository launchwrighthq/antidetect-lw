"""The per-profile DeviceConfig model (spec section 2.2 and 2.3).

This model mirrors contracts/device-config.schema.json. The engine reads one
DeviceConfig before the first navigation and sets every fingerprint surface from
it. The fields use snake_case in Python and camelCase in JSON, so a stored
config_json round-trips to the TypeScript engine unchanged.
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class _CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class Brand(_CamelModel):
    brand: str
    version: str


class UserAgentData(_CamelModel):
    brands: list[Brand]
    mobile: bool
    model: str
    platform: str
    platform_version: str
    full_version_list: list[Brand]
    architecture: str
    bitness: str
    wow64: bool


class NavigatorConfig(_CamelModel):
    user_agent: str
    app_version: str
    platform: str
    vendor: str
    hardware_concurrency: int = Field(ge=1)
    device_memory: float = Field(ge=0.25)
    languages: list[str] = Field(min_length=1)
    max_touch_points: int = Field(ge=0)
    user_agent_data: UserAgentData


class ScreenOrientationConfig(_CamelModel):
    type: Literal[
        "portrait-primary",
        "portrait-secondary",
        "landscape-primary",
        "landscape-secondary",
    ]
    angle: Literal[0, 90, 180, 270]


class ScreenConfig(_CamelModel):
    width: int = Field(ge=1)
    height: int = Field(ge=1)
    avail_width: int = Field(ge=1)
    avail_height: int = Field(ge=1)
    color_depth: int = Field(ge=1)
    pixel_depth: int = Field(ge=1)
    device_pixel_ratio: float = Field(ge=0.5)
    orientation: ScreenOrientationConfig


class ShaderPrecision(_CamelModel):
    range_min: int
    range_max: int
    precision: int


class WebglConfig(_CamelModel):
    unmasked_vendor: str
    unmasked_renderer: str
    parameters: dict[str, Any]
    extensions: list[str]
    shader_precision: dict[str, ShaderPrecision] | None = None


class NoiseSeeds(_CamelModel):
    canvas: str = Field(min_length=1)
    audio: str = Field(min_length=1)
    webgl: str = Field(min_length=1)
    rects: str = Field(min_length=1)


class MediaDevice(_CamelModel):
    kind: Literal["audioinput", "audiooutput", "videoinput"]
    label: str
    group_id: str


class NetworkInfo(_CamelModel):
    effective_type: Literal["slow-2g", "2g", "3g", "4g"]
    downlink: float = Field(ge=0)
    rtt: int = Field(ge=0)
    save_data: bool


class SensorConfig(_CamelModel):
    available: bool
    sample_rate_hz: float = Field(ge=0)
    device_motion: bool
    device_orientation: bool
    accelerometer: bool
    gyroscope: bool
    magnetometer: bool


class PluginConfig(_CamelModel):
    name: str
    description: str
    filename: str


class MimeTypeConfig(_CamelModel):
    type: str
    description: str
    suffixes: str


class BatteryConfig(_CamelModel):
    charging: bool
    level: float = Field(ge=0, le=1)
    charging_time: float = Field(ge=0)
    discharging_time: float = Field(ge=0)


class TlsConfig(_CamelModel):
    template_id: str = Field(min_length=1)
    ja3: str | None = None
    ja4: str | None = None
    h2_settings_id: str | None = None


class VoiceConfig(_CamelModel):
    name: str
    lang: str
    default: bool


class GeolocationConfig(_CamelModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    accuracy: float = Field(gt=0)


class DeviceConfig(_CamelModel):
    chrome_version: str = Field(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$")
    navigator: NavigatorConfig
    screen: ScreenConfig
    webgl: WebglConfig
    noise_seeds: NoiseSeeds
    fonts: list[str] = Field(min_length=1)
    timezone: str = Field(min_length=1)
    locale: str = Field(min_length=2)
    first_day_of_week: int = Field(ge=0, le=6)
    media_devices: list[MediaDevice]
    network_info: NetworkInfo
    sensors: SensorConfig
    plugins: list[PluginConfig]
    mime_types: list[MimeTypeConfig]
    battery: BatteryConfig
    tls: TlsConfig
    voices: list[VoiceConfig] | None = None
    geolocation: GeolocationConfig | None = None

    def to_json(self) -> str:
        return self.model_dump_json(by_alias=True, exclude_none=True)

    @classmethod
    def from_json(cls, raw: str) -> "DeviceConfig":
        return cls.model_validate_json(raw)
