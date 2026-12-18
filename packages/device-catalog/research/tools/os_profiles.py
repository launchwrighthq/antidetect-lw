"""Write data/os/<os-key>.json from the BrowserStack runs of 2026-11-20 (spec 2.8, D11, D15).

  python3 research/tools/os_profiles.py           write the macOS, Windows and Android profiles
  python3 research/tools/os_profiles.py --check   exit 1 when a file differs from the runs

research/browserstack/README.md describes the runs. The script reads only files in this package
and the standard library. It does not write ubuntu-24.04, which has no BrowserStack run.
"""

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PACKAGE / "python"))

from antidetect_device_catalog import load_devices, load_profiles, os_key_for  # noqa: E402

DATA = PACKAGE / "data"
RUNS = "research/browserstack"
SPEAK_ORDER = ("start", "boundary", "end")
# Chrome for Testing 141 names its source tree; the files below are in it.
SOURCE_141 = "Chromium 141.0.7390.54"


class ProfileError(Exception):
    pass


def read_json(relative: str) -> dict:
    return json.loads((PACKAGE / relative).read_text(encoding="utf-8"))


# The 19 voices of the Google Network Speech component extension. ChromeDriver starts desktop
# Chrome with --test-type=webdriver (chrome/test/chromedriver/chrome_launcher.cc
# kDesktopSwitches), and ComponentLoader::AddDefaultComponentExtensionsWithBackgroundPages
# (chrome/browser/extensions/component_loader.cc) then returns before
# AddNetworkSpeechSynthesisExtension. So no BrowserStack desktop run lists them, while a Chrome
# that a user starts does. TtsControllerImpl::GetVoices lists the platform voices first.
GOOGLE_VOICE_RUNS = (
    "research/macos-desktop-m4/voices-timing.json",
    "research/windows-laptop-rtx4090/voices-timing.json",
)


def google_voices() -> list[dict]:
    lists = [
        [voice for voice in read_json(run)["voices"] if not voice["localService"]]
        for run in GOOGLE_VOICE_RUNS
    ]
    if any(voices != lists[0] for voices in lists) or len(lists[0]) != 19:
        raise ProfileError(f"the Google voices of {GOOGLE_VOICE_RUNS} differ or are not 19")
    return lists[0]


GOOGLE_NOTE = (
    f"The platform voices are the measured list. The 19 Google voices of "
    f"{GOOGLE_VOICE_RUNS[0]} follow them, as in the runs of macos-desktop-m4 and "
    f"windows-laptop-rtx4090. "
    f"ChromeDriver passes --test-type=webdriver, and {SOURCE_141} "
    f"chrome/browser/extensions/component_loader.cc then skips the Google Network Speech "
    f"extension, so BrowserStack lists no Google voice. The Chrome for Testing 141 runs of "
    f"research/chrome141/ list none either: AddNetworkSpeechSynthesisExtension needs "
    f"GOOGLE_CHROME_BRANDING, which build/config/chrome_build.gni does not allow with "
    f"is_chrome_for_testing. A Google Chrome that a user starts loads the extension. "
    f"chrome/browser/resources/network_speech_synthesis/manifest.json in {SOURCE_141} lists the "
    f"same 19 voices in the same order, and TtsControllerImpl::GetVoices lists the platform "
    f"voices first."
)
WINDOWS_NOTE = (
    " Decision for a stock Windows 10 or 11 with Chrome 141: the 3 SAPI voices David, Mark and "
    "Zira of this run, then the 19 Google voices, 22 in all. The earlier list of "
    "windows-laptop-rtx4090 (Chrome 157) had the same voices plus Microsoft Irina and Pavel, "
    "which come from its Russian language pack."
)

# osKey -> label, generic families. The generic families of a desktop are those of the earlier
# profiles; the script checks each against the families that the run measured at that width.
DESKTOPS = {
    "macos-12": "macOS 12 Monterey",
    "macos-13": "macOS 13 Ventura",
    "macos-14": "macOS 14 Sonoma",
    "macos-15": "macOS 15 Sequoia",
    "windows-10": "Windows 10",
    "windows-11": "Windows 11",
}
MAC_FONTS = {
    "sansSerif": "Helvetica",
    "serif": "Times",
    "monospace": "Menlo",
    "systemUi": "System Font",
    "cursive": "Apple Chancery",
    "fantasy": "Papyrus",
}
WINDOWS_FONTS = {
    "sansSerif": "Arial",
    "serif": "Times New Roman",
    "monospace": "Consolas",
    "systemUi": "Segoe UI",
    "cursive": "Comic Sans MS",
    "fantasy": "Impact",
}
# The OS version marker families that the device files lack, with the Apple font list that
# shows each one (research/public/version-fonts.md). Windows needs none.
APPLE_FONT_LISTS = {
    "macos-12": ("macOS Monterey", "https://support.apple.com/en-us/HT212587"),
    "macos-13": ("macOS Ventura", "https://support.apple.com/en-us/HT213266"),
    "macos-14": ("macOS Sonoma", "https://support.apple.com/en-us/108939"),
    "macos-15": ("macOS Sequoia", "https://support.apple.com/en-us/120414"),
}
MONTEREY_MARKERS = ("Noto Sans Gunjala Gondi", "Noto Sans Masaram Gondi", "Noto Serif Yezidi")
VERSION_FONTS = {
    "macos-12": MONTEREY_MARKERS,
    "macos-13": (*MONTEREY_MARKERS, "Noto Sans Canadian Aboriginal"),
    "macos-14": (*MONTEREY_MARKERS, "Noto Sans Canadian Aboriginal"),
    "macos-15": (*MONTEREY_MARKERS, "Noto Sans Canadian Aboriginal"),
}
# The listed fonts.xml alias whose widths the probe matched for each generic family. Chrome on
# Android matches an alias, not Roboto. The engine resolves a generic only through a family of
# the device list: a bare "sans-serif" resolves to no face of the private font set.
ANDROID_FONTS = {
    "sansSerif": "arial",
    "serif": "times",
    "monospace": "sans-serif-monospace",
    "systemUi": "arial",
    "cursive": "cursive",
    "fantasy": "times",
}
PROBE_GENERIC = {
    "sansSerif": "sans-serif",
    "serif": "serif",
    "monospace": "monospace",
    "systemUi": "system-ui",
    "cursive": "cursive",
    "fantasy": "fantasy",
}
VENDORS = {"samsung": "Samsung", "oneplus": "OnePlus"}
SAMSUNG_EMOJI = "SamsungColorEmoji"


def chars_per_second(run: dict) -> float:
    speak = run["result"]["speak"]
    times = {event["type"]: event["ms"] for event in speak["events"] if event["type"] != "boundary"}
    if set(times) != {"start", "end"}:
        raise ProfileError(f"{run['target']['name']}: no start and end speak event")
    return round(speak["chars"] / ((times["end"] - times["start"]) / 1000), 2)


def speak_events(run: dict) -> list[str]:
    seen = {event["type"] for event in run["result"]["speak"]["events"]}
    return [name for name in SPEAK_ORDER if name in seen]


def first_voice_is_default(voices: list[dict], where: str) -> None:
    if [voice["default"] for voice in voices] != [True] + [False] * (len(voices) - 1):
        raise ProfileError(f"{where}: the default voice is not the first voice")


def check_generics(run: dict, fonts: dict, where: str) -> list[str]:
    """The generic families whose probe width matched no family, so the run cannot confirm them."""
    unconfirmed = []
    for field, family in fonts.items():
        matches = run["result"]["fonts"]["generics"][PROBE_GENERIC[field]]["matches"]
        if not matches:
            unconfirmed.append(field)
        elif family not in matches:
            raise ProfileError(f"{where}: {field} {family} is not among the measured {matches}")
    return unconfirmed


def source(run: dict, file: str, host: str, inferred: bool, note: str | None = None) -> dict:
    block = {
        "source": run["source"],
        "host": host,
        "chromeVersion": run["chromeVersion"],
        "date": run["date"],
        "method": run["method"],
        "file": file,
        "inferred": inferred,
    }
    if note:
        block["note"] = note
    return block


def desktop_host(run: dict) -> str:
    target = run["target"]
    version = run["result"]["high"]["platformVersion"]
    gpu = "virtual SwiftShader GPU" if run["virtualGpu"] else run["renderer"]
    return f"BrowserStack Automate, {target['os']} {target['osVersion']} ({version}), {gpu}"


def extra_fonts(os_key: str) -> list[dict]:
    if os_key not in VERSION_FONTS:
        return []
    name, url = APPLE_FONT_LISTS[os_key]
    source = (
        f"Fonts included with {name}, {url}, Document-support fonts, read 2026-11-20; "
        f"research/public/version-fonts.md"
    )
    return [{"family": family, "source": source} for family in VERSION_FONTS[os_key]]


def desktop_profile(os_key: str, label: str, google: list[dict]) -> dict:
    file = f"{RUNS}/{os_key}.json"
    run = read_json(file)
    if not run["chromeVersion"].startswith("141."):
        raise ProfileError(f"{file}: Chrome {run['chromeVersion']}, not 141")
    platform = run["result"]["voices"]["voices"]
    first_voice_is_default(platform, file)
    emoji = run["result"]["emoji"]
    faces = [face for face, present in emoji["presence"].items() if present]
    if len(faces) != 1:
        raise ProfileError(f"{file}: emoji faces {faces}")
    windows = os_key.startswith("windows")
    fonts = WINDOWS_FONTS if windows else MAC_FONTS
    unconfirmed = check_generics(run, fonts, file)
    host = desktop_host(run)
    voice_note = GOOGLE_NOTE + (WINDOWS_NOTE if windows else "")
    timing_note = (
        f"Default voice {platform[0]['name']}, the {run['result']['speak']['chars']}-"
        f"character test sentence, start to end. Chrome {run['chromeVersion']}."
    )
    emoji_note = None
    if not emoji["resolvesTo"]:
        emoji_note = (
            f"{faces[0]} is present, but this face draws "
            f"{sum(width < 40 for width in emoji['widths'])} of the 10 test emoji at a "
            f"narrow fallback width, so resolvesTo is empty. The shape hash "
            f"{emoji['shape']['hash']} is the face of this OS version. The font store "
            f"holds the Windows 11 files for windows-10 (spec 2.4), so the hardware "
            f"check sees another shape hash."
        )
    font_note = None
    if unconfirmed:
        font_note = (
            f"The run matched no listed family for {', '.join(unconfirmed)}. "
            f"system-ui is the SF NS face, whose family name in SFNS.ttf is System Font. "
            f"The other families match the measured widths."
        )
    profile = {
        "osKey": os_key,
        "label": label,
        "voices": platform + google,
        "firstCallVoiceCount": run["result"]["voices"]["firstCall"],
        "voiceTiming": {"charsPerSecond": chars_per_second(run)},
        "speakEvents": speak_events(run),
        "emojiFamily": faces[0],
        "genericFonts": fonts,
        "extraFonts": extra_fonts(os_key),
        "check": {"emojiShapeHash": emoji["shape"]["hash"], "fontWidths": file},
        "sources": {
            "voices": source(run, file, host, True, voice_note),
            "firstCallVoiceCount": source(run, file, host, False),
            "voiceTiming": source(run, file, host, False, timing_note),
            "emojiFamily": source(run, file, host, False, emoji_note),
            "genericFonts": source(run, file, host, bool(unconfirmed), font_note),
        },
    }
    if not profile["extraFonts"]:
        del profile["extraFonts"]
    return profile


def android_groups() -> dict[str, list[dict]]:
    """The Android catalog devices of each OS key, with their BrowserStack runs."""
    rules = load_profiles(DATA).os_keys
    groups = defaultdict(list)
    for entry in load_devices(root=DATA):
        if entry["platform"] == "Android":
            groups[os_key_for(entry, rules)].append(entry)
    return groups


def chrome_version(run: dict) -> tuple[int, ...]:
    return tuple(int(part) for part in run["chromeVersion"].split("."))


def newest(runs: list[tuple[dict, str, dict]]) -> tuple[dict, str, dict]:
    """The run with the newest Chrome; on a tie, the first device id."""
    best = max(chrome_version(run) for _, _, run in runs)
    return min(
        (item for item in runs if chrome_version(item[2]) == best), key=lambda item: item[0]["id"]
    )


def android_label(os_key: str) -> str:
    parts = os_key.split("-")
    vendor = f", {VENDORS[parts[2]]}" if len(parts) == 3 else ""
    return f"Android {parts[1]}{vendor}"


def android_profile(os_key: str, devices: list[dict]) -> dict:
    runs = [
        (entry, f"{RUNS}/{entry['id']}.json", read_json(f"{RUNS}/{entry['id']}.json"))
        for entry in devices
    ]
    phone, file, run = newest(runs)
    voices = run["result"]["voices"]["voices"]
    first_voice_is_default(voices, file)
    shape = run["result"]["emoji"]["shape"]["hash"]
    for _, other_file, other in runs:
        if other["result"]["voices"]["voices"] != voices:
            raise ProfileError(f"{os_key}: {other_file} has other voices than {file}")
        if other["result"]["emoji"]["shape"]["hash"] != shape:
            raise ProfileError(f"{os_key}: {other_file} has another emoji face than {file}")
        if speak_events(other) != ["start", "end"]:
            raise ProfileError(f"{other_file}: speak events {speak_events(other)}")
        check_generics(other, ANDROID_FONTS, other_file)
    names = ", ".join(sorted(entry["label"] for entry in devices))
    host = (
        f"BrowserStack real device {phone['label']}, "
        f"Android {run['result']['high']['platformVersion']}"
    )
    same = f"Every catalog phone of this OS key ({names}) gave the same list."
    chrome = (
        f"Measured with Chrome {run['chromeVersion']}, the Chrome installed on the phone. "
        f"The list comes from the Android speech service, not from Chrome."
    )
    width = round(run["result"]["emoji"]["widths"][0], 2)
    samsung = os_key.endswith("-samsung")
    samsung_face = (
        "It is the Samsung emoji face, which has no redistributable file. The family is the "
        "fontconfig family of SamsungColorEmoji.ttf of One UI 5.1 in the font store "
        "(tools/collect-os-fonts.sh, add_phone_fonts). That face draws the "
        "probe emoji at 56.35 px with 909 inked pixels at 32 px, so another One UI gives another "
        "shape hash."
    )
    aosp_face = (
        "Pixel, OnePlus and Motorola phones of one Android version draw the same face, the "
        "Noto Color Emoji of the AOSP release."
    )
    emoji_note = (
        f"Chrome on Android matches no emoji face by name. The measured face draws U+1F600 at "
        f"{width} px with the shape hash {shape}. {samsung_face if samsung else aosp_face}"
    )
    font_note = (
        "The listed fonts.xml aliases that the probe widths matched: sans-serif and system-ui "
        "match arial, serif and fantasy match times, monospace matches "
        "sans-serif-monospace. Chrome on Android matches no family by the names Roboto, "
        "Noto Sans or SamsungOne. The engine resolves a generic family only through a "
        "listed family, so the profile names the alias, not the fonts.xml family "
        "sans-serif."
    )
    return {
        "osKey": os_key,
        "label": android_label(os_key),
        "voices": voices,
        "firstCallVoiceCount": run["result"]["voices"]["firstCall"],
        "voiceTiming": {"charsPerSecond": chars_per_second(run)},
        "speakEvents": speak_events(run),
        "emojiFamily": SAMSUNG_EMOJI if samsung else "Noto Color Emoji",
        "genericFonts": ANDROID_FONTS,
        "check": {"emojiShapeHash": shape, "fontWidths": file},
        "sources": {
            "voices": source(run, file, host, False, f"{same} {chrome}"),
            "firstCallVoiceCount": source(run, file, host, False),
            "voiceTiming": source(
                run,
                file,
                host,
                False,
                f"Default voice {voices[0]['name']}, the "
                f"{run['result']['speak']['chars']}-character test sentence, "
                f"start to end. Android fires start and end only.",
            ),
            "emojiFamily": source(run, file, host, samsung, emoji_note),
            "genericFonts": source(run, file, host, False, font_note),
        },
    }


def build_all() -> dict[str, dict]:
    google = google_voices()
    profiles = {key: desktop_profile(key, label, google) for key, label in DESKTOPS.items()}
    for os_key, devices in sorted(android_groups().items()):
        profiles[os_key] = android_profile(os_key, devices)
    return profiles


def render_text(profile: dict) -> str:
    return json.dumps(profile, indent=2, ensure_ascii=False) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare, write nothing")
    check = parser.parse_args().check
    problems = []
    profiles = build_all()
    for os_key, profile in profiles.items():
        path = DATA / "os" / f"{os_key}.json"
        text = render_text(profile)
        if check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                problems.append(f"os/{os_key}.json: differs from the BrowserStack runs")
        else:
            path.write_text(text, encoding="utf-8")
    for problem in problems:
        print(problem, file=sys.stderr)
    print(f"{len(profiles)} OS profiles {'checked' if check else 'written'}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
