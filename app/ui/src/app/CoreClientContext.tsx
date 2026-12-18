// Provides the CoreClient to every screen through React context. A test wraps a
// tree in CoreClientProvider with a mock client, so no screen imports a concrete
// client. The context holds a reference only; it keeps no mutable session state.

import { createContext, useContext, type ReactNode } from "react";
import type { CoreClient } from "../api/client.ts";

const CoreClientContext = createContext<CoreClient | null>(null);

export interface CoreClientProviderProps {
  client: CoreClient;
  children: ReactNode;
}

export function CoreClientProvider({ client, children }: CoreClientProviderProps) {
  return <CoreClientContext.Provider value={client}>{children}</CoreClientContext.Provider>;
}

export function useCoreClient(): CoreClient {
  const client = useContext(CoreClientContext);
  if (client === null) {
    throw new Error("useCoreClient must be used inside a CoreClientProvider");
  }
  return client;
}
