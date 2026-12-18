// Renders a screen inside a ToastProvider and a CoreClientProvider with a fake client, the way
// the app wires every screen. The providers are the render wrapper, so a rerender keeps them. A test calls this instead of testing-library render
// directly, so no screen reaches a real daemon.

import { render, type RenderResult } from "@testing-library/react";
import type { ReactNode } from "react";
import type { CoreClient } from "../src/api/client.ts";
import { CoreClientProvider } from "../src/app/CoreClientContext.tsx";
import { ToastProvider } from "../src/ui/ToastProvider.tsx";

export function renderWithClient(ui: ReactNode, client: CoreClient): RenderResult {
  return render(ui, {
    wrapper: ({ children }) => (
      <ToastProvider>
        <CoreClientProvider client={client}>{children}</CoreClientProvider>
      </ToastProvider>
    ),
  });
}
