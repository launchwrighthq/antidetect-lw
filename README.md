# Antidetect LW

Antidetect LW is a Chromium-based antidetect browser. Each browser profile presents as a different
real device, routes through its own proxy, and carries a fingerprint that stays stable across
sessions. A person drives a profile by hand in the desktop app. A program drives it through the
Python or Node client, or an agent drives it over MCP. No driver leaves a page-visible automation
trace.

The project uses the MIT license (`LICENSE`). The engine patches change Chromium files, which stay
under the Chromium license (`engine/patches/NOTICE-chromium`).

## Parts

| Part | What it is |
|---|---|
| Engine | The forked Chromium binary. Release `engine-v<version>`, one asset per platform. |
| Fonts | The font store that a profile of each OS family uses. Release `fonts-<store commit>`, in parts. |
| Core | The daemon. It owns profiles, proxies and the engine processes, and serves the HTTP API on `127.0.0.1:4765`. Release `core-v<version>`, one bundle per platform. |
| Desktop app | The Tauri window over the core, with an installer per platform. |
| Clients | `antidetect-lw` on PyPI and `@launchwrighthq/antidetect-lw` on npm. |
| Daemon image | `ghcr.io/launchwrighthq/antidetect-lw-daemon`: the core, the Linux engine and the fonts, for a server with no GPU. |

The release engines are built for Linux x64 and arm64, Windows x64 and macOS arm64. Every release
asset comes with a `SHA256SUMS` file.

## Install the desktop app

Download the installer for your platform from the
[releases page](https://github.com/launchwrighthq/antidetect-lw/releases):

| Platform | Asset |
|---|---|
| Linux | The one-file `.run` installer (core, engine and fonts), or the AppImage or `.deb` of the app |
| Windows | The Windows installer of the app |
| macOS arm64 | No release asset yet. `tools/build-macos-installer.sh` builds the one-file installer on a Mac with Apple silicon. |

The installers are not code signed, so Windows SmartScreen asks you to confirm the first start.
The app keeps its data in `~/.antidetect-lw`.

## Use the browser from code

### 1. Install a client

```sh
pip install antidetect-lw        # Python 3.12 or newer
npm install @launchwrighthq/antidetect-lw   # Node 22 or newer
```

### 2. Download the engine, the fonts and the core

```sh
antidetect-lw install            # Python
npx antidetect-lw install        # Node
```

`install` downloads the engine, the font parts and the core bundle for your platform into a cache
folder. It checks every file against `SHA256SUMS` and prints the paths. A second run downloads
nothing. The cache folder is `~/.cache/antidetect-lw`. `--cache <folder>` or
`ANTIDETECT_LW_CACHE` sets another one. The releases it reads are `engine-v<version>`,
`fonts-<store commit>` and `core-v<version>`.

### 3. Launch and drive a profile

`launch()` starts the core from the cache on a free port, waits until its health route answers,
and returns a connected client. Closing the client stops the core. In both clients, `launch()`
runs `install()` first when you pass no installation, so a worker can skip step 2.

Python (the import name is `antidetect_client_python`):

```python
from antidetect_client_python import launch

with launch() as client:
    device_id = client.devices()[0]["id"]
    with client.open_ephemeral(device_id=device_id) as page:
        page.navigate("https://example.com/")
        print(page.url, page.title())
```

Node:

```ts
import { launch } from "@launchwrighthq/antidetect-lw";

const client = await launch();
try {
  const [device] = await client.devices();
  await using page = await client.openEphemeral({ deviceId: device.id });
  await page.navigate("https://example.com/");
  console.log(await page.url());
} finally {
  await client.close();
}
```

An ephemeral profile is deleted with its data when it stops. `create_profile` (Python) and
`createProfile` (Node) make a profile that stays. The client READMEs in
`packages/antidetect-client-python/` and `packages/antidetect-client-node/` list every call.

## A worker that uses the browser

A worker is a program in another project that drives profiles. It runs the browser in one of two
ways.

### Embedded

The worker process owns the core. Install the client and run `antidetect-lw install` once in the
image or on the host, then call `launch()`. Use this for a worker on a desktop or a VM with a
display or a GPU.

```python
from antidetect_client_python import launch


def page_title(url: str) -> str:
    with launch(data_dir="~/.local/share/my-worker/antidetect") as client:
        device_id = client.devices()[0]["id"]
        with client.open_ephemeral(device_id=device_id) as page:
            page.navigate(url)
            return page.title()
```

`data_dir` keeps the profiles of the worker apart from the profiles of the desktop app.

### Sidecar

The core runs in its own container from the daemon image, and the worker connects over the
network. Use this for a server with no GPU.

```yaml
# compose.yaml
services:
  antidetect:
    image: ghcr.io/launchwrighthq/antidetect-lw-daemon:0.1.0
    shm_size: 2gb
    volumes:
      - antidetect-data:/data
  worker:
    build: .
    environment:
      ANTIDETECT_URL: http://antidetect:4765
    depends_on:
      antidetect:
        condition: service_healthy
volumes:
  antidetect-data:
```

```python
import os

from antidetect_client_python import Client

with Client(base_url=os.environ["ANTIDETECT_URL"]) as client:
    device_id = client.devices()[0]["id"]
    with client.open_ephemeral(device_id=device_id) as page:
        page.navigate("https://example.com/")
```

In Node, `new Client({ baseUrl: process.env.ANTIDETECT_URL })` does the same.
`app/core/deploy/README.md` describes the image: the volume, shared memory, health check and
sandbox options.

## The core API

The core serves an HTTP and JSON API under `/api` on `http://127.0.0.1:4765`. When the Settings MCP
switch is on, or `ANTIDETECT_MCP_ENABLED=true`, it also serves MCP on `http://127.0.0.1:8787`.

### Environment variables

| Variable | Sets | Default |
|---|---|---|
| `ANTIDETECT_DATA_DIR` | The data directory for the app and device databases and every `user-data-dir`. | `~/.antidetect-lw` |
| `ANTIDETECT_PORT` | The HTTP port. | `4765` |
| `ANTIDETECT_HOST` | The bind host. The daemon image sets `0.0.0.0` so workers reach it by service name. | `127.0.0.1` |
| `ANTIDETECT_MCP_ENABLED` | `true` or `false` overrides the Settings MCP switch, and the switch then refuses a change. Unset, the switch decides. | unset, and the switch is off |
| `ANTIDETECT_MCP_PORT` | The MCP port. | `8787` |
| `ANTIDETECT_TOR_SOCKS` | The local TOR SOCKS endpoint as `host:port`. It overrides the Settings field, and the field then refuses a change. | unset |
| `ANTIDETECT_ENGINE_DIR` | The engine store: one folder per engine version, each with its `engine.json`. `tools/engine-install.sh` installs into it. | `<data dir>/engines` |
| `ANTIDETECT_ENGINE_PATH` | One more engine beside the store. The core reads its version from `<binary> --version`. With no engine in the store and this unset, the fake engine runs. | unset |
| `ANTIDETECT_DEVICE_DB` | The device database path. | `<data dir>/devices.db` |
| `ANTIDETECT_EXIT_IP_URL`, `ANTIDETECT_GEO_URL` | The IP-echo and IP-to-geo services that the proxy check reads through the proxy. An empty value turns the check off. | `https://ipinfo.io/json`, `https://ipinfo.io` |

### The tool route

`POST /api/profiles/:id/tools/:name` runs one agent tool on a launched profile. The body is a JSON
object of the tool arguments from `contracts/src/mcpTools.ts`, without `profile`, because the path
names the profile. The route and the MCP server share one dispatcher, so their calls to one profile
run one after the other.

```sh
curl -s -X POST http://127.0.0.1:4765/api/profiles/<id>/tools/navigate \
  -H 'content-type: application/json' -d '{"url":"https://example.com/"}'
```

| Status | Body |
|---|---|
| 200 | The tool result as JSON. `screenshot` returns `{ "pngBase64": "<data>" }`. |
| 400 | `{ "code": "invalid_argument", "message": ... }` for a wrong argument or body. |
| 404 | `unknown_tool` for a name no tool has, `no_such_profile` for an id no profile has. |
| 408 | `timeout` for a wait that runs out: `wait_for`, a locator wait, `wait_for_url`, `wait_for_function`, `wait_for_load_state` and `response_wait_outcome`. |
| 409 | `not_launched` for a profile that exists but does not run. |
| 422 | A stable engine code, such as `no_such_ref`, `busy`, `out_of_viewport`, `no_such_frame` or `capture_not_started`. |
| 500 | `internal`. The service journal holds the cause. |

### Network capture limits

`start_network_capture` records requests with their headers and bodies, and `arm_response_wait`
waits for one response. A loader proxy in the browser process records them, so the page sees no
change.

| Limit | Default | Maximum |
|---|---|---|
| Response body per request | 1 MiB | 16 MiB |
| Request body per request | 64 KiB | 1 MiB |
| All bodies of one session | 64 MiB | 256 MiB |
| Entries in the capture ring | 2,000 | 2,000 |
| One `read_response_body` chunk | 4 MiB | 4 MiB |

A longer body is cut at its cap with `bodyState: "truncated"`, and the page still gets all of it.
When the session budget is full, the oldest body goes first and its entry keeps
`bodyState: "evicted"`. The capture does not see an answer from the Blink memory cache or from
service worker CacheStorage, a `data:` or `blob:` URL, or a WebSocket frame.

### Ephemeral profiles

`POST /api/profiles` with `"ephemeral": true` creates a profile that the core deletes with its data:
the row, the `user-data-dir`, the proxy and its keychain entry, the lease and the window icon. The
delete runs on `POST /api/profiles/:id/stop`, when the engine process exits, and at the next core
start. A failed delete goes to the service journal with the profile id and the folder, and the next
start retries it. A stop never deletes a profile that is not ephemeral.

## Build from source

The repository holds three trees. The shared types, the two SQLite schemas and the engine IPC
contract live in `contracts/`, and the packages in `packages/` sit beside the trees.

| Tree | Holds |
|---|---|
| `engine/` | The forked Chromium: the pinned base tag, the gn argument files, the numbered patch series and the build scripts. `engine/fake-engine/` is the reference engine that answers the same IPC contract for tests. |
| `app/` | The desktop app: `app/core` (the daemon), `app/ui` (the React UI), `app/shell` (the Tauri window), and the subsystem packages. |
| `data/` | The device database tools: the schema, the collector, the generator and the validator (a Python package). |

### Run the core from source

The core runs on Node 22 with pnpm. It starts against the reference fake engine when no real engine
is installed, so the whole stack runs with no Chromium build.

```sh
pnpm install
ANTIDETECT_MCP_ENABLED=true pnpm --filter @antidetect/core start
```

Set `ANTIDETECT_ENGINE_PATH` to a built or downloaded engine binary to run the real engine.

### Build the engine

The engine build needs a Linux host with about 100 GB of disk and many cores. `engine/README.md`
has every step. In short:

```sh
engine/build/fetch-depot-tools.sh
export PATH="$HOME/depot_tools:$PATH"
export CHROMIUM_SRC="$HOME/chromium/src"
engine/build/build-target.sh linux-x64
```

`build-target.sh` syncs the pinned tag (`engine/build/CHROMIUM_TAG`), applies the patch series,
runs `gn gen` and compiles with `ninja`. The workflow `.github/workflows/engine-build.yml` builds
the release engines.

### Tests

```sh
bash tools/verify.sh
```

The gate runs the TypeScript typecheck, every package test, the engine build script tests and the
Python lint and tests. `CONTRIBUTING.md` explains how to send a change.

## Security

No fingerprint, proxy credential or cookie leaves the machine. Proxy credentials and the profile
export key never go to the database or a log. The OS keychain adapter is not built yet, so the
core keeps them in `<data dir>/secrets.json` with mode 0600 (`app/core/src/buildCore.ts`). The
core reads no `.env` file at runtime. Its configuration comes from the environment variables above.
