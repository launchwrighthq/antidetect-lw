// Public surface of @antidetect/ui (spec section 2.6). It renders the profile
// screens and talks to the core daemon over a typed HTTP client. The shell
// mounts App; the core service can reuse the client types to keep the HTTP
// contract aligned.

export const screenNames = [
  "profile-list",
  "profile-editor",
  "device-picker",
  "proxy-editor",
  "self-test",
  "settings",
] as const;

export type ScreenName = (typeof screenNames)[number];

export { App, type AppProps, type MainView } from "./app/App.tsx";
export { HttpCoreClient, CoreApiError, type CoreClient } from "./api/client.ts";
export * from "./api/types.ts";
