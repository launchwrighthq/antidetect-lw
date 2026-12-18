# Antidetect LW shell

The desktop shell (spec section 2.6, D9). A Tauri window over the system webview.
It loads the UI from the local core daemon and talks to no browser engine itself.
The custom engine ships as a separate payload the core service launches per
profile, so the shell bundles no Chromium.

## How it runs

The shell opens one window and points it at the core daemon. The daemon serves
the built UI (`@antidetect/ui`) at its root and the JSON API under `/api`. The
window URL comes from `ANTIDETECT_CORE_URL`, default `http://127.0.0.1:4765`, so
the launcher passes the port the daemon bound.

- `app/shell/src-tauri/` holds the Rust crate: `Cargo.toml`, `tauri.conf.json`,
  `build.rs`, `src/main.rs`, `src/lib.rs` and `capabilities/default.json`.
- The window logic is in `src/lib.rs`. `main.rs` calls `run()`.
- `src/downloads.rs` keeps each page download in the OS Downloads folder and sends the full path
  to the page in the DOM event `antidetect-shell-download` (cookie-import-export spec 2.10).
- `src/show_main.rs` brings the window to the front when the page navigates to
  `/__antidetect-shell/show-main`, with the Wayland activation token in `?token=`
  (tab-and-domain-proxy spec 2.10). It asks for attention when the desktop refuses.
- `frontendDist` points at `../../ui/dist` so a release still carries the UI as a
  fallback. The running window loads the daemon URL.

## Build

The crate needs a Rust toolchain and the Tauri CLI:

```
# one time
rustup toolchain install stable
cargo install tauri-cli --version '^2'
cargo tauri icon path/to/logo-1024.png   # writes src-tauri/icons/*

# dev: starts the UI dev server and the shell
cargo tauri dev

# release: builds the UI, then the signed shell
cargo tauri build
```

`cargo tauri dev` runs `beforeDevCommand` (`pnpm --filter @antidetect/ui dev`) and
`cargo tauri build` runs `beforeBuildCommand` (`pnpm --filter @antidetect/ui
build`), both set in `tauri.conf.json`.

## The one-file Linux installer

`tools/build-linux-installer.sh` wraps this AppImage with the core service, its own Node, the UI,
one published engine and the fonts into `antidetect-lw-<version>-<sha7>-linux-x64.run`
(`docs/specs/2026-12-06-one-file-installer.md`). A manual run of `app-build` attaches it to the app
release. `sh <file>.run` installs per user into `~/.local/opt/antidetect-lw-bundle` with the user
service `antidetect-lw.service` and an app menu entry. The AppImage and the deb alone hold only
the window.

## The one-file macOS installer

`tools/build-macos-installer.sh` builds `antidetect-lw-<version>-<sha7>-mac-arm64.run` on a Mac
with Apple silicon (spec section 2.7 of the same document). `sh <file>.run` installs per user into
`~/.local/opt/antidetect-lw-bundle`, with the launchd user agent `com.launchwright.antidetect.core` and
the window app in `~/Applications`. No file carries an Apple certificate, so run the file from
Terminal. No cloud job builds it. On a Mac, in a git checkout that holds the font store:

```
pnpm install --frozen-lockfile
(cd app/shell && cargo tauri build --bundles app)
bash tools/build-macos-installer.sh \
  --shell-app "app/shell/src-tauri/target/release/bundle/macos/Antidetect LW.app" \
  --engine-version <version> --engine-assets <folder with the engine release files>
```

The build needs Node 22 with pnpm, Rust with `tauri-cli` 2, `git` and `python3` on the `PATH`.
With no `--engine-assets`, it downloads the engine release with `gh`.

## The one-file Windows installer

`tools/build-windows-installer.sh --shell-setup <Tauri setup.exe>` runs on Linux with `makensis`
and `7z`. It wraps `antidetect-lw-shell.exe` of that setup with the core service, Node for
`win-x64`, the UI, one `windows-x64` engine and the fonts into
`antidetect-lw-<version>-<sha7>-windows-x64-setup.exe` (spec section 2.8).

The setup installs per user into `%LOCALAPPDATA%\Programs\antidetect-lw-bundle`, with no admin
right. It has no signature, so SmartScreen asks once: choose "More info", then "Run anyway".
`setup.exe /S /PORT=4765 /D=C:\path` installs with no window. The core starts at login from the
`Run` value `antidetect-lw` of the user. The Start menu entry `Antidetect LW` opens the window.
`uninstall.exe` in the install folder removes the app and keeps the profiles in
`%USERPROFILE%\.antidetect-lw`. It returns before the removal ends, as every NSIS uninstaller.

## Not bundled

The shell never bundles a browser engine. A second Chromium next to the custom
engine would double the download and the footprint (spec section 3.5). The system
webview carries the small UI; the engine is launched by the core service.
