// The hidden desktop entry of the profile windows on Linux (one-window-in-engine spec 2.5, D4). In
// one-window mode each member engine window takes the app id APP_ID, and this entry of that id gives
// the one taskbar entry of the group the app icon.
#![cfg_attr(not(target_os = "linux"), allow(dead_code))]

use std::path::{Path, PathBuf};

pub const APP_ID: &str = "antidetect-lw-profiles";
const ENTRY_FILE: &str = "antidetect-lw-profiles.desktop";
// The icon name of the shell's own desktop entry, for an install with no icon file beside the binary.
const ICON_NAME: &str = "antidetect-lw-shell";

// One Exec argument under the Desktop Entry quoting rules (app/core/src/linuxWindowIcon.ts does the same).
fn exec_arg(arg: &str) -> String {
    let plain = arg.chars().all(|c| c.is_ascii_alphanumeric() || "_/.:=+@,-".contains(c));
    let quoted = if plain {
        arg.to_string()
    } else {
        let escaped: String = arg
            .chars()
            .flat_map(|c| if "\"`$\\".contains(c) { vec!['\\', c] } else { vec![c] })
            .collect();
        format!("\"{escaped}\"")
    };
    quoted.replace('\\', "\\\\").replace('%', "%%")
}

pub fn entry_text(exe: &Path, icon: &str) -> String {
    [
        "[Desktop Entry]".to_string(),
        "Type=Application".to_string(),
        "Name=Antidetect LW profiles".to_string(),
        "Comment=The profile windows of the one-window mode".to_string(),
        format!("Exec={}", exec_arg(&exe.to_string_lossy())),
        format!("Icon={icon}"),
        "Terminal=false".to_string(),
        "NoDisplay=true".to_string(),
        format!("StartupWMClass={APP_ID}"),
        String::new(),
    ]
    .join("\n")
}

// The package puts the icon at usr/share/icons beside usr/bin, as the main entry names it.
pub fn icon_for(exe: &Path) -> String {
    let icon = exe
        .parent()
        .and_then(Path::parent)
        .map(|usr| usr.join("share/icons/hicolor/128x128/apps").join(format!("{ICON_NAME}.png")));
    match icon {
        Some(path) if path.is_file() => path.to_string_lossy().into_owned(),
        _ => ICON_NAME.to_string(),
    }
}

fn applications_dir() -> Option<PathBuf> {
    let data = std::env::var_os("XDG_DATA_HOME")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")))?;
    Some(data.join("applications"))
}

// Writes the entry only when its text changed, so a start rewrites nothing in the common case.
#[cfg(target_os = "linux")]
pub fn write_entry() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|error| format!("cannot find the shell binary: {error}"))?;
    let dir = applications_dir().ok_or("neither XDG_DATA_HOME nor HOME is set")?;
    let path = dir.join(ENTRY_FILE);
    let text = entry_text(&exe, &icon_for(&exe));
    if std::fs::read_to_string(&path).is_ok_and(|current| current == text) {
        return Ok(());
    }
    std::fs::create_dir_all(&dir).map_err(|error| format!("cannot create {}: {error}", dir.display()))?;
    std::fs::write(&path, text).map_err(|error| format!("cannot write {}: {error}", path.display()))
}

#[cfg(not(target_os = "linux"))]
pub fn write_entry() -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_entry_is_hidden_and_matches_the_app_id() {
        let text = entry_text(Path::new("/opt/antidetect lw/usr/bin/antidetect-lw-shell"), "antidetect-lw-shell");
        assert!(text.contains("\nNoDisplay=true\n"));
        assert!(text.contains("\nStartupWMClass=antidetect-lw-profiles\n"));
        assert!(text.contains("\nExec=\"/opt/antidetect lw/usr/bin/antidetect-lw-shell\"\n"));
        assert!(text.starts_with("[Desktop Entry]\n") && text.ends_with('\n'));
    }

    #[test]
    fn the_icon_falls_back_to_the_icon_name() {
        assert_eq!(icon_for(Path::new("/nowhere/usr/bin/antidetect-lw-shell")), "antidetect-lw-shell");
    }
}
