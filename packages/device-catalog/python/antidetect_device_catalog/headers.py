from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .errors import CatalogError
from .launch import require_offered
from .paths import DATA_DIR
from .releases import available_majors, load_release


@dataclass(frozen=True)
class Headers:
    """The low-entropy browser headers and the curl_cffi target that match them (spec 2.6)."""

    user_agent: str
    sec_ch_ua: str
    sec_ch_ua_mobile: str
    sec_ch_ua_platform: str
    impersonate: str
    # High-entropy hints: a browser sends these three only after the server asks with Accept-CH.
    sec_ch_ua_model: str
    sec_ch_ua_platform_version: str
    sec_ch_ua_full_version_list: str


def headers(entry: dict[str, Any], major: int, root: Path = DATA_DIR) -> Headers:
    release = load_release(major, root)
    require_offered(entry, release, root)
    platform = entry["platform"]
    target = release["impersonate"][platform]
    if target is None:
        raise CatalogError(
            f"no curl_cffi target for {entry['id']} ({platform}) at Chrome {major}; "
            f"{platform} has a target at: {_target_majors(platform, root)}"
        )
    agent_data = entry["device"]["navigator"]["userAgentData"]
    return Headers(
        user_agent=release["userAgent"][platform],
        sec_ch_ua=_brand_list(release["brands"]),
        sec_ch_ua_mobile="?1" if agent_data["mobile"] else "?0",
        sec_ch_ua_platform=f'"{agent_data["platform"]}"',
        impersonate=target,
        sec_ch_ua_model=f'"{agent_data["model"]}"',
        sec_ch_ua_platform_version=f'"{agent_data["platformVersion"]}"',
        sec_ch_ua_full_version_list=_brand_list(release["fullVersionList"]),
    )


def _brand_list(brands: list[dict[str, str]]) -> str:
    return ", ".join(f'"{b["brand"]}";v="{b["version"]}"' for b in brands)


def _target_majors(platform: str, root: Path) -> str:
    majors = [
        str(major)
        for major in available_majors(root)
        if load_release(major, root)["impersonate"][platform] is not None
    ]
    return ", ".join(majors) or "no release"
