# The server image of the core daemon (server-no-gpu spec 2.4, R10, R11). It
# holds Node 22, the core daemon, the pinned Linux engine, the KWin virtual
# compositor, Mesa software rendering, base fonts and the operator font store.
# Build it from the repo root with tools/build-core-image.sh, which stages the
# engine and passes it as the "engine" build context, and passes the font store
# as the "fonts" build context:
#
#   docker build -f app/core/deploy/Dockerfile --build-context engine=<stage> \
#     --build-context fonts=<font store> \
#     --build-arg ENGINE_VERSION=<version> -t antidetect-core:<version> .
#
# The Windows and macOS files of the font store carry vendor licenses (public
# open-source spec 3.5).
#
# Dockerfile.dockerignore keeps the context to the manifests and the core's
# workspace closure, so no env file and no node_modules enter the image.

# --- build stage: deploy the core package with its workspace dependencies ---
FROM node:22-trixie-slim AS build
RUN corepack enable \
 && apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY contracts ./contracts
COPY packages/device-catalog ./packages/device-catalog
COPY engine/fake-engine ./engine/fake-engine
COPY app/engine-host ./app/engine-host
COPY app/mcp ./app/mcp
COPY app/profiles ./app/profiles
COPY app/proxy ./app/proxy
COPY app/core ./app/core
# tsx runs the daemon (package.json start), so it must survive the production
# deploy. The other dev dependencies are test and type tooling.
RUN node -e 'const f="app/core/package.json",fs=require("fs"),p=JSON.parse(fs.readFileSync(f));p.dependencies.tsx=p.devDependencies.tsx;delete p.devDependencies;fs.writeFileSync(f,JSON.stringify(p,null,2))' \
 && pnpm --filter @antidetect/core --prod --config.frozen-lockfile=false deploy --legacy /out

# --- runtime stage ---
FROM node:22-trixie-slim
ARG ENGINE_VERSION
LABEL org.opencontainers.image.title="antidetect-core" \
      org.opencontainers.image.description="Antidetect LW core daemon with the pinned Linux engine, no GPU" \
      org.antidetect.engine.version="${ENGINE_VERSION}"
ENV NODE_ENV=production \
    LANG=C.UTF-8 \
    ANTIDETECT_HOST=0.0.0.0 \
    ANTIDETECT_DATA_DIR=/data \
    ANTIDETECT_ENGINE_DIR=/opt/antidetect/engines \
    ANTIDETECT_FONT_STORE=/opt/antidetect/fonts \
    ANTIDETECT_ENGINE_ARGS="--no-sandbox --password-store=basic" \
    XDG_RUNTIME_DIR=/run/antidetect
# The compositor (kwin-wayland), the sandbox helper (bubblewrap), the private
# bus (dbus), Mesa software rendering (llvmpipe through the DRI driver), base
# fonts, and the engine's shared-library closure. Only the setcap may fail: it
# removes capabilities that kwin_wayland may not carry.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    kwin-wayland qt6-wayland bubblewrap dbus-bin dbus-daemon libcap2-bin \
    libgl1-mesa-dri libglx-mesa0 libegl-mesa0 libegl1 libgl1 libgles2 libgbm1 libdrm2 \
    fontconfig fonts-dejavu-core fonts-liberation2 fonts-noto-core fonts-noto-color-emoji \
    libnss3 libnspr4 libdbus-1-3 libexpat1 libfontconfig1 libfreetype6 \
    libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libcups2t64 libasound2t64 \
    libglib2.0-0t64 libpango-1.0-0 libpangocairo-1.0-0 libcairo2 libpixman-1-0 \
    libx11-6 libx11-xcb1 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 \
    libxi6 libxkbcommon0 libxrandr2 libxrender1 libxtst6 libxcb-render0 libxcb-shm0 \
    libwayland-client0 libwayland-egl1 libwayland-cursor0 libwayland-server0 \
    libharfbuzz0b libthai0 libdatrie1 libfribidi0 libgraphite2-3 libpng16-16t64 \
    libsystemd0 libudev1 libgcc-s1 \
 && (setcap -r /usr/bin/kwin_wayland 2>/dev/null || true) \
 && rm -rf /var/lib/apt/lists/*
# A non-root user owns the data volume, the engine store and the runtime dir.
# The COPY steps below set the owner themselves: a chown -R of copied files
# writes every file again into a new layer.
RUN useradd --system --create-home --uid 10001 antidetect \
 && mkdir -p /data /run/antidetect /opt/antidetect \
 && chown antidetect:antidetect /data /run/antidetect /opt/antidetect \
 && chmod 700 /run/antidetect
# The pinned Linux engine folder, staged by tools/build-core-image.sh.
COPY --from=engine --chown=antidetect:antidetect . /opt/antidetect/engines/
# The operator font store (server-no-gpu spec D10). --chown lets the daemon
# read the Windows files, which are mode 0600.
COPY --from=fonts --chown=antidetect:antidetect . /opt/antidetect/fonts/
WORKDIR /app
COPY --from=build --chown=antidetect:antidetect /out ./
USER antidetect
EXPOSE 4765
# The engine can launch once the store resolves, which the readiness route
# reports (spec 2.6). start-period gives the first host probe time to run.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=10 \
  CMD node -e "fetch('http://127.0.0.1:4765/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "src/main.ts"]
