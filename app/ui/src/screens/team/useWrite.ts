// The busy and error state of one write from a team dialog. run returns the result, or
// undefined after a failure, whose message and code stay in error for the dialog to show.

import { useCallback, useState } from "react";
import { CoreApiError } from "../../api/client.ts";

export interface WriteError {
  message: string;
  code: string | undefined;
}

export interface WriteState {
  busy: boolean;
  error: WriteError | null;
  run<T>(write: () => Promise<T>): Promise<T | undefined>;
  clear(): void;
}

export function useWrite(): WriteState {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<WriteError | null>(null);
  const clear = useCallback(() => setError(null), []);
  const run = useCallback(async <T,>(write: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await write();
    } catch (caught) {
      const code = caught instanceof CoreApiError ? (caught.code ?? undefined) : undefined;
      setError({ message: caught instanceof Error ? caught.message : String(caught), code });
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear };
}
