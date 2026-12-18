// An open window keeps the UI build it loaded, also after the core serves a new
// one (an update swaps the files and restarts the core; the desktop shell hides
// on close and never reloads). The hook compares the entry script of the
// served index page with the one this page runs.

import { useEffect, useState } from "react";

const CHECK_MS = 30_000;
const ENTRY_SCRIPT = /<script[^>]*type="module"[^>]*src="([^"]+)"/;

export function entryScriptOf(html: string): string | null {
  return ENTRY_SCRIPT.exec(html)?.[1] ?? null;
}

function runningEntryScript(): string | null {
  return document.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null;
}

export function useNewBuild(): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const running = runningEntryScript();
    if (!running || typeof fetch !== "function") return;
    let stopped = false;

    async function check() {
      try {
        const response = await fetch(new URL("/", window.location.href), { cache: "no-store" });
        if (!response.ok) return;
        const served = entryScriptOf(await response.text());
        if (!stopped && served && served !== running) setReady(true);
      } catch (error) {
        // The core is down for a moment during an update; the next check runs again.
        console.debug("useNewBuild: the index page did not load", error);
      }
    }

    const timer = window.setInterval(check, CHECK_MS);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, []);

  return ready;
}
