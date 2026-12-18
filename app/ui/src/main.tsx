// The browser entry. It builds the HTTP client to the core daemon and mounts
// the app. The base URL comes from a window global the Tauri shell sets, or
// defaults to the same origin the daemon serves the UI from (spec section 2.6).
// At /profile-bar it mounts the profile bar of an engine view, and at /profile-bar/pop the page
// of its bubble (one-window-in-engine 2.2, 2.8).

import { StrictMode, type ReactNode } from "react";
import { PROFILE_BAR_PAGE, PROFILE_BAR_POP_PAGE } from "@antidetect/contracts";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { HttpCoreClient } from "./api/client.ts";
import { CoreClientProvider } from "./app/CoreClientContext.tsx";
import { ProfileBar } from "./profileBar/ProfileBar.tsx";
import { ProfileBarPop, readPopQuery } from "./profileBar/ProfileBarPop.tsx";
import "./styles/tokens.css";
import "./ui/kit.css";
import "./styles.css";

declare global {
  interface Window {
    __CORE_API_URL__?: string;
  }
}

const baseUrl = window.__CORE_API_URL__ ?? "/api";
const client = new HttpCoreClient({ baseUrl });

const container = document.getElementById("root");
if (container === null) {
  throw new Error("root element missing");
}

function mountBarPage(pageClass: string, page: ReactNode, root: HTMLElement) {
  document.documentElement.classList.add(pageClass);
  createRoot(root).render(
    <StrictMode>
      <CoreClientProvider client={client}>{page}</CoreClientProvider>
    </StrictMode>,
  );
}

const { pathname, search } = window.location;
if (pathname === PROFILE_BAR_PAGE) {
  mountBarPage("profile-bar-page", <ProfileBar host={new URLSearchParams(search).get("host")} />, container);
} else if (pathname === PROFILE_BAR_POP_PAGE) {
  mountBarPage("profile-bar-pop-page", <ProfileBarPop {...readPopQuery(search)} />, container);
} else {
  createRoot(container).render(
    <StrictMode>
      <App client={client} />
    </StrictMode>,
  );
}
