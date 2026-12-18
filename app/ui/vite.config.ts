// Vite config for the UI dev server and the production build. The Tauri shell
// loads the built assets from the core daemon, so the build writes a plain
// static bundle. The dev server proxies /api to the local daemon, set through
// CORE_API_PORT when it runs (spec section 2.6).

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = process.env.CORE_API_PORT ?? "4765";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    target: "es2022",
    rolldownOptions: {
      output: {
        // Every country flag is in the bundle, because a proxy can exit in
        // any country. Its own chunk keeps the app chunk small and cacheable.
        codeSplitting: {
          groups: [{ name: "flags", test: /country-flag-icons/ }],
        },
      },
    },
  },
});
