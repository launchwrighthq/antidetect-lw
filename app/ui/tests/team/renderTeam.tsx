// Renders a screen with a fake client, the team provider and the toast provider, the way App wires it.

import { render, type RenderResult } from "@testing-library/react";
import type { ReactNode } from "react";
import type { CoreClient } from "../../src/api/client.ts";
import { CoreClientProvider } from "../../src/app/CoreClientContext.tsx";
import { TeamProvider } from "../../src/screens/team/TeamContext.tsx";
import { ToastProvider } from "../../src/ui/ToastProvider.tsx";

export function renderTeam(ui: ReactNode, client: CoreClient): RenderResult {
  return render(
    <ToastProvider>
      <CoreClientProvider client={client}>
        <TeamProvider>{ui}</TeamProvider>
      </CoreClientProvider>
    </ToastProvider>,
  );
}
