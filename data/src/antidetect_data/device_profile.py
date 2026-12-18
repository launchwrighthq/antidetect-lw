"""Device profile record for the device database (spec section 2.3).

The collector and the generator build these records. config_json holds the full
DeviceConfig that device-config.schema.json defines in the contracts package. A
record binds to one browser profile for life (D3).
"""

from pydantic import BaseModel, Field

DEVICE_SOURCES = ("collector", "generator", "import")


class DeviceProfileRecord(BaseModel):
    """One row of the device_profiles table."""

    id: str
    device_class: str
    os: str
    chrome_version: str
    valid_version_min: str
    valid_version_max: str
    source: str = Field(pattern=r"^(collector|generator|import)$")
    collected_at: str
    config_json: str
    needs_version_bump: bool = False
