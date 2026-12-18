# One-file installer: the whole app in one file per OS

Date: 2026-12-06
Status: approved

Status note: The mac-arm64 engine of 141.0.7390.54 is attached to `engine-v141.0.7390.54` as a
148 MB tarball of `Chromium.app` only, and it passes the hardware check headless. The build uses an
older macOS SDK, because the newest SDK breaks the libc++ of Chromium 141. The core runs on macOS
with Node 22 (Q2: the same Node service).

Status note: The macOS installer has a shape (D6, 2.7) and a build script,
`tools/build-macos-installer.sh`, which runs locally on a Mac with no self-hosted runner (A2). The
macOS install and macOS remove checks of 3.3 pass with a scratch prefix and port. L2 passes: the
window app opens, and a visible profile runs the installed engine.

Status note: The windows-x64 engine of 141.0.7390.54 is an official build with the Google API key
baked in, so Chrome page-translate works with no key in the environment. It passes the hardware
check and the headless automation checks. The Windows installer has a shape (D7, 2.8) and a build
script, `tools/build-windows-installer.sh`. A silent install answers health `ok` with engine `real`
and launches a headless profile. A core that runs as administrator gets no host record: an engine
with the admin right starts itself again without it, so the first process exits and the pipe of
the host probe closes. A core at the normal level, as the `Run` value starts it, probes the host
and launches profiles.

The cloud build ships parts. The app build makes a 5 MB window that shows the screens of a core
service on port 4765. The engine release is a 990 MB tarball. No build makes the core service, so a
new laptop that installs the window gets an empty page. App spec section 2.2 asks for an installer
that carries the shell, the core and the UI. This spec makes that true, first for Linux:

1. **One file installs the app.** `antidetect-lw-<version>-<sha7>-linux-x64.run` installs the core
   service with its own Node, the screens, the engine, the fonts and the window, with no root.
2. **The cloud build makes that file.** The app build attaches it to the app release.
3. **The fonts are in the font store**, pinned by `engine/fonts/STORE_COMMIT`, and the build reads them.
4. **The engine release holds only runtime files**, so the installer fits a release file.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked for one full installable file as the default output of the cloud build, and for
an explanation of what the cloud build makes today. The owner also asked for Windows and macOS
engines, and for the fonts as part of the repository and the build.

### 1.2 Acting accounts

The GitHub organization `launchwrighthq`, repository `launchwrighthq/antidetect-lw`. The cloud
build runs on the Ubicloud runner `ubicloud-standard-30` with the workflow token. The Windows and
macOS engines build locally on a Windows machine and a Mac (A2).

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| App build (`.github/workflows/app-build.yml`) | `cargo tauri build` makes an AppImage, a deb and an NSIS setup of the window, attached to `app-v<version>-<sha7>`. | No core, no engine, no fonts. The window loads `http://127.0.0.1:4765`, where nothing answers on a new machine. |
| Engine release (`engine/build/release_publish.py attach`) | Tars the whole out dir except `obj`, `gen` and `thinlto-cache`. | 3.6 GB unpacked on 2026-12-06: build tools, snapshot generators, two clang trees and a 1.6 GB unstripped `chrome`. |
| Fonts | `tools/collect-os-fonts.sh` fills `~/.antidetect-lw/fonts/<os-key>/` on a developer machine. The server image bakes it. | Only a developer machine holds the Windows and macOS fonts. A cloud build cannot read them. |
| Desktop install | Developer machines run the core from a source checkout. | No other machine can install the app. |
| Windows and macOS engines | `engine-build.yml` has `windows-x64` and `mac-arm64` jobs on self-hosted runners. | No runner is registered. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| App spec `2026-11-19-antidetect-app.md` D27 and section 2.2 | The Linux installer is the one file of D1. The AppImage and the deb stay as the window alone. |
| App spec R35 | Its check now includes a profile launch from a clean install (R4). |
| Hardware-leaks spec `2026-11-20-hardware-leaks.md` D5 | The Windows and macOS fonts enter the font store, the installer and the app release (D3). The public-open-source spec D6 moves the store to release assets. |
| Server-no-gpu spec D10 | The server image reads the same fonts. Its build keeps the `--font-store` folder. |

### 1.5 Exclusions

- Code signing and automatic updates.
- A cloud build of the macOS engine and the macOS installer. They build locally on a Mac (A2).
- A macOS installer for Intel Macs. The published macOS engine is `mac-arm64` only.
- A cloud build of the Windows engine and the Windows installer. They build locally: the engine on
  Windows, the installer on Linux (A2).
- A Windows installer for arm64. The built Windows engine is `windows-x64` only.
- A public release. The public-open-source spec covers it.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The Linux installer is one `.run` file: a POSIX `sh` header and a gzip tar payload. It installs per user into `~/.local/opt/antidetect-lw-bundle`, with the user unit `antidetect-lw.service` and a desktop entry (2.2). | The user asked for one full binary. The core is a background service (app D21), so it must run without the window. | A Tauri sidecar in the AppImage, which runs the core only while the window is open. A deb that needs root. |
| D2 | The engine release tarball holds only the runtime files of Chrome's Linux installer list, with `chrome` and `chrome_crashpad_handler` stripped. `engine.json` hashes the stripped binary (2.3). | The whole out dir is 3.6 GB. A GitHub release file must be under 2 GiB. | The out dir minus `obj` and `gen`, as built. |
| D3 | The fonts live in this repository on the orphan branch `fonts`, in the font store layout. `engine/fonts/STORE_COMMIT` on `main` pins one commit. A file over 95 MB is split into `.partNN` pieces (2.4). | The user asked for the fonts in the repository and the build. A branch keeps 1.9 GB out of each checkout and each worktree. | Fonts on `main`: every worktree writes 4.8 GB, and GitHub refuses the 192 MB `Apple Color Emoji.ttc`. Git LFS: metered storage and download. A second repository: the cloud build needs a second token. |
| D4 | The app build's Linux job builds the `.run` after the window. It reads the engine release, the pinned fonts commit and an official Node 22 tarball pinned by sha256. A dispatch run attaches the `.run` and `SHA256SUMS` to the app release (2.5). | The user asked that the cloud build make this file by default. | A build artifact: it expires, and it counts against the artifact storage quota. |
| D5 | The Windows and macOS installers follow the same shape once their engines build on Windows and macOS (2.6). | The user asked for Windows and macOS engines. | Cross-compiling the Windows engine on the Linux runner, which the engine spec does not cover. |
| D6 | The macOS installer is one `.run` file of the Linux shape, for Apple silicon. It installs per user into `~/.local/opt/antidetect-lw-bundle`, with the launchd user agent `com.launchwright.antidetect.core` and the window app in `~/Applications` (2.7). This replaces the `.pkg` that 2.6 named. | No Apple certificate exists and the install has no admin right. `sh <file>` in Terminal passes Gatekeeper, and `tar` sets no quarantine flag on the files it writes. | A `.pkg`: Gatekeeper refuses an unsigned one on a double click, Installer installs for all users by default and asks for an admin password, and a `.pkg` takes no prefix or port. A `.dmg` with a drag target, which cannot register the core service. |
| D7 | The Windows installer is one NSIS `setup.exe` for x64. It installs per user into `%LOCALAPPDATA%\Programs\antidetect-lw-bundle` with no admin right and no signature. The registry value `Run\antidetect-lw` of the user starts the core at login, through the launcher `antidetect-lw.exe`, which shows no console window (2.8). | 2.6 named NSIS, and the window build already makes an NSIS setup. A `Run` value needs no admin right, and Task Manager lists it on its Startup page. | A scheduled task at logon: `schtasks /create /sc onlogon` answers `Access is denied` to a user with no admin right. A Windows service, which needs an admin right. A Startup-folder shortcut to `node.exe`, which opens a console window at each login. A `.vbs` start file: Windows removes VBScript. |

### 2.2 The Linux installer (D1)

`sh antidetect-lw-<version>-<sha7>-linux-x64.run [--prefix DIR] [--port N] [--data-dir DIR] [--unit NAME]`

| Step | Behavior |
|---|---|
| Check | Refuses a host that is not Linux x86_64, or that lacks `tar`, `gzip`, `curl` or `systemctl`. |
| Unpack | Writes the payload to `<prefix>.new`. A failure leaves the old install as it was. |
| Swap | Stops the unit, moves the old install to `<prefix>.prev` and the new one to `<prefix>`. |
| Window | Unpacks the AppImage with `--appimage-extract`, so no `libfuse2` is needed. |
| Service | Writes `~/.config/systemd/user/<unit>.service`, enables it for the graphical session and starts it. |
| Launcher | Writes `~/.local/share/applications/<unit>.desktop`, which opens the window on the port. |
| Report | Prints the health answer of `GET /api/health` and the remove command. |

The payload holds `node/bin/node`, `core/` (a `pnpm deploy --prod` of `@antidetect/core`),
`ui/`, `engines/<version>/`, `fonts/`, `shell/` (the AppImage), `install.sh`, `uninstall.sh` and
`VERSION`. The unit sets `ANTIDETECT_ENGINE_DIR`, `ANTIDETECT_FONT_STORE` and `ANTIDETECT_UI_DIR`
to the prefix and keeps the data in `~/.antidetect-lw`. `install.sh` records the unit, the port and
the data folder in `<prefix>/install.conf`. `uninstall.sh` reads the unit from it, or from its first
argument, and removes that unit, its launcher and the prefix. It keeps the data folder. With no
`install.conf` and no argument, it removes the default unit only when that unit runs the prefix. The defaults are port 4765 and agent control
on the next port.

### 2.3 The engine release files (D2)

`release_publish.py attach` stages the runtime files, then tars the stage. The Linux list follows
`chrome/installer/linux/common/installer.include`:

| Files | Note |
|---|---|
| `chrome`, `chrome_crashpad_handler` | Stripped with `strip --strip-unneeded`. |
| `chrome-sandbox` | Kept as built. |
| `resources.pak`, `chrome_100_percent.pak`, `chrome_200_percent.pak`, `headless_command_resources.pak` | |
| `icudtl.dat`, `v8_context_snapshot.bin`, `snapshot_blob.bin` | Each one that the build made. |
| `locales/`, `MEIPreload/`, `PrivacySandboxAttestationsPreloaded/`, `hyphen-data/` | Each one that the build made. |
| `libEGL.so`, `libGLESv2.so`, `libvk_swiftshader.so`, `vk_swiftshader_icd.json`, `libvulkan.so.1`, `libqt5_shim.so`, `libqt6_shim.so` | Each one that the build made. |

A missing required file (`chrome`, `resources.pak`, `icudtl.dat`, one snapshot file or `locales/`)
stops the attach with the file name. The engine checks run on the unpacked tarball before a
publish.

### 2.4 The fonts branch (D3)

`tools/font-store.py` converts between the font store and the branch:

| Command | Behavior |
|---|---|
| `pack <store> <commit-message>` | Commits the store to the branch `fonts` in a temporary worktree. It splits each file over 95 MB into 95 MB `.partNN` pieces. Prints the new commit. |
| `unpack <commit> <dir>` | Writes each blob of the commit once and hardlinks every other path with the same blob. It joins the pieces and refuses a joined file whose size differs from the first piece's note. |
| `check <commit> <store>` | Compares every file of the commit with the store by sha256. |

`engine/fonts/STORE_COMMIT` holds the full commit id. The image build and the installer build read
it. The branch is never merged into `main`.

### 2.5 The cloud build (D4)

The Linux job of `app-build.yml` runs these steps after the Tauri build:

1. Download the engine release named by the input `engine_version`, default the latest
   `engine-v*` release, and check it against its `SHA256SUMS`.
2. Fetch the pinned fonts commit with `git fetch --depth=1 origin <commit>`.
3. Download `node-v22.<n>-linux-x64.tar.xz` from nodejs.org and check its sha256 against the
   value pinned in `tools/installer/node.sha256`.
4. Run `tools/build-linux-installer.sh`.
5. On a dispatch run, attach the `.run` and `SHA256SUMS` to `app-v<version>-<sha7>`.

The build refuses a `.run` of 2 GiB or more.

### 2.6 Windows and macOS (D5)

A Windows or macOS installer needs three things: an engine for the target, a core service that
runs on that OS, and an installer shape. Both have all three. 2.7 holds the
macOS shape and 2.8 the Windows shape.

### 2.7 The macOS installer (D6)

`sh antidetect-lw-<version>-<sha7>-mac-arm64.run [--prefix DIR] [--port N] [--data-dir DIR] [--label NAME] [--app-dir DIR]`

| Step | Behavior |
|---|---|
| Check | Refuses a host that is not macOS arm64, or that lacks `tar`, `gzip`, `curl`, `launchctl`, `plutil` or `codesign`. |
| Unpack | Writes the payload to `<prefix>.new`. A failure leaves the old install as it was. |
| Swap | Boots the agent out of launchd, moves the old install to `<prefix>.prev` and the new one to `<prefix>`. |
| Window | Copies `shell/Antidetect LW.app` to `<app-dir>/Antidetect LW.app`, writes the core URL into `LSEnvironment` of its `Info.plist`, and signs the copy ad hoc. |
| Service | Writes `~/Library/LaunchAgents/<label>.plist` and bootstraps it into the launchd domain `gui/<uid>`. The agent starts at login and restarts after a failure. |
| Launcher | The app in `<app-dir>` is the launcher: Launchpad and Spotlight list it. `<prefix>/bin/antidetect-lw` opens it from Terminal. |
| Report | Prints the health answer of `GET /api/health` and the remove command. |

The defaults are the prefix `~/.local/opt/antidetect-lw-bundle`, the label
`com.launchwright.antidetect.core`, the app folder `~/Applications`, port 4765 and agent control on the
next port.

The payload holds `node/bin/node` (Node 22 `darwin-arm64`, pinned in
`tools/installer/macos/node.sha256`), `core/`, `ui/`, `engines/<version>/` with `Chromium.app` and
`engine.json`, `fonts/`, `shell/Antidetect LW.app`, `install.sh`, `uninstall.sh` and `VERSION`.
The agent runs the same command as the Linux unit and sets the same `ANTIDETECT_*` paths and
ports. Its engine argument is `--use-mock-keychain`, so the engine never opens a Keychain dialog
for the cookie key. The agent writes its output to `<data-dir>/logs/core.log`.

`install.sh` records the label and the app path in `<prefix>/install.conf`. `uninstall.sh` reads
that file. It boots the agent out, then removes the agent file, the app copy, `<prefix>` and
`<prefix>.prev`. It keeps the data folder.

The install needs a logged-in desktop session of the user, because launchd has the domain
`gui/<uid>` only then. With no session, `install.sh` stops and names the `launchctl` error. No file
carries an Apple certificate. The engine and the window carry ad-hoc signatures, which macOS on
Apple silicon needs to run a binary.

The prefix and the data folder stay on the startup disk. An agent with both on an external
volume never started: launchd reported
`last exit code = 78: EX_CONFIG` and wrote no log.

`tools/build-macos-installer.sh` builds the file on a Mac, because the core has a native module
and the window needs the macOS webview. It reads the engine release files, a font store folder or
the pinned fonts commit, the Node tarball and the window app of `cargo tauri build --bundles app`.
It refuses a file of 2 GiB or more. No cloud job runs it: the build is local on a Mac (A2).

### 2.8 The Windows installer (D7)

`antidetect-lw-<version>-<sha7>-windows-x64-setup.exe [/S] [/PORT=N] [/DATA=DIR] [/NAME=NAME] [/D=PREFIX]`

`/S` installs with no window. `/D=PREFIX` is the last argument and takes no quotes, as NSIS reads
it. The defaults are the prefix `%LOCALAPPDATA%\Programs\antidetect-lw-bundle`, the name
`antidetect-lw`, the data folder `%USERPROFILE%\.antidetect-lw`, port 4765 and agent control on
the next port.

| Step | Behavior |
|---|---|
| Check | Refuses a Windows that is not x64. Asks for no admin right (`RequestExecutionLevel user`). |
| Unpack | Writes the payload to `<prefix>.new`. A failure leaves the old install as it was. |
| Fonts | Reads `fonts.links` and makes each listed file a hard link of its twin in another OS folder, as the font store does. On a volume with no hard links it copies the file. |
| Swap | Stops every process whose program file is under `<prefix>`, moves the old install to `<prefix>.prev` and the new one to `<prefix>`. It tries the move for 30 s, because Windows holds the folder of an ended process for a few seconds. When the move fails, it starts the old core again and exits with code 1. |
| Service | Writes `<prefix>\install.ini` with the name, the ports, the data folder and the engine arguments. A second install keeps the engine arguments of the first. Sets the value `<name>` under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` to `"<prefix>\antidetect-lw.exe" /core`, and starts that command. |
| Launcher | Writes the Start menu shortcut `Antidetect LW.lnk` to `<prefix>\antidetect-lw.exe`. With another name, the shortcut is `Antidetect LW (<name>).lnk`. |
| Register | Writes the key `<name>` under `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall`, so Settings lists the app with its remove command. |
| Report | Waits up to 240 s for `GET /api/health`, and writes the answer to `<prefix>\install-report.txt`. With no answer the exit code is 2. |

The payload holds `node\node.exe` (Node 22 `win-x64`, pinned in
`tools/installer/windows/node.sha256`), `core\`, `ui\`, `engines\<version>\` with `chrome.exe`
and `engine.json`, `fonts\`, `fonts.links`, `shell\antidetect-lw-shell.exe`, `antidetect-lw.exe`,
`uninstall.exe` and `VERSION`.

`antidetect-lw.exe` is a second NSIS program with no window of its own. It reads `install.ini`.

| Command | Behavior |
|---|---|
| `antidetect-lw.exe /core` | Runs the core with the same command and the same `ANTIDETECT_*` paths and ports as the Linux unit, with no console window. `ANTIDETECT_ENGINE_ARGS` is the `engineArgs` value of `install.ini`, empty by default. The output goes to `<data folder>\logs\core.log`. After a failure it waits 5 s and starts the core again. A second copy for the same name exits at once. |
| `antidetect-lw.exe` | Starts the `/core` command when it does not run, then opens the window on the port. |

`uninstall.exe [/S]` stops every process whose program file is under `<prefix>`. It removes the
`Run` value, the shortcut, the `Uninstall` key, `<prefix>` and `<prefix>.prev`. It keeps the data
folder.

The engine release file of Windows is `antidetect-engine-<version>-windows-x64.tar.gz`. Its list
follows `chrome/installer/mini_installer/chrome.release`: `chrome.exe`, `chrome.dll`,
`chrome_elf.dll`, the `<version>.manifest`, the `.pak` files, `icudtl.dat`, the snapshot, the
ANGLE, SwiftShader, Vulkan and DirectX compiler libraries, `locales\` and the preload folders.
The Windows build keeps its symbols in `.pdb` files, so no file is stripped. The Google services
of the list, such as `elevation_service.exe`, are not built.

`tools/build-windows-installer.sh` builds the file on Linux with `makensis` and `7z`. The core is
deployed for `win32` with a flat `node_modules` folder, because NSIS cannot write the links of the
pnpm layout. Its two native parts need no compiler: `better-sqlite3` ships a `win32-x64` binary,
and the build adds `@esbuild/win32-x64` at the version and the integrity of `pnpm-lock.yaml`. The
window is `antidetect-lw-shell.exe` out of the NSIS setup of the app build. The build refuses a
file of 2 GiB or more, which is also the size limit of NSIS.

The window needs the WebView2 runtime. Windows 11 holds it. The installer does not install it.
The Windows engine builds locally, with no self-hosted runner (A2). The Google API key
comes from `engine/args/google-api-key`, as `gn-gen.sh` reads it (public-open-source D5).

## 3. Delivery and validation

### 3.1 Migration and configuration

1. Push the font store from the local store in two pushes, so that each push stays under
   GitHub's 2 GB push limit.
2. Commit `engine/fonts/STORE_COMMIT` on `main`.
3. Republish `engine-v141.0.7390.54` with the runtime files only.
4. Nothing changes the data folder `~/.antidetect-lw` of an existing install.

### 3.2 Documentation

`app/shell/README.md` names the `.run` as the Linux install and as the macOS install, with the
macOS build steps. `engine/fonts/README.md` describes the font store and `tools/font-store.py`.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Font round trip | `font-store.py check` finds every file of the store in the commit with the same sha256. |
| Engine files | The tarball lists no `obj`, `gen`, `clang_*`, `mksnapshot` or `*_generator` entry. The engine checks pass on the unpacked tarball. |
| Install | A `.run` install with a scratch prefix, port and data folder answers health `ok` with engine `real`, serves the UI and launches a hidden profile. |
| Remove | `uninstall.sh` leaves no unit, no launcher and no prefix, and keeps the data folder. |
| macOS install | On a Mac, a `.run` install with a scratch prefix, port, data folder, label and app folder answers health `ok` with engine `real`, serves the UI and launches a headless profile. A second install keeps `<prefix>.prev`. |
| macOS remove | `uninstall.sh` leaves no agent in `launchctl print gui/<uid>`, no agent file, no app copy and no prefix, and keeps the data folder. |
| Windows install | On Windows, a silent install with a scratch prefix, port, data folder and name answers health `ok` with engine `real`, serves the UI and launches a headless profile. A second install keeps `<prefix>.prev`. |
| Windows remove | `uninstall.exe /S` leaves no process under the prefix, no `Run` value, no shortcut, no `Uninstall` key and no prefix, and keeps the data folder. |

The gate is `bash tools/verify.sh`. `ah spec render docs/specs/2026-12-06-one-file-installer.md`
renders this document.

### 3.4 Live qualification

- **L1. Clean machine.** Install the `.run` from the app release on a Linux machine with no earlier
  install, open the window and launch a visible profile.
- **L2. Clean Mac.** Install the macOS `.run` on an Apple silicon Mac with no earlier install, open
  `Antidetect LW` from Launchpad and launch a visible profile.

### 3.5 Risks

- **Push size.** One push of the fonts may pass 2 GB. The pack command commits Windows and Android
  apart from macOS, and each commit is pushed alone.
- **A pruned engine misses a file.** The engine checks run on the unpacked tarball, so a missing
  file fails the publish.
- **A later macOS refuses ad-hoc signatures.** No file carries an Apple certificate. A macOS
  release that tightens Gatekeeper for a terminal install stops the engine or the window. The fix
  is a Developer ID certificate.
- **Windows warns about an unsigned installer.** SmartScreen shows "Windows protected your PC" for
  a downloaded `setup.exe` with no signature, and an antivirus can hold an unsigned NSIS program.
  The fix is a code-signing certificate.
- **Licensed fonts.** The Windows and Mac fonts carry vendor licenses. Section 3.5 of the
  public-open-source spec names the takedown risk.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Can a Windows machine and a Mac build the engines? | Answered: both build. The builds run locally, with no self-hosted runner (A2). |
| Q2 | Should the Windows and macOS core run as the same Node service, or as a Tauri sidecar? | The same Node service, as on Linux. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the default build output is one full installable file, the fonts are part of the repository and the build, and Windows and macOS engines are in scope. |
| A2 | The owner decided: the Mac and Windows builds run locally, with no self-hosted CI runner. The `windows-x64` and `mac-arm64` jobs of `engine-build.yml` stay without a runner. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | The engine release tarball holds only the runtime files of 2.3, with a stripped `chrome`, and the engine checks pass on its unpacked copy. | List the tarball; run the engine checks on the unpacked copy. | pushed |
| R2 | The font store on origin holds all 13 OS keys, and `font-store.py unpack` of the pinned commit gives the local store byte for byte. | `font-store.py check <commit> ~/.antidetect-lw/fonts` exits 0. | pushed |
| R3 | `tools/build-linux-installer.sh` builds one `.run` under 2 GiB from an engine release, the pinned fonts commit, a Node 22 tarball and the shell AppImage. | Run it and read the size. | pushed |
| R4 | A `.run` install answers health `ok` with engine `real`, serves the UI, lists the device catalog and launches and stops a hidden profile. | The install check of 3.3 with a scratch prefix. | pushed |
| R5 | A second install keeps the earlier one as `<prefix>.prev` and keeps the data folder. | Install twice and read both folders. | pushed |
| R6 | `uninstall.sh` removes the unit, the launcher and the prefix and keeps the data folder. | The remove check of 3.3. | pushed |
| R7 | A dispatch run of `app-build` attaches the `.run` and `SHA256SUMS` to the app release. | `gh release view app-v<version>-<sha7>` lists both. | pushed |
| R8 | The server image build reads the fonts from the pinned commit when no `--font-store` folder is given. | Build the image with no `--font-store` and read the 13 keys in it. | pushed |
| R9 | A Windows installer carries the Windows engine, the core and the fonts. `tools/build-windows-installer.sh` builds one `setup.exe` under 2 GiB, and its install and its remove behave as 2.8 says. | The Windows install and Windows remove checks of 3.3 on Windows. | deployed |
| R10 | A macOS installer carries the macOS engine, the core and the fonts. `tools/build-macos-installer.sh` builds one `.run` under 2 GiB, and its install and its remove behave as 2.7 says. | The macOS install and macOS remove checks of 3.3 on a Mac. | deployed |
