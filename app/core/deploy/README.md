# The core daemon server image

The server image runs the core daemon on a Linux VM with no GPU (server-no-gpu
spec). It holds Node 22, the core daemon, the pinned Linux engine, the KWin
virtual compositor, Mesa software rendering and base fonts. The daemon draws every
profile in software, and the WebGL and canvas surfaces still answer from the
device profile.

## Build

Build from the repository root. The build script stages the engine and tags the
image by the engine version.

```bash
# From a published engine release (launchwrighthq/antidetect-lw):
tools/build-core-image.sh --engine-version latest

# From a local component build:
tools/build-core-image.sh --engine-dir /path/to/out/linux-x64
```

The script prints the image tag, the engine version, the image digest and the
image size. The published image is `ghcr.io/launchwrighthq/antidetect-lw-daemon`.

## Run

```bash
docker run --rm \
  --shm-size=2g \
  -p 4765:4765 \
  -v antidetect-data:/data \
  antidetect-core:<version>
```

- **Port.** The daemon listens on `0.0.0.0:4765` inside the container, because the
  image sets `ANTIDETECT_HOST=0.0.0.0`. Client containers of the same Compose
  project reach it by its service name.
- **Volume.** `/data` holds `app.db`, `devices.db`, every profile's user-data-dir,
  Mount a named volume there. The font store is in the image, not on the volume.
- **Shared memory.** `--shm-size=2g`. Chromium writes shared buffers to `/dev/shm`;
  the Docker default of 64 MB crashes a renderer. The alternative is to add
  `--disable-dev-shm-usage` to `ANTIDETECT_ENGINE_ARGS`, which is slower.
- **Health.** `GET /api/health` answers `200 {"status":"ok","engine":"real"}` once
  the engine resolves, and `503 {"status":"degraded"}` until then. The image's
  `HEALTHCHECK` reads the same route.

## Environment keys

| Key | Default in the image | Meaning |
|---|---|---|
| `ANTIDETECT_HOST` | `0.0.0.0` | The bind host. Unset elsewhere it is `127.0.0.1`. |
| `ANTIDETECT_DATA_DIR` | `/data` | The data directory on the mounted volume. |
| `ANTIDETECT_ENGINE_DIR` | `/opt/antidetect/engines` | The baked engine store, outside the data volume. |
| `ANTIDETECT_FONT_STORE` | `/opt/antidetect/fonts` | The baked operator font store, outside the data volume. Unset elsewhere it is `<data dir>/fonts`. |
| `ANTIDETECT_ENGINE_ARGS` | `--no-sandbox --password-store=basic` | Extra engine switches (sandbox below, shared cookie key). |
| `ANTIDETECT_PORT` | `4765` | The HTTP port. |
| `XDG_RUNTIME_DIR` | `/run/antidetect` | The private socket folder for the compositor and the engine. |

## The sandbox, capabilities and seccomp

The container runs as the non-root user `antidetect` (uid 10001) and needs no
privileged mode and no added Linux capability. The no-GPU hidden launch uses no
`bwrap`: the private bus and the KWin compositor run directly, so the compositor
needs no user namespace and the default run needs no seccomp change. The sandbox
note below is the engine's own Chromium sandbox only.

- **Default (`--no-sandbox`).** Debian 13 under Docker's default seccomp blocks the
  unprivileged user namespace the Chromium sandbox clones, so the image sets
  `--no-sandbox`. This is the simplest run and the one the spec proves.
- **Keeping the sandbox.** To keep the Chromium sandbox, run with a seccomp profile
  that allows the user-namespace clone and drop `--no-sandbox` from
  `ANTIDETECT_ENGINE_ARGS`:

  ```bash
  docker run --rm --shm-size=2g -p 4765:4765 \
    --security-opt seccomp=chrome-seccomp.json \
    -e ANTIDETECT_ENGINE_ARGS=--password-store=basic \
    -v antidetect-data:/data antidetect-core:<version>
  ```

  The host must allow unprivileged user namespaces
  (`sysctl kernel.unprivileged_userns_clone=1` where the kernel gates it). No Linux
  capability is added and privileged mode stays off.

## The operator font store

The image holds base rendering fonts (DejaVu, Liberation, Noto) so the engine draws
text, and the whole operator font store (Windows, macOS, Ubuntu, Android) at
`/opt/antidetect/fonts`. `tools/build-core-image.sh` copies it from `--font-store`.
With no `--font-store` and no `ANTIDETECT_FONT_STORE`, it unpacks the fonts commit that
`engine/fonts/STORE_COMMIT` pins (`engine/fonts/README.md`). A host needs no font step.

The Windows and macOS font files carry vendor licenses. A takedown of the fonts
removes them from the release assets and the image.
